const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const read=f=>fs.readFileSync(require.resolve('../'+f),'utf8');
const ctx={};vm.runInNewContext(read('js/study-overview.js'),ctx);
const api=ctx.StudyOverview;
test('study periods can filter month or year independently and preserve undated history on reset',()=>{
 const row={presented_at:'2026-02-28'};
 assert.ok(api.inPeriod(row,'2026','02'));assert.ok(api.inPeriod(row,'','02'));
 assert.ok(!api.inPeriod(row,'2025','02'));assert.ok(!api.inPeriod(row,'','12'));assert.ok(api.inPeriod({},'',''));
});
test('completed talks count even when price unavailable, keep zero and group members by ID',()=>{
 const rows=[12,0,null,-6,30].map((rate,i)=>({status:i===4?'planned':'done',member_id:i===3?'b':'a',members:{name:'같은 이름'},rate,category:i?'industry':'stock'}));
 const {all,members,sectors}=api.totals(rows,x=>x.rate,()=> '주제');
 assert.equal(all.n,4);assert.equal(all.valid,3);assert.equal(all.sum/all.valid,2);assert.equal(all.positive,1);
 assert.equal(members.length,2);assert.equal(members[0].n,3);assert.equal(sectors[0].n,3);
 assert.equal(api.totals([],()=>null).all.valid,0);
});
test('topic and readiness use distinct counts and include finished presentations',()=>{
 const bar=api.bars(['미등록','주제 등록','준비 완료','발표 완료'].map(state=>({state})));
 assert.match(bar,/3\/4명 · 75%/);assert.match(bar,/2\/4명 · 50%/);
 assert.doesNotMatch(api.bars([]),/NaN/);
 assert.equal(api.orderLabel([{id:1},{id:3}],'3'),'발표 순서 2 / 2');assert.equal(api.orderLabel([1,2],3),'');
});
test('stock prices require matching code or unique exact name',()=>{
 const html=require('./page-source.cjs')('presentations.html'),priceMap={a:{stock_name:'가나다',price:20}};
 const c={priceMap,parseStockName:p=>p.topic,isFreePresentation:()=>false};
 vm.runInNewContext(html.slice(html.indexOf('function getCurPrice('),html.indexOf('function getReturn(')),c);
 assert.equal(c.getCurPrice({topic:'가나'}),null);assert.equal(c.getCurPrice({topic:'가나다',stock_code:'b'}),null);
 assert.equal(c.getCurPrice({topic:'가나다'}).price,20);
 priceMap.b={stock_name:'가나다',price:50};assert.equal(c.getCurPrice({topic:'가나다'}),null);
});
test('all study pages load the shared assets and compile',()=>{
 for(const file of ['presentations.html','schedule-order.html','schedule-calendar.html']){
   const html=read(file);assert.match(html,/study-overview\.js/);assert.match(html,/study-overview\.css/);
   for(const [,code] of html.matchAll(/<script(?: [^>]*)?>([\s\S]*?)<\/script>/g))new vm.Script(code);
 }
});