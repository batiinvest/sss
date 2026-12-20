const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const read=file=>fs.readFileSync(require.resolve('../'+file),'utf8');
const context=vm.createContext({});
vm.runInContext(read('js/db.js'),context);
function query(page){
  return ()=>({order(key){assert.equal(key,'id');return this},range:page});
}
test('full ledger survives short server pages and more than 1000 trades',async()=>{
  const data=Array.from({length:1377},(_,id)=>({id}));
  const rows=await context.readAllRows(query((a,b)=>({
    data:data.slice(a,Math.min(a+200,b+1)),count:data.length
  })));
  assert.deepEqual(Array.from(rows),data);
});
test('failed, incomplete, duplicate and changing ledgers are rejected',async()=>{
  for(const response of [{error:Error('offline')},{data:[],count:2},
      {data:[{id:1}],count:2},{data:[{id:2}],count:3}]){
    await assert.rejects(context.readAllRows(query(a=>a?response:{data:[{id:1}],count:2})));
  }
});
test('Toss failure keeps last checked values and recovery clears warning',()=>{
  const src=require('./page-source.cjs')('members.html');
  const ctx={money:{checked:'old',power:30}};
  vm.runInNewContext(src.slice(src.indexOf('function updateMoney('),src.indexOf('async function loadLedger')),ctx);
  ctx.updateMoney({error:true});
  assert.equal(ctx.money.power,30);
  assert.equal(ctx.money.unavailable,true);
  ctx.updateMoney({data:{checked:'new'}});
  assert.equal(ctx.money.unavailable,undefined);
});
test('audit migration is repeatable, excludes notes and checks admin access',async()=>{
  const {PGlite}=require('@electric-sql/pglite');
  const db=new PGlite();
  try{
    await db.exec(`create role anon;create role authenticated;create schema auth;
      create function auth.uid() returns uuid language sql as $$select null::uuid$$;
      create function public.sss_ca_require(boolean) returns void language plpgsql as $$
      begin if $1 and current_setting('test.admin',true) is distinct from 'yes'
      then raise exception 'admin required';end if;end $$;
      create table members(id integer,note text);`);
    const migration=read('sql/20261218-operations.sql');
    await db.exec(migration);await db.exec(migration);
    await db.exec("insert into members values(1,'private');update members set note='hidden';delete from members;set role authenticated;");
    await assert.rejects(db.query('select * from sss_audit.changes'));
    await assert.rejects(db.query('select * from sss_recent_changes()'),/admin required/);
    await db.exec("set test.admin='yes'");
    const {rows}=await db.query('select * from sss_recent_changes()');
    assert.deepEqual(rows.map(r=>r.operation),['DELETE','UPDATE','INSERT']);
    assert.ok(rows.every(r=>r.row_id==='1'&&!('note' in r)));
  }finally{await db.close()}
});
