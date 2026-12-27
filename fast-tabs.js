// Scoped to this app instance. Never persist private results in HTTP or disk caches.
(() => {
  let owner, generation=0;
  const failures=[];
  function recordFailure(area,status){
    // Session only. No URLs, payloads, stack traces or user identifiers.
    if(!owner)return;
    if(failures.length>=30)failures.shift();
    failures.push({area,status,at:Date.now()});
  }
  const investmentTables=new Set(['trades','trade_accounts','settlements','stock_prices','annual_settlements']);
  function invalidate(scope){
    if(scope!=='investment')return clear();
    generation++;
    reads.clear();
    for(const [route,item] of frames){
      if(route==='schedule-calendar'||route==='top-picks'){
        item.epoch=generation;
        if(item.lastRead)item.lastRead.epoch=generation;
      }else{
        frames.delete(route);
        item.remove();
      }
    }
  }
  async function requestWithRecovery(input,init,method,path){
    const session=owner;
    const safe=(method==='GET'||method==='HEAD') && path.startsWith('/rest/v1/');
    const area=investmentTables.has(path.split('/')[3])?'투자':path.startsWith('/rest/v1/rpc/')?'서버 함수':'데이터';
    for(let attempt=0;;attempt++){
      try{
        const response=await fetch(input,init);
        if(response.ok)return response;
        if(!safe || attempt || ![502,503,504].includes(response.status)){
          recordFailure(area,response.status);
          return response;
        }
      }catch(error){
        if(error?.name==='AbortError'||init?.signal?.aborted)throw error;
        if(!safe||attempt||globalThis.navigator?.onLine===false){
          recordFailure(area,'연결 실패');
          throw error;
        }
      }
      await new Promise(resolve=>setTimeout(resolve,250));
      if(owner!==session)throw Error('Session changed');
      if(init?.signal?.aborted)throw init.signal.reason;
    }
  }
  const reads=new Map(), frames=new Map();
  const timing=new URL(location.href).searchParams.has('tabTiming');
  const mobile=()=>window.matchMedia?.('(max-width: 768px)').matches;
  let expiry;
  function trim(){
    window.clearTimeout?.(expiry);
    const now=Date.now(), small=mobile();
    let next=Infinity, budget=small?16:64;
    // Pending requests are shared until completion and never count as cached results.
    for(const [key,slot] of [...reads].reverse()){
      if(slot.until===Infinity)continue;
      if(slot.until<=now||budget--<=0)reads.delete(key);
      else next=Math.min(next,slot.until);
    }
    for(const [route,item] of frames){
      if(item.parkedUntil<=now){
        frames.delete(route);
        item.remove();
      }else next=Math.min(next,item.parkedUntil);
    }
    while(frames.size>(small?2:3)){
      // Keep Home available across investment subviews without raising the mobile budget.
      const route=[...frames.keys()].find(key=>!small || key!=='index');
      const item=frames.get(route);
      frames.delete(route);
      item.remove();
    }
    if(Number.isFinite(next))expiry=window.setTimeout?.(trim,next-now);
  }
  function clear(){
    window.clearTimeout?.(expiry);
    generation++;
    reads.clear();
    for(const frame of frames.values()) frame.remove();
    frames.clear();
  }
  function identify(id){
    if(owner===id)return;
    const changed=!!owner;
    failures.length=0;
    owner=id;
    clear();
    if(changed){
      document.getElementById('page-frame')?.remove();
      location.reload();
    }
  }
  async function read(key,ttl,load){
    if(!owner)return load();
    let slot=reads.get(key);
    if(!slot || slot.until<=Date.now()){
      slot={until:Infinity,task:Promise.resolve().then(load)};
      reads.set(key,slot);
      slot.task.then(value=>{
        slot.until=Date.now()+ttl;
        if(reads.get(key)!==slot)return;
        if(!ttl||value==null||value.error)reads.delete(key);
        else {
          // Keep data in the parent realm so discarded documents can be collected.
          try{slot.task=Promise.resolve(structuredClone(value))}catch{reads.delete(key)}
          trim();
        }
      },()=>{if(reads.get(key)===slot)reads.delete(key)});
    }
    const id=owner;
    const data=await slot.task;
    if(owner!==id)throw Error('Session changed');
    return structuredClone(data);
  }
  let channel;
  try{channel=new BroadcastChannel('sss-data-changed')}catch{}
  if(channel)channel.onmessage=e=>invalidate(e.data);
  async function request(input,init){
    const path=new URL(input.url||input,location.href).pathname;
    const method=init?.method||input.method||'GET';
    const write=!['GET','HEAD'].includes(method) &&
      (/^\/rest\/v1\/(?!rpc\/)/.test(path)||path.startsWith('/functions/v1/')||
      (path.startsWith('/rest/v1/rpc/')&&!/\/(sss_corporate_actions_version|sss_corporate_positions|sss_corporate_actions_list|sss_toss_money|sss_daily_assets|sss_recent_changes|sss_free_budget|sss_inbox|sss_notices)$/.test(path)));
    let body;
    try{if(write&&typeof init?.body==='string')body=JSON.parse(init.body)}catch{}
    const deskRead=path.endsWith('/sss_trade_desk')&&body?.p&&!Object.keys(body.p).length;
    const status=path.endsWith('/sss-limit-order')&&body?.command==='status';
    const tossStatus=path==='/rest/v1/rpc/sss_toss_refresh' && body?.p_request===false;
    const result=await requestWithRecovery(input,init,method,path);
    if(write&&!deskRead&&!status&&!tossStatus&&result.ok){
      const scope=investmentTables.has(path.split('/')[3])||path==='/rest/v1/rpc/sss_submit_trade'?'investment':'reset';
      invalidate(scope);
      try{channel?.postMessage(scope)}catch{}
    }
    return result;
  }
  const routes=new Set(['index','schedule-calendar','members','picks','picks?view=holding','top-picks']);
  function swap(frame,from,to,src,forced){
    if(!owner||forced){
      if(frames.size||reads.size)clear();
      return null;
    }
    const now=Date.now();
    for(const [route,item] of frames){
      if(now>=item.parkedUntil||item.contentWindow.location.href!==item.savedUrl){
        frames.delete(route);item.remove();
      }
    }
    // Settings may park Home but must never be restored as a cached view.
    if(!routes.has(to) && !(from==='index' && to==='more'))return null;
    const saved=frames.get(to);
    frames.delete(to);
    const doc=frame.contentDocument;
    if(!doc){saved?.remove();return null}
    const keep=routes.has(from)&&from!==to&&frame.contentWindow.sssResume&&frame.epoch===generation&&
      frame.validUntil>now&&!frame.classList.contains('switching')&&
      !Array.from(doc.querySelectorAll('dialog[open],[aria-modal=true],.modal-overlay,.detail-overlay')).some(el=>el.getClientRects().length)&&
      !doc.body.classList.contains('modal-open');
    if(timing){
      const started=performance.now();
      const reason=keep?'보관':!frame.contentWindow.sssResume?'준비 중':
        frame.epoch!==generation?'변경 감지':frame.validUntil<=now?'만료':'화면 상태';
      requestAnimationFrame(()=>requestAnimationFrame(()=>{
        const elapsed=Math.round(performance.now()-started);
        showRefresh(reason+' · '+(saved?'복원 '+elapsed+'ms':'새 로드'),4000);
      }));
    }
    if(!keep&&!saved)return null;
    const next=saved||frame.cloneNode(false);
    if(!saved)next.removeAttribute('aria-busy');
    if(keep){
      // Preserve the iframe viewport and scroll layout while it is parked.
      const {width,height}=frame.getBoundingClientRect();
      frame.activeStyle=frame.style.cssText;
      frame.inert=true;
      frame.removeAttribute('id');
      Object.assign(frame.style,{position:'fixed',left:'0',top:'0',visibility:'hidden',
        pointerEvents:'none',width:width+'px',height:height+'px'});
      frame.savedUrl=frame.contentWindow.location.href;
      frame.parkedUntil=Math.min(frame.validUntil,now+(mobile()?120000:300000));
      frames.set(from,frame);
      trim();
    }else frame.remove();
    next.id='page-frame';
    if(saved){
      next.style.cssText=next.activeStyle;
      next.inert=false;
    }
    if(!saved){
      next.classList.add('switching');
      next.src=src;
      next.epoch=generation;
      next.validUntil=now+300000;
    }
    return {next,saved:!!saved};
  }
  // Only the local timing overlay receives measurements. No account data is logged.
  function measureHoldings(frame,start){
    if(!timing || !window.IntersectionObserver)return;
    const doc=frame.contentDocument;
    const row=doc.querySelector('#myStocks .own-row');
    if(!row)return;
    const current=()=>frame.isConnected && frame.id==='page-frame' && frame.contentDocument===doc;
    const observer=new IntersectionObserver(entries=>{
      if(!current())return stop();
      if(!entries.some(e=>e.isIntersecting && e.intersectionRect.height>0))return;
      stop();
      const visible=Math.round(performance.now()-start);
      requestAnimationFrame(()=>requestAnimationFrame(()=>{
        if(current())showRefresh('보유 종목 노출 '+visible+'ms · '+(row.isConnected?'기존 행':'행 교체')+
          (frame.reusedRead?' · 조회 생략':'')+' · 보관 '+frames.size,4000);
      }));
    });
    const timer=setTimeout(stop,3000);
    function stop(){observer.disconnect();clearTimeout(timer)}
    observer.observe(row);
  }
  window.SssRuntime={diagnostics:()=>failures.map(row=>({...row})),read,clear,clearReads:()=>reads.clear(),identify,request,swap,measureHoldings,get epoch(){return generation}};
})();
