const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const read=name=>fs.readFileSync(require.resolve('../'+name),'utf8');
const policy=vm.runInNewContext(read('js/notice-policy.js')+'\nNoticePolicy');
test('announcements and admin events never appear under trades',()=>{
 const items=['broadcast','signup','sync_alert','price_alert','study_assigned','study_cancel','filled'].map((kind,id)=>({kind,id,request_id:id,created:new Date().toISOString()}));
 const rows=policy.group(items,{});
 for(const [view,n] of Object.entries({news:4,study:2,trade:1,all:7}))assert.equal(policy.filter(rows,view).length,n);
});
test('archive unread at 30 days except active requests',()=>{
 const rows=policy.group(['pending','approved','broadcast','filled'].map((kind,id)=>({kind,id,request_id:id,created:new Date(Date.now()-30*86400000).toISOString()})),{});
 assert.equal(policy.filter(rows,'unread').length,2);
 assert.equal(policy.filter(rows,'past').length,2);
});
test('admin and notification scripts parse and support notice routes',()=>{
 for(const [,code] of require('./page-source.cjs')('admin.html').matchAll(/<script(?: [^>]*)?>([\s\S]*?)<\/script>/g))new vm.Script(code);
 new vm.Script(read('sw.js'));
 assert.match(require('./page-source.cjs')('app.html'),/showNoticeView\('news'\)/);
 assert.match(read('js/repositories/admin.js'),/sss_notice_admin/);
});
