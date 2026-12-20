const test=require('node:test'), assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const read=f=>fs.readFileSync(require.resolve('../'+f),'utf8');
function runtime(fetch){
  const ctx={window:{},document:{getElementById:()=>null},location:{reload(){},href:'https://example.test/'},URL,fetch,structuredClone,setTimeout:fn=>fn()};
  vm.runInNewContext(read('fast-tabs.js'),ctx);
  const api=ctx.window.SssRuntime;
  api.identify('one');
  return api;
}
test('one transient read retry, no replay for mutations, credentials or denied reads',async()=>{
  let calls=0;
  const api=runtime(async()=>({ok:++calls===2,status:503}));
  assert.equal((await api.request('/rest/v1/trades')).ok,true);
  assert.equal(calls,2);
  await api.request('/rest/v1/trades',{method:'POST'});
  await api.request('/rest/v1/rpc/sss_submit_trade',{method:'POST'});
  await api.request('/auth/v1/token');
  assert.equal(calls,5);
  assert.equal(api.diagnostics().length,3);
  const denied=runtime(async()=>({ok:false,status:403}));
  await denied.request('/rest/v1/members?email=private');
  assert.equal(denied.diagnostics().length,1);
  assert.ok(!JSON.stringify(denied.diagnostics()).includes('private'));
  denied.identify('two');
  assert.equal(denied.diagnostics().length,0);
});
test('failed connections have bounded retries and bounded diagnostics',async()=>{
  let count=0;
  const api=runtime(async()=>{count++;throw Error('private')});
  for(let i=0;i<32;i++)await assert.rejects(api.request('/rest/v1/trades'));
  assert.equal(count,64);
  assert.equal(api.diagnostics().length,30);
  assert.ok(!JSON.stringify(api.diagnostics()).includes('private'));
});
test('trade RPC retains calendar and discards investment snapshots',async()=>{
  const api=runtime(async()=>({ok:true}));
  const frame=()=>({epoch:api.epoch,validUntil:Date.now()+50000,contentWindow:{location:{href:'x'},sssResume(){}},
    style:{},getBoundingClientRect:()=>({width:375,height:720}),classList:{contains:()=>false,add(){}},
    contentDocument:{querySelectorAll:()=>[],body:{classList:{contains:()=>false}}},removeAttribute(){},
    remove(){this.removed=true},cloneNode:frame});
  const calendar=frame();
  const home=api.swap(calendar,'schedule-calendar','index','index.html',false).next;
  api.swap(home,'index','members','members.html',false);
  await api.request('/rest/v1/rpc/sss_submit_trade',{method:'POST'});
  assert.equal(home.removed,true);
  assert.equal(calendar.removed,undefined);
  assert.equal(calendar.epoch,api.epoch);
});
test('schedule edits compare nullable original fields and reject lost updates',async()=>{
  const calls=[];
  const query={update(){return this},eq(k,v){calls.push([k,v]);return this},is(k,v){calls.push([k,v]);return this},
    select(){return this},maybeSingle(){return {data:null}}};
  const ctx={sb:{from:()=>query}};
  vm.runInNewContext(read('js/db.js'),ctx);
  await assert.rejects(ctx.updateSchedule('s',{title:'after',location:'A'},{title:'before',location:null}),/다시 조회/);
  assert.deepEqual(calls,[['id','s'],['title','before'],['location',null]]);
});
test('admin reads one upcoming date and no historical rows',async()=>{
  const query={select(k){assert.equal(k,'event_date');return this},gte(k,v){assert.equal(v,'2026-12-20');return this},
    order(){return this},limit(n){assert.equal(n,1);return {data:[{event_date:'2026-12-21'}]}}};
  const ctx={sb:{from:()=>query}};
  vm.runInNewContext(read('js/db.js'),ctx);
  assert.equal(await ctx.fetchNextScheduleDate('2026-12-20'),'2026-12-21');
});
test('large trade view renders only 50 entries and navigates the remainder',()=>{
  const target={append(el){this.pager=el},scrollIntoView(){}};
  const ctx=vm.createContext({location:{search:''},URLSearchParams,document:{getElementById:()=>target,createElement:()=>({children:[],append(el){this.children.push(el)}})}});
  vm.runInContext(read('js/portfolio-render.js'),ctx);
  vm.runInContext('allTrades=Array.from({length:105},(_,id)=>({id}));tradeTable=rows=>rows[0].id+"-"+rows.length;renderTradeView()',ctx);
  assert.match(target.innerHTML,/^0-50/);
  target.pager.children[2].onclick();
  assert.match(target.innerHTML,/^50-50/);
  target.pager.children[2].onclick();
  assert.match(target.innerHTML,/^100-5/);
});
