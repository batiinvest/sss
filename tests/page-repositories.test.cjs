const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');

function recorder() {
  const calls = [];
  const query = new Proxy({}, {
    get(_, method) {
      if (method === 'then') return undefined;
      return (...args) => {
        calls.push([method, ...args]);
        return query;
      };
    }
  });
  return { calls, query };
}

test('fee repository limits duplicate checks to the same member, month, amount and type', async () => {
  const { feeLedger } = await import('../js/repositories/fees.js');
  const { calls, query } = recorder();
  global.sb = query;
  try {
    feeLedger.findExtra('a', '2026-11', 3000);
    assert.deepEqual(calls, [
      ['from', 'study_fees'], ['select', 'id'], ['eq', 'member_id', 'a'],
      ['eq', 'month', '2026-11'], ['eq', 'amount', 3000], ['eq', 'fee_type', 'extra'], ['limit', 1]
    ]);
    calls.length = 0;
    feeLedger.removeRegular([1, 2]);
    feeLedger.removeExtra(3);
    feeLedger.removeExpense(4);
    assert.deepEqual(calls, [
      ['from', 'study_fees'], ['delete'], ['in', 'id', [1, 2]],
      ['from', 'study_fees'], ['delete'], ['eq', 'id', 3],
      ['from', 'study_expenses'], ['delete'], ['eq', 'id', 4]
    ]);
  } finally {
    delete global.sb;
  }
});

test('investment details keep only the eight newest trades for the requested pick', () => {
  const { calls, query } = recorder();
  const source = fs.readFileSync(require.resolve('../js/repositories/picks.js'), 'utf8').replace(/^export /, '');
  vm.runInNewContext(source + "investmentQueries.recentTrades('a')", {sb: query});
  assert.deepEqual(structuredClone(calls), [
    ['from','trades'], ['select','id,trade_type,price,quantity,note,traded_at'],
    ['eq','pick_id','a'], ['order','traded_at',{ascending:false}], ['limit',8]
  ]);
});
