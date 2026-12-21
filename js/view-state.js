// Shared status rendering. Messages may contain server-provided text.
(() => {
  'use strict';
  function state(container,kind,message,retry,tag='div'){
    const panel=document.createElement(tag);
    panel.className='view-state view-'+kind;
    panel.setAttribute('role',kind==='error'?'alert':'status');
    panel.textContent=message;
    if(retry){
      const button=document.createElement('button');
      button.type='button';
      button.textContent='다시 조회';
      button.onclick=async event=>{
        event?.stopPropagation();
        if(button.disabled)return;
        button.disabled=true;
        button.textContent='조회 중…';
        try{await retry()}
        finally{button.disabled=false;button.textContent='다시 조회'}
      };
      panel.append(button);
    }
    container.replaceChildren(panel);
  }
  // Compact status for form fields, search results and individual sections.
  function pending(container,message){
    state(container,'loading',message,null,'span');
  }
  function failure(container,message,retry){
    state(container,'error',message,retry,'span');
  }
  globalThis.SssView={state,pending,failure};
})();
