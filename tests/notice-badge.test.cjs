const test=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const read=file=>require('node:fs').readFileSync(require.resolve('../js/'+file),'utf8');

function inbox(store=new Map(),uid='me'){
  const nodes={},badges=[{},{}],worker=[],calls=[];
  const node=id=>nodes[id]??={children:[],dataset:{},querySelector(){},addEventListener(){},
    showModal(){this.open=true},focus(){},replaceChildren(){this.children=[]},append(x){this.children.push(x)}};
  const bells=badges.map(b=>({querySelector:()=>b,setAttribute(){}}));
  const data={items:[],unread:0,actionsEnabled:true};
  const ctx=vm.createContext({URL,location:{href:'https://example.org/app.html'},
    document:{getElementById:node,querySelectorAll:()=>bells,createElement:()=>({})},
    localStorage:{getItem:key=>store.get(key),setItem:(key,value)=>store.set(key,value)},
    navigator:{serviceWorker:{controller:{postMessage:m=>worker.push(m.count)}}},
    sb:{rpc:async(name,{p})=>{calls.push(p.action);return {data}}},uid,
    SssView:{pending(){}},resetSelection(){},selectionBar(){},pinned:()=>false});
  vm.runInContext(read('notice-copy.js')+'\n'+read('notice-policy.js')+'\n'+read('app-notices.js')+`
    noticeUid=uid;noticeReady=true;updateChannels=()=>{};inspectPush=async()=>{};noticeCard=x=>x;
  `,ctx);
  const deliver=(...ids)=>{
    const created=new Date().toISOString();
    data.items=ids.map(id=>({id,kind:'broadcast',created,seen:false}));
    data.unread=ids.length;
    return ctx.noticeFetch();
  };
  return {node,ctx,deliver,calls,worker,badges};
}

test('opening the inbox preserves unread totals on bells and app badge',async()=>{
  const store=new Map();
  const {node,ctx,deliver,calls,worker,badges}=inbox(store);
  await deliver('a','b');
  assert.equal(worker.at(-1),2);
  const opening=ctx.openNotices();
  assert.ok(badges.every(b=>!b.hidden&&b.textContent===2));
  await opening;
  assert.equal(worker.at(-1),2);
  assert.equal(node('noticeCount').textContent,'안 읽음 2');
  ctx.showNoticeView('unread');
  assert.equal(node('noticeItems').children.filter(x=>x.unread).length,2);
  assert.equal(node('noticeRead').hidden,false);
  assert.ok(calls.every(action=>action===undefined));
  node('noticePanel').open=false;
  await deliver('c','a','b');
  assert.ok(badges.every(b=>!b.hidden&&b.textContent===3));
  assert.equal(worker.at(-1),3);
  const reload=inbox(store);
  await reload.deliver('c','a','b');
  assert.equal(reload.worker.at(-1),3);
  const other=inbox(store,'other');
  await other.deliver('a','b');
  assert.equal(other.worker.at(-1),2);
});

test('settings and returning to the list preserve badges until read',async()=>{
  const {ctx,worker,deliver}=inbox();
  await deliver('a');
  await ctx.openNotices(true);
  assert.equal(worker.at(-1),1);
  ctx.showNoticeSettings(false);
  assert.equal(worker.at(-1),1);
  await deliver('b','a');
  assert.equal(worker.at(-1),2);
  await deliver('b');
  assert.equal(worker.at(-1),1);
  await deliver();
  assert.equal(worker.at(-1),0);
});

test('a late response after closing the inbox cannot dismiss unseen arrivals',async()=>{
  const {ctx,node,worker,deliver}=inbox();
  await deliver('a');
  const q=Promise.withResolvers();
  ctx.sb.rpc=()=>q.promise;
  const opening=ctx.openNotices();
  node('noticePanel').open=false;
  q.resolve({data:{items:[{id:'b',kind:'broadcast',created:new Date().toISOString()}],unread:1}});
  await opening;
  assert.equal(worker.at(-1),1);
});

test('search scopes read and delete to matching visible rows without clearing the badge',async()=>{
 const {ctx,node,worker,deliver}=inbox();
 await deliver('a','b');
 await ctx.openNotices();
 vm.runInContext("inboxData.items[0].detail={title:'정기 모임'};inboxData.items[1].detail={title:'공지'}",ctx);
 node('noticeSearch').value='정기';
 node('noticeSearch').oninput();
 assert.equal(node('noticeTotal').textContent,'검색 1건');
 assert.equal(worker.at(-1),2);
 let marked,removed;
 ctx.markItems=ids=>{marked=ids.join()};
 ctx.dismissNotices=rows=>{removed=rows.map(x=>x.id).join()};
 await node('noticeRead').onclick();
 node('noticeClean').onclick();
 assert.equal(marked,'a');assert.equal(removed,'a');
 node('noticeGot').onclick();
 node('noticeSearch').value='';
 node('noticeSearch').oninput();
 assert.equal(node('noticeTip').hidden,true);
 assert.equal(node('noticeTotal').textContent,'알림 2건');
});
