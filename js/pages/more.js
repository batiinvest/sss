if(adminMenu){
  const main=document.querySelector('main');
  main.replaceChildren();
  if(window!==parent && parent.canShowAdminMenu?.()){
    document.title='SSS · 관리자';
    main.classList.add("adminMenu");
    main.append(document.getElementById('adminLinks').content.cloneNode(true));
  }
}
document.querySelectorAll('[data-action]').forEach(button=>{
  button.onclick=()=>{
    if(adminMenu && !parent.canShowAdminMenu())return;
    const action=button.dataset.action;
    if(action==='notices')return parent.openNotices(true);
    if(action==='refresh')return parent.refreshScreenNow();
    if(action==='install')return parent.openInstallGuide();
    if(action==='logout')return parent.doLogout();
    parent.loadPage(action);
  };
});
