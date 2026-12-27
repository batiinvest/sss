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
