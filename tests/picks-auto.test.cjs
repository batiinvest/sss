const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('./helpers/page-vm.cjs');

const root = path.resolve(__dirname, '..');

function read(file) {
  if (file === 'picks.html') return require('./page-source.cjs')(file);
  return fs.readFileSync(path.join(root, file), 'utf8');
}

function loadDbHelpers() {
  const context = { console };
  vm.createContext(context);
  vm.runInContext(read('js/db.js'), context, { filename: 'js/db.js' });
  return context;
}

function plain(value) {
  return JSON.parse(JSON.stringify(value));
}

test('home and monthly lists name unregistered members without counting them as picks', () => {
  const nodes = {};
  const el = id => nodes[id] ||= { value:'', innerHTML:'' };
  const ctx = loadDbHelpers();
  Object.assign(ctx, {
    document:{getElementById:el, querySelector:el, querySelectorAll:()=>[]},
    currentMonth:()=> '2026-12', escapeHtml:String, won:String, calcReturnRate:()=>null,
    avCls:['a'], SssCharts:{picks:rows=>{ctx.chartRows=rows.length;}},
    roster:[{id:'a',name:'회원A'},{id:'b',name:'회원B'}],
    selected:[{member_id:'a',member_name:'회원A',stock_name:'종목A',month:'2026-12',is_auto_pick:true}]
  });
  vm.runInContext(read('js/home-tables.js'),ctx);
  ctx.renderMetrics(ctx.roster,ctx.selected);
  ctx.renderPicksTable(ctx.selected,{},ctx.roster);
  assert.equal(el('pickStatus').textContent,'1 / 2');
  assert.equal(el('homeMonthlyIdeaMissing').textContent,'회원B · 미등록');
  assert.match(el('picksTbody').innerHTML,/회원B.*미등록/);
  ctx.renderPicksTable([],{},ctx.roster);
  assert.equal(el('picksTbody').innerHTML.match(/미등록/g).length,2);
  el('ideaMonth').value='2026-12';
  vm.runInContext(read('js/top-picks.js').split('function openPickForm')[0],ctx);
  vm.runInContext('ideas=selected; ideaMembers=roster; ideaMe=roster[1]; renderIdeas()',ctx);
  assert.match(el('ideaList').innerHTML,/회원B · 미등록/);
  assert.equal(ctx.chartRows,1);
  el('ideaSearch').value='회원B';
  ctx.renderIdeas();
  assert.match(el('ideaList').innerHTML,/회원B · 미등록/);
  assert.equal(el('ideaNotice').textContent,'');
  assert.equal(ctx.chartRows,0);
  el('ideaSearch').value='종목A';
  ctx.renderIdeas();
  assert.doesNotMatch(el('ideaList').innerHTML,/회원B/);
  el('ideaSearch').value='';
  vm.runInContext("ideaMode='mine';renderIdeas()",ctx);
  assert.doesNotMatch(el('ideaList').innerHTML,/회원A/);
  assert.match(el('ideaList').innerHTML,/회원B · 미등록/);
});

function sourceSection(source, startMarker, endMarker) {
  const start = source.indexOf(startMarker);
  const end = source.indexOf(endMarker, start);
  assert.notEqual(start, -1, `missing start marker: ${startMarker}`);
  assert.notEqual(end, -1, `missing end marker: ${endMarker}`);
  return source.slice(start, end);
}

test('current month requires holdings, while historical months retain carryovers', async () => {
  const db = loadDbHelpers();
  db.currentMonth = () => '2026-12';
  const prior = [{ member_id:'a', month:'2026-06', status:'idea', is_auto_pick:false }];
  const manual = { ...prior[0], month:'2026-12' };
  const held = { ...manual, member_id:'b', is_auto_pick:true };
  assert.deepEqual(plain(db.buildCarryForwardPicks('2026-12', [], prior)), []);
  assert.deepEqual(plain(db.buildCarryForwardPicks('2026-12', [manual,held], prior)), [held]);
  assert.deepEqual(plain(await db.fetchCarryForwardSourcePicks('2026-12')), []);
  assert.equal(db.buildCarryForwardPicks('2026-11', [], prior)[0].member_id, 'a');
});

test('latest held top pick automatically extends across multiple empty months', () => {
  const { buildCarryForwardPicks } = loadDbHelpers();
  const effective = plain(buildCarryForwardPicks('2026-07', [], [
    { id: 'apr', member_id: 'a', month: '2026-04', stock_name: 'A', status: 'hold', price_at: 100 },
    { id: 'may', member_id: 'a', month: '2026-05', stock_name: 'A', status: 'hold', price_at: 120, carried_from: '2026-04' },
  ], { activeMemberIds: new Set(['a']) }));

  assert.equal(effective.length, 1);
  assert.equal(effective[0].id, 'may');
  assert.equal(effective[0].month, '2026-07');
  assert.equal(effective[0].carried_from, '2026-04');
  assert.equal(effective[0].price_at, 120);
  assert.equal(effective[0]._isCarryFallback, true);
});

test('automatic extension renders preserved recommendation values in the monthly table', () => {
  const elements = {
    monthPicksTbody: { innerHTML: '' },
    reasonCards: { innerHTML: '' },
  };
  const priorPick = {
    id: 'apr',
    member_id: 'a',
    member_name: '추천자',
    month: '2026-04',
    stock_name: '자동연장 종목',
    stock_code: '200710',
    market: 'KOSDAQ',
    status: 'hold',
    buy_price: null,
    price_at: 52400,
    target_price: 81846,
    current_cap: 7271,
    target_cap: 11000,
    reason: '기존 투자 의견',
  };
  const context = {
    console,
    members: [{ id: 'a' }],
    allPicks: [priorPick],
    investmentPriceMap: {},
    document: { getElementById: id => elements[id] || null },
    matchesInvestmentFilters: () => true,
    statusBadge: () => '',
    won: value => value != null ? Number(value).toLocaleString('ko-KR') + '원' : '-',
    rCls: () => '',
    pct: () => '-',
    escapeHtml: value => String(value ?? ''),
    avCls: ['av1'],
  };
  vm.createContext(context);
  vm.runInContext(read('js/db.js'), context, { filename: 'js/db.js' });
  const picksSource = read('picks.html');
  vm.runInContext(
    sourceSection(picksSource, 'function investmentState', 'function renderHistory'),
    context,
    { filename: 'picks.html#monthly-renderer' }
  );
  context.renderInvestmentCards = () => {};

  context.renderMonthPicks('2026-08');

  assert.match(elements.monthPicksTbody.innerHTML, /52,400원/);
  assert.match(elements.monthPicksTbody.innerHTML, /81,846원/);
  assert.match(elements.reasonCards.innerHTML, /기존 투자 의견/);
});

test('a direct pick for the month replaces the automatic extension', () => {
  const { buildCarryForwardPicks } = loadDbHelpers();
  const current = { id: 'jul', member_id: 'a', month: '2026-07', stock_name: 'B', status: 'hold' };
  const effective = plain(buildCarryForwardPicks('2026-07', [current], [
    { id: 'may', member_id: 'a', month: '2026-05', stock_name: 'A', status: 'hold' },
  ], { activeMemberIds: new Set(['a']) }));

  assert.deepEqual(effective, [current]);
});

test('home pick cards collapse an unchanged carry chain to its latest row', () => {
  const { selectLatestHeldPickChains } = loadDbHelpers();
  const visible = plain(selectLatestHeldPickChains([
    { id: 'apr', member_id: 'a', month: '2026-04', stock_code: '327260', stock_name: 'RFHIC', status: 'hold' },
    { id: 'jun', member_id: 'a', month: '2026-06', carried_from: '2026-04', stock_code: '327260', stock_name: 'RFHIC', status: 'hold' },
    { id: 'may', member_id: 'a', month: '2026-05', carried_from: '2026-04', stock_code: '327260', stock_name: 'RFHIC', status: 'hold' },
  ]));

  assert.deepEqual(visible.map(pick => pick.id), ['jun']);
});

test('home clears the previous pick until an active holding is returned', () => {
  const elements = {
    myPickBanner: { innerHTML: '', style: {} },
    myPickCards: { innerHTML: '' },
  };
  const context = {
    console,
    document: { getElementById: id => elements[id] || null },
    currentMonth: () => '2026-08',
    globalPriceMap: {},
    currentPortfolioContext: { holdings: [], allTradesData: [] },
    escapeHtml: value => String(value ?? ''),
    calcReturnRate: () => null,
    rCls: () => '',
  };
  vm.createContext(context);
  vm.runInContext(read('js/db.js'), context, { filename: 'js/db.js' });
  vm.runInContext(read('js/utils/portfolio.js'), context);
  vm.runInContext(
    sourceSection(require('./page-source.cjs')('index.html'), 'function renderMyPicksData', 'async function renderMyPresData'),
    context,
    { filename: 'index.html#my-picks-renderer' }
  );

  context.renderMyPicksData({ id: 'a', is_active: true }, [
    {
      id: 'may', member_id: 'a', month: '2026-05', carried_from: '2026-04',
      stock_code: '327260', stock_name: 'RFHIC', status: 'hold',
      price_at: 93_300, buy_price: 75_500, buy_quantity: 5, target_price: 117_725,
    },
    {
      id: 'apr', member_id: 'a', month: '2026-04',
      stock_code: '327260', stock_name: 'RFHIC', status: 'hold',
      price_at: 75_500, buy_price: 75_500, buy_quantity: 5, target_price: 117_725,
    },
  ]);

  assert.equal(elements.myPickCards.innerHTML, '');
  assert.match(elements.myPickBanner.innerHTML, /미등록/);
  context.renderMyPicksData({ id:'a', is_active:true }, [{
    id:'aug', member_id:'a', month:'2026-08', is_auto_pick:true,
    stock_code:'327260', stock_name:'RFHIC', status:'idea', price_at:93300,
  }]);
  assert.equal((elements.myPickCards.innerHTML.match(/RFHIC/g) || []).length, 1);
  assert.match(elements.myPickCards.innerHTML, /93,300/);
  assert.match(elements.myPickBanner.innerHTML, /RFHIC/);
});

test('a sold carry chain does not revive its older held source on the home page', () => {
  const { selectLatestHeldPickChains } = loadDbHelpers();
  const visible = plain(selectLatestHeldPickChains([
    { id: 'apr', member_id: 'a', month: '2026-04', stock_code: '327260', status: 'hold' },
    { id: 'may', member_id: 'a', month: '2026-05', carried_from: '2026-04', stock_code: '327260', status: 'sold' },
  ]));

  assert.deepEqual(visible, []);
});

test('direct re-recommendations and changed stocks remain separate home cards', () => {
  const { selectLatestHeldPickChains } = loadDbHelpers();
  const visible = plain(selectLatestHeldPickChains([
    { id: 'apr-a', member_id: 'a', month: '2026-04', stock_code: '000001', stock_name: 'A', status: 'hold' },
    { id: 'may-b', member_id: 'a', month: '2026-05', carried_from: '2026-04', stock_code: '000002', stock_name: 'B', status: 'hold' },
    { id: 'jun-a', member_id: 'a', month: '2026-06', stock_code: '000001', stock_name: 'A', status: 'hold' },
    { id: 'jun-a-other-member', member_id: 'b', month: '2026-06', stock_code: '000001', stock_name: 'A', status: 'hold' },
  ]));

  assert.deepEqual(visible.map(pick => pick.id), [
    'jun-a-other-member',
    'jun-a',
    'may-b',
    'apr-a',
  ]);
});

test('a latest sold pick stops older held picks from returning', () => {
  const { buildCarryForwardPicks } = loadDbHelpers();
  const effective = plain(buildCarryForwardPicks('2026-07', [], [
    { id: 'apr', member_id: 'a', month: '2026-04', stock_name: 'A', status: 'hold' },
    { id: 'jun', member_id: 'a', month: '2026-06', stock_name: 'A', status: 'sold' },
  ], { activeMemberIds: new Set(['a']) }));

  assert.deepEqual(effective, []);
});

test('inactive members are excluded from automatic extension', () => {
  const { buildCarryForwardPicks } = loadDbHelpers();
  const effective = plain(buildCarryForwardPicks('2026-07', [
    { id: 'jul-b', member_id: 'b', month: '2026-07', stock_name: 'B2', status: 'hold' },
  ], [
    { id: 'jun-a', member_id: 'a', month: '2026-06', stock_name: 'A', status: 'hold' },
    { id: 'jun-b', member_id: 'b', month: '2026-06', stock_name: 'B', status: 'hold' },
  ], { activeMemberIds: new Set(['a']) }));

  assert.deepEqual(effective.map(pick => pick.member_id), ['a']);
});

test('automatic extension is shown consistently instead of as a missing submission', () => {
  const index = require('./page-source.cjs')('index.html');
  const mypage = require('./page-source.cjs')('mypage.html');

  assert.match(index, /effectivePick\?\._isCarryFallback/);
  assert.match(index, /탑픽 자동 연장/);
  assert.match(index, /직접 \$\{directCount\}명 · 자동 연장 \$\{automatic\.length\}명/);
  assert.match(index, /automaticPickLabel\(p\)/);
  assert.match(index, /detailRoute = `picks\?id=.*&month=/);
  assert.match(index, /const p = effectivePick/);
  assert.match(index, /effectivePick\?\._isCarryFallback/);
  assert.match(mypage, /fetchTradePositions/);
  assert.match(mypage, /buildCarryForwardPicks/);
  assert.match(mypage, /current.some\(x=>x\._isCarryFallback\)/);
  assert.match(mypage, /이번 달 탑픽은 이전 추천에서 자동 연장/);
});

test('pick editor uses the latest carry source and never requires the exact prior month', () => {
  const source = read('js/modal-pick.js');
  const dbSource = read('js/db.js');
  const carryStart = dbSource.indexOf('function buildCarryForwardPicks');
  const carryEnd = dbSource.indexOf('// ── 거래', carryStart);
  const carrySource = dbSource.slice(carryStart, carryEnd);

  assert.match(source, /fetchCarryForwardSourcePicks\(/);
  assert.match(source, /별도 변경이 없으면 아래 종목이 유지됩니다/);
  assert.match(source, /id="pick-month"[^>]+disabled/);
  assert.match(source, /me\.is_active === false/);
  assert.doesNotMatch(source, /\.eq\('month', prevMonth\)/);
  assert.doesNotMatch(source, /ensurePickCarryForward/);
  assert.doesNotMatch(carrySource, /\.(?:insert|update|upsert|delete)\(/);
});

test('automatic pick details preserve the displayed month', () => {
  const source = read('picks.html');

  assert.match(source, /openInvestmentDetail\(id, displayMonth = ''\)/);
  assert.match(source, /const displayMonth = pick\._isCarryFallback \? \(pick\.month \|\| ''\) : ''/);
  assert.match(source, /buildCarryForwardPicks\(\s*displayMonth/);
  assert.match(source, /&month=\$\{encodeURIComponent\(pick\.month\)\}/);
  assert.match(source, /params\.delete\('month'\)/);
  assert.match(source, /해당 월의 자동 연장 상태가 변경되었습니다/);
});

test('changed pick pages and scripts keep valid JavaScript', () => {
  for (const file of ['index.html', 'picks.html', 'mypage.html']) {
    const html = read(file);
    const scripts = [...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)]
      .map(match => match[1])
      .filter(code => code.trim());
    scripts.forEach((code, index) => {
      assert.doesNotThrow(() => new vm.Script(code, { filename: `${file}#${index}` }));
    });
  }
  for (const file of ['js/modal-pick.js', 'sw.js']) {
    assert.doesNotThrow(() => new vm.Script(read(file), { filename: file }));
  }
});
