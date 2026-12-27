const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const source = require('node:fs').readFileSync(require.resolve('../js/app-refresh.js'), 'utf8');

function fixture(manual = false) {
  const listeners = {}, status = {hidden:true, classList:{toggle(){}}};
  const body = {scrollTop:0, closest:()=>null};
  const doc = {
    body, documentElement:{scrollTop:0}, URL:'https://example.org/index.html',
    addEventListener:(event,fn)=>listeners[event]=fn,
    querySelector:s=>s.includes('dialog') ? null : body, getElementById:()=>null
  };
  const frame = {contentDocument:doc, contentWindow:{}, classList:{contains:()=>false}, addEventListener(){},
    setAttribute(key,value){this[key]=value},removeAttribute(key){delete this[key]}};
  let requests=0, records=0, replacements=0;
  const ctx = {
    document:{getElementById:id=>id==='page-frame'?frame:status},
    window:{addEventListener(){}}, URL, AbortController, performance,
    location:{href:'https://example.org/app.html'+(manual?'?_fresh='+Date.now():''), replace(){replacements++}},
    history:{replaceState(){}}, localStorage:{setItem(){records++}},
    setTimeout(){}, clearTimeout(){}, navigator:{onLine:true},
    canShowAdminMenu:()=>false, bindMobileGestures(){},
    fetch:async()=>{requests++;return {ok:true,text:async()=>'id="page-frame"'}}
  };
  vm.runInNewContext(source,ctx);
  function start(distance=100){
    listeners.touchstart({target:body,touches:[{clientX:0,clientY:0}]});
    listeners.touchmove({touches:[{clientX:0,clientY:distance}]});
  }
  const end=()=>listeners.touchend({touches:[]});
  return {ctx,doc,frame,status,start,end,pull(){start();end()},ready:()=>ctx.onFrameReady({target:frame}),
    counts:()=>[requests,records,replacements]};
}

test('pull waits during initial loading while explicit app reload remains available',async()=>{
  const f=fixture();
  const wait=Promise.withResolvers();
  f.doc.sssInitialLoad=wait.promise;
  const ready=f.ready();
  assert.equal(f.frame['aria-busy'],'true');
  f.start(59);f.end();
  assert.deepEqual(f.counts(),[0,0,0]);
  f.start(60);f.end();
  assert.deepEqual(f.counts(),[0,0,0]);
  await f.ctx.refreshScreenNow();
  assert.equal(f.counts()[0],1);
  wait.resolve();
  await ready;
  assert.equal(f.frame['aria-busy'],undefined);
  f.pull();
  await new Promise(setImmediate);
  f.pull();
  assert.deepEqual(f.counts(),[1,0,1]);
});

test('admin menu stays covered until the shell finishes its first overview read',async()=>{
  for(const success of [true,false]){
    const f=fixture(), wait=Promise.withResolvers();
    let reads=0;
    f.doc.getElementById=id=>id==='retryOps'?{}:null;
    f.ctx.canShowAdminMenu=()=>true;
    f.ctx.setupAdminOverview=doc=>{
      assert.equal(doc,f.doc);
      assert.equal(f.frame['aria-busy'],'true');
      reads++;
      return wait.promise;
    };
    const ready=f.ready();
    assert.ok(f.ctx.refreshBlocked(f.doc));
    assert.equal(f.frame.lastRead,undefined);
    assert.equal(f.frame['aria-busy'],'true');
    wait.resolve(success);
    await ready;
    assert.equal(reads,1);
    assert.equal(f.frame['aria-busy'],undefined);
    assert.equal(!!f.frame.lastRead,success);
  }
});

test('manual refresh finishes silently, records success and still reports failure',async()=>{
  for(const success of [true,false]){
    const f=fixture(true);
    const wait=Promise.withResolvers();
    f.doc.sssInitialLoad=wait.promise;
    const ready=f.ready();
    f.pull();
    assert.match(f.status.textContent,/새로고치는 중/);
    assert.deepEqual(f.counts(),[0,0,0]);
    wait.resolve(success);
    await ready;
    assert.equal(f.frame['aria-busy'],undefined);
    assert.equal(f.status.hidden,success);
    if(success)assert.equal(f.status.textContent,'');
    else assert.match(f.status.textContent,/못했습니다/);
    assert.deepEqual(f.counts(),[0,Number(success),0]);
  }
});

test('a late load cannot clear the loader of a replacement page',async()=>{
  const f=fixture();
  const first=Promise.withResolvers(),second=Promise.withResolvers();
  f.doc.sssInitialLoad=first.promise;
  const oldReady=f.ready();
  f.frame.contentDocument={...f.doc,sssInitialLoad:second.promise};
  const newReady=f.ready();
  first.resolve();
  await oldReady;
  assert.equal(f.frame['aria-busy'],'true');
  second.resolve();
  await newReady;
  assert.equal(f.frame['aria-busy'],undefined);
});

test('pull during a background refresh does not reload the shell or start a second read',async()=>{
  const f=fixture();
  await f.ready();
  const wait=Promise.withResolvers();
  f.frame.contentWindow.sssResume=()=>wait.promise;
  f.frame.lastRead=null;
  f.start();
  const resume=f.ctx.refreshVisibleTab(f.frame,true);
  f.doc.sssPriceLoading=true;
  f.doc.querySelectorAll=()=>[{getClientRects:()=>[{}]}];
  assert.ok(f.ctx.refreshBlocked(f.doc));
  f.end();
  wait.resolve();
  await resume;
  await new Promise(setImmediate);
  assert.deepEqual(f.counts(),[0,0,0]);
  assert.match(f.status.textContent,/이미 조회/);
});

test('settings waits for the profile and device before recording success',async()=>{
  const f=fixture(), profile=Promise.withResolvers(), device=Promise.withResolvers();
  const nodes={settingsName:{},settingsRole:{},initials:{},profileStatus:{replaceChildren(){}}};
  f.doc.getElementById=id=>nodes[id];
  Object.assign(f.ctx,{currentUserIsAdmin:true,getCurrentMember:()=>profile.promise,updateDeviceLabel:()=>device.promise});
  const ready=f.ready();
  profile.resolve({name:'테스트'});
  await new Promise(setImmediate);
  assert.equal(nodes.initials.textContent,'테스');
  assert.equal(f.frame['aria-busy'],'true');
  assert.equal(f.frame.lastRead,undefined);
  device.resolve();
  await ready;
  assert.equal(f.frame['aria-busy'],undefined);
  assert.equal(f.frame.lastRead.doc,f.doc);
});

test('order processing blocks pulls and button until completion',async()=>{
  const f=fixture();
  await f.ready();
  f.start();
  f.doc.sssOrderPending=true;
  f.end();
  f.pull();
  await f.ctx.refreshScreenNow();
  assert.deepEqual(f.counts(),[0,0,0]);
  f.doc.sssOrderPending=false;
  await f.ctx.refreshScreenNow();
  assert.deepEqual(f.counts(),[1,0,1]);
});

test('order starting during the network check cancels navigation',async()=>{
  const f=fixture();
  await f.ready();
  const refresh=f.ctx.refreshScreenNow();
  f.doc.sssOrderPending=true;
  await refresh;
  assert.deepEqual(f.counts(),[1,0,0]);
});

test('pull threshold uses one fresh view read, never shell navigation, and keeps expanded details',async()=>{
 const f=fixture(),wait=Promise.withResolvers();
 let calls=0,clears=0,detail={open:true};
 f.ctx.SssRuntime={clearReads(){clears++}};
 f.doc.querySelector=s=>s==='#homeActivity'?detail:s==='.main,main,.layout'?f.doc.body:null;
 f.doc.querySelectorAll=()=>[{getClientRects:()=>[]}]; // hidden modals on Home
 f.frame.contentWindow.sssResume=async()=>{calls++;await wait.promise;detail={open:false}};
 await f.ready();
 f.start(59);f.end();
 assert.equal(calls,0);
 f.start(60);f.end();f.pull();
 assert.equal(calls,1);
 assert.equal(clears,1);
 wait.resolve();await new Promise(setImmediate);
 assert.equal(detail.open,true);
 assert.match(f.status.textContent,/완료/);
 assert.deepEqual(f.counts(),[0,0,0]);
});
test('pull reloads just the child when no data hook exists and protects order routes',async()=>{
 const f=fixture();let reloads=0;
 f.frame.contentWindow.location={reload(){reloads++}};
 await f.ready();
 f.doc.URL='https://example.org/members.html?desk=1&side=buy';
 f.pull();assert.equal(reloads,0);
 f.doc.URL='https://example.org/more.html';
 f.pull();f.pull();assert.equal(reloads,1);
 await f.ready();
 assert.equal(f.frame.pullRequest,null);
 assert.deepEqual(f.counts(),[0,0,0]);
});
test('full refresh restores only matching account and route after data is ready',async()=>{
 const session=new Map();
 const storage={getItem:k=>session.get(k)||null,setItem:(k,v)=>session.set(k,v),removeItem:k=>session.delete(k)};
 const setup=(f,uid)=>{
   f.ctx.noticeUid=uid;f.ctx.sessionStorage=storage;
   f.ctx.document.querySelectorAll=()=>[];
   f.doc.defaultView={Event,requestAnimationFrame:fn=>fn()};
   f.doc.scrollingElement={scrollTop:0};
   const fields={'#fundSort':{value:'name',tagName:'SELECT',dispatchEvent(){this.applied=true}},
    '#salesAnalysis':{open:true},'#deskQty':{value:'private-order-input'}};
   f.doc.querySelector=s=>s==='.main,main,.layout'?f.doc.body:fields[s]||null;
   return fields;
 };
 for(const scenario of ['match','different owner','different route']){
  const f=fixture();setup(f,'a');
  f.doc.URL='https://example.org/members.html?v=1';
  f.doc.scrollingElement.scrollTop=421;
  const next=fixture(true);
  f.ctx.rememberRefreshView(new URL(next.ctx.location.href).searchParams.get('_fresh'));
  assert.doesNotMatch([...session.values()][0],/private-order-input/);
  const fields=setup(next,scenario==='different owner'?'b':'a');
  fields['#fundSort'].value='cash';fields['#salesAnalysis'].open=false;
  next.doc.URL='https://example.org/members.html?v=2'+(scenario==='different route'?'&view=trades':'');
  const wait=Promise.withResolvers();next.doc.sssInitialLoad=wait.promise;
  const ready=next.ready();
  assert.equal(next.doc.scrollingElement.scrollTop,0);
  wait.resolve();await ready;
  const match=scenario==='match';
  assert.equal(fields['#fundSort'].value,match?'name':'cash');
  assert.equal(fields['#salesAnalysis'].open,match);
  assert.equal(next.doc.scrollingElement.scrollTop,match?421:0);
  assert.equal(session.size,0);
 }
});

test('scroll restoration anchors the same visible detail after content above changes height',()=>{
 const f=fixture();
 const root=f.doc.scrollingElement={scrollTop:350};
 f.doc.defaultView={innerHeight:568,requestAnimationFrame:fn=>fn()};
 let offset=520;
 const detail={open:true,getBoundingClientRect:()=>({top:offset-root.scrollTop,height:50})};
 f.doc.querySelector=s=>s==='#monthlyPerformance'?detail:null;
 const snapshot=f.ctx.captureView(f.doc);
 root.scrollTop=0;offset+=23;detail.open=false;
 f.ctx.applyView(f.doc,snapshot);
 assert.equal(detail.open,true);
 assert.equal(detail.getBoundingClientRect().top,170);
});
