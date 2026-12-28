const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const read = file => fs.readFileSync(require.resolve('../'+file),'utf8');
const home = require('./page-source.cjs')('index.html');
function section(start,end) {
  const i=home.indexOf(start), j=home.indexOf(end,i);
  assert.ok(i>=0 && j>i);
  return home.slice(i,j);
}

test('home starts both pick reads before members resolve and shares original months on resume',async()=>{
  const ctx=vm.createContext({});
  vm.runInContext(read('js/db.js'),ctx);
  vm.runInContext(section('async function loadDashboardData','async function loadPresentationOrderData')+
    section('async function loadDashboardPicks','function renderDashboard('),ctx);
  const calls=[];
  let finish;
  const members=new Promise(resolve=>finish=resolve);
  Object.assign(ctx,{
    currentMonth:()=> '2026-12', fetchMemberStats:()=>members,
    getCurrentMember:async()=>({id:'a'}),
    fetchPicksByMonth:async()=>{calls.push('current');return [{member_id:'b',month:'2026-12'}]},
    fetchCarryForwardSourcePicks:async()=>{calls.push('prior');return [{member_id:'a',month:'2026-10',status:'idea'}]},
    fetchAllPicks:()=>assert.fail('unexpected personal history read'),
    loadHomeAssets:async()=>({holdings:[]}),loadPresentationOrderData:async()=>({}),
    loadMyPresentations:async()=>{calls.push('presentations');return []}
  });
  const initial=ctx.loadDashboardData(false);
  assert.deepEqual(calls,['current','prior']);
  finish([{id:'a'},{id:'b'}]);
  const first=await initial;
  assert.equal(first.myData,null);
  assert.equal(first.myPicks.length,1);
  assert.equal(first.myPicks[0].month,'2026-10');
  assert.equal(first.picks.find(p=>p.member_id==='a')._isCarryFallback,true);
  const resumed=await ctx.loadDashboardData(true);
  assert.equal(resumed.myData.picks[0].month,'2026-10');
  assert.deepEqual(calls,['current','prior','current','prior','presentations']);
  ctx.fetchPicksByMonth=async()=>[{member_id:'a',month:'2026-12'}];
  const direct=await ctx.loadDashboardData(true);
  assert.equal(direct.picks.length,1);
  assert.equal(direct.picks[0]._isCarryFallback,undefined);
});

test('home ignores hidden histories and detects visible holding, trade and quote changes',()=>{
  const calls=[],ctx={window:{},mobileHomeQuery:{matches:true},globalPriceMap:{a:{price:10}},renderDashboardPresentationOrder(){}};
  for(const name of ['Metrics','PicksTable','MemberBars','Notices','TradesTable'])ctx['render'+name]=()=>calls.push(name);
  vm.runInNewContext(section('function renderDashboard(','function renderPortfolioOverview('),ctx);
  const data={members:[],picks:[{target_price:10}],allPicks:[{buy_quantity:1}],trades:[{members:{name:'a'}}]};
  ctx.renderDashboard(data);
  calls.length=0;
  const next=structuredClone(data);
  next.allPicks[0].history=[{id:1}];
  ctx.globalPriceMap.a.updated_at='later';
  ctx.renderDashboard(next,data);
  assert.deepEqual(calls,[]);
  next.allPicks[0].buy_quantity=3;
  next.trades[0].members.name='b';
  ctx.renderDashboard(next,data);
  assert.deepEqual(calls.splice(0),['MemberBars','TradesTable']);
  ctx.globalPriceMap.a.change=2;
  ctx.renderDashboard(next,next);
  assert.deepEqual(calls,['PicksTable','MemberBars']);
});

test('corporate price adjustments only use applied actions for the matching stock',async()=>{
  const actions=['a','b','a','a'].map((stock_code,i)=>({stock_code,id:i,status:i===2?'pending':'applied'}));
  const ctx={sb:{rpc:async name=>({data:name==='sss_corporate_actions_version'?1:actions})},
    adjustedIdeaPrice:(_,date,rows)=>rows.map(row=>row.id).join(',')};
  vm.runInNewContext(read('js/corporate-actions-service.js'),ctx);
  const rows=await ctx.attachCorporatePositions(['a','b','c'].map(id=>({id,stock_code:id,status:'idea'})));
  assert.deepEqual(Array.from(rows,r=>r.price_at),['0,3','1','']);
});
