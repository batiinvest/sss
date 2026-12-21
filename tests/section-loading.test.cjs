const test=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const read=file=>require('node:fs').readFileSync(file,'utf8');
function section(file,start,end){
  const source=read(file),a=source.indexOf(start),b=source.indexOf(end,a+1);
  assert.ok(a>=0&&b>a,file+' '+start);
  return source.slice(a,b);
}
function fixture(){
  const fields=new Map();
  const element=()=>({
    value:'',style:{},children:[],innerHTML:'',textContent:'',
    setAttribute(k,v){this[k]=v},addEventListener(k,v){this[k]=v},
    append(child){this.children.push(child)},
    replaceChildren(...children){this.children=children;this.innerHTML='';this.textContent=''},
    get firstChild(){return this.children[0]}
  });
  const get=id=>{if(!fields.has(id))fields.set(id,element());return fields.get(id)};
  const ctx=vm.createContext({document:{getElementById:get,querySelector:get,createElement:element,addEventListener(){}},
    console:{error(){}},window:{addEventListener(){}},setInterval(){},URLSearchParams});
  const run=source=>vm.runInContext(source,ctx);
  run(read('js/view-state.js'));
  return {ctx,run,get};
}

test('history filters show pending, ignore late data, and retry only the failed page',async()=>{
  const {ctx,get,run}=fixture(),calls=[];
  Object.assign(ctx,{historyRequest:0,fetchTradeHistory:({page})=>{
    const q=Promise.withResolvers();calls.push({...q,page});return q.promise;
  }});
  run(section('trade.html','function renderTrades(trades)','document.sssInitialLoad'));
  const first=ctx.filterTrades(0),second=ctx.filterTrades(2);
  const panel=()=>get('historyStatus').firstChild;
  assert.equal(panel().className,'view-state view-loading');
  assert.equal(get('mobileTradeHistory').innerHTML,'');
  calls[0].resolve({data:[],count:0});await first;
  assert.equal(get('tradesTbody').innerHTML,'');
  calls[1].reject(Error('offline'));await second;
  assert.equal(panel().role,'alert');
  const retry=panel().firstChild.onclick();
  assert.equal(calls[2].page,2);
  calls[2].resolve({count:0,data:[]});await retry;
  assert.match(get('mobileTradeHistory').innerHTML,/내역이 없습니다/);
});

test('autocomplete removes old options before debounce and distinguishes errors from no results',async()=>{
  const {ctx,run,get}=fixture();
  run(read('js/db.js'));
  const input=get('input'),box=get('box');
  Object.assign(ctx,{setTimeout:fn=>ctx.pending=fn,clearTimeout(){},
    searchStockPrices:async()=>{throw Error('offline')}});
  ctx.bindStockSearch(input,box,()=>{});
  box.innerHTML='previous';input.value='test';input.input();
  assert.match(box.innerHTML,/sss-inline-wait/);
  assert.doesNotMatch(box.innerHTML,/previous/);
  await ctx.pending();
  assert.equal(box.firstChild.role,'alert');
  ctx.searchStockPrices=async()=>[];
  input.input();await ctx.pending();
  assert.match(box.innerHTML,/검색 결과 없음/);
});

test('initial desk load waits for the order read and retry sends no order command',async()=>{
  const {ctx,run,get}=fixture(),calls=[];
  const q=Promise.withResolvers();
  Object.assign(ctx,{requireAuth:async()=>true,loadLedger:async()=>{},requestView:true,tradeView:false,
    fundParams:new URLSearchParams('desk=1&side=buy'),renderMemberCards(){},refreshMemberPrices:async()=>{},
    sb:{rpc:(name,{p})=>{calls.push([name,JSON.stringify(p)]);return q.promise}}});
  run(read('js/portfolio-desk.js'));
  const data=read('js/portfolio-data.js');
  run(data.slice(data.indexOf('async function init()')));
  let done=false;
  const init=ctx.init().then(ok=>{done=true;return ok});
  await new Promise(setImmediate);
  assert.equal(done,false);
  assert.equal(get('deskMsg').firstChild.role,'status');
  q.resolve({error:Error('offline')});
  assert.equal(await init,false);
  const failure=get('deskMsg').firstChild;
  assert.equal(failure.role,'alert');
  await failure.firstChild.onclick();
  assert.deepEqual(calls,[['sss_trade_desk','{}'],['sss_trade_desk','{}']]);
});

test('presentation read errors appear outside the desktop-only table with a retry',async()=>{
  const {ctx,run,get}=fixture();
  Object.assign(ctx,{requireAuth:async()=>({user:{id:'test'}}),StudyTools:{init(){}},checkDBConnection(){},
    loadPresentationPageData:async()=>{throw Error('offline')}});
  run(section('js/presentation-history.js','async function init()','async function loadPresentationPageData'));
  assert.equal(await ctx.init(),false);
  const box=get('historyLoadError');
  assert.equal(box.hidden,false);
  assert.equal(box.firstChild.role,'alert');
  assert.equal(box.firstChild.firstChild.textContent,'다시 조회');
  assert.match(read('presentations.html'),/id="historyLoadError"[^]*id="mobilePresentationList"[^]*desktop-history-shell-on-mobile/);
});

test('dispatch history retains previous entries while waiting for the DB',async()=>{
  const {ctx,run,get}=fixture(),q=Promise.withResolvers();
  ctx.sb={rpc:()=>q.promise};
  get('dispatchLog').innerHTML='old';
  run(section('admin.html','function setupNoticeDesk()','async function init()'));
  ctx.setupNoticeDesk();
  assert.equal(get('dispatchSummary').firstChild.role,'status');
  assert.equal(get('dispatchLog').innerHTML,'old');
  q.reject(Error('offline'));await new Promise(setImmediate);
  assert.equal(get('dispatchSummary').firstChild.role,'alert');
  assert.equal(get('dispatchRefresh').disabled,false);
});

test('past study rates have one local status, and retry only missing quotes',async()=>{
  const {ctx,get,run}=fixture(),host=get('rates'),queries=[];
  host.isConnected=true;
  host.prepend=node=>{host.status=node;node.remove=()=>{host.status=null}};
  host.querySelectorAll=()=>[];
  ctx.fetchPriceMapByCodes=async(codes,options)=>{
    queries.push([codes.join(','),options.strict]);
    if(queries.length===1)throw Error('offline');
    return {A:{price:1}};
  };
  run(section('schedule-calendar.html','const recordPrices=','function renderRecords('));
  const rows=[{stock_code:'A'},{stock_code:'A'}];
  const pending=ctx.fillRecordRates(host,rows);
  assert.equal(host.status.firstChild.role,'status');
  await pending;
  assert.equal(host.status.firstChild.role,'alert');
  await host.status.firstChild.firstChild.onclick();
  await ctx.fillRecordRates(host,rows);
  assert.equal(host.status,null);
  assert.deepEqual(queries,[['A',true],['A',true]]);
});

test('personal and fund charts have placeholders, and a failed refresh can be retried',async()=>{
  for(const [file,id] of [['index.html','myTrend'],['js/portfolio-render.js','fundTrend']]){
    assert.match(read(file),new RegExp('id="'+id+'" class="asset-trend"><span class="view-state view-loading"'));
  }
  const {ctx,get,run}=fixture(),chart=get('fundTrend'),q=Promise.withResolvers();
  ctx.document.getElementById=id=>id==='fundTrend'?chart:null;
  ctx.document.querySelectorAll=()=>[];
  chart.querySelector=s=>s==='.view-error'&&chart.firstChild?.role==='alert'?chart.firstChild:null;
  ctx.sb={rpc:async()=>({error:true})};
  run(read('asset-history.js'));
  await ctx.SssHistory.refresh();
  assert.equal(chart.firstChild.role,'alert');
  ctx.sb.rpc=()=>q.promise;
  const retry=chart.firstChild.firstChild.onclick();
  assert.equal(chart.firstChild.role,'status');
  q.resolve({error:true});
  await retry;
  assert.equal(chart.firstChild.role,'alert');
});

test('history waits for both reads, including failures, without a second toggle read',async()=>{
  const {ctx,run,get}=fixture(),calls=[];
  const dispatch=Promise.withResolvers(),audit=Promise.withResolvers();
  Object.assign(ctx,{currentUserIsAdmin:false,requireAuth:async()=>true,isAdmin:async()=>true,
    checkDBConnection(){},location:{search:'?view=history'},fetchAllTrades:async()=>[],navigator:{onLine:true},
    sb:{rpc:name=>{
      calls.push(name);
      if(name==='sss_notice_admin')return dispatch.promise;
      if(name==='sss_recent_changes')return audit.promise;
      return Promise.resolve({data:{}});
    }}});
  run(read('js/admin-operations.js'));
  run(section('admin.html','function setupNoticeDesk','function applyAdminUI'));
  let done=false;
  const result=ctx.init().then(ok=>{done=true;return ok});
  await new Promise(setImmediate);
  assert.equal(get('opsStatus').firstChild.role,'status');
  assert.equal(get('dispatchSummary').firstChild.role,'status');
  dispatch.reject(Error('offline'));
  await new Promise(setImmediate);
  assert.equal(done,false);
  audit.resolve({error:true});
  assert.equal(await result,false);
  get('ops').ontoggle();
  assert.equal(calls.length,3);
  assert.equal(get('opsAudit').firstChild.role,'alert');
});

test('sidebar waits for both ledger sources and restores amounts after retry',async()=>{
  const {ctx,run,get}=fixture(),read=Promise.withResolvers();
  for(const key of ['sideCash','sideInvested'])Object.assign(get(key),{textContent:'—',parentElement:{}});
  get('nav-admin').classList={toggle(){}};
  let result=read.promise;
  Object.assign(ctx,{BASE_AMOUNT:10000,isAdmin:async()=>true,getCurrentMember:async()=>({name:'test',base_amount:10000}),
    sb:{from:()=>({select:()=>({eq:()=>result})})},buildMemberPortfolioValuation:()=>({totalCost:10000,cash:20000}),
    console:{warn(){}}});
  run(section('js/config.js','async function initSidebarAuth','// ── 햄버거'));
  const init=ctx.initSidebarAuth();
  await new Promise(setImmediate);
  assert.equal(get('sideCash').parentElement.hidden,true);
  assert.equal(get('sideStatus').firstChild.role,'status');
  read.reject(Error('offline'));
  await init;
  result=Promise.resolve({data:[]});
  await get('sideStatus').firstChild.firstChild.onclick();
  assert.equal(get('sideCash').textContent,'2만원');
  assert.equal(get('sideCash').parentElement.hidden,false);
});

test('home sync and order count provide a local retry on failure',async()=>{
  const {ctx,run,get}=fixture(),q=Promise.withResolvers();
  let calls=0;
  ctx.sb={rpc:()=>{calls++;return q.promise}};
  get('tossRefreshBar').hidden=true;
  run(read('js/toss-refresh.js'));
  run(section('js/top-picks.js','async function loadOrderBadge','async function reloadIdeas'));
  const sync=ctx.setupTossRefresh(),orders=ctx.loadOrderBadge();
  assert.equal(get('tossRefreshBar').hidden,false);
  assert.equal(get('tossRefreshStatus').firstChild.role,'status');
  await get('tossRefreshButton').onclick();
  assert.equal(calls,2);
  q.reject(Error('offline'));
  await sync;
  assert.equal(await orders,false);
  assert.equal(get('tossRefreshStatus').firstChild.role,'alert');
  assert.equal(get('ideaOrderStatus').firstChild.role,'alert');
});

test('inbox preserves items and offers retry while offline',async()=>{
  const {ctx,run,get}=fixture(),q=Promise.withResolvers();
  Object.assign(ctx,{noticeEl:get,noticePanel:{showModal(){}},showNoticeView(){},showNoticeSettings(){},
    note(){},noticeFetch:()=>q.promise});
  run(section('js/app-notices.js','let noticeLoadId','async function detailPreference'));
  get('Items').innerHTML='existing';
  const pending=ctx.openNotices();
  assert.equal(get('Load').firstChild.role,'status');
  assert.equal(get('Items').innerHTML,'existing');
  q.reject(Error('offline'));
  await pending;
  assert.equal(get('Load').firstChild.role,'alert');
});

test('annual preview prevents duplicates and ignores requests after close',async()=>{
  const {ctx,run,get}=fixture(),q=Promise.withResolvers();
  let calls=0;
  Object.assign(ctx,{annualAdmin:true,annualSettlementLocked:false,fetchMembers:()=>{calls++;return q.promise}});
  run(section('settle.html','let annualRead','async function executeAnnualSettlement'));
  get('a-year').value='2026';
  const calc=ctx.calcAnnualPreview();
  await ctx.calcAnnualPreview();
  assert.equal(calls,1);
  assert.equal(get('annualStatus').firstChild.role,'status');
  ctx.closeAnnualForm();
  q.resolve([]);
  await calc;
  assert.equal(get('annualStatus').firstChild,undefined);
  assert.equal(get('annualCalculate').disabled,false);
});

test('corporate preview offers a read-only retry and releases the form',async()=>{
  const {ctx,run,get}=fixture(),q=Promise.withResolvers();
  ctx.document.querySelectorAll=()=>[get('caPreviewButton')];
  Object.assign(ctx,{caBusy:false,caElement:get,caReadForm:()=>({}),corporateRpc:name=>{
    assert.equal(name,'sss_preview_bonus');return q.promise;
  }});
  run(section('js/corporate-actions-page.js','async function caRun','async function caLoadHistory'));
  run(section('js/corporate-actions-page.js',"caElement('caForm').onsubmit","caElement('caApply').onclick"));
  get('caForm').onsubmit({preventDefault(){}});
  assert.equal(get('caPreviewStatus').firstChild.role,'status');
  q.reject(Error('offline'));await new Promise(setImmediate);
  assert.equal(get('caPreviewStatus').firstChild.role,'alert');
  assert.equal(get('caPreviewButton').disabled,false);
});

test('closing a pick during the quote read cannot populate a reopened form',async()=>{
  const {ctx,run,get}=fixture(),q=Promise.withResolvers();
  get('prev-pick-banner').querySelector=s=>({textContent:s.includes('weight')?'test':'123456'});
  ctx.sb={from:()=>({select:()=>({eq:()=>({single:()=>q.promise})})})};
  run(section('js/modal-pick.js','let quoteRead','async function open('));
  run(section('js/modal-pick.js','async function carryOver','function clearStock'));
  const pending=ctx.carryOver();
  assert.equal(get('pick-panel').inert,true);
  assert.equal(get('pick-quote-status').firstChild.role,'status');
  ctx.resetQuote();
  q.resolve({data:{price:100}});
  await pending;
  assert.equal(get('pick-input').value,'');
  assert.equal(get('pick-panel').inert,false);
});
