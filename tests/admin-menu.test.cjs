const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const read = file => fs.readFileSync(require('node:path').join(__dirname,'..',file),'utf8');

test('admin navigation uses the menu page and retains all six tools', () => {
  const app = read('app.html');
  assert.match(app,/id="adminTab" data-admin-only hidden onclick="loadPage[(]'more[?]section=admin'/);
  assert.doesNotMatch(app,/mobileAdminMenu|매매 승인/);
  assert.match(app,/adminMenu .* && !currentUserIsAdmin/);
  const menu = read('more.html').split('<template id="adminLinks">')[1].split('</template>')[0];
  assert.deepEqual([...menu.matchAll(/data-action="([^"]+)"/g)].map(m=>m[1]),
    ['admin','schedule-calendar?action=new','fees?manage=1','settle?manage=1','members?reconcile=1','trade']);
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
