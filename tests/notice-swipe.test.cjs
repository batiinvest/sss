const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const src=fs.readFileSync(require.resolve('../app.html'),'utf8');
function fixture(){
 const els={},state={};let deleted=0;
 function element(){
  const events={},classes=new Set();
  return {style:{setProperty(){}},classList:{add:x=>classes.add(x),remove:x=>classes.delete(x),toggle:(x,v)=>{if(v)classes.add(x);else classes.delete(x);return v}},
    offsetWidth:300,append(...nodes){this.children=nodes},setAttribute(){},setPointerCapture(){},
    addEventListener(k,f){events[k]=f},fire(type,x,y){events[type]({type,clientX:x,clientY:y,target:{closest:()=>false},pointerId:1,isPrimary:true,button:0})}};
 }
 const ctx={document:{createElement:element},noticePanel:element(),noticeEl:k=>els[k]??=element(),noticeUid:'me',noticeState:state,
  setTimeout:()=>1,clearTimeout(){},loadNoticeState(){},saveNoticeState:()=>true,updateNotices(){},inboxData:{}};
 vm.runInNewContext(src.slice(src.indexOf('let closeSwipedNotice'),src.indexOf('function noticeCard('))+src.slice(src.indexOf('function dismissNotices('),src.indexOf('function showNoticeView(')),ctx);
 const card=element(),wrap=ctx.swipeNotice(card,{click(){deleted++}});
 function drag(dx,dy=0,end='pointerup'){
  card.fire('pointerdown',260,30);card.fire('pointermove',260-dx,30+dy);card.fire(end,260-dx,30+dy);
 }
 return {drag,action:wrap.children[1],count:()=>deleted,els,state,ctx};
}
test('swipe ignores vertical scroll, diagonal gestures, taps, cancellation and right drags',()=>{
 const f=fixture();
 for(const dx of [0,5,-180])f.drag(dx);
 f.drag(180,200);f.drag(200,0,'pointercancel');f.drag(200,0,'lostpointercapture');
 assert.equal(f.count(),0);assert.ok(f.action.disabled);
});
test('short swipe exposes delete and can be reversed; long swipe deletes once',()=>{
 const f=fixture();f.drag(60);assert.equal(f.action.disabled,false);
 f.drag(-65);assert.ok(f.action.disabled);assert.equal(f.count(),0);
 f.drag(180);assert.equal(f.count(),1);
});
test('undo restores consecutive removals, preserves read state and respects subsequent changes',()=>{
 const {state,els,ctx}=fixture();state.a={read:7};
 for(const id of ['a','b','c'])ctx.dismissNotices([{id,time:42}],false);
 assert.equal(state.a.removed,true);assert.match(els.Deleted.textContent,/3건/);
 state.c.removedAt++;els.Restore.onclick();
 assert.equal(state.a.read,7);assert.ok(!state.a.removed&&!state.b.removed);assert.ok(state.c.removed);
});
