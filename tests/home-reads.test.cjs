const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('./helpers/page-vm.cjs');
const {PGlite}=require('@electric-sql/pglite');
const read=file=>fs.readFileSync(require.resolve('../'+file),'utf8');

test('home reads migration preserves caller visibility and uses recent presentation index',async t=>{
  const db=new PGlite();
  try {
    const view=read('sql/20261126-separate-trades-and-ideas.sql').match(/create or replace view public.investment_ideas[^;]+;/i)[0];
    await db.exec(`
      create role anon; create role authenticated;
      create table members(id int primary key,name text);
      create table picks(id serial primary key,member_id int,month text,unique(member_id,month));
      create table presentations(id serial primary key,member_id int,presented_at date,created_at timestamp,status text);
      insert into members select i,'member'||i from generate_series(1,20)i;
      insert into picks(member_id,month) select id,to_char(m,'YYYY-MM') from members
        cross join generate_series(date '2021-01-01',date '2025-12-01',interval '1 month')m;
      insert into presentations(member_id,presented_at,created_at,status)
        select id,date '2025-12-01'-i,now(),case when i=0 then 'planned' when i=1 then null else 'done' end
        from members cross join generate_series(0,299)i;
      ${view}
      grant select on all tables in schema public to authenticated;
      analyze presentations; analyze picks;
    `);
    const recent=`select * from presentations where member_id=7 and (status='done' or status is null or status='')
      order by presented_at desc nulls last,created_at desc,id limit 6`;
    const plan=async sql=>(await db.query('explain (analyze,format json) '+sql)).rows[0]['QUERY PLAN'][0].Plan;
    const before=await plan(recent);
    const migration=read('sql/20261228-home-reads.sql');
    await db.exec(migration);
    await db.exec(migration);
    await db.exec('set role authenticated');
    const after=await plan(recent);
    t.diagnostic('recent presentations: '+before.Plans[0]['Node Type']+' -> '+after.Plans[0]['Node Type']+' / '+after['Actual Rows']+' rows');
    assert.match(JSON.stringify(after),/presentations_member_recent_idx/);
    const rows=(await db.query(recent)).rows;
    assert.equal(rows.length,6);
    assert.equal(rows[0].status,null);
    const latest="select * from sss_latest_prior_ideas('2025-12') order by month desc,id";
    const ideas=(await db.query(latest)).rows;
    assert.equal(ideas.length,20);
    assert.ok(ideas.every(row=>row.month==='2025-11'));
    t.diagnostic('prior picks: 1180 -> '+ideas.length+' rows, plan '+(await plan(latest))['Node Type']);
    const single=await plan("select * from investment_ideas where member_id=7 and month<'2025-12' order by month desc limit 1");
    t.diagnostic('single pick uses existing unique index: '+JSON.stringify(single).includes('picks_member_id_month_key'));
    await db.exec(`reset role; alter table picks enable row level security;
      create policy own on picks for select to authenticated using(member_id=7);
      set role authenticated;`);
    assert.deepEqual((await db.query(latest)).rows.map(r=>r.member_id),[7]);
    await db.exec('reset role; set role anon');
    await assert.rejects(db.query(latest),/permission denied/);
  } finally { await db.close(); }
});

test('latest picks use GET RPC, fall back only when missing, and never revive older sold picks',async()=>{
  let failure=null,reads=0;
  const query=data=>({select(){return this},lt(){return this},order(){return this},range(){return data}});
  const sb={
    rpc(name,args,options){
      assert.equal(name,'sss_latest_prior_ideas');
      assert.equal(args.p_month,'2026-12');
      assert.equal(options.get,true);
      return query({error:failure,data:[{id:1,member_id:'a',status:'idea'}]});
    },
    from(){reads++;return query({data:[{id:2,member_id:'a',status:'sold'},{id:1,member_id:'a',status:'idea'}]})}
  };
  const ctx={sb};
  vm.runInNewContext(read('js/db.js'),ctx);
  assert.equal((await ctx.fetchCarryForwardSourcePicks('2026-12')).length,1);
  assert.equal(reads,0);
  failure={code:'PGRST202'};
  assert.equal((await ctx.fetchCarryForwardSourcePicks('2026-12')).length,0);
  failure={code:'42501'};
  await assert.rejects(ctx.fetchLatestPriorPicks('2026-12'),err=>err===failure);
  assert.equal(reads,1);
});

test('personal presentation cards page all drafts and bound completion reads',async()=>{
  const home=require('./page-source.cjs')('index.html');
  let pages=0;
  const ctx={sb:{from:()=>({
    select(){return this},order(){return this},
    eq(k,v){assert.equal(v,k==='member_id'?'a':'planned');return this},
    or(expr){assert.match(expr,/status.eq.done,status.is.null/);return this},
    limit(n){assert.equal(n,6);return {data:[{id:10,status:'done'}]}},
    range(start){pages++;return {count:2,data:[{id:10+start,status:'planned'}]}}
  })}};
  vm.runInNewContext(read('js/db.js'),ctx);
  vm.runInNewContext(home.slice(home.indexOf('async function loadMyPresentations'),home.indexOf('async function loadPersonalHomePicks')),ctx);
  const rows=await ctx.loadMyPresentations('a');
  assert.deepEqual(Array.from(rows,r=>r.status),['planned','done']);
  assert.equal(pages,2);
});
