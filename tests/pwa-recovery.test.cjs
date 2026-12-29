const test=require('node:test');
const assert=require('node:assert/strict');
const vm=require('./helpers/page-vm.cjs');
const read=file=>require('node:fs').readFileSync(file,'utf8');

test('order steps distinguish uncertain delivery, partial fills and terminal orders',()=>{
  const source=read('js/portfolio-desk.js');
  const progress=vm.runInNewContext(source.slice(0,source.indexOf('function setupTradeDesk'))+';orderProgress');
  const done=x=>progress(x).split('class="done"').length-1;
  assert.equal(done({state:'pending'}),1);
  assert.equal(done({state:'approved',delivery:'unknown'}),2);
  assert.equal(done({state:'approved',delivery:'accepted'}),3);
  assert.equal(done({state:'filled'}),5);
  assert.match(progress({state:'closed',executed:2}),/장부 반영 일부/);
  for(const state of ['closed','rejected','cancelled'])assert.doesNotMatch(progress({state}),/class="active"/);
});

test('resume retries a failed session read, coalesces events and clears a switched account',async()=>{
  const events={},button={},banner={querySelector:()=>button},body={};
  const addEventListener=(key,fn)=>events[key]=fn;
  let calls=0,reloads=0,response={error:Error('offline')};
  const ctx={document:{body,addEventListener,getElementById:()=>banner},window:{addEventListener},
    sessionStorage:{removeItem(){}},location:{reload(){reloads++}},
    sb:{auth:{getSession:async()=>{calls++;return response},onAuthStateChange(){}}}};
  vm.runInNewContext(read('js/app-bootstrap.js'),ctx);
  ctx.watchAppSession('one');
  await Promise.all([events.visibilitychange(),events.online()]);
  assert.equal(calls,1);
  assert.equal(banner.hidden,false);
  response={data:{session:{user:{id:'one'}}}};
  await button.onclick();
  assert.equal(banner.hidden,true);
  assert.equal(reloads,0);
  response.data.session.user.id='two';
  await events.visibilitychange();
  assert.equal(body.hidden,true);
  assert.equal(reloads,1);
});

test('a test push records only the device timestamp and notifies open windows',async()=>{
  const events={},messages=[],cache=new Map();
  const scope='https://example.test/sss/';
  const ctx={URL,Response,caches:{open:async()=>({put:(k,v)=>cache.set(k,v),match:k=>cache.get(k)})},
    self:{registration:{scope,showNotification(){}},addEventListener:(k,f)=>events[k]=f,
      clients:{matchAll:async()=>[{postMessage:m=>messages.push(m)}]}}};
  vm.runInNewContext(read('sw.js'),ctx);
  let work;
  events.push({data:{json:()=>({kind:'study_test'})},waitUntil:p=>work=p});
  await work;
  const at=Number(await cache.get(scope+'last-test-push').text());
  assert.ok(at>0);
  assert.equal(messages.find(x=>x.type==='sss-test-push').at,at);
});
