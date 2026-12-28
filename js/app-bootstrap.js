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
      const {data,error}=await sb.auth.getSession();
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
  sb.auth.onAuthStateChange((event,session)=>{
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
