const test=require('node:test'),assert=require('node:assert/strict'),vm=require('./helpers/page-vm.cjs');
const ctx={};vm.runInNewContext(require('fs').readFileSync(require.resolve('../invest.js'),'utf8'),ctx);
const api=ctx.SssPerformance;
test('closed days retain the previous session but never a prior stale quote',()=>{
 const check=(price,now)=>api.freshness(price+'+09:00','quote',Date.parse(now+'+09:00'));
 assert.equal(check('2026-12-18T15:30','2026-12-20T12:00'),'');
 assert.equal(check('2026-12-17T15:30','2026-12-20T12:00'),'지연');
 assert.equal(check('2026-12-24T15:30','2026-12-28T09:15'),'');
 assert.equal(check('2026-12-24T15:30','2026-12-28T09:31'),'지연');
 assert.equal(check('2026-12-30T15:30','2027-01-04T10:15'),'');
 assert.equal(check('2027-02-05T15:30','2027-02-09T14:00'),'');
 assert.equal(check('2027-02-05T12:00','2027-02-09T14:00'),'지연');
});
test('only missing and stale prices appear in normal view',()=>{
 const now=Date.parse('2026-12-20T12:00+09:00');
 const prices={a:{price:100,updatedAt:'2026-12-18T15:30+09:00'},b:{price:90,updatedAt:'2026-12-17T15:30+09:00'}};
 const warning=(...codes)=>api.quoteWarning(codes.map(stock_code=>({stock_code})),prices,now);
 assert.equal(warning('a'),'');
 assert.equal(warning('a','b','c'),'시세 미확인 1건 · 시세 지연 1건');
});
test('KST day comparison requires previous calendar day and preserves zero',()=>{
 const now=Date.parse('2026-12-17T15:00:01Z');
 assert.equal(api.prior([{day:'2026-12-16',mine:4}],7,now),null);
 assert.equal(api.prior([{day:'2026-12-17',mine:0}],7,now).rate,null);
 assert.equal(api.prior([{day:'2026-12-17',mine:10}],7,now).diff,-3);
});
test('partial settlements count once per sell with neutral trades included',()=>{
 const trades=[1,2,3,4].map(id=>({id,member_id:'m',trade_type:'sell'}));
 const rows=[[1,5],[1,-2],[2,0],[3,-1]].map(([source_trade_id,net_profit])=>({source_trade_id,net_profit}));
 const r=api.sales(trades,rows,'m');
 assert.equal(r.wins,1);assert.equal(r.flat,1);assert.equal(r.missing,1);assert.equal(r.net,2);
 assert.equal(api.sales(trades,rows,'x').rate,null);
});
test('idea performance excludes carried recommendations and missing quotes',()=>{
 const rows=[{},{carried_from:'2026-11'},{price_at:0},{_isCarryFallback:true}].map(r=>({member_id:1,price_at:10,stock_code:'a',...r}));
 const g=api.ideas(rows,{a:{price:15}})[0];
 assert.equal(g.total,2);assert.equal(g.average,50);assert.equal(g.hits,1);
});
test('monthly history combines members and lists the latest month first',()=>{
 const rows=['2026-01','2026-02','2026-02'].map((month,i)=>({month,member_id:i,stock_code:'a',price_at:i===2?20:10}));
 const result=api.ideas(rows,{a:{price:15}},true);
 assert.equal(result[0].name,'2026-02');assert.equal(result[0].average,12.5);assert.equal(result[1].total,1);
});
test('warnings distinguish quote and account age',()=>{
 const now=Date.parse('2026-12-18T02:00:00Z');
 assert.equal(api.freshness('2026-12-18T01:00:00Z','quote',now),'지연');
 assert.equal(api.freshness('2026-12-18T01:00:00Z','toss',now),'');
 assert.equal(api.freshness(null,'quote',now),'확인 불가');
});
