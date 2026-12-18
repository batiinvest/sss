const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const read = file => fs.readFileSync(require('node:path').join(__dirname,'..',file),'utf8');

test('admin navigation uses the menu page and provides all eight tools', () => {
  const app = read('app.html');
  assert.match(app,/id="adminTab" data-admin-only hidden onclick="loadPage[(]'more[?]section=admin'/);
  assert.doesNotMatch(app,/mobileAdminMenu|매매 승인/);
  assert.match(app,/adminMenu .* && !currentUserIsAdmin/);
  const menu = read('more.html').split('<template id="adminLinks">')[1].split('</template>')[0];
  assert.deepEqual([...menu.matchAll(/data-action="([^"]+)"/g)].map(m=>m[1]),
    ['admin','schedule-calendar?action=new','fees?manage=1','settle?manage=1','members?desk=1&amp;view=manage','members?reconcile=1','trade','admin?view=history']);
});

test('management counts open orders consistently and offers no approval actions', () => {
  const desk = read('members.html');
  assert.doesNotMatch(desk,/승인 및 실주문|button[(]'approve'|button[(]'reject'/);
  assert.match(desk,/sendOrder[(][{]mode:'member'/);
  assert.match(desk,/sss_free_budget/);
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
  const ctx={};vm.runInNewContext(read('js/admin-overview.js'),ctx);
  const values=[1,3].map(quantity=>({positions:[{stock_code:'A',quantity}]}));
  assert.equal(ctx.adminQuantityMatch(values,{A:{quantity:4}}),true);
  assert.equal(ctx.adminQuantityMatch(values,{A:{quantity:3}}),false);
  assert.equal(ctx.adminQuantityMatch(values,{A:{quantity:4},B:{quantity:2}}),false);
  assert.equal(ctx.adminQuantityMatch([],null),false);
});
test('unavailable data does not turn into zero orders or a balanced account',async()=>{
  const els={},doc={getElementById(key){return els[key]??={classList:{toggle(){}}}}};
  const ctx={canShowAdminMenu:()=>true,navigator:{onLine:true},fetchMembers:async()=>[{is_active:true}],
    fetchTradePositions:async()=>[],fetchAllTrades:async()=>[],fetchSchedules:async()=>[],
    readLedgerRows:async()=>[],SSSFeeAutomation:require('../js/fees-auto.js'),
    sb:{rpc:async()=>({error:true})}};
  vm.runInNewContext(read('js/admin-overview.js'),ctx);
  ctx.setupAdminOverview(doc);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(els.people.textContent,'1명');
  assert.equal(els.waiting.textContent,'조회 실패');
  assert.equal(els.sync.textContent,'조회 실패');
  assert.equal(els.network.textContent,'일부 조회 실패');
  assert.equal(els.retryOps.disabled,false);
});
