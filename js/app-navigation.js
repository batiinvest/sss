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
const screenBuild='2026.12.21.2';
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
  params.set('v', '20261127.1');
  if (['more','members','admin','mypage','index','picks','top-picks'].includes(parsed.page)) params.set('v',screenBuild);
  else if (['fees','settle','trade','schedule-calendar','presentations'].includes(parsed.page)) params.set('v','20261221.2');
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
  const menuNavigation = currentPage === 'more' || parsed.page === 'more';
  currentPage = parsed.page;
  currentRoute = parsed.route;
  updateActiveNavigation(parsed.page);
  closeAllSheets();

  const historyMode = options.historyMode || 'push';
  const state = { page: parsed.page, route: parsed.route };
  if (historyMode === 'replace') history.replaceState(state, '', '#' + parsed.route);
  else if (historyMode !== 'none') history.pushState(state, '', '#' + parsed.route);

  // Keep the destination tab visible while the embedded document loads.
  const strip=document.getElementById('pendingTabs');
  const invest=['members','picks','top-picks'].includes(parsed.page);
  const study=['schedule-calendar','presentations'].includes(parsed.page);
  document.getElementById('pageWait')?.setAttribute?.('data-kind',study?'study':invest?'invest':'other');
  const labels=invest?['투자 현황','탑픽','매매 관리']:study?['일정','발표 준비','발표 기록']:[];
  const active=invest?(parsed.page==='top-picks'?1:(parsed.params.has('desk')||parsed.params.has('side')||parsed.params.get('view')==='trades')?2:0):
    parsed.page==='schedule-calendar'?0:parsed.params.get('view')==='prepare'?1:2;
  strip.replaceChildren(...labels.map((label,i)=>{
    const item=document.createElement('span');
    item.textContent=label;
    if(i===active)item.className='active';
    return item;
  }));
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
      next.reusedRead=false;
      if(parsed.route==='index')globalThis.SssRuntime?.measureHoldings?.(next,navigationStart);
      requestAnimationFrame(()=>requestAnimationFrame(()=>{
        if(next===refreshFrame && next.contentDocument===restoredDoc && next.isConnected)
          void refreshVisibleTab(next,true);
      }));
    }else{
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
  await sb.auth.signOut();
  location.reload();
}

// iframe에서 세션 만료 메시지 수신
window.addEventListener('message', (e) => {
  try {
    const frame = document.getElementById('page-frame');
    if (e.source === frame.contentWindow && e.data === 'session_expired') {
      doLogout();
    }
  } catch(err) {
    // 확장프로그램 등 외부 메시지 채널 오류 무시
  }
});

(function reloadAfterServiceWorkerUpgrade() {
  if (!('serviceWorker' in navigator)) return;
  const refreshKey = 'sss-sw-refresh-20261127.1-'+screenBuild;
  let refreshing = false;
  navigator.serviceWorker.addEventListener('controllerchange', function () {
    if (document.getElementById("pwaGuide")?.open || refreshing || sessionStorage.getItem(refreshKey) === 'done') return;
    refreshing = true;
    sessionStorage.setItem(refreshKey, 'done');
    location.reload();
  });
})();
