const test=require('node:test'), assert=require('node:assert/strict'), vm=require('node:vm');
const read=f=>require('node:fs').readFileSync(require('node:path').join(__dirname,'..',f),'utf8');
const app=require('./page-source.cjs')('app.html'), menu=require('./page-source.cjs')('more.html');
test('more uses the page router, including back navigation without a second iframe history entry',()=>{
  assert.doesNotMatch(app,/moreMenuSheet|openMoreMenu/);
  assert.match(app,/data-more-nav data-page="more" onclick="loadPage\('more'\)"/);
  const stack=[],targets=[];
  const frame={classList:{add(){}},contentWindow:{location:{replace:url=>targets.push(url)}}};
  const ctx={URLSearchParams,URL,location:{href:'https://example.org/sss/app.html'},document:{getElementById:id=>id==='pendingTabs'?{replaceChildren(...items){ctx.labels=items}}:frame,createElement:()=>({})},
    history:{pushState:s=>stack.push(s.route)},refreshPending:false,updateActiveNavigation(){},closeAllSheets(){}};
  vm.runInNewContext(app.slice(app.indexOf('const APP_PAGES'),app.indexOf('function updateActiveNavigation'))+
    app.slice(app.indexOf('function loadPage('),app.indexOf('function replaceRouteState(')),ctx);
  ctx.loadPage('more');ctx.loadPage('fees');ctx.loadPage('more',{historyMode:'none',force:true});
  assert.deepEqual(stack,['more','fees']);
  assert.doesNotMatch(app,/id="pendingTabs"/);
  assert.deepEqual(targets.map(s=>new URL(s).pathname),['/sss/more.html','/sss/fees.html','/sss/more.html']);
});
test('all menu actions and both display preferences remain available',()=>{
  for (const key of ['mypage','fees','settle','install','notices','logout']) assert.ok(menu.includes('data-action="'+key+'"'));
  assert.match(menu,/button type="button" data-mode/);
  assert.match(menu,/button type="button" data-mask/);
  assert.doesNotMatch(menu,/role="dialog"|app-sheet/);
});
test('settings label and accessible amount switch are distinct from the profile',()=>{
  assert.match(app,/more: '설정'/);
  assert.match(menu,/data-mask role="switch"/);
  assert.match(menu,/id="settingsName"/);
  assert.doesNotMatch(menu,/화면 로드/);
});
test('holding performance excludes sold positions and separates unknown prices from break-even',()=>{
  const source=require('./page-source.cjs')('mypage.html'),context={};
  vm.runInNewContext(source.slice(source.indexOf('function holdingPerformance'),source.indexOf('function renderHoldingPerformance')),context);
  const rows=[-1,0,5,null,2].map(returnRate=>({quantity:1,returnRate}));
  const result=context.holdingPerformance([...rows,{quantity:0,returnRate:99}]);
  assert.deepEqual(Array.from(result.counts),[2,1,1]);
  assert.equal(result.best.returnRate,5);
  assert.equal(result.missing,1);
  assert.equal(context.holdingPerformance([]).best,null);
});
test('profile masks contacts, separates realized results and waits for missing quotes',async()=>{
  const source=require('./page-source.cjs')('mypage.html');
  const fields={},byId=id=>fields[id]??={style:{}};
  const myMember={id:'one',name:'회원',email:'person@example.org',phone:'010-1234-5678'};
  const valuation={initialAmount:500000,baseAmount:501000,cash:41000,positions:[{stock_code:'123456'}]};
  const ctx={byId,myMember,won:n=>n+'원',fetchTradePositions:async()=>[],profileTrades:async()=>[],
    buildMemberPortfolioValuation:()=>valuation,investmentQuotes:async()=>({}),fetchPriceMapByCodes:async()=>({})};
  vm.runInNewContext(source.slice(source.indexOf('function renderProfile()'),source.indexOf('async function profileTrades'))+
    source.slice(source.indexOf('function signedValue'),source.indexOf('async function renderMyPicks')),ctx);
  ctx.renderProfile();
  assert.doesNotMatch(fields.profileEmail.textContent,/person/);
  assert.doesNotMatch(fields.profilePhone.textContent,/1234/);
  await ctx.renderMetrics();
  assert.equal(fields.myAssets.textContent,'평가 대기');
  Object.assign(valuation,{hasCompletePricing:true,totalAsset:491000,totalProfit:-9000,totalReturnRate:-1.8});
  await ctx.renderMetrics();
  assert.equal(fields.myAssets.textContent,'491000원');
  assert.equal(fields.myRealized.textContent,'+1000원');
  assert.equal(fields.myMarket.textContent,'450000원');
  assert.match(fields.myReturnRate.textContent,/-1.8%/);
});

test('mobile top picks month navigation rolls between years',()=>{
  const src=read('js/top-picks.js');
  const input={value:'2026-12'};
  let renders=0;
  const ctx={document:{getElementById:()=>input},renderIdeas(){renders++}};
  vm.runInNewContext(src.slice(src.indexOf('function stepIdeaMonth'),src.indexOf('function renderIdeas')),ctx);
  ctx.stepIdeaMonth(1);
  assert.equal(input.value,'2027-01');
  ctx.stepIdeaMonth(-1);
  assert.equal(input.value,'2026-12');
  assert.equal(renders,2);
});
test('investment rates never animate through intermediate prices',()=>{
  assert.doesNotMatch(read('appearance.js'),/data-rolling|dataset\.rolling/);
});

test('mobile shell and standalone views share the same stylesheet revision',()=>{
  const expected=require('node:crypto').createHash('sha256')
    .update(read('sss-ui.css').replaceAll('\r\n','\n')).digest('hex').slice(0,12);
  for(const page of [app,menu,require('./page-source.cjs')('index.html'),require('./page-source.cjs')('picks.html')]){
    assert.ok(page.includes('href="sss-ui.css?v='+expected+'"'));
  }
});
