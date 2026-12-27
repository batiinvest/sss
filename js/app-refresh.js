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
function refreshBlocked(doc,manual=false){
  return refreshBusy || refreshPending || !doc || refreshFrame.contentDocument!==doc ||
    refreshFrame.classList?.contains('switching') || refreshFrame.refreshingDoc===doc ||
    doc.sssLoading || doc.sssPriceLoading ||
    (manual && Array.from(doc.querySelectorAll?.('.view-loading,.sss-busy,.sss-inline-wait')||[])
      .some(node=>node.getClientRects().length));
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
    await resume();
    if(automatic && page.sssRenderStats && frame===refreshFrame && frame.contentDocument===doc &&
       refreshURL.searchParams.has('tabTiming')){
      showRefresh('홈 부분 갱신 '+page.sssRenderStats+'개',4000);
    }
    if(frame.contentDocument===doc && epoch===globalThis.SssRuntime?.epoch)
      frame.lastRead={doc,epoch,at:performance.now()};
    doc.getElementById('tabRetry')?.remove();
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
  if(refreshBlocked(refreshFrame.contentDocument,true))return;
  if(!navigator.onLine){showRefresh('인터넷 연결을 확인하세요',3200);return}
  if(edited&&!confirm('작성 중인 내용이 사라질 수 있습니다. 새로고침할까요?')){showRefresh('');return}
  const revision=edited,page=refreshFrame.contentDocument,route=location.href;
  const target=new URL(route);target.searchParams.set('_fresh',Date.now());
  refreshBusy=true;showRefresh('화면을 새로고치는 중…',0,true);
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),8000);
  let navigating=false;
  try{
    const res=await fetch(target.href,{cache:'no-store',signal:controller.signal});
    if(!res.ok||!(await res.text()).includes('id="page-frame"'))throw Error('unavailable');
    if(route!==location.href||page!==refreshFrame.contentDocument){showRefresh('');return}
    if(edited!==revision){showRefresh('내용이 바뀌어 새로고침을 취소했습니다',3000);return}
    location.replace(target.href);
    navigating=true;
  }catch{showRefresh('새로고침 실패 · 연결 상태를 확인하세요',3500)}
  finally{clearTimeout(timer);if(!navigating)refreshBusy=false;}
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
    const armed=dy>=85;
    if(!dragging||ready!==armed)showRefresh(armed?'↻  놓으면 새로고침':'↓  더 당기면 새로고침');
    dragging=true;ready=armed;
  },{passive:false});
  doc.addEventListener('touchcancel',stop,{passive:true});
  doc.addEventListener('touchend',e=>{
    const run=ready&&top()&&!e.touches.length&&!refreshBlocked(doc,true);stop();if(run)refreshScreenNow();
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
  doc.addEventListener('input',()=>{edited++},true);
  doc.addEventListener('change',()=>{edited++},true);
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
  const refreshKey='sss.lastManualRefresh';
  if(refreshPending){
    refreshPending=false;
    if(success){
      showRefresh('');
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
