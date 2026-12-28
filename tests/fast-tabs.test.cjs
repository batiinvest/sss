const test=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const code=fs.readFileSync(require.resolve('../fast-tabs.js'),'utf8');
test('home preserves an unchanged holding and clears it when membership is lost',()=>{
  const html=fs.readFileSync(require.resolve('../index.html'),'utf8');
  const title={},list={querySelector:()=>({after(){}}),append(){}};
  const toggle={getAttribute:()=>toggle.expanded,setAttribute:(_,value)=>toggle.expanded=value};
  const stamp={replaceChildren(){},append(br,price){this.price=price}};
  let writes=0;
  const box={hidden:true,replaceChildren(){writes++},set innerHTML(value){writes++},
    querySelector:s=>s==='.own-list'?list:s==='.facts-toggle'?toggle:s==='#ownChecked'?stamp:title};
  const ctx={document:{getElementById:id=>id==='myStocks'?box:null,
    createElement:()=>({insertAdjacentHTML(){},setAttribute(){},append(){}})},
    won:String,pct:String,escapeHtml:String,portfolioPriceAsOf:(_,prices)=>prices.time,globalPriceMap:{}};
  vm.runInNewContext(html.slice(html.indexOf('function renderMyStocks('),html.indexOf('function nextHomeEvent(')),ctx);
  const me={id:'a',name:'member',base_amount:100};
  const position={member_id:'a',quantity:1,stock_code:'000001',currentPrice:110};
  const render=()=>ctx.renderMyStocks({me},[{memberId:'a',positions:[position]}]);
  render();ctx.globalPriceMap.time='11:30';render();
  assert.equal(stamp.price,'11:30');
  assert.equal(writes,1);
  toggle.onclick();
  assert.equal(toggle.expanded,'true');
  toggle.onclick();
  assert.equal(toggle.expanded,'false');
  position.quantity=2;
  render();
  assert.equal(writes,2);
  me.is_active=false;
  render();
  assert.equal(box.hidden,true);
  assert.equal(writes,3);
});
test('unchanged schedule registration and draft cycle issue reads only',async()=>{
  const ctx={
    getConfigStrict:async key=>key==='presentation_cycles_v1'
      ? {version:1,revision:2,cycles:[]}
      : {cycle_key:'initial',cycle_marker:'initial',started_at:'2026-01-01T00:00:00Z'},
    sb:{from:()=>({select:()=>({like:async()=>({data:[]})})})}
  };
  vm.runInNewContext(fs.readFileSync(require.resolve('../js/schedule-shared.js'),'utf8'),ctx);
  assert.equal((await ctx.ensurePresentationCycleRegistry([],[])).revision,2);
  assert.equal((await ctx.ensurePresentationDraftCycle('initial')).cycleKey,'initial');
});
test('restored view remains reusable during a single background refresh',async()=>{
  const html=require('./page-source.cjs')('app.html');
  let finish, calls=0;
  const resume=()=>{calls++;return new Promise(resolve=>{finish=resolve})};
  const frame={contentWindow:{sssResume:resume},contentDocument:{getElementById:()=>null}};
  const ctx={refreshFrame:frame,performance:{now:()=>1}};
  const start=html.indexOf('function refreshBlocked(');
  Object.assign(ctx,{refreshPending:false,refreshBusy:false});
  vm.runInNewContext(html.slice(start,html.indexOf("window.addEventListener('online'",start)),ctx);
  const pending=ctx.refreshVisibleTab(frame);
  assert.equal(frame.contentWindow.sssResume,resume);
  await ctx.refreshVisibleTab(frame);
  assert.equal(calls,1);
  finish();
  await pending;
  assert.equal(frame.refreshingDoc,null);
});
test('automatic returns reuse successful reads for less than ten seconds only',async()=>{
  const html=require('./page-source.cjs')('app.html');
  let now=0, calls=0;
  const frame={contentWindow:{sssResume:async()=>{calls++}},contentDocument:{getElementById:()=>null}};
  const ctx={refreshFrame:frame,performance:{now:()=>now},SssRuntime:{epoch:1}};
  const start=html.indexOf('function refreshBlocked(');
  Object.assign(ctx,{refreshPending:false,refreshBusy:false});
  vm.runInNewContext(html.slice(start,html.indexOf("window.addEventListener('online'",start)),ctx);
  const back=()=>ctx.refreshVisibleTab(frame,true);
  await back();
  now=9999;
  await back();
  assert.equal(calls,1);
  now=10000;
  await back();
  assert.equal(calls,2);
  ctx.SssRuntime.epoch++;
  await back();
  assert.equal(calls,3);
  await ctx.refreshVisibleTab(frame);
  assert.equal(calls,4);
});
test('mobile history stays below holdings and waits for visibility before painting',async()=>{
  let callback,fold,draws=0,compares=0;
  const stocks={querySelector:()=>fold,append:el=>fold=el};
  const trend={closest:()=>stocks,isConnected:true,set innerHTML(v){draws++},insertAdjacentHTML(){}};
  const ctx={matchMedia:()=>({matches:true}),sb:{rpc:async()=>({data:[]})},
    SssPerformance:{compare(){compares++}},
    IntersectionObserver:class{constructor(fn){callback=fn} observe(el){assert.equal(el,trend)} disconnect(){}},
    document:{getElementById:id=>id==='myTrend'?trend:null,querySelectorAll:()=>[],
      createElement:tag=>({tag,append(el){this.child=el}})}};
  vm.runInNewContext(fs.readFileSync(require.resolve('../asset-history.js'),'utf8'),ctx);
  await ctx.SssHistory.refresh();
  assert.equal(fold.tag,'details');
  assert.equal(fold.child,trend);
  assert.equal(compares,1);
  callback([{isIntersecting:false}]);
  assert.equal(draws,0);
  callback([{isIntersecting:true}]);
  assert.equal(draws,1);
});
test('dashboard redraws only panels affected by trades or prices',()=>{
  const html=fs.readFileSync(require.resolve('../index.html'),'utf8');
  const calls=[], ctx={window:{},globalPriceMap:{},mobileHomeQuery:{matches:true},renderDashboardPresentationOrder(){}};
  for(const name of ['Metrics','PicksTable','MemberBars','Notices','TradesTable'])
    ctx['render'+name]=()=>calls.push(name);
  vm.runInNewContext(html.slice(html.indexOf('function renderDashboard('),html.indexOf('function renderPortfolioOverview(')),ctx);
  const data={members:[],picks:[],allPicks:[],trades:[]};
  ctx.renderDashboard(data);
  assert.equal(calls.splice(0).length,5);
  ctx.renderDashboard(structuredClone(data),data);
  assert.equal(calls.length,0);
  ctx.globalPriceMap.a=100;
  ctx.renderDashboard(data,data);
  assert.deepEqual(calls.splice(0),['PicksTable','MemberBars']);
  ctx.renderDashboard({...data,trades:[1]},data);
  assert.deepEqual(calls,['TradesTable']);
});
test('mobile limits completed reads and expires them while idle',async()=>{
  const {api,ctx}=start();
  ctx.window.matchMedia=()=>({matches:true});
  let timer;
  ctx.window.setTimeout=fn=>timer=fn;
  for(let i=0;i<17;i++)await api.read(i,100,()=>i);
  assert.equal(await api.read(1,100,()=>99),1);
  assert.equal(await api.read(0,100,()=>99),99);
  ctx.now+=101;
  timer();
  ctx.now=10;
  assert.equal(await api.read(16,100,()=>99),99);
});
function start(){
  const ctx={window:{},URL,structuredClone,Date:{now:()=>ctx.now},now:10,
    location:{href:'https://example.org/',reload:()=>ctx.reload=true},
    document:{getElementById:()=>null},fetch:async()=>({ok:true})};
  vm.runInNewContext(code,ctx);
  const api=ctx.window.SssRuntime;
  api.identify('first');
  return {api,ctx};
}
test('in-flight reads coalesce, consumers get isolated copies, TTL expires',async()=>{
  const {api,ctx}=start();
  let count=0;
  const read=()=>api.read('rows',100,async()=>({n:++count}));
  const [one,two]=await Promise.all([read(),read()]);
  one.n=0;assert.equal(two.n,1);
  assert.equal((await read()).n,1);
  ctx.now+=101;
  assert.equal((await read()).n,2);
});
test('failed queries retry and late results cannot cross accounts',async()=>{
  const {api,ctx}=start();
  await assert.rejects(api.read('a',100,()=>Promise.reject(Error('offline'))));
  await api.read('a',100,()=>({error:true}));
  assert.equal(await api.read('a',100,()=>5),5);
  const pending=api.read('b',100,()=>42);
  api.identify('next');
  await assert.rejects(pending,/Session changed/);
  assert.equal(ctx.reload,true);
  assert.equal(await api.read('a',100,()=>7),7);
});
test('only read-only routes can be retained; mutations evict views',async()=>{
  const {api,ctx}=start();
  const frame=()=>({validUntil:100,epoch:api.epoch,contentWindow:{location:{href:'x'},sssResume(){}},
    style:{cssText:'flex:1'},getBoundingClientRect:()=>({width:375,height:720}),
    classList:{contains:()=>false,add(){}},contentDocument:{querySelectorAll:()=>[],body:{classList:{contains:()=>false}}},
    removeAttribute(){},remove(){this.removed=true},cloneNode:frame});
  const home=frame();
  ctx.window.matchMedia=()=>({matches:true});
  let timer;
  ctx.window.setTimeout=fn=>timer=fn;
  const old=frame();
  old.validUntil=300010;
  const a=api.swap(old,'index','members','members.html',false).next;
  const b=api.swap(a,'members','picks','picks.html',false).next;
  api.swap(b,'picks','top-picks','top-picks.html',false);
  assert.equal(old.removed,undefined);
  assert.equal(a.removed,true);
  ctx.now+=120000;
  timer();
  assert.ok(old.removed && a.removed && b.removed);
  ctx.now=10;
  const first=api.swap(home,'index','members','members.html',false);
  assert.equal(home.inert,true);
  assert.equal(home.style.visibility,'hidden');
  assert.equal(home.style.width,'375px');
  assert.equal(api.swap(first.next,'members','more','more.html',false),null);
  assert.equal(home.removed,undefined);
  const back=api.swap(first.next,'members','index','index.html',false);
  assert.equal(back.next,home);
  assert.equal(home.inert,false);
  assert.equal(home.style.cssText,'flex:1');
  assert.equal(back.saved,true);
  for(const name of ['sss_corporate_actions_version','sss_corporate_positions','sss_corporate_actions_list']){
    await api.request('/rest/v1/rpc/'+name,{method:'POST',body:'{}'});
    assert.equal(first.next.removed,undefined);
    assert.equal(api.epoch,home.epoch);
  }
  await api.request('/rest/v1/rpc/sss_trade_desk',{method:'POST',body:JSON.stringify({p:{}})});
  assert.equal(first.next.removed,undefined);
  await api.request('/rest/v1/schedules',{method:'PATCH'});
  assert.equal(first.next.removed,true);
  assert.equal(api.swap(home,'index','members?desk=1&side=buy','order',false),null);
});
test('Toss refresh status preserves tabs while a sync request invalidates them',async()=>{
  const {api}=start();
  const epoch=api.epoch;
  const call=p_request=>api.request('/rest/v1/rpc/sss_toss_refresh',{
    method:'POST',body:JSON.stringify({p_request})
  });
  await call(false);
  assert.equal(api.epoch,epoch);
  await call(true);
  assert.equal(api.epoch,epoch+1);
});
test('corporate action changes still evict cached views',async()=>{
  const {api}=start();
  const epoch=api.epoch;
  await api.request('/rest/v1/rpc/sss_apply_bonus',{method:'POST'});
  assert.equal(api.epoch,epoch+1);
});
test('history and display reads exclude financial authority and order RPCs',()=>{
  for(const file of ['members.html','index.html','picks.html','js/top-picks.js']){
    const source=require('./page-source.cjs')(file);
    assert.doesNotMatch(source,/sharedRead[^\n]+(?:sss_trade_desk|sss_toss_money|sss-limit-order)/);
  }
});

test('mobile Home survives a settings visit but expires and is cleared on writes',async()=>{
  const {api,ctx}=start();
  ctx.window.matchMedia=()=>({matches:true});
  const frame=()=>({validUntil:300010,epoch:api.epoch,contentWindow:{location:{href:'x'},sssResume(){}},
    style:{},getBoundingClientRect:()=>({width:320,height:568}),
    classList:{contains:()=>false,add(){}},contentDocument:{querySelectorAll:()=>[],body:{classList:{contains:()=>false}}},
    removeAttribute(){},remove(){this.removed=true},cloneNode:frame});
  const home=frame();
  const settings=api.swap(home,'index','more','more.html',false).next;
  assert.equal(api.swap(settings,'more','index','index.html',false).next,home);
  assert.ok(settings.removed);
  const next=api.swap(home,'index','more','more.html',false).next;
  ctx.now+=120001;
  assert.equal(api.swap(next,'more','index','index.html',false),null);
  assert.ok(home.removed);
  const other=frame();
  api.swap(other,'index','more','more.html',false);
  await api.request('/rest/v1/schedules',{method:'PATCH'});
  assert.ok(other.removed);
});
