const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {PGlite}=require(process.env.PGLITE_MODULE||'@electric-sql/pglite');
const migration=fs.readFileSync('sql/20270101-stock-price-provenance.sql','utf8');
async function fixture(){
 const db=new PGlite();
 await db.exec(`
 create role anon; create role authenticated;
 create table public.stock_prices(stock_code text primary key, stock_name text, market text, price int, change_rate numeric not null default 0, market_cap int, updated_at timestamptz not null);
 insert into stock_prices values ('A','mock','KOSPI',100,0,10,'2026-12-31T07:42Z');
 create schema sss_valuation;
 create table sss_valuation.daily(day date primary key, recorded_at timestamptz not null, fund numeric not null, personal jsonb not null, positions jsonb not null, oldest_quote timestamptz);
 create table members(id text primary key, is_active boolean, base_amount numeric);
 create table trade_positions(id text primary key, member_id text, stock_code text);
 create table trades(pick_id text, member_id text);
 insert into members values('m',true,1000);
 insert into trade_positions values('p','m','A');
 create table fake_state(state jsonb);
 insert into fake_state values ('{"quantity":2,"averagePrice":100,"history":[]}');
 create function sss_ca_state(text) returns jsonb language sql stable as $$ select state from public.fake_state limit 1 $$;
 `);
 await db.exec(migration);
 return db;
}
async function upsert(db,code,price,day,fetch,ratio=null){
 return db.query(`insert into stock_prices(stock_code,stock_name,market,price,change_rate,quote_date,fetched_at,updated_at)
 values ($1,'mock','KOSPI',$2,$3,$4,$5,$5)
 on conflict(stock_code) do update set price=excluded.price,change_rate=excluded.change_rate,quote_date=excluded.quote_date,fetched_at=excluded.fetched_at,updated_at=excluded.updated_at`,[code,price,ratio,day,fetch]);
}
test('migration does not invent source dates; rejects old and mismatched writes',async()=>{
 const db=await fixture();
 try{
  const old=(await db.query("select quote_date,fetched_at,price,change_rate from stock_prices where stock_code='A'")).rows[0];
  assert.equal(old.quote_date,null);assert.equal(old.fetched_at,null);assert.equal(old.price,100);
  await assert.rejects(db.exec("insert into stock_prices(stock_code,price,updated_at) values ('X',10,now())"),/Verified quote date/);
  await assert.rejects(db.exec("update stock_prices set price=90,updated_at=now() where stock_code='A'"),/Verified quote date/);
  await assert.rejects(upsert(db,'A',99,'2026-12-30','2026-12-31T07:42Z'),/Verified quote date/);
  await upsert(db,'A',101,'2027-01-04','2027-01-04T01:05Z');
  const row=(await db.query("select price,change_rate,quote_date::text from stock_prices where stock_code='A'")).rows[0];
  assert.equal(row.price,101);assert.equal(row.change_rate,null);assert.equal(row.quote_date,'2027-01-04');
 }finally{await db.close();}
});
test('atomic guard prevents older dated and out-of-order same-day updates',async()=>{
 const db=await fixture();
 try{
  await upsert(db,'A',110,'2027-01-04','2027-01-04T01:15Z',0);
  await upsert(db,'A',80,'2026-12-30','2026-12-30T06:30Z',-5);
  await upsert(db,'A',90,'2027-01-04','2027-01-04T01:10Z',-2);
  assert.equal((await db.query("select price from stock_prices where stock_code='A'")).rows[0].price,110);
  await upsert(db,'A',120,'2027-01-04','2027-01-04T01:20Z',1);
  assert.equal((await db.query("select price from stock_prices where stock_code='A'")).rows[0].price,120);
 }finally{await db.close();}
});
test('valuation capture rejects unverified and pre-corporate-action quote dates',async()=>{
 const db=await fixture();
 try{
  await assert.rejects(db.query('select sss_valuation.capture_daily()'),/valuation incomplete or outdated/);
  await upsert(db,'A',105,'2026-12-30','2026-12-30T06:45Z');
  await db.exec(`update fake_state set state='{"quantity":2,"averagePrice":100,"history":[{"ex_date":"2027-01-04"}]}'`);
  await assert.rejects(db.query('select sss_valuation.capture_daily()'),/valuation incomplete or outdated/);
  await upsert(db,'A',110,'2027-01-04','2027-01-04T01:05Z');
  await db.query('select sss_valuation.capture_daily()');
  const saved=(await db.query('select fund,oldest_quote from sss_valuation.daily')).rows[0];
  assert.equal(Number(saved.fund),1020);
  assert.equal(new Date(saved.oldest_quote).toISOString(),'2027-01-03T15:00:00.000Z');
 }finally{await db.close();}
});
