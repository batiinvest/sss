const test=require('node:test'), assert=require('node:assert/strict'), fs=require('node:fs'), vm=require('node:vm');
const read=p=>fs.readFileSync(p,'utf8');
function context(extra={}) {
 const ctx=vm.createContext({...extra});
 vm.runInContext(read('js/services/price-service.js')+'\n'+read('js/utils/portfolio.js')+'\n'+read('invest.js'),ctx);
 return ctx;
}
test('legacy holiday fetch never becomes a verified quote date, nor a 0% move',()=>{
 const c=context();
 const row=c.normalizePriceRow({stock_code:'A',price:100,updated_at:'2026-12-31T07:42:00Z',change_rate:0});
 assert.equal(row.price,100);assert.equal(row.quoteDate,null);assert.equal(row.updatedAt,null);
 assert.equal(row.change,null);assert.equal(row.fetchedAt,'2026-12-31T07:42:00Z');
 assert.equal(c.quoteDateSummary([row]),'시세 기준일 미확인');
 assert.equal(c.SssPerformance.quoteWarning([{stock_code:'A'}],{A:row}), '시세 미확인 1건');
});
test('verified session date displayed without a fictitious trade minute, true zero preserved',()=>{
 const c=context();
 const row=c.normalizePriceRow({stock_code:'A',price:100,quote_date:'2027-01-04',fetched_at:'2027-01-04T01:05:00Z',change_rate:0});
 assert.equal(row.change,0);assert.equal(row.quoteDate,'2027-01-04');
 assert.match(c.quoteDateSummary([row]),/2027-01-04.*시각 미확인/);
 assert.match(c.portfolioPriceAsOf([{stock_code:'A'}],{A:row}),/2027-01-04.*시각 미확인/);
 assert.doesNotMatch(c.portfolioPriceAsOf([{stock_code:'A'}],{A:row}),/00:00|10:05/);
});
test('date-only quote correctly handles holiday, Jan 4 pre-open and after-open',()=>{
 const c=context();
 const row=c.normalizePriceRow({stock_code:'A',price:100,quote_date:'2026-12-30'});
 const warning=now=>c.SssPerformance.quoteWarning([{stock_code:'A'}],{A:row},Date.parse(now+'+09:00'));
 assert.equal(warning('2026-12-31T16:42:00'),'');
 assert.equal(warning('2027-01-04T09:30:00'),'');
 assert.equal(warning('2027-01-04T10:01:00'),'시세 지연 1건');
});
test('mixed dates and unverified rows are not presented as all current',()=>{
 const c=context();
 const rows=[{quote_date:'2026-12-30'},{quote_date:'2027-01-04'},{}].map(r=>c.normalizePriceRow({price:100,...r}));
 assert.match(c.quoteDateSummary(rows),/2026-12-30 ~ 2027-01-04.*일부 기준일 미확인/);
});
test('malformed or absent change remains null; malformed date is not accepted',()=>{
 const c=context();
 for(const rate of [null,undefined,'','NaN','Infinity','-']){
  assert.equal(c.normalizePriceRow({price:100,quote_date:'2027-01-04',change_rate:rate}).change,null);
 }
 assert.equal(c.normalizePriceRow({price:100,quote_date:'2027-02-30',change_rate:1}).quoteDate,null);
});
test('Toss account fetch cannot supersede dated KRX price or fabricate a market timestamp',async()=>{
 const c=context();
 const known=c.normalizePriceRow({price:100,quote_date:'2027-01-04',fetched_at:'2027-01-04T01:05:00Z'});
 const r=await c.investmentQuotes(['A','B'],Promise.resolve({A:known}),Promise.resolve({checked:'2027-01-04T01:06:00Z',prices:{A:{price:101},B:{price:200}}}));
 assert.equal(r.A.price,100);assert.equal(r.A.quoteDate,'2027-01-04');
 assert.equal(r.B.price,200);assert.equal(r.B.updatedAt,null);assert.equal(r.B.quoteDate,null);assert.equal(r.B.fetchedAt,'2027-01-04T01:06:00Z');
});
test('price service selects source date and fetch metadata using mock Supabase',async()=>{
 let columns;
 const c=context({sb:{from(table){assert.equal(table,'stock_prices');return {select(c){columns=c;return {in:async()=>({data:[{stock_code:'A',price:100,quote_date:'2027-01-04',change_rate:null}],error:null})}}}}}});
 const map=await c.fetchPriceMapByCodes(['A']);
 assert.match(columns,/quote_date,fetched_at/);assert.equal(map.A.quoteDate,'2027-01-04');assert.equal(map.A.change,null);
});
test('actual presentation loading path renders the source date in its status element',async()=>{
 const el={textContent:''};
 const c=context({allData:[{stock_code:'A'}],priceMap:{},isFreePresentation:()=>false,
   document:{getElementById:()=>el},console});
 vm.runInContext(read('js/presentation-quotes.js'),c);
 const verified=c.normalizePriceRow({stock_code:'A',price:100,quote_date:'2027-01-04',fetched_at:'2027-01-04T01:05Z'});
 c.fetchPriceMapByCodes=async()=>({A:verified});
 c.fetchPriceRowsByNames=async()=>[];
 await c.loadPresentationPriceContext();
 assert.match(el.textContent,/시세 기준일: 2027-01-04.*시각 미확인/);
 assert.doesNotMatch(el.textContent,/10:05/);
});
