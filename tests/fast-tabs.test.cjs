const test=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const code=fs.readFileSync(require.resolve('../fast-tabs.js'),'utf8');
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
  const {api}=start();
  const frame=()=>({validUntil:100,epoch:api.epoch,contentWindow:{location:{href:'x'},sssResume(){}},
    style:{},classList:{contains:()=>false,add(){}},contentDocument:{querySelectorAll:()=>[],body:{classList:{contains:()=>false}}},
    removeAttribute(){},remove(){this.removed=true},cloneNode:frame});
  const home=frame();
  const first=api.swap(home,'index','members','members.html',false);
  assert.equal(home.style.display,'none');
  assert.equal(api.swap(first.next,'members','more','more.html',false),null);
  assert.equal(home.removed,undefined);
  const back=api.swap(first.next,'members','index','index.html',false);
  assert.equal(back.next,home);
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
test('corporate action changes still evict cached views',async()=>{
  const {api}=start();
  const epoch=api.epoch;
  await api.request('/rest/v1/rpc/sss_apply_bonus',{method:'POST'});
  assert.equal(api.epoch,epoch+1);
});
test('history and display reads exclude financial authority and order RPCs',()=>{
  for(const file of ['members.html','index.html','picks.html','js/top-picks.js']){
    const source=fs.readFileSync(require.resolve('../'+file),'utf8');
    assert.doesNotMatch(source,/sharedRead[^\n]+(?:sss_trade_desk|sss_toss_money|sss-limit-order)/);
  }
});
