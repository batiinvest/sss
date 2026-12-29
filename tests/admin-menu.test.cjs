const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('./helpers/page-vm.cjs');
const read = file => fs.readFileSync(require('node:path').join(__dirname,'..',file),'utf8');

test('admin navigation uses the menu page and provides all eight tools', () => {
  const app = require('./page-source.cjs')('app.html');
  assert.match(app,/id="adminTab" data-admin-only hidden onclick="loadPage[(]'more[?]section=admin'/);
  assert.doesNotMatch(app,/mobileAdminMenu|매매 승인/);
  assert.match(app,/adminMenu .* && !currentUserIsAdmin/);
  const menu = read('more.html').split('<template id="adminLinks">')[1].split('</template>')[0];
  assert.deepEqual([...menu.matchAll(/data-action="([^"]+)"/g)].map(m=>m[1]),
    ['admin','schedule-calendar?action=new','fees?manage=1','settle?manage=1','members?desk=1&amp;view=manage','members?reconcile=1','trade','admin?view=history']);
});

test('management counts open orders consistently and offers no approval actions', () => {
  const desk = require('./page-source.cjs')('members.html');
  assert.doesNotMatch(desk,/승인 및 실주문|button[(]'approve'|button[(]'reject'/);
  assert.match(desk,/sendOrder[(][{]mode:'member'/);
  assert.match(desk,/portfolioRepo.budget/);
  assert.match(read('js/repositories/portfolio.js'),/sss_free_budget/);
  const badge = {setAttribute(key,value){this[key]=value}};
  const ctx = {document:{getElementById:()=>badge}};
  vm.runInNewContext(read('invest.js'),ctx);
  for(const admin of [false,true]){
    ctx.investBadge({admin,items:['pending','approved','closed','filled'].map(state=>({state}))});
    assert.equal(badge['aria-label'],'진행 중 2건');
    ctx.investBadge({admin,items:[]});
    assert.equal(badge.hidden,true);
  }
});

test('overview compares aggregated positions and rejects missing or extra quotes',()=>{
  const ctx={};vm.runInNewContext(read('js/utils/portfolio.js')+read('js/admin-overview.js'),ctx);
  const values=[1,3].map(quantity=>({positions:[{stock_code:'A',quantity}]}));
  assert.equal(ctx.portfolioQuantityMatch(values,{A:{quantity:4}}),true);
  assert.equal(ctx.portfolioQuantityMatch(values,{A:{quantity:3}}),false);
  assert.equal(ctx.portfolioQuantityMatch(values,{A:{quantity:4},B:{quantity:2}}),false);
  assert.equal(ctx.portfolioQuantityMatch([],null),false);
});
test('unavailable data does not turn into zero orders or a balanced account',async()=>{
  const els={},doc={createElement:()=>({}),getElementById(key){return els[key]??={classList:{toggle(){}},replaceChildren(...rows){this.rows=rows}}}};
  const ctx={canShowAdminMenu:()=>true,navigator:{onLine:true},fetchMembers:async()=>[{is_active:true}],
    fetchTradePositions:async()=>[],fetchAllTrades:async()=>[],fetchNextScheduleDate:async()=>null,
    readLedgerRows:async()=>[],SSSFeeAutomation:require('../js/fees-auto.js'),
    sb:{rpc:async()=>({error:true})}};
  vm.runInNewContext(read('js/utils/portfolio.js')+read('js/admin-overview.js'),ctx);
  await ctx.setupAdminOverview(doc);
  assert.deepEqual(els.queueRows.rows.map(row=>row.textContent),['토스 연동 조회 실패','주문 조회 실패','예정된 일정 없음']);
  assert.equal(els.people.textContent,'1명');
  assert.equal(els.waiting.textContent,'조회 실패');
  assert.equal(els.sync.textContent,'조회 실패');
  assert.equal(els.network.textContent,'일부 조회 실패');
  assert.equal(els.retryOps.disabled,false);
});

test('non-admin views do not bind controls or start administrator reads',()=>{
  const ctx={canShowAdminMenu:()=>false,currentUserIsAdmin:false};
  vm.runInNewContext(read('js/utils/portfolio.js')+read('js/admin-overview.js')+read('js/admin-operations.js'),ctx);
  ctx.setupAdminOverview(null);
  ctx.setupOperations(true);
});

test('dashboard counts both live states and flags a delayed matching balance',()=>{
  const ctx={};vm.runInNewContext(read('js/utils/portfolio.js')+read('js/admin-overview.js'),ctx);
  const orders=ctx.adminOrderSummary({admin:true,items:['pending','approved','filled','closed'].map(state=>({state}))});
  assert.equal(orders.count,2);
  assert.throws(()=>ctx.adminOrderSummary({admin:false,items:[]}));
  const money={prices:{},checked:'2026-12-18T01:00:00Z',unmatched:2};
  const status=ctx.adminSyncSummary(money,[],Date.parse(money.checked)+86400001);
  assert.match(status.issue,/비용 미연결 2건/);
  assert.match(status.issue,/24시간 초과/);
  assert.equal(status.label,'확인 필요');
  assert.equal(ctx.adminSyncSummary({...money,unmatched:0},[],Date.parse(money.checked)).issue,'');
  assert.throws(()=>ctx.adminSyncSummary({unavailable:true},[],Date.now()));
});

test('history filters intersect and preserve the original result order',()=>{
  const ctx={};vm.runInNewContext(read('js/admin-operations.js'),ctx);
  const rows=[{source_table:'members',operation:'UPDATE'},{source_table:'trades',operation:'UPDATE'},{source_table:'members',operation:'INSERT'}];
  assert.deepEqual(ctx.filterAuditEvents(rows,'members','UPDATE'),[rows[0]]);
  assert.deepEqual(ctx.filterAuditEvents(rows,'','UPDATE'),rows.slice(0,2));
  assert.deepEqual(ctx.filterAuditEvents(rows,'','DELETE'),[]);
  assert.equal(rows.length,3);
});

test('refresh coalesces duplicate clicks, routes to read-only screens and rechecks authorization',async()=>{
  const fields={},doc={createElement:()=>({}),getElementById:id=>fields[id]??={classList:{toggle(){}},replaceChildren(...rows){this.rows=rows}}};
  let allowed=true,requests=0,route='';
  const ctx={canShowAdminMenu:()=>allowed,loadPage:path=>route=path,navigator:{onLine:true},
    fetchMembers:async()=>[],fetchTradePositions:async()=>[],fetchAllTrades:async()=>[],
    fetchNextScheduleDate:async()=>'2099-01-20',
    readLedgerRows:async()=>[],SSSFeeAutomation:require('../js/fees-auto.js'),
    sb:{rpc:async name=>{
      requests++;
      return {data:name==='sss_trade_desk'?{admin:true,items:[{state:'approved'}]}:{checked:new Date().toISOString(),prices:{}}};
    }}};
  vm.runInNewContext(read('js/utils/portfolio.js')+read('js/admin-overview.js'),ctx);
  const first=ctx.setupAdminOverview(doc);
  await fields.retryOps.onclick();
  await first;
  assert.equal(requests,2);
  assert.equal(fields.dateBadge.textContent,'다음 01/20');
  assert.equal(fields.queueRows.rows.length,1);
  fields.queueRows.rows[0].onclick();
  assert.equal(route,'members?desk=1&view=manage');
  allowed=false;route='';
  fields.queueRows.rows[0].onclick();
  await fields.retryOps.onclick();
  assert.equal(route,'');assert.equal(requests,2);
});
