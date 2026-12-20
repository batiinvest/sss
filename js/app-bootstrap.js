// 초기 실행
async function initApp() {
  if (new URLSearchParams(location.search).get('install')==='1') {
    if(installedSSS())history.replaceState(null,'','app.html');
    else {openInstallGuide(true);return;}
  }
  const session = await requireAuth();
  if (!session) return;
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
