import { shellRepo } from '../repositories/shell.js?v=2b56c8cf022b';

'use strict';
function adminOrderSummary(data){
  if(!data?.admin||!Array.isArray(data.items))throw Error('매매 조회 실패');
  const pending=data.items.filter(x=>x.state==='pending').length;
  const approved=data.items.filter(x=>x.state==='approved').length;
  return {count:pending+approved,label:[pending?'대기 '+pending+'건':'',approved?'처리 중 '+approved+'건':''].filter(Boolean).join(' · ')};
}

function adminSyncSummary(money,values,now){
  if(money?.unavailable)throw Error('토스 조회 실패');
  const time=Date.parse(money?.checked);
  if(!Number.isFinite(time)||time>now+300000)
    return {label:'확인 필요',stamp:'토스 기준 시각 확인 불가',issue:'동기화 시각 확인 필요'};
  const issues=[];
  if(!portfolioQuantityMatch(values,money.prices))issues.push('수량 확인 필요');
  if(Number.isFinite(money.power)&&values.length&&values.every(v=>Number.isFinite(v.cash))){
    const gap=money.power-Math.round(values.reduce((sum,v)=>sum+v.cash,0));
    if(gap!==0)issues.push('주문가능금액과 장부 현금 차이 · 대조 필요');
  }
  if(money.unmatched>0)issues.push('비용 미연결 '+money.unmatched+'건');
  if(now-time>86400000)issues.push('동기화 24시간 초과');
  const stamp=new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false}).format(time);
  return {label:issues.length?'확인 필요':'수량 일치',stamp:'토스 기준 '+stamp,issue:issues.join(' · ')};
}

// Each source can fail independently. Never interpret a failed read as a zero.
async function readAdminOverview(today){
  const people=Promise.resolve().then(()=>fetchMembers({includeInactive:true,strict:true}));
  const active=people.then(rows=>rows.filter(m=>m.is_active));
  const reads={
    people:async()=> (await active).length,
    balance:async()=>{
      const [members,fees,expenses]=await Promise.all([people,readLedgerRows('study_fees','*','paid_at'),readLedgerRows('study_expenses','*','spent_at')]);
      const api=SSSFeeAutomation,options={...api.defaults,throughMonth:today.slice(0,7)};
      return api.summarizeFundBalance(api.buildEffectiveFees(fees,members,options),
        api.buildEffectiveExpenses(expenses,options),options.throughMonth).balance;
    },
    waiting:async()=>{
      const {data,error}=await shellRepo.desk(sb);
      if(error)throw error;
      return adminOrderSummary(data);
    },
    sync:async()=>{
      const [result,rows,positions,trades]=await Promise.all([shellRepo.money(sb),active,fetchTradePositions(),fetchAllTrades()]);
      if(result.error)throw result.error;
      return adminSyncSummary(result.data,rows.map(m=>buildMemberPortfolioValuation(m,positions,trades,{},0)),Date.now());
    },
    dateBadge:async()=>fetchNextScheduleDate(today)
  };
  const results=await Promise.allSettled(Object.values(reads).map(read=>read()));
  return Object.fromEntries(Object.keys(reads).map((key,i)=>[key,results[i]]));
}

function renderAdminOverview(doc,results){
  const el=id=>doc.getElementById(id);
  const badge=(id,text)=>{el(id).textContent=text;el(id).hidden=!text};
  const sources={sync:['토스 연동','members?reconcile=1'],waiting:['주문','members?desk=1&view=manage'],
    people:['참여자','admin'],balance:['회비','fees?manage=1'],dateBadge:['일정','schedule-calendar']};
  const queue=[];
  const errors=el('opsErrors');
  if(errors?.querySelector){
    const items=globalThis.SssRuntime?.diagnostics?.()||[];
    errors.hidden=!items.length;
    errors.querySelector('ol').replaceChildren(...items.reverse().map(item=>{
      const li=doc.createElement('li');
      li.textContent=new Date(item.at).toLocaleTimeString('ko-KR')+' · '+item.area+' · '+item.status;
      return li;
    }));
  }
  const failed=Object.keys(sources).filter(k=>results[k].status==='rejected');
  const {people,balance,waiting,sync,dateBadge}=results;
  for(const key of failed){
    el(key).textContent='조회 실패';
    queue.push([key,sources[key][0]+' 조회 실패']);
  }
  if(people.status==='fulfilled')el('people').textContent=people.value+'명';
  if(balance.status==='fulfilled')el('balance').textContent=balance.value.toLocaleString('ko-KR')+'원';
  if(sync.value?.issue)queue.push(['sync',sync.value.issue]);
  if(waiting.value?.count)queue.push(['waiting',waiting.value.label]);
  if(balance.value<0)queue.push(['balance','회비 잔액 부족']);
  if(dateBadge.value===null)queue.push(['dateBadge','예정된 일정 없음']);
  if(waiting.value)el('waiting').textContent=waiting.value.count+'건';
  if(sync.value)el('sync').textContent=sync.value.label;
  el('stamp').textContent=sync.value?.stamp||'토스 기준 시각 확인 불가';
  badge('orderBadge',waiting.value?.label||'');
  badge('syncBadge',sync.value?.issue?'확인 필요':'');
  if(dateBadge.status==='fulfilled')el('dateBadge').textContent=dateBadge.value?'다음 '+dateBadge.value.slice(5).replace('-','/'):'일정 없음';
  el('dateBadge').classList.toggle('alert',!dateBadge.value);
  el('network').textContent=!navigator.onLine?'오프라인':failed.length?'일부 조회 실패':'온라인';
  el('opsTime').textContent=new Date().toLocaleTimeString('ko-KR',{timeZone:'Asia/Seoul',hour:'2-digit',minute:'2-digit'})+' 조회';
  el('queueStatus').textContent=queue.length?queue.length+'개 항목을 확인하세요.':navigator.onLine?'현재 확인할 항목이 없습니다.':'연결 후 다시 조회하세요.';
  const buttons=queue.map(([key,message])=>{
    const button=doc.createElement('button');
    button.type='button';
    button.textContent=message;
    button.onclick=()=>{if(canShowAdminMenu())loadPage(sources[key][1])};
    return button;
  });
  el('queueRows').replaceChildren(...buttons);
}

function setupAdminOverview(doc){
  if(!canShowAdminMenu())return;
  const retry=doc.getElementById('retryOps');
  async function refresh(){
    if(retry.disabled||!canShowAdminMenu())return;
    retry.disabled=true;
    doc.getElementById('network').textContent='조회 중';
    doc.getElementById('queueStatus').textContent='운영 자료를 확인하고 있습니다.';
    doc.getElementById('queueStatus').classList.toggle('sss-busy',true);
    try{
      const results=await readAdminOverview(new Date(Date.now()+32400000).toISOString().slice(0,10));
      if(!canShowAdminMenu())return false;
      renderAdminOverview(doc,results);
      return Object.values(results).every(result=>result.status==='fulfilled');
    }catch{
      doc.getElementById('network').textContent='조회 실패';
      doc.getElementById('queueStatus').textContent='운영 현황을 다시 조회하세요.';
      return false;
    }finally{retry.disabled=false;doc.getElementById('queueStatus').classList.toggle('sss-busy',false)}
  }
  retry.onclick=refresh;
  return refresh();
}

const APP_PAGES = new Set([
  'index', 'presentations', 'picks', 'top-picks', 'trade', 'schedule-calendar',
  'fees', 'settle', 'members', 'more', 'mypage', 'admin', 'corporate-actions'
]);
const PAGE_LABELS = {
  index: '홈',
  presentations: '스터디',
  picks: '투자',
  'top-picks': '투자',
  trade: '거래 수동 보정',
  'schedule-calendar': '스터디',
  fees: '스터디 회비',
  settle: '결산 내역',
  members: '투자',
  more: '설정',
  mypage: '내 정보',
  admin: '참여자 관리',
  'corporate-actions': '무상증자 관리',
};
let currentPage = '';
const screenBuild=globalThis.document?.documentElement?.dataset?.build || 'dev';
let currentRoute = '';
let currentUserIsAdmin = false;
let searchTimer = null;
let searchRequestId = 0;
let sheetReturnFocus = null;

function normalizeRoute(input) {
  const raw = String(input || 'index').replace(/^#/, '');
  const queryIndex = raw.indexOf('?');
  let page = (queryIndex >= 0 ? raw.slice(0, queryIndex) : raw).toLowerCase();
  const params = new URLSearchParams(queryIndex >= 0 ? raw.slice(queryIndex + 1) : '');
  params.delete('v');
  params.delete('fundVersion');

  // 기존 발표 순서 주소는 통합된 발표 관리의 준비 화면으로 연결한다.
  if (page === 'schedule-order') {
    page = 'presentations';
    params.set('view', 'prepare');
  }
  if (!APP_PAGES.has(page)) {
    page = 'index';
    return { page, route: page, params: new URLSearchParams() };
  }

  if (page === 'presentations') {
    const requestedView = params.get('view');
    const view = ['prepare', 'history'].includes(requestedView)
      ? requestedView
      : (params.has('schedule') ? 'prepare' : 'history');
    const orderedParams = new URLSearchParams([['view', view]]);
    [...params.entries()]
      .filter(([key]) => key !== 'view')
      .sort(([a], [b]) => a.localeCompare(b))
      .forEach(([key, value]) => orderedParams.append(key, value));
    const query = orderedParams.toString();
    return { page, route: page + '?' + query, params: orderedParams };
  }

  const query = params.toString();
  return { page, route: page + (query ? '?' + query : ''), params };
}

function routeFrameSrc(route, freshToken) {
  const parsed = normalizeRoute(route);
  const params = new URLSearchParams(parsed.params);
  params.set('v', '20261221.8');
  if (['more','members','admin','mypage','index','picks','top-picks'].includes(parsed.page)) params.set('v',screenBuild);
  if (freshToken) params.set('v', freshToken);
  if (parsed.page === 'index') params.set('homeVersion','20261220.8');
  if (['members','picks','mypage','top-picks','trade','settle','schedule-calendar'].includes(parsed.page) || (parsed.page==='presentations' && parsed.params.get('mine')==='1')) params.set('fundVersion','20261213.3');
  if (['members','picks','top-picks'].includes(parsed.page)) params.set('fundVersion','20261217.1');
  if (parsed.page === 'schedule-calendar') params.set('fundVersion','20261220.1');
  if (parsed.page === 'members') params.set('fundVersion','20261220.8');
  const framePage = parsed.page === 'presentations' && parsed.params.get('view') === 'prepare'
    ? 'schedule-order'
    : parsed.page;
  return framePage + '.html?' + params.toString();
}

function updateActiveNavigation(page) {
  const adminActive = currentUserIsAdmin && ['admin','admin?view=history','trade','corporate-actions','more?section=admin','members?reconcile=1','schedule-calendar?action=new','fees?manage=1','settle?manage=1'].includes(currentRoute);
  const adminTab = document.getElementById('adminTab');
  adminTab.classList.toggle('active', adminActive);
  if (adminActive) adminTab.setAttribute('aria-current', page === 'more' ? 'page' : 'location');
  else adminTab.removeAttribute('aria-current');
  document.querySelectorAll('[data-page]').forEach(el => {
    const active = !(adminActive && el.closest(".mobile-bottom-nav")) && el.dataset.page === (page === 'presentations' ? 'schedule-calendar' : page === 'picks' || (page === 'top-picks' && el.tagName==='BUTTON') ? 'members' : page);
    el.classList.toggle('active', active);
    if (active) el.setAttribute('aria-current', 'page');
    else el.removeAttribute('aria-current');
  });
  const moreActive = !adminActive && !['index', 'presentations', 'schedule-calendar', 'picks', 'members', 'top-picks'].includes(page);
  const menuTab = document.querySelector('[data-more-nav]');
  menuTab.classList.toggle('active', moreActive);
  if (moreActive) menuTab.setAttribute('aria-current', page === 'more' ? 'page' : 'location');
  else menuTab.removeAttribute('aria-current');
  const pageLabel = currentRoute==='admin?view=history'?'운영 이력':currentRoute==='members?reconcile=1'?'토스증권 연동':canShowAdminMenu() ? '관리자' : PAGE_LABELS[page] || 'SSS';
  document.getElementById('mobilePageTitle').textContent = pageLabel;
  document.getElementById('page-frame').title = pageLabel + ' 화면';
  document.title = navigator.maxTouchPoints > 0 || new URLSearchParams(location.search).has('install') ? '수지주식스터디' : 'SSS · ' + pageLabel;
}

function loadPage(route, options = {}) {
  const navigationStart=globalThis.performance?.now();
  let parsed = normalizeRoute(route);
  if (parsed.page==='trade' && !currentUserIsAdmin) parsed=normalizeRoute('members?desk=1&side='+(parsed.params.get('type')==='sell'?'sell':'buy'));
  const adminMenu = parsed.page === 'more' && parsed.params.get('section') === 'admin';
  if (adminMenu) parsed = normalizeRoute('more?section=admin');
  if ((adminMenu || ['admin', 'corporate-actions'].includes(parsed.page)) && !currentUserIsAdmin) {
    toast('관리자만 접근할 수 있습니다.');
    parsed = normalizeRoute('index');
  }

  const frame = document.getElementById('page-frame');
  const nextFrameSrc = routeFrameSrc(parsed.route, refreshPending ? refreshToken : null);
  const nextFrameUrl = new URL(nextFrameSrc, location.href).href;
  if (!options.force && currentRoute === parsed.route && frame.contentWindow.location.href === nextFrameUrl) {
    closeAllSheets();
    return;
  }

  const previousRoute=currentRoute;
  if(parsed.page==='more'&&currentPage!=='more'&&typeof saveBeforeSettings==='function')
    saveBeforeSettings(frame.contentDocument);
  const menuNavigation = currentPage === 'more' || parsed.page === 'more';
  currentPage = parsed.page;
  currentRoute = parsed.route;
  updateActiveNavigation(parsed.page);
  closeAllSheets();

  const historyMode = options.historyMode || 'push';
  const state = { page: parsed.page, route: parsed.route };
  if (historyMode === 'replace') history.replaceState(state, '', '#' + parsed.route);
  else if (historyMode !== 'none') history.pushState(state, '', '#' + parsed.route);

  const bounds=frame.getBoundingClientRect?.();
  document.querySelector?.('iframe[data-outgoing]')?.removeAttribute('data-outgoing');
  const change=globalThis.SssRuntime?.swap(frame,previousRoute,parsed.route,nextFrameSrc,options.force||refreshPending);
  if(change){
    const next=refreshFrame=change.next;
    edited=0;
    if(change.saved){
      // swap already verified the URL. Restore appearance before the first paint.
      updateActiveNavigation(parsed.page);
      window.SssDisplay?.attach(next.contentDocument);
      next.focus({preventScroll:true});
      // Paint the restored document before starting network work.
      const restoredDoc=next.contentDocument;
      if(parsed.route==='index'&&typeof showPushOffer==='function')showPushOffer(restoredDoc);
      next.reusedRead=false;
      if(parsed.route==='index')globalThis.SssRuntime?.measureHoldings?.(next,navigationStart);
      requestAnimationFrame(()=>requestAnimationFrame(()=>{
        if(next===refreshFrame && next.contentDocument===restoredDoc && next.isConnected)
          void refreshVisibleTab(next,true);
      }));
    }else{
      // A cached outgoing tab is already inert. Keep it visible until the new frame paints.
      if(frame.isConnected && bounds){
        frame.style.left=bounds.left+'px';
        frame.style.top=bounds.top+'px';
        frame.setAttribute('data-outgoing','');
      }
      next.addEventListener('load',syncRouteFromFrame);
      next.addEventListener('load',onFrameReady);
      document.getElementById('pageWait').before(next);
    }
    return;
  }
  try{frame.contentWindow.sssResume=null}catch{}
  frame.removeAttribute?.('aria-busy');
  frame.epoch=globalThis.SssRuntime?.epoch;
  frame.validUntil=Date.now()+300000;
  frame.classList.add('switching');
  // The parent has already recorded the menu transition.
  if (menuNavigation) frame.contentWindow.location.replace(nextFrameUrl);
  else frame.src = nextFrameSrc;
}

// iframe 안의 상세 모달이 닫힐 때 현재 화면을 다시 로드하지 않고
// 주소만 목록 상태로 정리한다. 필터와 스크롤 위치가 그대로 유지된다.
function replaceRouteState(route) {
  const parsed = normalizeRoute(route);
  currentPage = parsed.page;
  currentRoute = parsed.route;
  updateActiveNavigation(parsed.page);
  history.replaceState({ page: parsed.page, route: parsed.route }, '', '#' + parsed.route);
}

function syncRouteFromFrame(event) {
  if(event&&event.target!==refreshFrame)return;
  const frame = document.getElementById('page-frame');
  if (!frame.contentDocument?.body || frame.contentDocument.URL === 'about:blank') return;
  document.querySelector('iframe[data-outgoing]')?.removeAttribute('data-outgoing');
  frame.classList.remove('switching');
  document.querySelector('.sidebar')?.classList.remove('nav-open');
  try {
    ensureSSSTheme(frame.contentDocument);
    attachSSSVisual(frame.contentDocument);
    window.SssDisplay?.attach(frame.contentDocument);
    const url = new URL(frame.contentWindow.location.href);
    const file = url.pathname.split('/').pop() || '';
    const page = file.replace(/\.html$/i, '');
    if (!APP_PAGES.has(page) && page !== 'schedule-order') return;
    url.searchParams.delete('v');
    url.searchParams.delete('homeVersion');
    url.searchParams.delete('fundVersion');
    const query = url.searchParams.toString();
    const actual = normalizeRoute(page + (query ? '?' + query : ''));
    if (actual.route === currentRoute) return;
    currentPage = actual.page;
    currentRoute = actual.route;
    updateActiveNavigation(actual.page);
    history.pushState({ page: actual.page, route: actual.route }, '', '#' + actual.route);
  } catch (error) {
    // about:blank 또는 아직 로드 중인 iframe은 동기화 대상이 아니다.
  }
}

document.getElementById('page-frame').addEventListener('load', syncRouteFromFrame);

// 뒤로가기/앞으로가기에서는 새 히스토리를 추가하지 않는다.
window.addEventListener('popstate', event => {
  const route = event.state?.route || location.hash.replace(/^#/, '') || 'index';
  loadPage(route, { historyMode: 'none', force: true });
});

// 로그아웃
async function doLogout() {
  noticeReady=false;
  try{await removeNoticeDevice()}catch{}
  syncNoticeBadge(0);
  sessionStorage.removeItem('sideProfileData');
  sessionStorage.removeItem('app_authenticated');
  await shellRepo.signOut(sb);
  location.reload();
}

// iframe에서 세션 만료 메시지 수신
window.addEventListener('message', (e) => {
  try {
    const frame = document.getElementById('page-frame');
    if (e.source === frame.contentWindow && e.data === 'session_expired') {
      window.checkAppSession?.();
    }
  } catch(err) {
    // 확장프로그램 등 외부 메시지 채널 오류 무시
  }
});

(function reloadAfterServiceWorkerUpgrade() {
  if (!('serviceWorker' in navigator)) return;
  const refreshKey = 'sss-sw-refresh-20261221.8-'+screenBuild;
  let refreshing = false;
  navigator.serviceWorker.addEventListener('controllerchange', function () {
    if (document.getElementById("pwaGuide")?.open || refreshing || sessionStorage.getItem(refreshKey) === 'done') return;
    refreshing = true;
    sessionStorage.setItem(refreshKey, 'done');
    location.reload();
  });
})();

function watchAppSession(owner){
  const banner=document.getElementById('sessionRetry');
  const retry=banner.querySelector('button');
  let pending=false,leaving=false;
  function reset(){
    if(leaving)return;
    leaving=true;
    document.body.hidden=true;
    try{
      sessionStorage.removeItem('sideProfileData');
      sessionStorage.removeItem('app_authenticated');
    }catch{ /* Storage may be unavailable in private browsing. */ }
    location.reload();
  }
  async function check(){
    if(pending||leaving||document.hidden)return;
    pending=retry.disabled=true;
    try{
      // Supabase renews expired sessions inside getSession.
      const {data,error}=await shellRepo.session(sb);
      if(error)throw error;
      if(data.session?.user?.id!==owner)return reset();
      banner.hidden=true;
    }catch{
      banner.hidden=false;
    }finally{
      pending=retry.disabled=false;
    }
  }
  retry.onclick=window.checkAppSession=check;
  window.addEventListener('online',check);
  window.addEventListener('pageshow',event=>{if(event.persisted)check()});
  document.addEventListener('visibilitychange',check);
  shellRepo.watch(sb, (event,session)=>{
    if(event==='SIGNED_OUT'||(session&&session.user.id!==owner))reset();
  });
}

// 초기 실행
async function initApp() {
  if (new URLSearchParams(location.search).get('install')==='1') {
    if(installedSSS())history.replaceState(null,'','app.html');
    else {openInstallGuide(true);return;}
  }
  let session;
  try{
    session=await requireAuth();
  }catch{
    const banner=document.getElementById('sessionRetry');
    banner.hidden=false;
    banner.querySelector('button').onclick=()=>location.reload();
    window.addEventListener('online',()=>location.reload(),{once:true});
    return;
  }
  if (!session) return;
  watchAppSession(session.user.id);
  globalThis.SssRuntime?.identify(session.user.id);
  currentUserIsAdmin = isAdminEmail(session.user.email);
  document.querySelectorAll('[data-admin-only]').forEach(el=>el.hidden=!currentUserIsAdmin);
  startNotices(session.user.id);
  const wide=matchMedia('(min-width:769px)');
  if(wide.matches)initSidebarAuth();
  else wide.addEventListener('change',()=>initSidebarAuth(),{once:true});

  // 인증 완료 표시 (iframe에서 세션 공유 확인용)
  sessionStorage.setItem('app_authenticated', '1');

  // Let the shell finish parsing and paint before navigating its initial blank frame.
  if (document.readyState === 'loading') {
    await new Promise(resolve=>document.addEventListener('DOMContentLoaded',resolve,{once:true}));
  }
  if (!document.hidden) await new Promise(resolve=>{
    const done=()=>{
      document.removeEventListener('visibilitychange',done);
      resolve();
    };
    document.addEventListener('visibilitychange',done,{once:true});
    requestAnimationFrame(()=>requestAnimationFrame(done));
  });
  if(currentRoute)return;
  const initialRoute = location.hash.replace(/^#/, '') || 'index';
  loadPage(initialRoute, { historyMode: 'replace', force: true });
}

function setSheetOpen(id, open) {
  const sheet = document.getElementById(id);
  if (!sheet) return;
  if (open) {
    sheetReturnFocus = document.activeElement;
    sheet.hidden = false;
    requestAnimationFrame(() => {if(!sheet.hidden)sheet.classList.add('open')});
    document.body.classList.add('sheet-open');
    setTimeout(() => sheet.querySelector('input, button:not(.app-sheet-backdrop)')?.focus(), 0);
  } else {
    if(id==='quickAddSheet'&&!sheet.hidden){
      document.querySelector('.layout').inert=false;
      sheetReturnFocus?.setAttribute('aria-expanded','false');
      sheetReturnFocus?.focus?.({preventScroll:true});
    }
    sheet.classList.remove('open');
    sheet.hidden = true;
    if (!document.querySelector('.app-sheet.open')) document.body.classList.remove('sheet-open');
  }
}

function closeAllSheets() {
  clearTimeout(searchTimer);
  searchRequestId++;
  ['globalSearch', 'quickAddSheet'].forEach(id => setSheetOpen(id, false));
}

function openGlobalSearch() {
  setSheetOpen('globalSearch', true);
  document.querySelector('[data-search-nav]')?.classList.add('active');
  const input = document.getElementById('globalSearchInput');
  if (!input.value.trim()) renderRecentSearches();
  else runGlobalSearch(input.value);
  setTimeout(() => input.focus(), 0);
}

function closeGlobalSearch() {
  clearTimeout(searchTimer);
  searchRequestId++;
  setSheetOpen('globalSearch', false);
  document.querySelector('[data-search-nav]')?.classList.remove('active');
  sheetReturnFocus?.focus?.();
}

function openQuickAdd(trigger) {
  setSheetOpen('quickAddSheet', true);
  sheetReturnFocus=trigger||document.activeElement;
  sheetReturnFocus?.setAttribute('aria-expanded','true');
  document.querySelector('.layout').inert=true;
  document.querySelector('#quickAddSheet section').scrollTop=0;
}
function closeQuickAdd() { setSheetOpen('quickAddSheet', false); }
function refreshProfileName(name){
  if(_currentMember)_currentMember.name=name;
  document.getElementById('sideName').textContent=name;
}
function canShowAdminMenu() {
  return currentUserIsAdmin && currentRoute === 'more?section=admin';
}
function runQuickRoute(route) {
  if(route==='schedule-calendar?action=new'&&!currentUserIsAdmin)return;
  if(edited&&!confirm('입력한 내용이 사라질 수 있습니다. 화면을 이동할까요?'))return;
  closeQuickAdd();
  loadPage(route,route===currentRoute?{force:true,historyMode:'replace'}:{});
}

function recentSearches() {
  try { return JSON.parse(localStorage.getItem('sss_recent_searches') || '[]'); }
  catch (error) { return []; }
}

function rememberSearch(item) {
  const next = [item, ...recentSearches().filter(saved => saved.route !== item.route)].slice(0, 5);
  localStorage.setItem('sss_recent_searches', JSON.stringify(next));
}

function bindSearchResultButtons() {
  decorateResults();
  document.querySelectorAll('#globalSearchResults [data-route]').forEach(button => {
    button.addEventListener('click', () => {
      const item = { route: button.dataset.route, label: button.dataset.label || button.textContent.trim() };
      rememberSearch(item);
      closeGlobalSearch();
      loadPage(item.route);
    });
  });
}

function renderRecentSearches() {
  const results = document.getElementById('globalSearchResults');
  const saved = recentSearches();
  if (!saved.length) {
    results.innerHTML = '<div class="search-empty"><strong>종목을 빠르게 찾아보세요.</strong><span>발표종목과 탑픽을 한 번에 검색할 수 있습니다.</span></div>';
    savedRows();bindSearchResultButtons();return;
  }
  results.innerHTML = '<div class="search-section-title">최근 본 종목</div>' + saved.map(item =>
    `<button type="button" class="search-result-row" data-route="${escapeHtml(item.route)}" data-label="${escapeHtml(item.label)}"><span class="search-result-icon" aria-hidden="true">↻</span><span><strong>${escapeHtml(item.label)}</strong><small>최근 검색</small></span><span aria-hidden="true">›</span></button>`
  ).join('');
  savedRows();bindSearchResultButtons();
}

function investmentStateLabel(pick) {
  if (pick.status === 'sold') return '완료';
  if (Number(pick.buy_quantity) > 0 || Number(pick.buy_price) > 0) return '보유 중';
  return '탑픽';
}

async function runGlobalSearch(rawQuery) {
  const requestId = ++searchRequestId;
  const results = document.getElementById('globalSearchResults');
  const query = rawQuery.trim();
  if (query.length < 2) { renderRecentSearches(); return; }
  const term = query.replace(/[%_,().]/g, ' ').trim();
  if (term.length < 2) { renderRecentSearches(); return; }
  document.getElementById('searchChips').textContent='';
  results.innerHTML = '<div class="sss-inline-wait" role="status" aria-label="검색 중"></div>';

  try {
    const [stocks, presResult, pickResult] = await Promise.all([
      searchStockPrices(term, 8, {strict:true}),
      shellRepo.presentations(sb, term),
      shellRepo.ideas(sb, term)
    ]);
    const presentations = presResult.data || [];
    const picks = pickResult.data || [];
    if (requestId !== searchRequestId) return;
    if (presResult.error || pickResult.error) throw presResult.error || pickResult.error;
    if (!presentations.length && !picks.length && !stocks.length) {
      results.innerHTML = '<div class="search-empty"><strong>검색 결과가 없습니다.</strong><span>종목명이나 코드를 다시 확인해 보세요.</span></div>';
      return;
    }

    let html = '';
    if (presentations.length) {
      html += '<div class="search-section-title">발표종목</div>' + presentations.map(item => {
        const name = formatPresentationTopicLabel(item);
        const meta = [item.members?.name, item.presented_at].filter(Boolean).join(' · ');
        const route = item.status === 'planned'
          ? 'presentations?view=prepare' + (item.schedule_id ? '&schedule=' + encodeURIComponent(item.schedule_id) : '')
          : 'presentations?view=history&id=' + encodeURIComponent(item.id);
        return `<button type="button" class="search-result-row" data-route="${route}" data-label="${escapeHtml(name)}"><span class="search-result-icon search-result-pres" aria-hidden="true">▤</span><span><strong>${escapeHtml(name)}</strong><small>${escapeHtml(meta || '발표종목')}</small></span><span class="search-result-state">${item.status === 'planned' ? '예정' : '발표 완료'}</span></button>`;
      }).join('');
    }
    if (picks.length) {
      html += '<div class="search-section-title">투자</div>' + picks.map(item =>
        `<button type="button" class="search-result-row" data-route="top-picks?id=${encodeURIComponent(item.pick_id)}" data-label="${escapeHtml(item.stock_name)}"><span class="search-result-icon search-result-pick" aria-hidden="true">◇</span><span><strong>${escapeHtml(item.stock_name)}</strong><small>${escapeHtml([item.member_name, item.stock_code].filter(Boolean).join(' · '))}</small></span><span class="search-result-state">탑픽</span></button>`
      ).join('');
    }
    if (stocks.length) {
      html += '<div class="search-section-title">전체 종목</div>' + stocks.slice(0, 5).map(item =>
        `<button type="button" class="search-result-row" data-route="top-picks?search=${encodeURIComponent(item.stock_name)}" data-label="${escapeHtml(item.stock_name)}"><span class="search-result-icon" aria-hidden="true">⌕</span><span><strong>${escapeHtml(item.stock_name)}</strong><small>${escapeHtml(item.stock_code + ' · ' + (item.market || ''))}</small></span><span class="search-result-price">${item.price ? Number(item.price).toLocaleString('ko-KR') + '원' : '—'}</span></button>`
      ).join('');
    }
    results.innerHTML = html;
    bindSearchResultButtons();
  } catch (error) {
    if (requestId !== searchRequestId) return;
    SssView.failure(results,'검색하지 못했습니다.',()=>runGlobalSearch(rawQuery));
  }
}

document.getElementById('globalSearchInput').addEventListener('input', event => {
  searchRequestId++;
  clearTimeout(searchTimer);
  const query=event.target.value;
  if(query.trim().length<2){renderRecentSearches();return}
  SssView.pending(document.getElementById('globalSearchResults'),'검색 중…');
  searchTimer = setTimeout(() => runGlobalSearch(query), 280);
});

document.addEventListener('keydown', event => {
  if (event.key === 'Escape') closeAllSheets();
  if(event.key!=='Tab')return;
  const sheet=document.getElementById('quickAddSheet');
  if(sheet.hidden)return;
  const buttons=sheet.querySelectorAll('section button:not([hidden]):not(:disabled)');
  const first=buttons[0],last=buttons[buttons.length-1];
  if(document.activeElement===(event.shiftKey?first:last)){
    event.preventDefault();
    (event.shiftKey?last:first).focus();
  }
});

let refreshFrame=document.getElementById('page-frame');
const refreshStatus=document.getElementById('refreshStatus');

const refreshURL=new URL(location.href);
const refreshToken=refreshURL.searchParams.get('_fresh');
let refreshPending=/^\d{13}$/.test(refreshToken)&&Math.abs(Date.now()-Number(refreshToken))<120000;
let refreshBusy=false,refreshTimer,edited=0;
if(refreshToken!==null){
  refreshURL.searchParams.delete('_fresh');
  history.replaceState(history.state,'',refreshURL.href);
}
// Only display controls may cross a reload. Never serialize a form or dispatch arbitrary actions.
const viewFilters=[
 '#fundSort','#fundPanel select[aria-label="참여자 선택"]',
 '#fundPanel select[aria-label="매매 구분"]','#filterCat','#filterQuery','#ideaMember',
 '#filterMember','#mobileInvestmentMember','#investmentSearch','#filterCategory','#filterFormat',
 '#filterCycle','#studyYear','#studyMonth','#presentationSearch'
];
const viewDetails=['#homeActivity','.trend-fold','#salesAnalysis','#monthlyPerformance','#ivTotals',
 '#recordTools','.studyDashboard','.member-price-actions details','.investment-ledger-details',
 '#tossRefreshBar details','.start-guide'];
const refreshViewKey='sss.refresh.view.v1';
function viewRoute(doc){
  const url=new URL(doc.URL);
  for(const key of ['v','homeVersion','fundVersion'])url.searchParams.delete(key);
  // Some sub-tabs update the shell hash without navigating the child frame.
  if(url.pathname.endsWith('/picks.html')){
    const selected=doc.querySelector('[data-investment-view][aria-selected=true]')?.dataset?.investmentView;
    if(selected)url.searchParams.set('view',selected);
  }
  url.searchParams.sort();
  return url.pathname+url.search;
}
function safeView(doc){
  if(!doc?.body||doc.sssOrderPending||doc.body.classList?.contains('modal-open'))return false;
  const url=new URL(doc.URL);
  return !/\/(trade|admin|corporate-actions)\.html$/.test(url.pathname)&&
    !['side','desk','action','manage','notice'].some(key=>url.searchParams.has(key))&&
    !Array.from(doc.querySelectorAll?.('dialog[open],.modal-overlay.active,[aria-modal=true]:not([hidden]):not([aria-hidden=true])')||[])
      .some(el=>el.getClientRects().length);
}
const viewAnchors=[...viewDetails,'#studyGraph','#fundSort','button[data-action="refresh"]'];
function visibleAnchor(doc){
  const height=doc.defaultView?.innerHeight;
  for(const selector of viewAnchors){
    const box=doc.querySelector(selector)?.getBoundingClientRect?.();
    if(box?.height&&box.top>=0&&box.top<height)return {selector,top:box.top};
  }
  return null;
}
function captureView(doc){
  if(!safeView(doc))return null;
  const find=selector=>doc.querySelector(selector);
  const filters={};
  for(const selector of viewFilters){
    const el=find(selector);
    if(el&&typeof el.value==='string')filters[selector]=el.value.slice(0,256);
  }
  return {route:viewRoute(doc),y:doc.scrollingElement?.scrollTop||0,anchor:visibleAnchor(doc),filters,
    details:viewDetails.filter(selector=>find(selector)?.open),
    expanded:['studyView','stockFind','showSaved','latestPeriod','stockOnly'].filter(id=>
      doc.getElementById(id)?.matches('[aria-expanded=true],[aria-pressed=true]')),
    member:doc.defaultView?.sssMemberView?.()};
}
function applyView(doc,state){
  if(!state||!safeView(doc)||state.route!==viewRoute(doc))return;
  const page=doc.defaultView;
  for(const id of ['showSaved','latestPeriod','stockOnly']){
    if(state.expanded.includes(id))doc.getElementById(id)?.setAttribute('aria-pressed','true');
  }
  for(const selector of viewFilters){
    const el=doc.querySelector(selector),value=state.filters[selector];
    if(!el||typeof value!=='string'||el.value===value)continue;
    if(el.options&&![...el.options].some(option=>option.value===value))continue;
    el.value=value;
    const change=new page.Event(el.tagName==='SELECT'?'change':'input');
    el.dispatchEvent(change);
  }
  if(state.expanded.includes('studyView')&&doc.getElementById('studyCalendar')?.hidden)page.toggleStudyCalendar?.();
  if(state.expanded.includes('stockFind'))page.toggleStockQuery?.(true);
  if(state.expanded.some(id=>['showSaved','latestPeriod','stockOnly'].includes(id)))page.applyFilter?.();
  if(state.member)page.sssRestoreMember?.(state.member);
  for(const selector of viewDetails){
    const el=doc.querySelector(selector);
    if(el&&typeof el.open==='boolean')el.open=state.details.includes(selector);
  }
  if(doc.scrollingElement){
    const root=doc.scrollingElement;
    root.scrollTop=state.y;
    const anchor=state.anchor;
    page.requestAnimationFrame(()=>{
      if(refreshFrame.contentDocument!==doc)return;
      root.scrollTop=state.y;
      if(state.y>0&&anchor&&viewAnchors.includes(anchor.selector)){
        const rect=doc.querySelector(anchor.selector)?.getBoundingClientRect();
        if(rect?.height)root.scrollTop+=rect.top-anchor.top;
      }
    });
  }
}
let beforeSettings;
function saveBeforeSettings(doc){
  try{beforeSettings=captureView(doc)}catch{beforeSettings=null}
}
function rememberRefreshView(token){
  try{
    sessionStorage.removeItem(refreshViewKey);
    if(typeof noticeUid==='undefined'||!noticeUid)return;
    const frames=[refreshFrame,...document.querySelectorAll('iframe[inert]')];
    const states=frames.map(f=>captureView(f.contentDocument)).filter(Boolean);
    if(beforeSettings&&refreshFrame.contentDocument.getElementById('settingsName')&&
       !states.some(s=>s.route===beforeSettings.route))states.push(beforeSettings);
    sessionStorage.setItem(refreshViewKey,JSON.stringify({owner:noticeUid,at:Date.now(),token,states}));
  }catch{} // Storage may be disabled.
}
let restoredViews;
function takeRefreshView(doc){
  try{
    if(!restoredViews){
      restoredViews=[];
      const saved=JSON.parse(sessionStorage.getItem(refreshViewKey));
      sessionStorage.removeItem(refreshViewKey);
      if(saved&&saved.owner===noticeUid && Date.now()-saved.at<120000 &&
         (refreshPending?saved.token===refreshToken:!saved.token&&performance.getEntriesByType('navigation')[0]?.type==='reload'))
        restoredViews=saved.states;
    }
    const index=restoredViews.findIndex(item=>item.route===viewRoute(doc));
    if(index>=0)return restoredViews.splice(index,1)[0];
  }catch{}
}
window.addEventListener('pagehide',e=>{
  if(!e.persisted&&!refreshBusy)rememberRefreshView(null);
});
function refreshBlocked(doc,manual=false){
  return refreshBusy || refreshPending || !doc || refreshFrame.contentDocument!==doc ||
    refreshFrame.classList?.contains('switching') || doc.sssOrderPending ||
    (!manual && (refreshFrame.refreshingDoc===doc || doc.sssLoading || doc.sssPriceLoading));
}
async function refreshVisibleTab(frame,automatic=false){
  const page=frame.contentWindow, doc=frame.contentDocument;
  const resume=page?.sssResume;
  if(!resume || frame!==refreshFrame || refreshBlocked(doc))return;
  const epoch=globalThis.SssRuntime?.epoch;
  const recent=frame.lastRead;
  if(automatic && recent?.doc===doc && recent.epoch===epoch &&
     performance.now()-recent.at<10000){
    frame.reusedRead=true;
    return;
  }
  frame.reusedRead=false;
  frame.lastRead=null;
  // A pending refresh must not make the frame ineligible for another swap.
  frame.refreshingDoc=doc;
  try{
    if(await resume()===false)throw Error('Refresh failed');
    if(automatic && page.sssRenderStats && frame===refreshFrame && frame.contentDocument===doc &&
       refreshURL.searchParams.has('tabTiming')){
      showRefresh('홈 부분 갱신 '+page.sssRenderStats+'개',4000);
    }
    if(frame.contentDocument===doc && epoch===globalThis.SssRuntime?.epoch)
      frame.lastRead={doc,epoch,at:performance.now()};
    doc.getElementById('tabRetry')?.remove();
    return true;
  }catch{
    if(frame.contentDocument!==doc)return;
    const warning=doc.getElementById('tabRetry')||doc.createElement('div');
    warning.id='tabRetry';
    warning.setAttribute('role','alert');
    warning.style.cssText='position:sticky;top:0;z-index:1000;background:#fff2cf;color:#633b00;padding:12px;text-align:center';
    warning.textContent='최근 조회 실패 · 이전 자료가 포함될 수 있습니다. ';
    const button=doc.createElement('button');
    button.textContent='다시 조회';
    button.onclick=()=>refreshVisibleTab(frame);
    warning.append(button);doc.body.prepend(warning);
    return false;
  }finally{
    if(frame.refreshingDoc===doc)frame.refreshingDoc=null;
  }
}
window.addEventListener('online',()=>{
  const doc=refreshFrame.contentDocument;
  if(edited||refreshBlocked(doc)||doc.querySelector('dialog[open],.modal-overlay.active,input:focus,textarea:focus'))return;
  globalThis.SssRuntime?.clear();
  refreshVisibleTab(refreshFrame);
});
function showRefresh(message,ms=0,loading=false){
  clearTimeout(refreshTimer);
  refreshStatus.classList.toggle('is-loading',loading);
  refreshStatus.textContent=message;refreshStatus.hidden=!message;
  if(ms)refreshTimer=setTimeout(()=>{refreshStatus.hidden=true},ms);
}
async function refreshScreenNow(){
  if(refreshBlocked(refreshFrame.contentDocument,true)||refreshFrame.pullRequest)return;
  if(!navigator.onLine){showRefresh('인터넷 연결을 확인하세요',3200);return}
  if(edited&&!confirm('작성 중인 내용이 사라질 수 있습니다. 새로고침할까요?')){showRefresh('');return}
  const revision=edited,page=refreshFrame.contentDocument,route=location.href;
  const target=new URL(route);target.searchParams.set('_fresh',Date.now());
  refreshBusy=true;showRefresh('화면을 새로고치는 중…',0,true);
  const trigger=page.querySelector('button[data-action="refresh"]');
  if(trigger)trigger.disabled=true;
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),8000);
  let navigating=false;
  try{
    const res=await fetch(target.href,{cache:'no-store',signal:controller.signal});
    if(!res.ok||!(await res.text()).includes('id="page-frame"'))throw Error('unavailable');
    if(route!==location.href||page!==refreshFrame.contentDocument){showRefresh('');return}
    if(page.sssOrderPending){showRefresh('주문 처리 중이라 새로고침을 취소했습니다',3000);return}
    if(edited!==revision){showRefresh('내용이 바뀌어 새로고침을 취소했습니다',3000);return}
    rememberRefreshView(target.searchParams.get('_fresh'));
    location.replace(target.href);
    navigating=true;
  }catch{showRefresh('새로고침 실패 · 연결 상태를 확인하세요',3500)}
  finally{clearTimeout(timer);if(!navigating){refreshBusy=false;if(trigger)trigger.disabled=false}}
}

// Pull refreshes the active view. Only the Settings command reloads the app shell.
async function pullCurrentView(doc){
  const frame=refreshFrame;
  if(refreshBlocked(doc,true))return;
  if(!navigator.onLine){showRefresh('인터넷 연결을 확인하세요',3200);return}
  if(refreshBlocked(doc)||frame.pullRequest||doc.querySelector('#deskReload:disabled,#tossRefreshButton:disabled')?.disabled){
    showRefresh('이미 조회 중입니다',1600);return;
  }
  if(!safeView(doc)){
    showRefresh('입력·관리 화면에서는 당겨서 갱신할 수 없습니다',2400);return;
  }
  if(edited){
    showRefresh('작성 중인 내용이나 열린 창을 먼저 확인해 주세요',2500);return;
  }
  const state=captureView(doc);
  const page=frame.contentWindow;
  showRefresh('현재 화면 갱신 중…',15000);
  globalThis.SssRuntime?.clearReads?.();
  if(!page.sssResume){
    if(!page.location){showRefresh('화면을 다시 열어 주세요',2000);return}
    const pending={state};
    frame.pullRequest=pending;
    pending.timer=setTimeout(()=>{
      if(frame.pullRequest!==pending)return;
      frame.pullRequest=null;
      if(frame===refreshFrame)showRefresh('화면을 확인하지 못했습니다. 다시 시도하세요.',3000);
    },15000);
    try{page.location.reload()}
    catch{clearTimeout(pending.timer);frame.pullRequest=null;showRefresh('새로고침 실패 · 다시 시도하세요',2500)}
    return;
  }
  const oldDetails=new Map(state.details.map(key=>[key,doc.querySelector(key)]));
  const ok=await refreshVisibleTab(frame);
  if(frame!==refreshFrame||doc!==frame.contentDocument)return;
  // Live controls keep their state. Only reopen details replaced by a new render.
  if(ok&&state&&safeView(doc)){
    for(const selector of state.details){
      const el=doc.querySelector(selector);
      if(el&&el!==oldDetails.get(selector))el.open=true;
    }
  }
  showRefresh('');
  if(ok&&page.toast)page.toast('새로고침 완료',1800);
  else showRefresh(ok?'새로고침 완료':'갱신 실패 · 다시 시도하세요',ok?1600:3000);
}
function attachPull(doc){
  let start=null,dragging=false,ready=false;
  const top=()=>doc.body.scrollTop<=0&&doc.documentElement.scrollTop<=0;
  function stop(){if(dragging&&!refreshBusy&&!refreshPending)showRefresh('');start=null;dragging=false;ready=false}
  doc.addEventListener('touchstart',e=>{
    stop();
    if(refreshBlocked(doc,true)||e.touches.length!==1||!top()||e.defaultPrevented)return;
    if(e.target.closest('input,textarea,select,button,a,[contenteditable],[role="slider"],dialog,[role="dialog"],canvas,video')||doc.querySelector('dialog[open],[aria-modal="true"]:not([hidden]):not([aria-hidden="true"])')?.getClientRects().length)return;
    for(let el=e.target;el&&el!==doc.body;el=el.parentElement)if(el.scrollTop>0||el.scrollHeight>el.clientHeight+1&&/auto|scroll/.test(doc.defaultView.getComputedStyle(el).overflowY))return;
    const t=e.touches[0];start={x:t.clientX,y:t.clientY};
  },{passive:true});
  doc.addEventListener('touchmove',e=>{
    if(!start)return;
    if(e.touches.length!==1||!top()||refreshBlocked(doc,true)||e.defaultPrevented)return stop();
    const t=e.touches[0],dy=t.clientY-start.y,dx=Math.abs(t.clientX-start.x);
    if(!dragging&&Math.max(Math.abs(dy),dx)<7)return;
    if(dy<=0||dx>dy*.8)return stop();
    if(e.cancelable)e.preventDefault();
    const armed=dy>=60;
    if(!dragging||ready!==armed)showRefresh(armed?'↻  놓으면 새로고침':'↓  더 당기면 새로고침');
    dragging=true;ready=armed;
  },{passive:false});
  doc.addEventListener('touchcancel',stop,{passive:true});
  doc.addEventListener('touchend',e=>{
    const run=ready&&top()&&!e.touches.length&&!refreshBlocked(doc,true);stop();if(run)void pullCurrentView(doc);
  },{passive:true});
}
refreshFrame.addEventListener('load',onFrameReady);
async function loadSettingsProfile(doc){
  const status=doc.getElementById('profileStatus');
  doc.getElementById('settingsRole').textContent=currentUserIsAdmin?'관리자':'회원';
  if(!doc.sssLoading)SssView.pending(status,'내 정보 조회 중…');
  try{
    const member=await getCurrentMember();
    if(frameChanged())return false;
    if(member?.name){
      doc.getElementById('settingsName').textContent=member.name;
      doc.getElementById('initials').textContent=Array.from(member.name.trim()).slice(0,2).join('');
    }
    status.replaceChildren();
  }catch{
    if(!frameChanged())SssView.failure(status,'내 정보를 불러오지 못했습니다.',()=>loadSettingsProfile(doc));
    return false;
  }
  function frameChanged(){return refreshFrame.contentDocument!==doc}
}
async function onFrameReady(event){
  if(event.target!==refreshFrame)return;
  const doc=refreshFrame.contentDocument;
  if(!doc?.body||doc.URL==='about:blank'||!doc.querySelector('.main,main,.layout'))return;
  const frame=refreshFrame,epoch=frame.epoch;
  edited=0;
  const trackEdit=e=>{
    if(e.isTrusted!==false&&!e.target?.matches?.(viewFilters.join(',')+
        ',#stockStage,#mobileFilterMember,#mobileFilterFormat,#mobileFilterCycle,#mobileFilterCategory,#presentationDesktopSearch'))edited++;
  };
  doc.addEventListener('input',trackEdit,true);
  doc.addEventListener('change',trackEdit,true);
  attachPull(doc);
  bindMobileGestures(doc);
  // The iframe load event can precede the page's asynchronous data fetch.
  let success=true;
  // Menu data is read by the shell, while other pages own their first read.
  const adminOverview=canShowAdminMenu() && doc.getElementById('retryOps');
  const settings=doc.getElementById('settingsName');
  if(doc.sssInitialLoad || adminOverview || settings){
    doc.sssLoading=true;
    frame.setAttribute('aria-busy','true');
    try{
      const reads=[doc.sssInitialLoad];
      if(adminOverview)reads.push(setupAdminOverview(doc));
      if(settings)reads.push(loadSettingsProfile(doc),updateDeviceLabel());
      success=!(await Promise.all(reads)).includes(false);
    }
    catch(error){success=false;console.error(error)}
    finally{
      doc.sssLoading=false;
      doc.documentElement.classList?.add('sss-page-ready');
      if(frame.contentDocument===doc)frame.removeAttribute('aria-busy');
    }
  }
  if(frame.contentDocument!==doc)return;
  if(success)frame.lastRead={doc,epoch,at:performance.now()};
  if(frame!==refreshFrame || frame.classList.contains('switching'))return;
  const pull=frame.pullRequest;
  if(pull){
    clearTimeout(pull.timer);
    frame.pullRequest=null;
    if(pull.state?.route===viewRoute(doc)){
      showRefresh('');
      if(success&&frame.contentWindow.toast)frame.contentWindow.toast('새로고침 완료',1800);
      else showRefresh(success?'새로고침 완료':'갱신 실패 · 다시 시도하세요',2200);
    }
    else showRefresh('');
  }
  const restore=pull?.state||takeRefreshView(doc);
  if(success&&restore)try{applyView(doc,restore)}catch(error){console.warn('화면 상태 복원 실패',error)}
  const refreshKey='sss.lastManualRefresh';
  if(refreshPending){
    refreshPending=false;
    if(success){
      showRefresh('');
      frame.contentWindow.toast?.('앱 새로고침 완료',1800);
      try{localStorage.setItem(refreshKey,String(Date.now()))}catch{}
    }else showRefresh('자료를 불러오지 못했습니다. 다시 시도하세요.',3500);
  }
  const info = doc.getElementById('refreshInfo');
  if (info) {
    const releaseDate=document.documentElement?.dataset?.releaseDate;
    info.textContent='v'+(releaseDate||screenBuild);
    if(releaseDate){
      const detail=doc.createElement('small');
      detail.textContent='빌드 '+screenBuild;
      info.append(detail);
    }
    navigator.serviceWorker?.getRegistration().then(reg=>{
      if(reg?.waiting)info.append(' · 업데이트 대기');
    }).catch(()=>{});
    const installed=doc.getElementById('installState');
    if(installed)installed.textContent=installedSSS()?'앱 사용 중':'브라우저';
    const last=doc.getElementById('lastRefresh');
    if(last){
      last.textContent='기록 없음';
      try{
        const stamp=Number(localStorage.getItem(refreshKey));
        if(stamp>0&&stamp<=Date.now()){
          const d=new Date(stamp);
          const hm=d.toLocaleTimeString('ko-KR',{hour:'2-digit',minute:'2-digit',hour12:false});
          last.textContent=(d.toDateString()===new Date().toDateString()?'오늘':(d.getMonth()+1)+'/'+d.getDate())+' '+hm;
        }
      }catch{}
    }
  }
}
if(refreshPending){
  showRefresh('화면을 새로고치는 중…',0,true);
  setTimeout(()=>{if(refreshPending){refreshPending=false;showRefresh('화면을 확인하지 못했습니다. 다시 시도하세요.',3500)}},15000);
}

const noticePanel=document.getElementById('noticePanel');
const noticeEl=id=>document.getElementById('notice'+id);
let noticeKey='',noticeReg,noticeSub,noticeUid,noticeSeq=0,noticeReady=false;
function syncNoticeBadge(count){
  try{
    const worker=navigator.serviceWorker?.controller;
    if(worker) worker.postMessage({type:'sss-unread',count});
    if(!worker || count===0){
      const task=count?navigator.setAppBadge?.(count):navigator.clearAppBadge?.();
      task?.catch(()=>{});
    }
  }catch{}
}
let openedNotice=new URL(location.href).searchParams.get('openedNotice');
const noticeKinds={pending:'승인 요청',approved:'주문 처리 중 · 체결 확인 전',rejected:'반려',filled:'체결 확인',closed:'신청 종료'};
let inboxData,noticeView='all',noticeState={},noticeSettingsOpen=false,noticeDeviceBusy=false;
const noticeStore=()=> 'sss-inbox-v1:'+noticeUid;
const choiceKey=()=> 'sss-push-choice:'+noticeUid;
const note=(text)=>noticeEl('Status').textContent=text;
function saveNoticeState(){
 try{localStorage.setItem(noticeStore(),JSON.stringify(noticeState));return true}
 catch{note('이 기기에 정리 상태를 저장하지 못했습니다.');return false}
}
function loadNoticeState(){
 try{noticeState=JSON.parse(localStorage.getItem(noticeStore())||'{}')||{}}catch{noticeState={}}
}
// Opening a list is not a read receipt.
function recordNoticeState(items){
 let changed=false;
 for(const x of items){
   const state=noticeState[x.id]||{};
   const firstRead=x.seen&&!state.read;
   if(!firstRead)continue;
   const created=Date.parse(x.created);
   state.read=inboxData?.items.some(old=>old.id===x.id&&!old.seen)?Date.now():created;
   noticeState[x.id]={...state,created};
   changed=true;
 }
 for(const [id,s] of Object.entries(noticeState))if(s.created<Date.now()-90*86400000){delete noticeState[id];changed=true}
 if(changed)saveNoticeState();
}
const channelLabels={
 study:['일정','전체 켜기·끄기 · 개별 선택은 유지됩니다.'],
 study_new:['일정 등록','등록 즉시'],
 study_change:['일정 변경','변경 즉시'],
 study_cancel:['일정 취소','취소 즉시'],
 study_group_week:['스터디 7일 전','오후 8시 · 회식과 기타 일정 제외'],
 study_day:['전날','오후 8시'],
 study_soon:['시작 2시간 전','시작 시간이 있는 일정'],
 speaker:['내 발표','배정 시, 7일 전과 3일 전 20시'],
 orders:['내 매매 신청','주문 처리 시작, 반려, 종료'],
 fills:['매매 체결','회원들의 매수·매도 체결 확인'],
 news:['관리자 공지','전체 회원에게 보내는 공지'],
 admin:['관리자 업무','주문·가입 승인 요청, 토스·현재가 지연']
};
function updateChannels(data){
 const box=noticeEl('Channels');
 box.hidden=!data.preferences;
 const schedule=noticeEl('Schedule');
 schedule.hidden=!data.scheduleOptions;
 if(box.hidden)return;
 for(const [key,[title,hint]] of Object.entries(channelLabels)){
   const sub=key.startsWith('study_');
   if(sub&&!data.scheduleOptions)continue;
   let input=box.querySelector('input[name="'+key+'"]');
   if(key==='admin'&&!data.noticeAdmin){input?.closest('label').remove();continue}
   if(!input){
     const row=document.createElement('label'),caption=document.createElement('span'),help=document.createElement('small');
     if(sub)row.className='scheduleOption';
     input=document.createElement('input');input.type='checkbox';input.name=key;
     input.setAttribute('aria-label',title);caption.textContent=title;help.textContent=hint;
     caption.append(help);row.append(caption,input);
     if(sub)schedule.append(row);else if(key==='study')schedule.before(row);else box.append(row);
     input.onchange=async()=>{
       const enabled=input.checked;input.dataset.saving='1';input.disabled=true;
       if(key==='study')for(const child of box.querySelectorAll('.scheduleOption input'))child.disabled=true;
       try{
         const saved=await noticeFetch({action:'preference',channel:key,enabled});
         if(saved?.preferences?.[key]!==enabled)throw Error();
         note(title+' 알림 '+(enabled?'켜짐':'꺼짐')+' · 저장 완료');
       }catch{input.checked=!enabled;note('설정 저장 실패 · 다시 시도하세요.')}
       finally{delete input.dataset.saving;updateChannels(inboxData)}
     };
   }
   if(!input.dataset.saving){
     input.checked=data.preferences[key]!==false;
     input.disabled=sub&&(data.preferences.study===false||!!box.querySelector('input[name="study"][data-saving]'));
   }
 }
}
function noticeQuery(){return (noticeEl('Search').value||'').trim()}
function matchingNotices(rows){
 const query=noticeQuery();
 return query?rows.filter(x=>!x.test&&!x.hidden&&NoticeCopy.matches(x,query)):rows;
}
function visibleNotices(rows){
 return NoticePolicy.filter(matchingNotices(rows),noticeView);
}
function noticeRank(x){return pinned(x)?0:x.unread?1:2}
function toggleNoticeSearch(open){
 const input=noticeEl('Search');
 input.hidden=!open;
 noticeEl('Find').setAttribute('aria-expanded',String(open));
 if(!open)input.value='';
}
noticeEl('Find').onclick=()=>{
 const input=noticeEl('Search');
 toggleNoticeSearch(input.hidden);
 refreshNoticeList();
 if(!input.hidden)input.focus();
};
noticeEl('Clear').onclick=()=>{
 noticeEl('Search').value='';
 refreshNoticeList();
 noticeEl('Search').focus();
};
noticeEl('Body').addEventListener('scroll',()=>{
 noticePanel.dataset.compact=noticeEl('Body').scrollTop>24?'yes':'no';
},{passive:true});
function refreshNoticeList(){
 resetSelection();
 noticeEl('More').open=false;
 noticeEl('Body').scrollTop=0;
 if(inboxData)updateNotices(inboxData);
}
noticeEl('Search').oninput=refreshNoticeList;
noticeEl('Got').onclick=()=>{
 noticeEl('Tip').hidden=true;
 try{localStorage.setItem(choiceKey()+':gestures','1')}catch{}
};
noticePanel.addEventListener('click',e=>{
 if(!noticeEl('More').contains(e.target))noticeEl('More').open=false;
});
noticePanel.addEventListener('close',()=>{
 toggleNoticeSearch(false);
 noticeEl('More').open=false;
});
function updateNotices(data){
 if(noticeEl('Load')?.querySelector('.view-error'))noticeEl('Load').replaceChildren();
 updateChannels(data);
 recordNoticeState(data.items);
 inboxData=data;
 const rows=NoticePolicy.group(data.items,noticeState);
 const unread=rows.filter(r=>r.unread);
 noticeEl('Count').textContent=unread.length?'안 읽음 '+unread.length:'';
 // Listing an event clears its device badge without changing its server read receipt.
 const fresh=unread.filter(r=>!noticeState[r.id]?.listed);
 if(fresh.length&&noticePanel.open&&!noticeSettingsOpen&&!document.hidden){
   const visible=visibleNotices(fresh);
   for(const x of visible)noticeState[x.id]={...noticeState[x.id],created:x.time,listed:true};
   if(visible.length)saveNoticeState();
 }
 const count=fresh.filter(r=>!noticeState[r.id]?.listed).length;
 if(noticeReady)syncNoticeBadge(count);
 document.querySelectorAll('.noticeBell').forEach(b=>{
   b.setAttribute('aria-label','알림'+(count?' · 새 알림 '+count+'건':''));
   const badge=b.querySelector('b');badge.hidden=!count;badge.textContent=count||'';
 });
 if(!noticePanel.open)return;
 const list=noticeEl('Items'),past=noticeView==='past';
 const searching=!!noticeQuery();
 const matches=matchingNotices(rows);
 const shown=NoticePolicy.filter(matches,noticeView).sort((a,b)=>noticeRank(a)-noticeRank(b));
 const unreadTotal=shown.filter(x=>x.unread&&!pinned(x)).length;
 noticeEl('Clear').hidden=!searching||!!shown.length;
 selectionBar(shown);
 const focus=document.activeElement?.dataset?.noticeFocus;
 list.replaceChildren();
 for(const b of noticeEl('Tabs').children){
   const kind=b.dataset.filter;
   b.setAttribute('aria-pressed',String(kind===noticeView));
   const bucket=NoticePolicy.filter(matches,kind);
   const total=searching?bucket.length:bucket.filter(x=>x.unread).length;
   b.dataset.label ||= b.textContent;
   b.textContent=b.dataset.label+(searching||total&&kind!=='all'?' '+total:'');
 }
 const filtered=searching||noticeView!=='all';
 noticeEl('Read').hidden=past||(filtered?(!data.actionsEnabled||!shown.some(x=>x.unread)):(!count&&Number(data.unread)<=rows.filter(x=>!x.seen).length));
 noticeEl('Read').textContent=filtered?'목록 읽음':'모두 읽음';
 noticeEl('More').hidden=!shown.some(x=>!x.live);
 noticeEl('Clean').textContent='이 기기에서 삭제 · '+shown.filter(x=>!x.live).length+'건';
 noticeEl('Total').textContent=(past?(searching?'지난 검색 ':'지난 알림 '):searching?'검색 ':'알림 ')+shown.length+'건';
 let learned=false;
 try{learned=localStorage.getItem(choiceKey()+':gestures')==='1'}catch{}
 noticeEl('Tip').hidden=learned||!shown.length||searching||past||noticeView!=='all';
 noticeEl('TipText').textContent='← 삭제'+(data.actionsEnabled?' · 읽음 →':'')+' · 길게 눌러 선택';
 noticeEl('Past').textContent=past?'최근 알림으로 돌아가기'+(searching?' '+NoticePolicy.filter(matches,'all').length+'건':''):
  (searching?'지난 알림 검색 결과 ':'지난 알림 보기  ')+NoticePolicy.filter(matches,'past').length+'건  ›';
 const extra=Math.max(0,Number(data.unread)-rows.filter(x=>!x.seen).length);
 noticeEl('Limit').textContent='최근 90일 · 최신 50건 기준'+(extra?' · 목록 밖 미확인 '+extra+'건':'');
 let day='';
 for(const x of shown){
   const section=pinned(x)?'상단 고정':x.unread?'안 읽은 알림 '+unreadTotal+'건':x.section;
   if(day!==section){
     day=section;
     const h=document.createElement('h3');h.className='noticeGroup';h.textContent=day;list.append(h);
   }
   list.append(noticeCard(x));
 }
 if(!shown.length){
   const empty=document.createElement('div');empty.className='noticeEmpty';
   empty.textContent=searching?'현재 분류에 검색 결과가 없습니다.':past?'지난 알림이 없습니다.':noticeView==='unread'?'모든 알림을 확인했습니다.':noticeView==='all'?'확인할 새 알림이 없습니다.':'해당 알림이 없습니다.';
   list.append(empty);
 }
 const tests=noticeEl('Tests');tests.replaceChildren();
 for(const x of rows.filter(x=>x.test&&!x.hidden&&!x.seen&&!x.archived))tests.append(noticeCard(x));
 if(focus)Array.from(noticePanel.querySelectorAll('[data-notice-focus]')).find(b=>b.dataset.noticeFocus===focus)?.focus({preventScroll:true});
}
let closeSwipedNotice=null;
noticePanel.addEventListener('pointerdown',e=>{
 if(!e.target.closest('.noticeSlide.revealed'))closeSwipedNotice?.();
},true);
noticePanel.addEventListener('close',()=>{closeSwipedNotice?.();NoticeCopy.clear()});
function swipeNotice(card,remove,x){
 const wrap=document.createElement('div'),action=document.createElement('button');
 wrap.className='noticeSlide';
 action.type='button';action.className='noticeSwipeDelete';action.textContent='삭제';
 action.disabled=true;action.tabIndex=-1;
 action.onclick=()=>remove.click();
 wrap.append(card,action);
 let start=null,opened=false,swiped=false;
 const reveal=76;
 function settle(open){
   opened=open;
   wrap.classList.remove('reading');
   action.disabled=!open;
   action.tabIndex=open?0:-1;
   wrap.classList.remove('dragging');
   wrap.classList.toggle('revealed',open);
   action.classList.remove('ready');
   action.textContent='삭제';
   wrap.style.setProperty('--shift',open?-reveal+'px':'0px');
   if(open)closeSwipedNotice=close;
   else if(closeSwipedNotice===close)closeSwipedNotice=null;
 }
 function close(){start=null;settle(false)}
 card.addEventListener('pointerdown',e=>{
   if(!e.isPrimary||e.button!==0||e.target.closest('.noticeRemove')||e.target.closest('.noticeMore')||(x&&selecting))return;
   swiped=false;
   start={id:e.pointerId,x:e.clientX,y:e.clientY,width:card.offsetWidth,offset:opened?reveal:0};
 });
 card.addEventListener('pointermove',e=>{
   if(!start||start.id!==e.pointerId)return;
   const dx=start.x-e.clientX,dy=Math.abs(start.y-e.clientY);
   if(!swiped){
     if(Math.max(Math.abs(dx),dy)<9)return;
     start.right=!opened&&dx<0;
     if(Math.abs(dx)<dy*1.35||(start.right&&(!x||x.test||!inboxData.actionsEnabled))){start=null;return}
     swiped=true;
     card.setPointerCapture(e.pointerId);
     wrap.classList.add('dragging');
   }
   if(start.right){
     start.distance=Math.min(114,Math.max(0,-dx));
     wrap.classList.add('reading');
     wrap.dataset.action=x.seen?'안 읽음':'읽음';
     wrap.style.setProperty('--shift',start.distance+'px');
     return;
   }
   const distance=Math.max(0,Math.min(start.width,start.offset+dx));
   start.distance=distance;
   wrap.style.setProperty('--shift',-distance+'px');
   const ready=distance>=start.width*.48;
   action.classList.toggle('ready',ready);
   const label=ready?'놓으면 삭제':'삭제';
   if(action.textContent!==label)action.textContent=label;
 });
 function finish(e){
   if(!start||start.id!==e.pointerId)return;
   const gesture=start;start=null;
   if(e.type!=='pointerup'){settle(opened);return}
   if(!swiped)return;
   if(gesture.right){settle(false);if(gesture.distance>=72)markItems([x.id],!x.seen);return}
   if(gesture.distance>=gesture.width*.48){settle(false);remove.click()}
   else settle(gesture.distance>=reveal/2);
 }
 for(const event of ['pointerup','pointercancel','lostpointercapture'])card.addEventListener(event,finish);
 card.addEventListener('click',e=>{
   if(!e.detail||e.target.closest('.noticeRemove'))return;
   if(swiped||opened){e.preventDefault();e.stopImmediatePropagation();if(!swiped)close();swiped=false}
 },true);
 return wrap;
}
let undoTimer,undoOwner;
const deletedNotices=new Map();
function clearNoticeUndo(){
 clearTimeout(undoTimer);
 deletedNotices.clear();
 noticeEl('Undo').hidden=true;
}
function rememberDismissal(rows,stamp){
 if(undoOwner!==noticeUid)clearNoticeUndo();
 undoOwner=noticeUid;
 for(const x of rows)deletedNotices.set(x.id,stamp);
 noticeEl('Undo').hidden=false;
 noticeEl('Deleted').textContent='알림 '+deletedNotices.size+'건을 삭제했습니다.';
 clearTimeout(undoTimer);
 undoTimer=setTimeout(clearNoticeUndo,7000);
}
noticeEl('Restore').onclick=()=>{
 if(undoOwner!==noticeUid||!inboxData){clearNoticeUndo();return}
 loadNoticeState();
 for(const [id,stamp] of deletedNotices){
   const state=noticeState[id];
   if(state?.removedAt===stamp){delete state.removed;delete state.removedAt}
 }
 if(!saveNoticeState()){loadNoticeState();return}
 clearNoticeUndo();updateNotices(inboxData);
};
function noticeCard(x){
 const card=document.createElement('article');
 card.className='noticeCard'+(x.unread?' fresh':'');
 const b=document.createElement('button');b.type='button';b.className='noticeOpen';b.dataset.noticeFocus=x.id;
 const content=NoticeCopy.render(x,card,b),title=content.title;
 b.onclick=async()=>{
   if(x.test){try{await noticeFetch({action:'read',id:x.id});note('테스트 알림을 확인했습니다.')}catch{note('확인 실패 · 다시 시도하세요.')}return}
   if(x.kind==='broadcast'){
     if(content.long){NoticeCopy.toggle(x.id);updateNotices(inboxData)}
     if(!x.seen)try{await noticeFetch({action:'read',id:x.id})}catch{note('읽음 처리 실패')}
     return;
   }
   noticePanel.close();
   if(!x.seen)noticeFetch({action:'read',id:x.id}).catch(()=>toast('읽음 처리 실패 · 연결 후 다시 확인하세요.'));
   loadPage(content.route,{force:true});
 };
 const remove=document.createElement('button');remove.className='noticeRemove';remove.textContent='×';remove.dataset.noticeFocus='remove-'+x.id;
 remove.setAttribute('aria-label',title+' 알림 삭제');
 remove.onclick=()=>dismissNotices([x],false);
 card.append(b,remove);
 noticeExtras(card,x,remove);
 NoticeCopy.mapLink(content.map,card);
 return swipeNotice(card,remove,x);
}
function dismissNotices(rows,confirmFirst=true){
 if(!rows.length||(confirmFirst&&!confirm('이 기기에서 알림 '+rows.length+'건을 삭제할까요? 거래와 일정 기록은 유지됩니다.')))return;
 loadNoticeState();
 const stamp=Date.now();
 for(const x of rows)noticeState[x.id]={...noticeState[x.id],removed:true,removedAt:stamp,created:x.time};
 if(!saveNoticeState()){loadNoticeState();return}
 rememberDismissal(rows,stamp);
 updateNotices(inboxData);
}
function showNoticeView(view){
 noticeView=view;refreshNoticeList();
}
noticeEl('Tabs').onclick=e=>{if(e.target.dataset.filter)showNoticeView(e.target.dataset.filter)};
noticeEl('Past').onclick=()=>showNoticeView(noticeView==='past'?'all':'past');
noticeEl('Clean').onclick=()=>{
 if(!inboxData)return;
 noticeEl('More').open=false;
 const rows=visibleNotices(NoticePolicy.group(inboxData.items,noticeState));
 dismissNotices(rows.filter(x=>!x.live));
 if(rows.some(x=>x.live))note('진행 중인 주문 알림은 목록 삭제에서 제외됩니다.');
};
// This schedule belongs to the browser installation, like the push permission.
async function quietTarget(){
 const store=await caches.open('sss-notice-preferences');
 return {store,key:new URL('quiet-hours',location.href).href};
}
let quietSaved=null,quietQueue=Promise.resolve();
const quietFields=['Mute','From','Until','Except'];
function lockQuietHours(locked){
 for(const name of quietFields)noticeEl(name).disabled=locked;
}
function renderQuietHours(){
 const pref=quietSaved;
 noticeEl('Mute').checked=pref.enabled;
 noticeEl('Hours').hidden=!pref.enabled;
 noticeEl('From').value=pref.from;
 noticeEl('Until').value=pref.until;
 noticeEl('Except').checked=pref.except;
 noticeEl('Applied').textContent=pref.enabled?'적용 중 · '+pref.from+' ~ '+pref.until+' (기기 시간)':'방해금지 꺼짐';
}
function loadQuietHours(){
 lockQuietHours(true);
 noticeEl('Applied').textContent='설정 확인 중…';
 quietQueue=quietQueue.then(async()=>{
   try{
     const {store,key}=await quietTarget();
     const response=await store.match(key);
     const pref=response?await response.json():{};
     quietSaved={enabled:pref.enabled===true,from:pref.from||'22:00',until:pref.until||'08:00',except:pref.except!==false};
     renderQuietHours();
     lockQuietHours(false);
   }catch{
     quietSaved=null;
     noticeEl('Applied').textContent='기기 저장소를 사용할 수 없습니다. 설정을 다시 열어 주세요.';
   }
 });
 return quietQueue;
}
function saveQuietHours(){
 if(!quietSaved)return;
 const next={enabled:noticeEl('Mute').checked,from:noticeEl('From').value,
  until:noticeEl('Until').value,except:noticeEl('Except').checked};
 if(!next.from||!next.until||next.from===next.until){
   renderQuietHours();
   note('시작과 종료를 서로 다른 시간으로 선택해 주세요. 기존 설정을 유지합니다.');
   return;
 }
 lockQuietHours(true);
 note('방해금지 설정 저장 중…');
 quietQueue=quietQueue.then(async()=>{
   try{
     const {store,key}=await quietTarget();
     await store.put(key,new Response(JSON.stringify(next)));
     quietSaved=next;
     note('방해금지 설정 · 이 기기에 저장 완료');
   }catch{
     note('저장 실패 · 기존 방해금지 설정으로 복원했습니다.');
   }finally{
     renderQuietHours();
     lockQuietHours(false);
   }
 });
 return quietQueue;
}
for(const name of quietFields)noticeEl(name).onchange=saveQuietHours;
function showNoticeSettings(show){
 if(show){void loadQuietHours();void readTestPush()}
 else if(noticeSettingsOpen)note('');
 resetSelection();noticeSettingsOpen=show;
 if(!show&&inboxData){
   loadNoticeState();
   updateNotices(inboxData);
 }
 noticeEl('Find').hidden=show;
 noticeEl('Home').hidden=show;noticeEl('Prefs').hidden=show;noticeEl('Settings').hidden=!show;
 noticeEl('Body').scrollTop=0;
 noticeEl('Enable').hidden=show||noticeEl('Toggle').disabled||!!noticeSub||localStorage.getItem(choiceKey())==='off';
 if(show)noticeEl('Back').focus();else noticeEl('Prefs').focus();
}
noticeEl('Prefs').onclick=()=>showNoticeSettings(true);
noticeEl('Back').onclick=()=>showNoticeSettings(false);
noticeEl('Enable').onclick=()=>{showNoticeSettings(true);noticeEl('Toggle').click()};

let noticeRequests=0,noticeRetry=0,noticeFailures=0,noticeQueue=Promise.resolve();
function noticeFetch(p={}){
 noticeRequests++;
 const task=noticeQueue.then(()=>requestInbox(p));
 noticeQueue=task.catch(()=>{});
 return task.finally(()=>noticeRequests--);
}
async function requestInbox(p){
 const seq=++noticeSeq;
 let {data,error}=await shellRepo.inbox(sb, p);
 if(error?.code==='PGRST202' && p.action!=='test') ({data,error}=await shellRepo.notices(sb, p));
 if(error||!data)throw Error('알림 조회 실패');
 if(seq!==noticeSeq)return;
 const firstKey=!noticeKey&&data.key;
 noticeKey=data.key;
 if(firstKey&&noticeReady&&!noticeDeviceBusy)void inspectPush(true).catch(()=>{});
 if(openedNotice && noticeReady){
   const match=data.items.find(x=>x.kind+'.'+x.request_id===openedNotice);
   if(match&&!match.seen){
     if(p.action==='read'&&p.id===match.id)throw Error('알림 읽음 처리 실패');
     return requestInbox({action:'read',id:match.id});
   }
   openedNotice=null;
   const clean=new URL(location.href);clean.searchParams.delete('openedNotice');
   history.replaceState(history.state,'',clean);
 }
 if(noticeReady){
   loadNoticeState();
   updateNotices(data);
   if(p.action==='read')try{localStorage.setItem('sss-inbox-sync:'+noticeUid,String(Date.now()))}catch{}
 }
 return data;
}
function noticePoll(){
 if(!noticeReady||document.hidden||noticeRequests||navigator.onLine===false)return;
 clearTimeout(noticeRetry);
 noticeFetch().then(()=>{if(noticeFailures&&noticePanel.open&&noticeEl('Status').textContent.startsWith('알림 조회 실패'))note('');noticeFailures=0}).catch(()=>{
   if(++noticeFailures<=3)noticeRetry=setTimeout(noticePoll,2500*2**(noticeFailures-1));
   if(noticePanel.open)noticeEl('Status').textContent='알림 조회 실패 · 연결 후 다시 확인합니다.';
 });
}
function pushNeedsInstall(){
 return (/iPhone|iPad|iPod/.test(navigator.userAgent)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1))&&!installedSSS();
}
function pushAllowed(){
 return !pushNeedsInstall()&&'Notification' in window&&'PushManager' in window&&'serviceWorker' in navigator;
}
let pushVerified=false,pushPaused=false;
const offerKey=()=>choiceKey()+':hideOffer';
function bindOfferSetting(doc){
 const button=doc?.getElementById('offerSetting');
 if(!button||!noticeUid)return;
 const key=offerKey();
 try{
   button.setAttribute('aria-checked',String(localStorage.getItem(key)!=='1'));
   button.disabled=false;
 }catch{button.disabled=true;return}
 button.onclick=()=>{
   if(key!==offerKey())return;
   const enable=button.getAttribute('aria-checked')!=='true';
   try{
     if(enable){
       localStorage.removeItem(choiceKey()+':later');
       localStorage.removeItem(key);
       pushPaused=false;
     }else localStorage.setItem(key,'1');
     button.setAttribute('aria-checked',String(enable));
   }catch{toast('안내 표시 설정을 저장하지 못했습니다.')}
 };
}
function showPushOffer(doc=refreshFrame.contentDocument){
 const anchor=doc?.getElementById('homeError');
 if(!anchor)return;
 let box=doc.getElementById('sssPushOffer');
 if(box)box.hidden=true;
 if(!noticeReady||!noticeKey||pushPaused||noticeDeviceBusy)return;
 const install=pushNeedsInstall();
 if(!install&&!pushAllowed())return;
 const permission=install?'install':Notification.permission;
 if(permission==='granted'&&pushVerified)return;
 try{
   if(localStorage.getItem(offerKey())==='1'||localStorage.getItem(choiceKey())==='off'||Number(localStorage.getItem(choiceKey()+':later'))>Date.now())return;
 }catch{return}
 if(!box){
   box=doc.createElement('aside');
   box.id='sssPushOffer';
   box.setAttribute('aria-label','기기 알림 설정');
   box.innerHTML='<div><strong>체결·일정 알림</strong><p></p></div><div class="offer-buttons"><button type="button" class="btn btn-primary"></button><button type="button" class="btn">7일 후 다시</button></div>';
   anchor.before(box);
 }
 const [accept,later]=box.querySelectorAll('button');
 const blocked=permission==='denied',retry=permission==='granted';
 box.querySelector('p').textContent=install?'홈 화면에 앱을 추가한 뒤 알림을 켜세요.':
   blocked?'브라우저나 기기 설정에서 알림을 허용하세요.':
   retry?'이 기기의 알림 연결을 확인해 주세요.':'바로 받아보세요';
 accept.textContent=install?'설치 방법':blocked||retry?'알림 설정':'알림 허용';
 accept.disabled=false;
 accept.onclick=async()=>{
   if(install)return openInstallGuide();
   if(blocked||retry||Notification.permission!=='default'||noticeEl('Toggle').disabled)return openNotices(true);
   accept.disabled=true;
   await noticeEl('Toggle').onclick();
   showPushOffer(doc);
 };
 later.onclick=()=>{
   pushPaused=true;box.hidden=true;
   try{localStorage.setItem(choiceKey()+':later',String(Date.now()+7*86400000))}catch{}
 };
 box.hidden=false;
}
async function connectPush(){
 const bytes=Uint8Array.from(atob(noticeKey.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
 const sub=await noticeReg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:bytes});
 try{
   if(!noticeReady)throw Error();
   await noticeFetch({action:'subscribe',subscription:sub.toJSON(),key:noticeKey});
   if(!noticeReady)throw Error();
   localStorage.setItem('sss-notice-owner',noticeUid);
   localStorage.setItem(choiceKey(),'on');
   noticeSub=sub;
 }catch(error){
   await sub.unsubscribe().catch(()=>{});noticeSub=null;throw error;
 }
}
let deviceCheck=null;
function inspectPush(auto=false){
 if(deviceCheck)return deviceCheck;
 deviceCheck=checkPush(auto).finally(()=>{deviceCheck=null;showPushOffer()});
 return deviceCheck;
}
async function checkPush(auto){
 const toggle=noticeEl('Toggle'),enable=noticeEl('Enable'),diagnosis=noticeEl('Diagnosis');
 toggle.disabled=true;enable.hidden=true;noticeEl('Privacy').hidden=true;
 diagnosis.textContent='앱 내 알림 켜짐 · 기기 연결 확인 중';
 noticeEl('Help').textContent='아래에서 받을 일정 알림을 선택하세요. 내 발표 알림은 별도입니다. 7일 전 두 알림을 모두 켜면 발표자는 발표 안내 한 건만 받습니다.';
 if(!pushAllowed()){
   diagnosis.textContent=pushNeedsInstall()?'앱 내 알림 켜짐 · 홈 화면에 추가한 앱에서 푸시를 켜세요.':'앱 내 알림 켜짐 · 이 환경은 푸시를 지원하지 않습니다.';return;
 }
 if(!noticeKey){diagnosis.textContent='앱 내 알림 켜짐 · 푸시 서버 준비 중';return}
 if(Notification.permission==='denied'){diagnosis.textContent='앱 내 알림 켜짐 · 푸시 차단됨. 기기 설정에서 알림 권한을 허용하세요.';return}
 try{
   noticeReg=await navigator.serviceWorker.getRegistration();
   if(!noticeReg?.active)noticeReg=await Promise.race([navigator.serviceWorker.ready,new Promise(resolve=>setTimeout(()=>resolve(null),5000))]);
   if(!noticeReg?.active)throw Error();
   noticeSub=await noticeReg.pushManager.getSubscription();
   const owner=localStorage.getItem('sss-notice-owner'),choice=localStorage.getItem(choiceKey());
   if(auto&&NoticePolicy.automatic(Notification.permission,choice,owner,noticeUid)&&noticeReady){
     const uid=noticeUid;
     try{
       if(!noticeSub)await connectPush();
       else{
         // Re-register only a missing endpoint. Upserting a healthy one resets its privacy preference.
         const sub=noticeSub;
         const {data,error}=await shellRepo.deviceDetail(sb, sub);
         if(!noticeReady||uid!==noticeUid||sub!==noticeSub||localStorage.getItem(choiceKey())==='off')return;
         if(error?.message==='Device not registered'&&owner===uid){
           await noticeFetch({action:'subscribe',subscription:sub.toJSON(),key:noticeKey});
         }else if(error||typeof data!=='boolean')throw Error();
         localStorage.setItem('sss-notice-owner',uid);
       }
     }catch{
       pushVerified=false;
       diagnosis.textContent='자동 연결 실패 · 알림 설정에서 다시 연결하세요.';
       toggle.textContent='다시 연결';
       toggle.disabled=false;enable.hidden=noticeSettingsOpen;return;
     }
   }
   const on=!!noticeSub&&localStorage.getItem(choiceKey())!=='off'&&localStorage.getItem('sss-notice-owner')===noticeUid&&Notification.permission==='granted';
   pushVerified=on;
   toggle.textContent=on?'이 기기 알림 끄기':'이 기기 알림 켜기';
   toggle.disabled=false;
   enable.hidden=noticeSettingsOpen||on||choice==='off';
   diagnosis.textContent='앱 내 알림 켜짐 · '+(on?'기기 푸시 연결됨':Notification.permission==='default'?'푸시 권한 허용 필요':'기기 푸시 꺼짐');
   if(on&&noticePanel.open)await detailPreference();
 }catch{diagnosis.textContent='앱 내 알림 켜짐 · 기기 연결 확인 실패. 다시 열어 주세요.'}
}
let noticeLoadId=0;
async function openNotices(settings=false){
 const id=++noticeLoadId,load=noticeEl('Load');
 noticeEl('Toggle').disabled=true;noticeEl('Enable').hidden=true;
 if(!noticePanel.open)noticePanel.showModal();
 showNoticeSettings(settings===true);showNoticeView('all');
 note('');
 SssView.pending(load,'알림 확인 중…');
 try{
   await noticeFetch();
   if(id!==noticeLoadId)return;
   load.replaceChildren();
   await inspectPush(true);
 }catch{
   if(id!==noticeLoadId)return;
   SssView.failure(load,'알림 조회 실패 · 연결을 확인하세요.',()=>openNotices(noticeSettingsOpen));
   noticeEl('Diagnosis').textContent='서버 연결 확인 필요';
 }
}

async function detailPreference(enabled=null){
 const box=noticeEl('Detail'),sub=noticeSub;
 if(!sub||localStorage.getItem('sss-notice-owner')!==noticeUid)return;
 box.disabled=true;noticeEl('Toggle').disabled=true;
 try{
   const {data,error}=await shellRepo.updateDevice(sb, sub, enabled);
   if(error||typeof data!=='boolean')throw Error();
   if(sub!==noticeSub)return;
   box.checked=data;noticeEl('Privacy').hidden=false;noticeEl('Diagnosis').textContent='앱 내 알림 켜짐 · 푸시 구독 확인 완료';
   if(enabled!==null)noticeEl('Status').textContent=data?'상세 알림을 켰습니다.':'기본 문구로 알립니다.';
 }catch{
   noticeEl('Diagnosis').textContent='푸시 서버 등록 확인 실패 · 네트워크와 구독을 확인하세요.';
   if(enabled!==null)box.checked=!enabled;
   noticeEl('Status').textContent='상세 알림 설정을 확인하지 못했습니다. 알림함을 다시 열어 확인하세요.';
 }finally{box.disabled=false;noticeEl('Toggle').disabled=false}
}
noticeEl('Detail').onchange=event=>detailPreference(event.target.checked);
async function removeNoticeDevice(){
 noticeEl('Privacy').hidden=true;
 if(!('serviceWorker' in navigator))return;
 const reg=await navigator.serviceWorker.getRegistration();
 const sub=await reg?.pushManager?.getSubscription();
 if(sub){
   try{await noticeFetch({action:'remove',endpoint:sub.endpoint})}finally{await sub.unsubscribe()}
 }
 localStorage.removeItem('sss-notice-owner');noticeSub=null;
}
noticeEl('Toggle').onclick=async()=>{
 if(noticeDeviceBusy)return;
 noticeDeviceBusy=true;
 const toggle=noticeEl('Toggle');toggle.disabled=true;
 try{
   if(pushVerified&&noticeSub&&localStorage.getItem('sss-notice-owner')===noticeUid&&Notification.permission==='granted'){
     localStorage.setItem(choiceKey(),'off');
     await removeNoticeDevice();note('이 기기 알림을 껐습니다.');
   }else{
     if(Notification.permission!=='granted'&&await Notification.requestPermission()!=='granted'){note('기기 알림 권한이 필요합니다.');return}
     if(noticeSub&&localStorage.getItem('sss-notice-owner')===noticeUid){
       localStorage.setItem(choiceKey(),'on');
       await inspectPush(true);
       if(!pushVerified)throw Error();
     }else{
       if(noticeSub){await noticeSub.unsubscribe();noticeSub=null}
       await connectPush();
     }
     note('이 기기에서 일정·매매 알림을 받습니다.');
   }
 }catch{note('알림 설정을 저장하지 못했습니다. 권한과 연결을 확인하세요.')}
 finally{noticeDeviceBusy=false;await inspectPush(true);updateDeviceLabel()}
};

let lastTestPush=0;
function displayTestPush(at){
 if(Number.isSafeInteger(at)&&at>lastTestPush&&at<=Date.now())lastTestPush=at;
 const receipt=noticeEl('Receipt');
 if(!receipt)return;
 receipt.textContent=lastTestPush?'이 기기에서 마지막 테스트 푸시 수신 · '+new Date(lastTestPush).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'})+' (한국 시간)':'이 기기의 테스트 푸시 수신 기록이 없습니다.';
}
async function readTestPush(){
 try{
   const cache=await caches.open('sss-notice-preferences');
   const key=new URL('last-test-push',location.href).href;
   const entry=await cache.match(key);
   displayTestPush(Number(await entry?.text()));
 }catch{displayTestPush(0)}
}
noticeEl('Test').onclick=async()=>{
 const button=noticeEl('Test');button.disabled=true;
 try{
   const result=await noticeFetch({action:'test'});
   noticeEl('Status').textContent=({queued:'발송 요청 완료 · 기기 수신 시각과 실제 알림 표시를 확인하세요.',inbox:'알림함에만 도착했습니다. 기기 알림을 켜 주세요.',empty:'테스트할 예정 일정이 없습니다.',wait:'1분 후 다시 시도하세요.'})[result?.test]||'알림함을 확인하세요.';
 }catch{noticeEl('Status').textContent='테스트를 요청하지 못했습니다.'}
 finally{button.disabled=false}
};
noticeEl('Read').onclick=async()=>{
 if(!inboxData)return;
 if(noticeQuery()||noticeView!=='all'){
   const ids=visibleNotices(NoticePolicy.group(inboxData.items,noticeState)).filter(x=>x.unread).map(x=>x.id);
   if(ids.length&&inboxData.actionsEnabled)await markItems(ids,true);
   return;
 }
 if(inboxData.unread>inboxData.items.filter(x=>!x.seen).length&&!confirm('목록에 보이지 않는 알림까지 모두 읽음 처리할까요?'))return;
 try{await noticeFetch({action:'read',id:'all'});note('모든 알림을 읽음 처리했습니다.')}catch{note('읽음 처리 실패 · 다시 시도하세요.')}
};
async function updateDeviceLabel(){
 bindOfferSetting(refreshFrame.contentDocument);
 const label=refreshFrame.contentDocument?.getElementById('deviceLabel');
 if(!label)return;
 try{
   if(!('Notification' in window && 'PushManager' in window && 'serviceWorker' in navigator)){
     label.dataset.state='unsupported';label.textContent='앱 내 알림만';return;
   }
   const reg=await navigator.serviceWorker.getRegistration();
   const sub=await reg?.pushManager?.getSubscription();
   const enabled=Notification.permission==='granted'&&sub&&localStorage.getItem(choiceKey())!=='off'&&localStorage.getItem('sss-notice-owner')===noticeUid;
   label.dataset.state=enabled?'on':Notification.permission==='denied'?'blocked':'off';
   label.textContent=enabled?'켜짐':Notification.permission==='denied'?'권한 차단':'꺼짐';
 }catch{label.textContent='상태 확인 필요'}
}
function startNotices(uid){
 StudyTools.init(uid);
 noticeUid=uid;noticeReady=true;loadNoticeState();
 async function bootPush(){
   try{
     if(localStorage.getItem('sss-notice-owner')&&localStorage.getItem('sss-notice-owner')!==uid)await removeNoticeDevice();
     const showNews=openedNotice?.startsWith('broadcast.');
     await noticeFetch();
     if(showNews){await openNotices();showNoticeView('news')}
     if(deviceCheck)await deviceCheck;
     updateDeviceLabel();
   }catch{noticePoll()}
 }
 bootPush();setInterval(noticePoll,60000);
 window.addEventListener('storage',e=>{
   if(e.key===noticeStore()&&inboxData){loadNoticeState();updateNotices(inboxData)}
   if(e.key==='sss-inbox-sync:'+uid)noticePoll();
   if(e.key===offerKey()){
     if(e.newValue===null)pushPaused=false;
     bindOfferSetting(refreshFrame.contentDocument);
     showPushOffer();
   }
 });
 window.addEventListener('pageshow',noticePoll);
 window.addEventListener('online',()=>{noticeFailures=0;noticePoll();if(!noticeDeviceBusy&&noticeReady&&pushAllowed()&&Notification.permission==='granted')inspectPush(true);updateDeviceLabel()});
 document.addEventListener('load',event=>{
   if(event.target?.tagName==='IFRAME'&&event.target===refreshFrame&&!deviceCheck)showPushOffer();
 },true);
 document.addEventListener('visibilitychange',()=>{
   if(document.hidden||!noticeReady||noticeDeviceBusy)return;
   if(noticeSettingsOpen)void readTestPush();
   if(pushAllowed()&&Notification.permission==='granted'&&!pushVerified)inspectPush(true);
   else showPushOffer();
   updateDeviceLabel();
 });
 navigator.serviceWorker?.addEventListener('controllerchange',noticePoll);
 document.addEventListener('visibilitychange',noticePoll);
 navigator.serviceWorker?.addEventListener('message',e=>{if(e.data==='sss-notices')noticePoll();else if(e.data?.type==='sss-test-push')displayTestPush(e.data.at)});
 window.addEventListener('message',e=>{if(e.origin===location.origin&&e.source===refreshFrame.contentWindow&&e.data==='sss-notices')noticePoll()});
}

// Render untrusted titles and notice bodies as text only.
const NoticeCopy=(()=>{
 const personal=['study_assigned','study_week','study_three'];
 const expanded=new Set();
 const category=k=>({stock:'기업 분석',industry:'산업 분석',other:'기타 일정',dinner:'회식'})[k]||'일정';
 function date(value){
  const m=String(value).match(/^(\d{4})[.-](\d\d)[.-](\d\d)/);
  if(!m)return value;
  return m[1]+'년 '+Number(m[2])+'월 '+Number(m[3])+'일('+ '일월화수목금토'[new Date(Date.UTC(+m[1],+m[2]-1,+m[3])).getUTCDay()]+')';
 }
 function time(value){
  const m=String(value).match(/^(\d\d):(\d\d)/);
  if(!m)return '시간 미정';
  const h=Number(m[1]);
  if(!h&&m[2]==='00')return '자정';
  return (h===12?'낮 ':h<12?'오전 ':'오후 ')+(h%12||12)+'시'+(m[2]==='00'?'':' '+Number(m[2])+'분');
 }
 function copy(x,now=Date.now()){
  const d=x.detail||{},k=x.kind,lines=(d.body||'').split('\n'),id=encodeURIComponent(x.request_id);
  const row={lines:[],icon:'news',group:'소식',title:d.title,cta:'',route:'',tone:'info'};
  const add=(value,style='')=>{if(value)row.lines.push([value,style])};
  if(k==='partial'){
   row.group='매매';row.icon='partial';row.title=d.title||'부분 체결';
   lines.forEach(l=>add(l,'key'));row.route='members?view=trades';row.cta='체결 내역 보기';
  }else if(x.study){
   const prev=d.previous||{},fields=Object.keys(prev),mine=personal.includes(k),cancel=k==='study_cancel';
   const name=x.eventTitle||(x.eventDate?category(x.category):'')||d.title?.replace(/^.*?일정 (등록|변경|취소) · /,'').replace(/^SSS \| /,'')||x.title||category(x.category);
   const day=x.eventDate||x.when_kst?.slice(0,10),clock=x.eventDate?x.eventTime:lines[0]?.match(/\d\d:\d\d/)?.[0];
   const place=(x.eventDate?x.place:lines[1]?.replace(/^📍\s*/,''))||'장소 미정';
   const delta=day?Math.round((Date.parse(day.replaceAll('.','-')+'T00:00:00Z')-Math.floor((now+32400000)/86400000)*86400000)/86400000):NaN;
   const minutes=clock&&day?(Date.parse(day.replaceAll('.','-')+'T'+clock.slice(0,5)+':00+09:00')-now)/60000:null;
   const countdown=delta>1?delta+'일 전':delta===1?'내일':delta===0?(minutes>0&&minutes<=120?'시작까지 '+Math.ceil(minutes)+'분':'오늘'):'지난 일정';
   const changed=fields.length===1?({place:'장소',time:'시간',date:'날짜',title:'제목',category:'유형'})[fields[0]]:'일정';
   row.group=mine?'내 발표':cancel?'일정 취소':k==='study_change'?'일정 변경':x.test?'테스트':'일정';
   row.icon=mine?'speaker':'calendar';
   row.tone=cancel?'negative':k==='study_change'?'change':'info';
   row.title=x.test?'일정 알림 테스트':name+' · '+({study_change:changed+' 변경',study_cancel:'일정 취소',study_new:'새 일정',study_assigned:'내 발표 배정'}[k]||(mine?'내 발표 ':'')+countdown);
   if(day)add(date(day)+' '+time(clock),'key');
   else add(lines[0],'key');
   const pairs={date:['날짜',date(prev.date),date(day)],time:['시간',time(prev.time),time(clock)],title:['제목',prev.title,x.eventTitle||'제목 없음'],place:['장소',prev.place,place],category:['유형',category(prev.category),category(x.category)]};
   for(const field of fields){
    const p=pairs[field];if(Array.isArray(p))add(p[0]+'  '+p[1]+' → '+p[2],'change');
   }
   if(!prev.place)add('장소 · '+place);
   if(!cancel&&!x.archived&&!x.test&&place!=='장소 미정'&&(minutes===null||minutes>0))row.map=place;
   if(mine&&x.speakerId)row.speaker=true;
   if(!mine&&lines[2]?.startsWith('🎤'))add('발표 · '+lines[2].slice(2).trim());
   row.cta=x.test?'수신 확인':cancel?'전체 일정 보기':mine&&!x.archived?'내 발표 준비하기':k==='study_change'?'변경된 일정 보기':'일정 상세 보기';
   row.route=cancel?'schedule-calendar':mine&&!x.archived?'presentations?view=prepare&schedule='+id:'schedule-calendar?schedule='+id;
  }else if(x.news){
   if(k==='broadcast'){
    row.group='공지';row.title=d.title||'관리자 공지';
    row.long=d.body?.length>100||lines.length>4;
    add(row.long&&!expanded.has(x.id)?lines.slice(0,4).join('\n').slice(0,100).trimEnd()+'…':d.body);
    row.cta=row.long?(expanded.has(x.id)?'접기':'전체 내용 보기'):x.seen?'':'읽음 표시';
   }else{
    row.icon=k==='signup'?'person':'alert';row.group='관리자';
    row.title=({signup:'가입 승인 요청이 있어요',sync_alert:'토스 동기화가 지연되고 있어요',price_alert:'현재가 갱신이 지연되고 있어요'})[k]||d.title;
    add(d.body);
    [row.cta,row.route]=k==='signup'?['가입 요청 확인','admin']:k==='sync_alert'?['토스 연동 확인','members?reconcile=1']:['운영 이력 보기','admin?view=history'];
   }
  }else{
   const buy=x.side==='buy',filled=k==='filled',declined=k==='closed'&&x.delivery==='declined';
   row.icon=filled?'filled':'order';row.group='매매';
   row.title=[x.stock,buy?'매수':'매도',declined?'주문 거절':({pending:'승인 요청',approved:'처리 시작',rejected:'요청 반려',closed:'신청 종료',filled:'체결'})[k]||'주문'].join(' ');
   if(filled&&lines[1]){
    add(x.name||lines[0].split(' · ')[0]);add('체결가 '+lines[1]);
    for(const l of lines.slice(2))add(l,/실현손익 \+/.test(l)?'gain':/실현손익 -/.test(l)?'loss':'key');
   }else{
    add([x.name,x.qty!=null?Number(x.qty).toLocaleString('ko-KR')+'주':''].filter(Boolean).join(' · '));
    if(k==='rejected')add('반려 사유  '+(x.reason||'사유가 등록되지 않았어요.'),'change');
    if(k==='approved')add(x.delivery==='unknown'?'접수 여부 미확인 · 재주문 전 주문 내역을 확인해 주세요.':'주문 처리 시작 당시에는 체결 전이에요. 최신 상태를 확인해 주세요.','key');
    if(k==='closed')add(declined?'증권사가 주문을 거절했어요. 주문 조건을 확인해 주세요.':'앱에서 신청이 종료됐어요. 증권사 주문 상태는 별도로 확인해 주세요.');
   }
   row.cta=filled?'거래 내역 보기':'주문 상태 확인';row.route=filled?'members?view=trades':'members?desk=1&notice='+id;
  }
  return row;
 }
 let plan,shared;
 function loadRosterTools(){
  if(!shared)shared=new Promise((resolve,reject)=>{
   const script=document.createElement('script');
   script.src='js/schedule-shared.js?v=88dce46bf25f';
   script.onload=resolve;
   script.onerror=()=>{shared=null;reject(new Error('발표 순서 로드 실패'))};
   document.head.append(script);
  });
  return shared;
 }
 async function speaker(x,slot){
  try{
   await loadRosterTools();
   if(!slot.isConnected)return;
   if(!plan)plan=Promise.all([fetchSchedules({strict:true}),fetchMembers({strict:true}),
    readAllRows(()=>shellRepo.noticePlan(sb)),
    getConfigStrict('pres_order'),getConfigStrict(PRESENTATION_CYCLE_REGISTRY_KEY),loadPresentationManualRosters()
   ]).then(([dates,active,records,order,registry])=>{
    const members=normalizePresentationOrder(active,order);
    const schedulePlan=buildPresentationSchedulePlan(dates,records,members,{registry,fromDate:new Date(Date.now()+32400000).toISOString().slice(0,10)});
    return id=>getEffectiveScheduleRoster(dates.find(s=>s.id===id),dates,records,members,schedulePlan);
   });
   const roster=(await plan)(x.request_id),idx=roster.findIndex(p=>p.member_id===x.speakerId);
   if(idx>=0)slot.textContent='발표 순서 '+(idx+1)+'번째 · '+(roster[idx].topic||roster[idx].stock_code||'주제 미등록');
  }catch{plan=null}
 }
 function level(x){
  if(x.archived)return ['past','지난 알림'];
  if(['rejected','sync_alert','price_alert'].includes(x.kind)||x.delivery==='declined'||x.delivery==='unknown')return ['urgent','확인 필요'];
  if(personal.includes(x.kind)||['study_soon','study_day','study_cancel','pending','signup'].includes(x.kind))return ['important','중요'];
  if(x.kind==='filled'||x.kind==='partial')return ['fill',x.kind==='partial'?'부분 체결':'체결 완료'];
  if(x.kind==='broadcast')return ['news','공지'];
  return ['normal',''];
 }
 function matches(x,query){
  if(!query)return true;
  const c=copy(x);
  const fields=x.study?[x.place,x.eventTitle,x.speaker,x.speakerName,x.when_kst,x.eventDate]:
   x.news?[]:[x.stock,x.name,x.reason];
  const text=[c.title,c.group,level(x)[1],...c.lines.map(line=>line[0]),x.detail?.body,x.detail?.title,
   ...fields].join(' ').normalize('NFC').toLowerCase();
  return query.normalize('NFC').toLowerCase().split(/\s+/).every(term=>text.includes(term));
 }
 const paths={
  news:'M3 9h4l13-5v16L7 15H3z M7 9v6l2 6h4l-2-5',
  calendar:'M4 5h16v16H4z M8 3v5m8-5v5M4 11h16M8 15h2m4 0h2',
  speaker:'M9 6a3 3 0 0 1 6 0v5a3 3 0 0 1-6 0z M5 10a7 7 0 0 0 14 0M12 17v4m-4 0h8',
  person:'M8 7a4 4 0 1 0 8 0a4 4 0 1 0-8 0M4 21v-2a8 6 0 0 1 16 0v2',
  order:'M4 8h16l-4-4M20 16H4l4 4',
  alert:'M12 3 2 20h20zM12 9v4m0 3v.4',
  filled:'M12 3a9 9 0 1 1 0 18 9 9 0 1 1 0-18 M8 12l3 3 5-6',
  partial:'M12 3a9 9 0 1 1-9 9M12 3v9h9M4 8l.3-.5M7 4.6l.6-.3',
  clock:'M12 3a9 9 0 1 1 0 18 9 9 0 1 1 0-18M12 7v5l4 2',
  pin:'M9 3h6l-1 7 4 4H6l4-4zM12 14v7'
 };
 function icon(name){
  const ns='http://www.w3.org/2000/svg';
  const svg=document.createElementNS(ns,'svg'),path=document.createElementNS(ns,'path');
  for(const [key,value] of Object.entries({viewBox:'0 0 24 24',fill:'none',stroke:'currentColor',
    'stroke-width':'1.8','stroke-linecap':'round','stroke-linejoin':'round','aria-hidden':'true'}))svg.setAttribute(key,value);
  path.setAttribute('d',paths[name]||paths.news);
  svg.append(path);
  return svg;
 }
 function render(x,card,b){
  const c=copy(x);
  card.dataset.tone=c.tone;
  const [priority,label]=level(x);
  card.dataset.level=priority;
  const category=label&&label!==c.group?label+' · '+c.group:c.group;
  const line=(tag,value,cls)=>{
   const el=document.createElement(tag);el.className=cls;el.textContent=value;b.append(el);return el;
  };
  const meta=line('small',(x.unread?'안 읽음 · ':'')+category+' · '+NoticePolicy.elapsed(x.time),'noticeMeta');
  meta.prepend(icon(x.archived?'clock':priority==='urgent'?'alert':c.icon));
  meta.title='수신 '+new Date(x.time).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'});
  line('strong',c.title,'noticeHeading');
  if(c.speaker)speaker(x,line('span','내 발표 순서와 주제를 확인해 주세요.','noticeLine key'));
  for(const [value,style] of c.lines)line('span',value,'noticeLine '+style);
  if(c.cta&&!selecting)line('span',c.cta+(c.long&&expanded.has(x.id)?' ∧':' ›'),'noticeCTA');
  if(c.long)b.setAttribute('aria-expanded',String(expanded.has(x.id)));
  return c;
 }
 function mapLink(place,card){
  if(!place||selecting)return;
  const a=document.createElement('a');
  a.href='https://www.google.com/maps/dir/?api=1&destination='+encodeURIComponent(place);
  a.target='_blank';a.rel='noopener noreferrer';a.className='noticeMap';a.textContent='길찾기 ↗';
  a.setAttribute('aria-label',place+' 길찾기');card.append(a);
 }
 return {copy,render,icon,level,matches,mapLink,clear(){plan=null;expanded.clear()},toggle(id){if(expanded.has(id))expanded.delete(id);else expanded.add(id)}};
})();

// Notification controls use event IDs only; contents stay in memory.
const chosen=new Set();
let selecting=false;
const localFlag=(type,id)=>'sss:'+noticeUid+':'+type+':'+id;
function pinned(x){try{return localStorage.getItem(localFlag('pin',x.id))==='1'}catch{return false}}
function resetSelection(){chosen.clear();selecting=false}
function selectionBar(rows){
 for(const id of chosen)if(!rows.some(x=>x.id===id))chosen.delete(id);
 const bar=noticeEl('Batch');
 bar.hidden=!selecting;
 noticeEl('Read').closest('.noticeTools').hidden=selecting;
 noticeEl('Pick').hidden=!rows.length||selecting;
 noticeEl('BatchCount').textContent=chosen.size+'건 선택';
 noticeEl('BatchRead').disabled=!chosen.size||!inboxData.actionsEnabled;
 noticeEl('BatchDelete').disabled=!chosen.size;
 noticeEl('BatchCancel').onclick=()=>{resetSelection();updateNotices(inboxData)};
 noticeEl('Pick').onclick=()=>{selecting=true;updateNotices(inboxData)};
 noticeEl('BatchRead').onclick=()=>markItems([...chosen],true);
 noticeEl('BatchDelete').onclick=()=>{
  const targets=rows.filter(x=>chosen.has(x.id));
  if(targets.length&&confirm('선택한 알림 '+targets.length+'건을 이 기기에서 삭제할까요?')){
   resetSelection();dismissNotices(targets,false)
  }
 };
}
function chooseItem(x){
 selecting=true;
 if(chosen.has(x.id))chosen.delete(x.id);else chosen.add(x.id);
 updateNotices(inboxData);
}
async function markItems(ids,seen){
 if(!ids.length)return;
 try{
  const data=await noticeFetch({action:'mark',ids,seen});
  if(!data?.actionsEnabled)throw Error();
  if(!seen){
   loadNoticeState();
   for(const id of ids)if(noticeState[id])delete noticeState[id].read;
   saveNoticeState();
  }
  resetSelection();updateNotices(data);
  note(ids.length+'건을 '+(seen?'읽음':'안 읽음')+'으로 표시했습니다.');
  localStorage.setItem('sss-inbox-sync:'+noticeUid,String(Date.now()));
 }catch{note('처리 실패 · 연결을 확인하세요.')}
}
function noticeExtras(card,x,remove){
 if(x.test)return;
 const open=card.querySelector('.noticeOpen');
 if(selecting){
  open.setAttribute('aria-pressed',String(chosen.has(x.id)));
  open.onclick=()=>chooseItem(x);
  card.classList.add('choosing');
  remove.hidden=true;return;
 }
 let timer,origin;
 function stop(){clearTimeout(timer);origin=null}
 open.addEventListener('pointerdown',e=>{
  if(!e.isPrimary||e.button!==0)return;
  origin=[e.clientX,e.clientY];
  timer=setTimeout(()=>{if(open.isConnected&&noticePanel.open){stop();chooseItem(x)}},520);
 });
 open.addEventListener('pointermove',e=>{if(origin&&Math.hypot(e.clientX-origin[0],e.clientY-origin[1])>8)stop()});
 for(const event of ['pointerup','pointercancel','lostpointercapture','pointerleave'])open.addEventListener(event,stop);
 open.oncontextmenu=e=>e.preventDefault();
 const menu=document.createElement('details');
 menu.className='noticeMore';
 const summary=document.createElement('summary');summary.textContent='•••';summary.setAttribute('aria-label','알림 더보기');
 menu.append(summary);
 const action=(name,fn)=>{
  const button=document.createElement('button');button.type='button';button.textContent=name;
  button.onclick=()=>{menu.open=false;fn()};menu.append(button)
 };
 const due=inboxData.later?.[x.id];
 if(due){
  const badge=document.createElement('small');
  badge.className='noticeDue';badge.textContent='다시 알림 예약 · '+new Date(due).toLocaleString('ko-KR',{month:'long',day:'numeric',weekday:'short',hour:'numeric',minute:'2-digit'});
  badge.prepend(NoticeCopy.icon('clock'));open.append(badge);
 }
 if(pinned(x))open.querySelector('small').prepend(NoticeCopy.icon('pin'),'고정 · ');
 action(pinned(x)?'고정 해제':'상단 고정',()=>{
  try{const key=localFlag('pin',x.id);if(pinned(x))localStorage.removeItem(key);else localStorage.setItem(key,'1');updateNotices(inboxData)}
  catch{note('고정을 저장하지 못했습니다.')}
 });
 if(inboxData.actionsEnabled){
  action(x.seen?'안 읽음 표시':'읽음 표시',()=>markItems([x.id],!x.seen));
  if(!x.archived&&x.kind!=='study_cancel')action('다시 알림',()=>showLater(x));
  if(due)action('예약 취소',()=>setLater(x));
 }
 action('선택',()=>chooseItem(x));
 action('삭제',()=>remove.click());
 remove.hidden=true;
 card.append(menu);
}
async function setLater(x,due){
 try{
  if(due&&(!Number.isFinite(+due)||+due<Date.now()+45000||+due>Date.now()+30*86400000)){
   noticeEl('LaterError').textContent='1분 이후부터 30일 이내로 선택하세요.';return;
  }
  const saved=await noticeFetch({action:due?'later':'cancelLater',id:x.id,due:due?.toISOString()});
  if(!saved?.actionsEnabled)throw Error();
  noticeEl('Later').close();note(due?'다시 알림을 예약했습니다.':'다시 알림을 취소했습니다.');
 }catch{if(noticeEl('Later').open)noticeEl('LaterError').textContent='예약 실패 · 일정 시작 전인지 확인하세요.';else note('처리하지 못했습니다.')}
}
function showLater(x){
 const dialog=noticeEl('Later'),field=noticeEl('When');
 noticeEl('LaterError').textContent='';
 field.value='';
 noticeEl('Hour').onclick=()=>setLater(x,new Date(Date.now()+3600000));
 noticeEl('Tomorrow').onclick=()=>{const d=new Date();d.setDate(d.getDate()+1);d.setHours(9,0,0,0);setLater(x,d)};
 noticeEl('Reserve').onclick=()=>setLater(x,new Date(field.value));
 dialog.showModal();
}
noticePanel.addEventListener('close',resetSelection);
function bindMobileGestures(doc){
 if(doc.documentElement.dataset.sssGestures)return;
 doc.documentElement.dataset.sssGestures='1';
 const mobile=()=>matchMedia('(max-width:768px)').matches;
 const heads='.app-sheet-handle,.app-sheet-head,.detail-head,#presEditModalTitle,#pick-modal-title,#noticePanel header,#pwaGuide header';
 const style=doc.createElement('style');
 style.textContent='@media(max-width:768px){:is('+heads+'){touch-action:none;user-select:none;-webkit-user-select:none}}';
 doc.head.append(style);
 let start;
 const tabs=['schedule-calendar','presentations?view=prepare','presentations?view=history'];
 function begin(target,x,y){
  start=null;
  if(!mobile()||target.closest('button,input,select,textarea,a,summary,[contenteditable],canvas,video,svg,[role=slider]'))return;
  const head=target.closest(heads);
  if(head){
   const root=head.closest('.app-sheet,dialog,.detail-overlay,#presEditModal,#pickModal');
   if(!root)return;
   const panel=root.querySelector('.app-sheet-panel,.detail-panel,.modal-box')||root;
   start={x,y,root,panel};return;
  }
  if(doc===document||!['schedule-calendar','presentations'].includes(currentPage)||x<26||x>doc.documentElement.clientWidth-26)return;
  if(target.closest('dialog,[role=dialog],.detail-overlay,.app-sheet,table,.chart')||
    [...doc.querySelectorAll('dialog[open],[role=dialog],.detail-overlay')].some(el=>el.getClientRects().length&&doc.defaultView.getComputedStyle(el).visibility!=='hidden'))return;
  for(let p=target;p&&p!==doc.body;p=p.parentElement)
   if(p.scrollWidth>p.clientWidth+4&&/auto|scroll/.test(doc.defaultView.getComputedStyle(p).overflowX))return;
  start={x,y,route:currentRoute};
 }
 function reset(){
  if(start?.panel)start.panel.style.removeProperty('translate');
  start=null;
 }
 function move(x,y){
  if(!start)return;
  const dx=x-start.x,dy=y-start.y;
  if(start.panel){
   if(Math.abs(dx)>24&&Math.abs(dx)>Math.abs(dy))return reset();
   start.panel.style.translate='0 '+Math.max(0,Math.min(180,dy))+'px';
  }else if(Math.abs(dy)>14&&Math.abs(dy)>Math.abs(dx)*.65)reset();
 }
 function finish(x,y){
  if(!start)return;
  const {root,route}=start,dx=x-start.x,dy=y-start.y;
  reset();
  if(root){
   if(dy<76||dy<Math.abs(dx)*1.4)return;
   if(root.tagName==='DIALOG')root.close();
   else root.querySelector('.app-sheet-close,.detail-close,button[onclick*="closePresEditModal"],button[onclick*="ModalPick.close"],.app-sheet-backdrop')?.click();
  }else if(Math.abs(dx)>74&&Math.abs(dx)>Math.abs(dy)*1.7&&route===currentRoute){
   const index=currentPage==='schedule-calendar'?0:normalizeRoute(route).params.get('view')==='prepare'?1:2;
   const next=tabs[index+(dx<0?1:-1)];
   if(next)loadPage(next);
  }
 }
 doc.addEventListener('touchstart',e=>{reset();if(e.touches.length===1)begin(e.target,e.touches[0].clientX,e.touches[0].clientY)},{passive:true});
 doc.addEventListener('touchmove',e=>{if(e.touches.length===1)move(e.touches[0].clientX,e.touches[0].clientY);else reset()},{passive:true});
 doc.addEventListener('touchend',e=>{if(e.changedTouches.length)finish(e.changedTouches[0].clientX,e.changedTouches[0].clientY)},{passive:true});
 doc.addEventListener('touchcancel',reset);
 doc.addEventListener('pointerdown',e=>{if(e.pointerType==='mouse'&&e.button===0)begin(e.target,e.clientX,e.clientY)});
 doc.addEventListener('pointermove',e=>{if(e.pointerType==='mouse'&&e.buttons===1)move(e.clientX,e.clientY)});
 doc.addEventListener('pointerup',e=>{if(e.pointerType==='mouse')finish(e.clientX,e.clientY)});
 doc.addEventListener('pointercancel',e=>{if(e.pointerType==='mouse')reset()});
}
bindMobileGestures(document);
document.querySelector('.mobile-bottom-nav')?.addEventListener('click',e=>{
 const tab=e.target.closest('button.active');
 if(!tab)return;
 const doc=document.getElementById('page-frame')?.contentDocument;
 if(!doc||!doc.scrollingElement)return;
 const scrollers=[...new Set([doc.scrollingElement,doc.body,doc.documentElement,...doc.querySelectorAll('main,.main,.layout')])].filter(el=>el?.scrollTop>0);
 if(!scrollers.length&&tab.getAttribute('aria-current')==='location')return;
 if(!scrollers.length&&tab.dataset.page!==currentPage&&currentPage!=='presentations')return;
 e.preventDefault();e.stopImmediatePropagation();
 for(const area of scrollers)area.scrollTo({top:0,behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});
},true);

function decorateResults(){
 const box=document.getElementById('globalSearchResults');
 for(const row of box.querySelectorAll('button[data-route]')){
  const wrap=document.createElement('div');wrap.className='uxSavedRow';
  const star=document.createElement('button');star.type='button';star.className='uxStar';
  row.replaceWith(wrap);wrap.append(row,star);
  StudyTools.star(star,row.dataset.route,row.dataset.label);
  star.addEventListener('click',()=>{if(document.getElementById('globalSearchInput').value.trim().length<2)renderRecentSearches()});
 }
 const chips=document.getElementById('searchChips');
 chips.replaceChildren();
 const groups=[...box.querySelectorAll('.search-section-title')];
 if(groups.length<2)return;
 for(const group of [null,...groups]){
  const button=document.createElement('button');button.type='button';button.textContent=group?.textContent||'전체';
  button.setAttribute('aria-pressed',String(!group));
  button.onclick=()=>{
   for(const chip of chips.children)chip.setAttribute('aria-pressed',String(button===chip));
   let heading;
   for(const el of box.children){
    if(el.classList.contains('search-section-title'))heading=el;
    el.hidden=!!group&&group!==heading;
   }
   box.scrollTop=0;
  };
  chips.append(button);
 }
}
function savedRows(){
 const box=document.getElementById('globalSearchResults'),saved=StudyTools.saved();
 if(!saved.length)return;
 box.querySelector('.search-empty')?.remove();
 const fragment=document.createDocumentFragment(),title=document.createElement('div');
 title.className='search-section-title';title.textContent='즐겨찾기';fragment.append(title);
 for(const item of saved){
  const row=document.createElement('button');row.type='button';row.className='search-result-row';
  row.dataset.label=item.label;row.dataset.route=item.route;
  const icon=document.createElement('span');icon.textContent=item.route.startsWith('presentations')?'▤':'◇';
  const label=document.createElement('strong');label.textContent=item.label;row.append(icon,label);fragment.append(row);
 }
 box.prepend(fragment);
}

initApp();

// HTML event handlers and calls from other frames.
Object.assign(window, {
  normalizeRoute,
  loadPage,
  replaceRouteState,
  doLogout,
  initApp,
  openGlobalSearch,
  closeGlobalSearch,
  openQuickAdd,
  closeQuickAdd,
  refreshProfileName,
  canShowAdminMenu,
  runQuickRoute,
  renderRecentSearches,
  refreshVisibleTab,
  showRefresh,
  refreshScreenNow,
  saveNoticeState,
  loadNoticeState,
  refreshNoticeList,
  updateNotices,
  noticeCard,
  dismissNotices,
  showNoticeView,
  saveQuietHours,
  showNoticeSettings,
  noticeFetch,
  noticePoll,
  pushNeedsInstall,
  pushAllowed,
  inspectPush,
  openNotices,
  detailPreference,
  updateDeviceLabel
});
