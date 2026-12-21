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
  function start(){
    listeners.touchstart({target:body,touches:[{clientX:0,clientY:0}]});
    listeners.touchmove({touches:[{clientX:0,clientY:100}]});
  }
  const end=()=>listeners.touchend({touches:[]});
  return {ctx,doc,frame,status,start,end,pull(){start();end()},ready:()=>ctx.onFrameReady({target:frame}),
    counts:()=>[requests,records,replacements]};
}

test('initial data blocks both pull and button, then allows one navigation',async()=>{
  const f=fixture();
  const wait=Promise.withResolvers();
  f.doc.sssInitialLoad=wait.promise;
  const ready=f.ready();
  assert.equal(f.frame['aria-busy'],'true');
  f.pull();
  await f.ctx.refreshScreenNow();
  assert.equal(f.status.hidden,true);
  assert.deepEqual(f.counts(),[0,0,0]);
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
    f.pull();
    await f.ctx.refreshScreenNow();
    assert.equal(f.status.hidden,true);
    assert.deepEqual(f.counts(),[0,0,0]);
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

test('resume and price requests suppress pulls even if started during a drag',async()=>{
  const f=fixture();
  await f.ready();
  const wait=Promise.withResolvers();
  f.frame.contentWindow.sssResume=()=>wait.promise;
  f.frame.lastRead=null;
  f.start();
  const resume=f.ctx.refreshVisibleTab(f.frame,true);
  f.end();
  f.pull();
  assert.equal(f.status.hidden,true);
  wait.resolve();
  await resume;
  f.doc.sssPriceLoading=true;
  f.pull();
  await f.ctx.refreshScreenNow();
  assert.deepEqual(f.counts(),[0,0,0]);
  f.doc.sssPriceLoading=false;
  f.pull();
  assert.equal(f.counts()[0],1);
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

test('manual refresh ignores hidden loaders and stops when a section starts loading',async()=>{
  const f=fixture();
  await f.ready();
  let visible=false;
  f.doc.querySelectorAll=()=>[{getClientRects:()=>visible?[{}]:[]}];
  f.start();
  visible=true;
  f.end();
  await f.ctx.refreshScreenNow();
  assert.deepEqual(f.counts(),[0,0,0]);
  visible=false;
  await f.ctx.refreshScreenNow();
  assert.deepEqual(f.counts(),[1,0,1]);
});
