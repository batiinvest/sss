const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');

function read(file) {
  return fs.readFileSync(path.join(root, file), 'utf8');
}

function loadPortfolioHelpers() {
  const context = { Map };
  vm.createContext(context);
  vm.runInContext(read('js/utils/portfolio.js'), context, {
    filename: 'js/utils/portfolio.js',
  });
  return context;
}

function plain(value) {
  return JSON.parse(JSON.stringify(value));
}

test('portfolio snapshot combines cash, live holdings and unrealized return', () => {
  const { buildPortfolioSnapshot } = loadPortfolioHelpers();
  const snapshot = plain(buildPortfolioSnapshot(
    [{ id: 'member-a', base_amount: 1_000_000 }],
    [{
      id: 'pick-a',
      member_id: 'member-a',
      status: 'hold',
      stock_name: 'A 종목',
      stock_code: '000001',
      buy_price: 100,
      buy_quantity: 3_000,
    }],
    [{ pick_id: 'pick-a', member_id: 'member-a', trade_type: 'buy', price: 100, quantity: 3_000 }],
    { '000001': { price: 120 } }
  ));

  assert.equal(snapshot.cash, 700_000);
  assert.equal(snapshot.totalCost, 300_000);
  assert.equal(snapshot.totalPositionValue, 360_000);
  assert.equal(snapshot.totalAsset, 1_060_000);
  assert.equal(snapshot.unrealizedPnl, 60_000);
  assert.equal(snapshot.unrealizedRate, 20);
  assert.equal(snapshot.priceMatchedCount, 1);
  assert.deepEqual(
    snapshot.allocations.map(item => [item.label, Math.round(item.share)]),
    [['A 종목', 34], ['현금', 66]]
  );
});

test('unpriced holdings use cost only for allocation and keep returns unknown', () => {
  const { buildPortfolioSnapshot } = loadPortfolioHelpers();
  const snapshot = plain(buildPortfolioSnapshot(
    [{ id: 'member-a', base_amount: 500_000 }],
    [{
      id: 'pick-a',
      member_id: 'member-a',
      status: 'hold',
      stock_name: '가격 대기',
      stock_code: '000002',
      buy_price: 50_000,
      buy_quantity: 2,
    }],
    [{ pick_id: 'pick-a', member_id: 'member-a', trade_type: 'buy', price: 50_000, quantity: 2 }],
    {}
  ));

  assert.equal(snapshot.totalPositionValue, 100_000);
  assert.equal(snapshot.totalAsset, null);
  assert.equal(snapshot.estimatedTotalAsset, 500_000);
  assert.equal(snapshot.positions[0].currentValue, null);
  assert.equal(snapshot.positions[0].returnRate, null);
  assert.equal(snapshot.unrealizedPnl, null);
  assert.equal(snapshot.priceMatchedCount, 0);
});

test('settled trades are not subtracted from the updated member balance twice', () => {
  const { buildMemberPortfolioValuation } = loadPortfolioHelpers();
  const valuation = plain(buildMemberPortfolioValuation(
    { id: 'member-a', base_amount: 406_187 },
    [
      { pick_id: 'settled', member_id: 'member-a', status: 'sold', stock_name: '과거종목', stock_code: '000001' },
      { pick_id: 'current', member_id: 'member-a', status: 'hold', stock_name: '현재종목', stock_code: '000002' },
    ],
    [
      { pick_id: 'settled', member_id: 'member-a', trade_type: 'buy', price: 51_400, quantity: 9, traded_at: '2026-04-01' },
      { pick_id: 'settled', member_id: 'member-a', trade_type: 'sell', price: 40_700, quantity: 9, traded_at: '2026-05-01' },
      { pick_id: 'current', member_id: 'member-a', trade_type: 'buy', price: 18_030, quantity: 22, traded_at: '2026-06-01' },
    ],
    { '000002': { price: 20_000 } },
    500_000
  ));

  assert.equal(valuation.cash, 9_527);
  assert.equal(valuation.totalCost, 396_660);
  assert.equal(valuation.totalMarketValue, 440_000);
  assert.equal(valuation.totalAsset, 449_527);
  assert.equal(valuation.totalProfit, -50_473);
  assert.equal(Math.round(valuation.totalReturnRate * 100) / 100, -10.09);
});

test('partial sales use remaining quantity and preserve sale proceeds as cash', () => {
  const { buildMemberPortfolioValuation } = loadPortfolioHelpers();
  const valuation = plain(buildMemberPortfolioValuation(
    { id: 'member-a', base_amount: 507_856 },
    [{ pick_id: 'open', member_id: 'member-a', status: 'hold', stock_name: '부분매도', stock_code: '000001' }],
    [
      { pick_id: 'open', member_id: 'member-a', trade_type: 'buy', price: 10_000, quantity: 10, traded_at: '2026-04-01' },
      { pick_id: 'open', member_id: 'member-a', trade_type: 'sell', price: 12_000, quantity: 4, traded_at: '2026-05-01' },
    ],
    { '000001': { price: 11_000 } },
    500_000
  ));

  assert.equal(valuation.positions[0].quantity, 6);
  assert.equal(valuation.positions[0].buyPrice, 10_000);
  assert.equal(valuation.cash, 447_856);
  assert.equal(valuation.totalMarketValue, 66_000);
  assert.equal(valuation.totalAsset, 513_856);
  assert.equal(valuation.totalReturnRate, 2.7712);
});

test('same-day partial sale and additional buy follow creation order and recalculate average cost', () => {
  const { buildMemberPortfolioValuation } = loadPortfolioHelpers();
  const valuation = plain(buildMemberPortfolioValuation(
    { id: 'member-a', base_amount: 507_856 },
    [{ pick_id: 'open', member_id: 'member-a', status: 'hold', stock_name: '추가매수', stock_code: '000001' }],
    [
      { id: '3', pick_id: 'open', member_id: 'member-a', trade_type: 'buy', price: 13_000, quantity: 2, traded_at: '2026-06-01T03:00:00Z', created_at: '2026-06-01T03:02:00Z' },
      { id: '2', pick_id: 'open', member_id: 'member-a', trade_type: 'sell', price: 12_000, quantity: 4, traded_at: '2026-06-01T03:00:00Z', created_at: '2026-06-01T03:01:00Z' },
      { id: '1', pick_id: 'open', member_id: 'member-a', trade_type: 'buy', price: 10_000, quantity: 10, traded_at: '2026-06-01T03:00:00Z', created_at: '2026-06-01T03:00:00Z' },
    ],
    { '000001': { price: 12_000 } },
    500_000
  ));

  assert.equal(valuation.positions[0].quantity, 8);
  assert.equal(valuation.positions[0].buyPrice, 10_750);
  assert.equal(valuation.cash, 421_856);
  assert.equal(valuation.totalAsset, 517_856);
  assert.equal(valuation.totalReturnRate, 3.5712);
});

test('an automatically settled full sale remains in cash without leaving a ghost holding', () => {
  const { buildMemberPortfolioValuation } = loadPortfolioHelpers();
  const valuation = plain(buildMemberPortfolioValuation(
    { id: 'member-a', base_amount: 519_640 },
    [{ pick_id: 'open', member_id: 'member-a', status: 'sold', stock_name: '매도완료', stock_code: '000001' }],
    [
      { pick_id: 'open', member_id: 'member-a', trade_type: 'buy', price: 10_000, quantity: 10, traded_at: '2026-04-01' },
      { pick_id: 'open', member_id: 'member-a', trade_type: 'sell', price: 12_000, quantity: 10, traded_at: '2026-05-01' },
    ],
    {},
    500_000
  ));

  assert.equal(valuation.positions.length, 0);
  assert.equal(valuation.cash, 519_640);
  assert.equal(valuation.totalAsset, 519_640);
  assert.equal(valuation.totalReturnRate, 3.928);
});

test('portfolio snapshot excludes waiting, sold and virtual carry rows', () => {
  const { buildPortfolioSnapshot } = loadPortfolioHelpers();
  const snapshot = plain(buildPortfolioSnapshot([{ id: 'member-a', base_amount: 100 }], [
    { id: 'waiting', member_id: 'member-a', status: 'hold', buy_price: 0, buy_quantity: 0 },
    { id: 'sold', member_id: 'member-a', status: 'sold', buy_price: 100, buy_quantity: 1 },
    { id: 'virtual', member_id: 'member-a', status: 'hold', buy_price: 100, buy_quantity: 1, _isCarryFallback: true },
    { id: 'live', member_id: 'member-a', status: 'hold', stock_name: '실보유', buy_price: 100, buy_quantity: 1 },
  ], [], {}));

  assert.deepEqual(snapshot.positions.map(position => position.id), ['live']);
});

test('portfolio allocation combines duplicate positions in the same stock', () => {
  const { buildPortfolioSnapshot } = loadPortfolioHelpers();
  const snapshot = plain(buildPortfolioSnapshot([{ id: 'member-a', base_amount: 300 }], [
    { id: 'a1', member_id: 'member-a', status: 'hold', stock_name: 'A', stock_code: '000001', buy_price: 100, buy_quantity: 1 },
    { id: 'a2', member_id: 'member-a', status: 'hold', stock_name: 'A', stock_code: '000001', buy_price: 100, buy_quantity: 2 },
  ], [], { '000001': { price: 110 } }));

  assert.equal(snapshot.allocations.length, 1);
  assert.equal(snapshot.allocations[0].value, 330);
  assert.equal(snapshot.allocations[0].share, 100);
});

test('portfolio snapshot keeps holdings and cash inside the active member scope', () => {
  const { buildPortfolioSnapshot } = loadPortfolioHelpers();
  const snapshot = plain(buildPortfolioSnapshot(
    [{ id: 'active', base_amount: 1_000 }],
    [
      { id: 'active-pick', member_id: 'active', status: 'hold', stock_code: '000001', buy_price: 100, buy_quantity: 1 },
      { id: 'inactive-pick', member_id: 'inactive', status: 'hold', stock_code: '000002', buy_price: 500, buy_quantity: 1 },
    ],
    [
      { member_id: 'active', trade_type: 'buy', price: 100, quantity: 1 },
      { member_id: 'inactive', trade_type: 'buy', price: 500, quantity: 1 },
    ],
    { '000001': { price: 110 }, '000002': { price: 900 } }
  ));

  assert.equal(snapshot.cash, 900);
  assert.equal(snapshot.totalAsset, 1_010);
  assert.deepEqual(snapshot.positions.map(position => position.id), ['active-pick']);
});

test('portfolio snapshot fails closed when there are no active members', () => {
  const { buildPortfolioSnapshot } = loadPortfolioHelpers();
  const snapshot = plain(buildPortfolioSnapshot(
    [],
    [{ id: 'stale', member_id: 'inactive', status: 'hold', stock_code: '000001', buy_price: 100, buy_quantity: 1 }],
    [{ pick_id: 'stale', member_id: 'inactive', trade_type: 'buy', price: 100, quantity: 1 }],
    { '000001': { price: 110 } }
  ));

  assert.equal(snapshot.totalAsset, 0);
  assert.equal(snapshot.positions.length, 0);
  assert.equal(snapshot.allocations.length, 0);
});

test('home combines fund totals and holdings in the final section', () => {
  const index = read('index.html');
  const portfolioStart = index.indexOf('id="portfolioOverview"');
  const topPicksStart = index.indexOf('class="card top-picks-card');

  assert.notEqual(portfolioStart, -1);
  assert.ok(topPicksStart > 0 && portfolioStart > topPicksStart);
  assert.ok(portfolioStart > index.indexOf('id="tradesTbody"'));
  assert.equal(index.split('id="totalAsset"').length, 2);
  assert.ok(!index.includes('id="homeFundTitle"'));
  assert.match(index, /id="portfolioOverview" class="fund"/);
  assert.match(index, /id="portfolioDonut"[^>]+role="img"/);
  assert.doesNotMatch(index, /id="(?:portfolioHoldingsTbody|holdingSort|fundTrend)"/);
  assert.match(index, /id="homeScore"/);
  assert.match(index, /id="homeActivity"/);
  assert.match(read('members.html'), /id="fundTrend"/);
  assert.match(index, /function renderPortfolioOverview\(/);
  assert.match(index, /renderPortfolioOverview\(currentPortfolioContext, globalPriceMap\)/);
  assert.match(index, /js\/utils\/portfolio\.js\?v=/);
  assert.match(read('css/style.css'), /\.portfolio-overview-grid/);
  assert.match(read('sw.js'), /\.\/js\/utils\/portfolio\.js/);
});

test('portfolio chart keeps its smallest labels readable', () => {
  const css = read('css/style.css');

  assert.match(css, /\.portfolio-card-head \.card-title \{ font-size: 16px;/);
  assert.match(css, /\.portfolio-card-eyebrow \{[\s\S]*?font-size: 11px;/);
  assert.match(css, /\.portfolio-status-chip \{[\s\S]*?font-size: 12px;/);
  assert.match(css, /\.portfolio-donut-center strong \{[\s\S]*?font-size: 18px;/);
  assert.match(css, /\.portfolio-legend-name \{[\s\S]*?font-size: 13px;/);
  assert.match(css, /\.portfolio-legend-value small \{[^}]*font-size: 11px;/);
  assert.match(css, /\.portfolio-kpi span \{[\s\S]*?font-size: 11px;/);
  assert.match(css, /\.portfolio-kpi strong \{[\s\S]*?font-size: 14px;/);
  assert.match(css, /\.portfolio-cell-meta \{[\s\S]*?font-size: 11px;/);
});

test('desktop portfolio panels align while mobile allocation remains compact', () => {
  const css = read('css/style.css');
  assert.match(css, /#portfolioOverview \{ align-items:stretch; \}/);
  assert.doesNotMatch(css, /#portfolioOverview \{ align-items:start; \}/);
  assert.match(css, /#portfolioOverview \{ grid-template-columns:minmax\(260px,360px\) minmax\(0,1fr\); \}/);
  assert.match(css, /grid-template-rows:minmax\(0,1fr\) auto/);
  assert.match(css, /#portfolioOverview \.portfolio-donut \{ width:100%; height:12px;/);
});

test('holding cards preserve the same remaining quantities and costs as the fund snapshot', () => {
  const { buildPortfolioSnapshot, portfolioHoldingRows } = loadPortfolioHelpers();
  const members = [{ id: 'a', name: '멤버', base_amount: 5000 }];
  const picks = [
    { id: 'p1', member_id: 'a', stock_code: 'AAA', status: 'sold', buy_quantity: 0 },
    { id: 'p2', member_id: 'a', stock_code: 'BBB', status: 'hold', buy_quantity: 99, buy_price: 999 },
    { id: 'p3', member_id: 'a', stock_code: 'CCC', status: 'hold', buy_quantity: 0 },
  ];
  const trades = [
    { id: '1', pick_id: 'p1', member_id: 'a', trade_type: 'buy', price: 100, quantity: 10, traded_at: '2026-09-01' },
    { id: '2', pick_id: 'p1', member_id: 'a', trade_type: 'sell', price: 120, quantity: 4, traded_at: '2026-09-02' },
    { id: '3', pick_id: 'p2', member_id: 'a', trade_type: 'buy', price: 200, quantity: 2, traded_at: '2026-09-01' },
  ];
  const snapshot = buildPortfolioSnapshot(members, picks, trades, { AAA: 130, BBB: 210 });
  const rows = portfolioHoldingRows(snapshot, members);
  assert.equal(rows.length, snapshot.holdingCount);
  assert.equal(rows.find(row => row.id === 'p1').buy_quantity, 6);
  assert.equal(rows.find(row => row.id === 'p1').status, 'hold');
  assert.equal(rows.find(row => row.id === 'p2').buy_quantity, 2);
  assert.equal(rows.reduce((sum, row) => sum + row.buy_price * row.buy_quantity, 0), snapshot.totalCost);
  assert.equal(rows.every(row => row.member_name === '멤버'), true);
});

test('price reference exposes missing and mixed timestamps instead of claiming a fresh quote', () => {
  const { portfolioPriceAsOf } = loadPortfolioHelpers();
  const rows = [{ stock_code: 'A' }, { stock_code: 'B' }];
  assert.equal(portfolioPriceAsOf(rows, {}), '가격 기준 시각 확인 불가');
  const partial = portfolioPriceAsOf(rows, { A: { updatedAt: '2026-09-04T06:30:00Z' } });
  assert.match(partial, /09.*04/);
  assert.match(partial, /15:30/);
  assert.match(partial, /일부 기준 시각 미확인/);
  const mixed = portfolioPriceAsOf(rows, {
    A: { updatedAt: '2026-09-04T06:30:00Z' },
    B: { updatedAt: '2026-09-07T06:30:00Z' },
  });
  assert.match(mixed, / ~ /);
  assert.doesNotMatch(mixed, /미확인/);
});

test('holdings sorting is numeric, reversible and leaves missing prices at the end', () => {
  const {sortPortfolioHoldings} = loadPortfolioHelpers();
  const rows = [{stock_name:'B',currentValue:100},{stock_name:'A',currentValue:20},{stock_name:'C',currentValue:null}];
  assert.deepEqual(plain(sortPortfolioHoldings(rows,'currentValue','asc')).map(row=>row.stock_name), ['A','B','C']);
  assert.deepEqual(plain(sortPortfolioHoldings(rows,'currentValue','desc')).map(row=>row.stock_name), ['B','A','C']);
  assert.deepEqual(rows.map(row=>row.stock_name), ['B','A','C']);
});

test('home ranks ties equally, withholds partial rankings and ignores carryovers', () => {
  const html=read('index.html');
  const context={};
  require('node:vm').runInNewContext(html.slice(html.indexOf('function homeStanding('),html.indexOf('function renderMyStocks(')),context);
  assert.equal(context.homeStanding([5,5,-4],1).rank,1);
  assert.equal(context.homeStanding([5,5,-4],2).gap,-6);
  assert.equal(context.homeStanding([null,4],1),null);
  const data={members:[{id:1,name:'A'}],trades:[{member_id:1,trade_type:'sell',stock_name:'B',traded_at:'2025-01-02'}],
    picks:[{member_id:1,stock_name:'C',created_at:'2025-01-03',_isCarryFallback:true}],
    turnData:{presentations:[{member_id:1,topic:'D',status:'done',presented_at:'2025-01-01'}]}};
  assert.deepEqual(Array.from(context.recentStudyEvents(data),e=>e.kind),['매도','발표']);
});
