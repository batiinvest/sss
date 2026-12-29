const test=require('node:test');
const assert=require('node:assert/strict');
const vm=require('./helpers/page-vm.cjs');
const read=file=>require('node:fs').readFileSync(require.resolve('../js/'+file),'utf8');

function inbox(store=new Map(),uid='me',href='https://example.org/app.html'){
  const nodes={},badges=[{},{}],worker=[],calls=[];
  const node=id=>nodes[id]??={children:[],dataset:{},querySelector(){},addEventListener(){},
    showModal(){this.open=true},focus(){},replaceChildren(){this.children=[]},append(x){this.children.push(x)}};
  const bells=badges.map(b=>({querySelector:()=>b,setAttribute(){}}));
  const data={items:[],unread:0,actionsEnabled:true};
  const ctx=vm.createContext({URL,location:{href},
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

test('opening clears both badges but preserves unread messages',async()=>{
  const store=new Map();
  const {node,ctx,deliver,calls,worker,badges}=inbox(store);
  await deliver('a','b');
  assert.equal(worker.at(-1),2);
  const opening=ctx.openNotices();
  assert.ok(badges.every(b=>b.hidden));
  await opening;
  assert.equal(worker.at(-1),0);
  assert.equal(node('noticeCount').textContent,'안 읽음 2');
  ctx.showNoticeView('unread');
  assert.equal(node('noticeItems').children.filter(x=>x.unread).length,2);
  assert.equal(node('noticeRead').hidden,false);
  assert.ok(calls.every(action=>action===undefined));
  node('noticePanel').open=false;
  await deliver('c','a','b');
  assert.ok(badges.every(b=>!b.hidden&&b.textContent===1));
  assert.equal(worker.at(-1),1);
  const reload=inbox(store);
  await reload.deliver('c','a','b');
  assert.equal(reload.worker.at(-1),1);
  const other=inbox(store,'other');
  await other.deliver('a','b');
  assert.equal(other.worker.at(-1),2);
});

test('settings preserve badges until the list is visible',async()=>{
  const {ctx,worker,deliver}=inbox();
  await deliver('a');
  await ctx.openNotices(true);
  assert.equal(worker.at(-1),1);
  ctx.showNoticeSettings(false);
  assert.equal(worker.at(-1),0);
  await deliver('b','a');
  assert.equal(worker.at(-1),0);
  await deliver('b');
  assert.equal(worker.at(-1),0);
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

test('search scopes read and delete to matching visible rows without restoring the badge',async()=>{
 const {ctx,node,worker,deliver}=inbox();
 await deliver('a','b');
 await ctx.openNotices();
 vm.runInContext("inboxData.items[0].detail={title:'정기 모임'};inboxData.items[1].detail={title:'공지'}",ctx);
 node('noticeSearch').value='정기';
 node('noticeSearch').oninput();
 assert.equal(node('noticeTotal').textContent,'검색 1건');
 assert.equal(worker.at(-1),0);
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

test('pinned first, unread next, then read with stable order and matched category totals',async()=>{
 const {ctx,node,deliver}=inbox();
 const tabs=['all','unread','study','trade','news'].map(filter=>({dataset:{filter},textContent:filter,setAttribute(){}}));
 node('noticeTabs').children=tabs;
 ctx.pinned=x=>x.id==='pin';
 await deliver('read','unread','pin','old');
 await ctx.openNotices();
 vm.runInContext(`
   inboxData.items.forEach(x=>{
    x.seen=x.id!=='unread';
    x.detail={title:x.id==='read'?'다른 내용':'공지 검색'};
    if(x.id==='old')x.created=new Date(Date.now()-35*86400000).toISOString();
   });
   updateNotices(inboxData);
 `,ctx);
 const order=()=>node('noticeItems').children.filter(x=>x.id).map(x=>x.id);
 assert.deepEqual(order(),['pin','unread','read']);
 node('noticeSearch').value='검색';node('noticeSearch').oninput();
 assert.deepEqual(order(),['pin','unread']);
 assert.deepEqual(tabs.map(t=>t.textContent),['all 2','unread 1','study 0','trade 0','news 2']);
 assert.match(node('noticePast').textContent,/1건/);
 node('noticeSearch').value='없음';node('noticeSearch').oninput();
 assert.equal(node('noticeClear').hidden,false);
 assert.match(node('noticePast').textContent,/0건/);
 assert.equal(node('noticeCount').textContent,'안 읽음 1');
 node('noticeClear').onclick();
 assert.deepEqual(order(),['pin','unread','read']);
});
test('device quiet changes persist automatically and roll back on invalid times or failed saves',async()=>{
 const {ctx,node}=inbox();
 let saved,fail=false;
 ctx.Response=Response;
 ctx.caches={open:async()=>({match:async()=>saved&&{json:async()=>saved},
  put:async(key,response)=>{if(fail)throw Error();saved=await response.json()}})};
 await ctx.loadQuietHours();
 const change=async(name,key,value)=>{const el=node('notice'+name);el[key]=value;await el.onchange()};
 await change('Mute','checked',true);
 await change('From','value','23:15');
 await change('Except','checked',false);
 assert.deepEqual(saved,{enabled:true,from:'23:15',until:'08:00',except:false});
 await change('Until','value','23:15');
 assert.equal(node('noticeUntil').value,'08:00');
 fail=true;
 await change('Mute','checked',false);
 assert.equal(node('noticeMute').checked,true);
 assert.match(node('noticeStatus').textContent,/복원/);
 fail=false;
 await change('Mute','checked',false);
 await ctx.loadQuietHours();
 assert.equal(node('noticeMute').checked,false);
 assert.equal(node('noticeFrom').value,'23:15');
});

test('push click reads only the matching event and retries a failed write',async()=>{
 const events={},request='12345678-1234-1234-1234-123456789abc';
 let notification,href,work;
 const self={addEventListener:(name,fn)=>events[name]=fn,
   registration:{scope:'https://example.org/',showNotification:(_,options)=>notification=options},
   clients:{matchAll:async()=>[],openWindow:async url=>{href=url}}};
 vm.runInNewContext(read('../sw.js'),{self,URL});
 const waitUntil=p=>work=p;
 events.push({data:{json:()=>({kind:'filled',request})},waitUntil});
 await work;
 events.notificationclick({notification:{...notification,close(){}},waitUntil});
 await work;
 assert.equal(new URL(href).searchParams.get('openedNotice'),'filled.'+request);
 const {ctx,worker}=inbox(new Map(),'me',href);
 ctx.history={replaceState:(_,__,url)=>ctx.location.href=url.href};
 const created=new Date().toISOString(),writes=[];
 const items=['broadcast','filled'].map(kind=>({id:kind+'-event',kind,request_id:request,created,seen:false}));
 ctx.sb.rpc=async(_,{p})=>{
   if(p.action==='read'){
     writes.push(p.id);
     if(writes.length===1)return {error:{}};
     items.find(x=>x.id===p.id).seen=true;
   }
   return {data:{items,unread:items.filter(x=>!x.seen).length}};
 };
 await assert.rejects(ctx.noticeFetch());
 assert.match(ctx.location.href,/openedNotice/);
 await ctx.noticeFetch();
 assert.deepEqual(writes,['filled-event','filled-event']);
 assert.deepEqual(items.map(x=>x.seen),[false,true]);
 assert.equal(worker.at(-1),1);
 assert.doesNotMatch(ctx.location.href,/openedNotice/);
 await ctx.noticeFetch();
 assert.equal(writes.length,2);
});
