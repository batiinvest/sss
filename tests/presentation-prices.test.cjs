const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('./helpers/page-vm.cjs');
const { eligible, parseAdjusted, buildQuote, collectQuotes } = require('../scripts/presentation-prices.cjs');

const row = { id: 'a', stock_code: '356860', presented_at: '2026-06-01', status: 'done' };
const now = new Date('2026-09-22T00:00:00Z');
const chart = "[['날짜', '시가', '고가', '저가', '종가'], ['20260601', 1, 2, 1, 53453,],]";
const raw = [{ localTradedAt: '2026-06-01', closePrice: '106,300' }];

test('only completed domestic presentations after 18:00 KST are eligible', () => {
  assert.equal(eligible(row, new Date('2026-06-01T08:59:59Z')), false);
  assert.equal(eligible(row, new Date('2026-06-01T09:00:00Z')), true);
  for (const patch of [{ stock_code: null }, { stock_code: 'AAPL' }, { presented_at: null },
    { presented_at: 'bad' }, { presented_at: '2027-01-01' }, { status: 'planned' }]) {
    assert.equal(eligible({ ...row, ...patch }, now), false);
  }
  assert.equal(eligible({ ...row, status: null }, now), true);
});

test('raw close and adjusted close stay separate with exact date provenance', () => {
  const quote = buildQuote(row, raw, parseAdjusted(chart), now.toISOString());
  assert.equal(quote.p_close, 106300);
  assert.equal(quote.p_adjusted_close, 53453);
  assert.equal(quote.p_presented_at, row.presented_at);
  assert.equal(quote.p_id, row.id);
});

test('missing date, suspended/invalid price and missing adjusted close never fall back to current price', () => {
  for (const daily of [[], [{ localTradedAt: '2026-05-29', closePrice: '100' }],
    [{ localTradedAt: row.presented_at, closePrice: '0' }],
    [{ localTradedAt: row.presented_at, closePrice: 'invalid' }]]) {
    assert.throws(() => buildQuote(row, daily, parseAdjusted(chart), now.toISOString()), /unavailable/);
  }
  assert.throws(() => buildQuote(row, raw, new Map(), now.toISOString()), /unavailable/);
});

test('duplicate stock/date requests share provider calls and preserve distinct presentation ids', async () => {
  const calls = [];
  const result = await collectQuotes([row, { ...row, id: 'b' }, { ...row, id: 'c', status: 'planned' }], {
    now, get: async url => { calls.push(url); return url.includes('siseJson') ? chart : JSON.stringify(raw); },
  });
  assert.equal(calls.length, 2);
  assert.equal(result.quotes.length, 2);
  assert.deepEqual(result.quotes.map(q => q.p_id), ['a', 'b']);
  assert.equal(result.failures.length, 0);
});

test('provider failure is reported for retries, never generates a replacement quote', async () => {
  const result = await collectQuotes([row], { now, get: async () => { throw new Error('network'); } });
  assert.equal(result.quotes.length, 0);
  assert.equal(result.failures.length, 1);
});

test('daily pagination finds older presentations without selecting an adjacent day', async () => {
  const result = await collectQuotes([row], { now, get: async url => {
    if (url.includes('siseJson')) return chart;
    return JSON.stringify(url.endsWith('page=1') ? [{ localTradedAt: '2026-09-21', closePrice: '1' }] : raw);
  } });
  assert.equal(result.quotes[0].p_close, 106300);
});

test('all presentation views use the verified adjusted basis, not selection-time prices', () => {
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../js/utils/presentation.js'), 'utf8'), ctx);
  assert.equal(ctx.getPresentationReturnBase({ ...row, price_at: 118800 }), null);
  const verified = { ...row, price_at: 106300, price_adjusted_at: 53453,
    price_source: 'naver_daily_close_v1', price_date: row.presented_at };
  assert.equal(ctx.getPresentationReturnBase(verified), 53453);
  assert.equal(ctx.getPresentationReturnBase({ ...verified, price_date: '2026-05-29' }), null);
  assert.equal(ctx.getPresentationReturnBase({ ...verified, price_adjusted_at: null }), null);
  assert.match(ctx.getPresentationPriceTitle(verified), /53,453/);
  assert.equal(ctx.getPresentationReturnBase({ stock_code: null, price_at: 100 }), 100);
  for (const file of ['index.html', 'presentations.html']) {
    const html = require('./page-source.cjs')(file);
    assert.match(html, /js\/utils\/presentation\.js/);
    assert.match(html, /getPresentationReturnBase/);
  }
});

test('profile links to presentation history without fetching a duplicate price table', () => {
  const page = fs.readFileSync(path.join(__dirname,'..','mypage.html'),'utf8');
  assert.match(page,/presentations\?view=history&mine=1/);
  assert.doesNotMatch(page,/myPresTbody/);
});

test('KRX substitute holiday is excluded, trading day for same code is still collected', async () => {
  const closed = { ...row, id:'holiday', stock_code:'240810', presented_at:'2026-10-05' };
  const open = { ...row, stock_code:'240810' };
  const calls = [];
  const result = await collectQuotes([closed,open], {
    now:new Date('2026-10-07T00:00:00Z'),
    get:async url=>{calls.push(url);return url.includes('siseJson') ? chart : JSON.stringify(raw)}
  });
  assert.deepEqual(result.closed,[{code:'240810',date:'2026-10-05'}]);
  assert.equal(result.failures.length,0);
  assert.deepEqual(result.quotes.map(q=>q.p_id),[open.id]);
  assert.equal(calls.length,2);
  assert.ok(calls.every(url=>!url.includes('20261005')));
  const ctx=vm.createContext({});
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../js/utils/presentation.js'),'utf8'),ctx);
  assert.equal(ctx.presentationCloseLabel(closed),'휴장일');
  assert.equal(ctx.getPresentationReturnBase({...closed,price_source:'naver_daily_close_v1',
    price_date:closed.presented_at,price_adjusted_at:100}),null);
  assert.equal(ctx.presentationCloseLabel({...closed,stock_code:null,price_at:100}),'100원');
});

test('weekends need no provider call but a missing regular session still fails',async()=>{
  const options={now:new Date('2026-10-08T00:00:00Z'),get:async()=> '[]'};
  const weekend=await collectQuotes([{...row,presented_at:'2026-10-04'}],options);
  assert.equal(weekend.closed.length,1);
  assert.equal(weekend.failures.length,0);
  const regular=await collectQuotes([{...row,presented_at:'2026-10-06'}],options);
  assert.equal(regular.failures.length,1);
  assert.equal(regular.quotes.length,0);
});

test('the six presentation sources parse and ship in a single ES module in document order',async()=>{
  const {bundles}=await import('../scripts/web-bundles.mjs');
  const html=fs.readFileSync(path.join(__dirname,'../presentations.html'),'utf8');
  assert.match(html,/<script type="module" src="js\/pages\/presentations\.js\?v=/);
  const files=bundles['js/pages/presentations.js'].filter(file=>file.startsWith('js/presentation-'));
  assert.deepEqual(files,['history','quotes','summary','detail','table','edit'].map(part=>'js/presentation-'+part+'.js'));
  for (const file of files) new vm.Script(fs.readFileSync(path.join(__dirname,'..',file),'utf8'));
});

const { refreshCalendar } = require('../scripts/krx-calendar.cjs');
const { isKrxClosed, krxYearDays } = require('../js/utils/presentation.js');
const publicDays = ['01-01','02-06','02-07','02-08','02-09','03-01','05-01','05-03','05-05','05-13',
  '06-06','07-17','07-19','08-15','08-16','09-14','09-15','09-16','10-03','10-04','10-09','10-11',
  '12-25','12-27'].map(day=>'2027-'+day);

test('calendar rolls at Seoul midnight, checks publication and preserves verified data',async()=>{
  let db=null,writes=0;
  const read=async()=>db, save=async value=>{db=structuredClone(value);writes++};
  const get=async y=>y===2027?publicDays:null;
  const before=await refreshCalendar({now:new Date('2026-12-31T14:59:59Z'),read,save,get});
  assert.deepEqual(before.summary,[{year:'2027',weekdays:16,last:'2027-12-31'}]);
  assert.equal(writes,1);
  const now=new Date('2026-12-31T15:00:00Z');
  const after=await refreshCalendar({now,read,save,get});
  assert.deepEqual(after.pending,[2028]);
  assert.equal(writes,1);
  for(const date of ['2027-02-09','2027-05-03','2027-07-19','2027-10-04','2027-12-31'])assert.ok(isKrxClosed(date));
  for(const date of ['2027-01-04','2027-05-04','2027-12-30'])assert.ok(!isKrxClosed(date));
  assert.ok(krxYearDays(2028).has('2028-12-29')); // Dec 31 is a Sunday.
  assert.ok(krxYearDays(2029,['2029-12-31']).has('2029-12-28'));
  const broken=await refreshCalendar({now,read,save,get:async y=>y===2027?['2027-05-04']:null});
  assert.deepEqual(broken.cached,[2027]);
  assert.equal(writes,1);
  assert.ok(!isKrxClosed('2027-05-04'));
  const updated=await refreshCalendar({now,read,save,get:async y=>y===2027?[...publicDays,'2027-11-01']:null});
  assert.deepEqual(updated.changed,['2027']);
  assert.ok(isKrxClosed('2027-11-01'));
  await refreshCalendar({now,read,save,get});
  assert.ok(!isKrxClosed('2027-11-01'));
  let calls=0;
  const result=await collectQuotes([{...row,presented_at:'2027-02-09'}],{now:new Date('2027-02-11'),get:async()=>{calls++}});
  assert.equal(result.closed.length,1);
  assert.equal(calls,0);
  const ctx=vm.createContext({getConfigStrict:read});
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../js/utils/presentation.js'),'utf8'),ctx);
  await ctx.loadKrxCalendar();
  assert.equal(ctx.presentationCloseLabel({...row,presented_at:'2027-02-09'}),'휴장일');
  assert.equal(ctx.presentationCloseLabel({...row,presented_at:'2027-02-10'}),'확인 대기');
});

test('an invalid feed or a failed write is never acknowledged as a new year',async()=>{
  const options={now:new Date('2027-06-01'),read:async()=>null,save:async()=>{}};
  const report=await refreshCalendar({...options,get:async y=>y===2027?[...publicDays,'2027-02-30']:null});
  assert.deepEqual(report.unavailable,[2027]);
  await assert.rejects(refreshCalendar({...options,get:async y=>y===2027?publicDays:null}),/read-back/);
});
