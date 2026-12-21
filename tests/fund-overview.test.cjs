const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
function fixture(){
  const source=['render','desk','data','holdings'].map(part=>fs.readFileSync('js/portfolio-'+part+'.js','utf8')).join('\n').split('document.sssInitialLoad = init().catch')[0];
  const elements={};
  const context=vm.createContext({location:{search:''},URLSearchParams,BASE_AMOUNT:500000,
    escapeHtml:s=>String(s).replaceAll('<','&lt;'),won:n=>n+'원',rCls:n=>n<0?'dn':'up',pct:n=>n.toFixed(1)+'%',
    document:{getElementById:id=>elements[id]??={}}});
  const run=s=>vm.runInContext(s,context);
  run(source);
  run("members=[{id:'a',name:'A'},{id:'b',name:'B'}]");
  return {run,elements};
}
test('fund compares original principal, realized changes and remaining positions',()=>{
  const {run,elements}=fixture();
  run(`const first={initialAmount:500000,baseAmount:430000,totalAsset:510000,totalReturnRate:2,totalProfit:10000,unrealizedPnl:80000,cash:10000,positions:[{stock_name:'<test>'}],hasCompletePricing:true};
  const other={...first,baseAmount:500000,totalAsset:490000,totalReturnRate:-2,totalProfit:-10000,unrealizedPnl:-10000};
  renderFund([first,other]);`);
  const html=elements.fundPanel.innerHTML;
  for(const value of ['1000000원','-70,000','+80,000','510,000','&lt;test>','0.0%'])assert.ok(html.includes(value),value);
  run('renderFund([first,{...other,hasCompletePricing:false,totalAsset:null,totalReturnRate:null,totalProfit:null}])');
  assert.match(elements.fundPanel.innerHTML,/평가 대기/);
});
test('ledger dates use KST and partial sales use only their own settlement',()=>{
  const {run}=fixture();
  const html=run(`allPicks=[{id:'p',stock_name:'Alpha'}];
  settlements=[{source_trade_id:'s',net_profit:234},{source_trade_id:'other',net_profit:666}];
  tradeTable([{id:'s',member_id:'a',pick_id:'p',traded_at:'2026-11-30T16:01:00Z',trade_type:'sell',quantity:2,price:6000}])`);
  for(const text of ['2026-12-01','Alpha','+234','12,000','매도'])assert.ok(html.includes(text));
  assert.ok(!html.includes('666'));
});
