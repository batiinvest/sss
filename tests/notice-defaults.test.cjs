const test=require('node:test'),assert=require('node:assert/strict'),vm=require('./helpers/page-vm.cjs'),fs=require('node:fs');
function setup(permission,{owner,choice,existing=false,error,ios=false}={}){
 const values=new Map([['sss-notice-owner',owner],['sss-push-choice:me',choice]]);
 const calls=[],nodes={},buttons=[{},{}];
 const node=id=>nodes[id]??={style:{},setAttribute(){},addEventListener(){},replaceChildren(){},querySelector(){return {}},querySelectorAll(){return buttons}};
 const doc={getElementById:id=>nodes[id],createElement:()=>node('sssPushOffer')};
 node('homeError').before=()=>{};
 const sub={endpoint:'test',toJSON:()=>({endpoint:'test'}),unsubscribe:async()=>calls.push('unsubscribe')};
 let current=existing?sub:null;
 const reg={active:true,pushManager:{getSubscription:async()=>current,subscribe:async()=>{calls.push('browser');return current=sub}}};
 const c=vm.createContext({URL,location:{href:'https://example.org/'},atob,installedSSS:()=>false,
  document:{getElementById:node},refreshFrame:{contentDocument:doc},
  navigator:{userAgent:ios?'iPhone':'Browser',serviceWorker:{getRegistration:async()=>reg}},
  Notification:{permission,requestPermission:async()=>{calls.push('permission');return c.Notification.permission='granted'}},
  window:{Notification:true,PushManager:true},localStorage:{getItem:k=>values.get(k),removeItem:k=>values.delete(k),setItem:(k,v)=>values.set(k,v)},
  sb:{rpc:async(method)=>{calls.push(method);return error?{error:{message:error}}:{data:false}}},record:s=>calls.push(s)});
 vm.runInContext(['notice-policy','app-notices'].map(file=>fs.readFileSync(require.resolve('../js/'+file+'.js'),'utf8')).join('\n')+`
  noticeReady=true;noticeUid='me';noticeKey='AQID';noticeFetch=async p=>record(p.action);
 `,c);
 return {bind:()=>c.bindOfferSetting(doc),start:()=>c.inspectPush(true),nodes,calls,buttons,values};
}
test('permission is requested only from the home action, then device is connected',async()=>{
 const x=setup('default');await x.start();
 assert.deepEqual(x.calls,[]);assert.equal(x.buttons[0].textContent,'알림 허용');
 await x.buttons[0].onclick();
 assert.deepEqual(x.calls.slice(0,3),['permission','browser','subscribe']);
 assert.equal(x.nodes.sssPushOffer.hidden,true);
});
test('granted push connects by default without a prompt',async()=>{
 const x=setup('granted');await x.start();assert.deepEqual(x.calls,['browser','subscribe']);
 assert.equal(x.values.get('sss-notice-owner'),'me');
});
test('healthy registration keeps device detail setting; only missing subscription is repaired',async()=>{
 for(const error of [undefined,'Device not registered','offline']){
  const x=setup('granted',{existing:true,owner:'me',error});await x.start();
  assert.deepEqual(x.calls,error==='Device not registered'?['sss_device_detail','subscribe']:['sss_device_detail']);
 }
});
test('explicit opt out, denied permission, iOS install and foreign owner never auto-subscribe',async()=>{
 for(const [permission,opts] of [['granted',{choice:'off'}],['denied',{}],['default',{ios:true}],['granted',{owner:'other'}]]){
  const x=setup(permission,opts);await x.start();assert.deepEqual(x.calls,[]);
  if(opts.choice)assert.equal(x.nodes.sssPushOffer,undefined);
  if(opts.ios)assert.equal(x.buttons[0].textContent,'설치 방법');
 }
});
test('later snoozes the offer without opting out',async()=>{
 const x=setup('default');await x.start();x.buttons[1].onclick();await x.start();
 assert.equal(x.nodes.sssPushOffer.hidden,true);assert.equal(x.values.get('sss-push-choice:me'),undefined);
 assert.ok(+x.values.get('sss-push-choice:me:later')>Date.now());
});
test('home offer switch is scoped to this account and leaves push permission and subscription alone',async()=>{
 const x=setup('default',{choice:'on'});
 const attrs={};
 const button=x.nodes.offerSetting={setAttribute:(k,v)=>attrs[k]=v,getAttribute:k=>attrs[k]};
 await x.start();
 x.bind();
 assert.equal(attrs['aria-checked'],'true');
 button.onclick();
 await x.start();
 assert.equal(x.nodes.sssPushOffer.hidden,true);
 assert.equal(x.values.get('sss-push-choice:me:hideOffer'),'1');
 x.bind();
 assert.equal(attrs['aria-checked'],'false');
 button.onclick();
 await x.start();
 assert.equal(x.nodes.sssPushOffer.hidden,false);
 assert.equal(x.values.get('sss-push-choice:me'),'on');
 assert.deepEqual(x.calls,[]);
});
