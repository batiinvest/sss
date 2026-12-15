const test=require('node:test'), assert=require('node:assert/strict'), vm=require('node:vm');
const read=f=>require('node:fs').readFileSync(require('node:path').join(__dirname,'..',f),'utf8');
const app=read('app.html'), menu=read('more.html');
test('more uses the page router, including back navigation without a second iframe history entry',()=>{
  assert.doesNotMatch(app,/moreMenuSheet|openMoreMenu/);
  assert.match(app,/data-more-nav data-page="more" onclick="loadPage\('more'\)"/);
  const stack=[],targets=[];
  const frame={classList:{add(){}},contentWindow:{location:{replace:url=>targets.push(url)}}};
  const ctx={URLSearchParams,URL,location:{href:'https://example.org/sss/app.html'},document:{getElementById:()=>frame},
    history:{pushState:s=>stack.push(s.route)},refreshPending:false,updateActiveNavigation(){},closeAllSheets(){}};
  vm.runInNewContext(app.slice(app.indexOf('const APP_PAGES'),app.indexOf('function updateActiveNavigation'))+
    app.slice(app.indexOf('function loadPage('),app.indexOf('function replaceRouteState(')),ctx);
  ctx.loadPage('more');ctx.loadPage('fees');ctx.loadPage('more',{historyMode:'none',force:true});
  assert.deepEqual(stack,['more','fees']);
  assert.deepEqual(targets.map(s=>new URL(s).pathname),['/sss/more.html','/sss/fees.html','/sss/more.html']);
});
test('all menu actions and both display preferences remain available',()=>{
  for (const key of ['mypage','fees','settle','install','notices','logout']) assert.ok(menu.includes('data-action="'+key+'"'));
  assert.match(menu,/button type="button" data-mode/);
  assert.match(menu,/button type="button" data-mask/);
  assert.doesNotMatch(menu,/role="dialog"|app-sheet/);
});