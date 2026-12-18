const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const policy=vm.runInNewContext(fs.readFileSync(require.resolve('../js/notice-policy.js'),'utf8')+'\nNoticePolicy');
const now=Date.parse('2026-12-18T15:01:00Z'),day=86400000;
const row=(id,kind,age=0,extra={})=>({id,kind,request_id:id,created:new Date(now-age*day).toISOString(),seen:false,...extra});
const ids=(arr,view)=>Array.from(policy.filter(arr,view),x=>x.id);
test('roll over at KST midnight, keep future reminders and exclude tests',()=>{
 const rows=policy.group([row('a','study_day',1,{when_kst:'2026.12.18 20:00'}),row('b','study_soon',0,{when_kst:'2026.12.19 시간 미정'}),row('c','study_test')],{},now);
 assert.deepEqual(ids(rows,'all'),['b']);assert.deepEqual(ids(rows,'past'),['a']);
 assert.equal(rows[0].section,'어제');assert.equal(rows[1].section,'오늘');
 assert.equal(rows.filter(x=>x.unread).length,1);
});
test('read time, not event time, drives 3 and 7 day expiry',()=>{
 const rows=policy.group([row('a','filled',10,{seen:true}),row('b','closed',3,{seen:true}),row('c','rejected',6,{seen:true}),row('d','rejected',7,{seen:true}),row('e','filled',9)],{a:{read:now-day}},now);
 assert.deepEqual(ids(rows,'past'),['b','d']);assert.deepEqual(ids(rows,'unread'),['e']);
 assert.deepEqual(ids(rows,'trade'),['a','c','e']);assert.deepEqual(ids(rows,'study'),[]);
});
test('retain live orders and archive superseded steps even if final notice was dismissed',()=>{
 const rows=policy.group([row('a','filled',0,{request_id:'z'}),row('b','approved',1,{request_id:'z'}),row('c','pending',12,{seen:true})],{a:{removed:true}},now);
 assert.deepEqual(ids(rows,'all'),['c']);assert.deepEqual(ids(rows,'past'),['b']);assert.equal(rows[2].live,true);
});
test('automatic push requires permission, matching account and no opt out',()=>{
 for(const args of [['denied',null,null],['default',null,null],['granted','off','me'],['granted',null,'other']])assert.equal(policy.automatic(...args,'me'),false);
 assert.equal(policy.automatic('granted',null,null,'me'),true);
});
test('relative time boundaries',()=>{
 assert.equal(policy.elapsed(now,now),'방금 전');assert.equal(policy.elapsed(now-300000,now),'5분 전');
 assert.equal(policy.elapsed(now-3600000,now),'1시간 전');assert.equal(policy.elapsed(now-day,now),'1일 전');
});
test('dialog controls exist once and inline scripts parse',()=>{
 const html=fs.readFileSync(require.resolve('../app.html'),'utf8');
 for(const [,code] of html.matchAll(/<script(?: [^>]*)?>([\s\S]*?)<\/script>/g))new vm.Script(code);
 for(const [,name] of html.matchAll(/noticeEl\('([^']+)'\)/g))assert.equal(html.split('id="notice'+name+'"').length,2,name);
});