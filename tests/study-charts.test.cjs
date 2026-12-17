const test = require('node:test');
const assert = require('node:assert/strict');
const {series,months,graph,group,bar} = require('../study-charts.js');
const rows=[
  {day:'2026-11-30',fund:100,mine:null},
  {day:'2026-12-01',fund:110,mine:50},
  {day:'2026-12-03',fund:121,mine:40},
  {day:'2026-12-31',fund:90,mine:41},
  {day:'2027-01-02',fund:99,mine:45}
];
test('compare only common dates using a shared starting day',()=>{
  const data=series(rows,true,'all','2026-12-03');
  assert.deepEqual(data.map(d=>[d.a,d.b]),[[0,0],[10,-20]]);
  const {svg}=graph(data,0,true);
  assert.doesNotMatch(svg,/L/);
  assert.doesNotMatch(svg,/NaN|Infinity/);
  assert.equal(series(rows,false,'7','2027-01-02').length,2);
  assert.doesNotMatch(graph(data.slice(0,1),0,true).svg,/NaN|Infinity/);
});
test('monthly changes use prior calendar end and flag incomplete periods',()=>{
  const result=months(rows,'2027-01-02');
  assert.deepEqual(result.map(i=>[i.key,i.value,i.amount,i.full]),[['2026-12',-10,-10,true],['2027-01',10,9,false]]);
  assert.equal(months(rows.slice(1),'2026-12-03')[0].full,false);
  assert.deepEqual(months(rows.slice(0,1),'2026-11-30'),[]);
});
test('same symbol combines owners, position profit and loss retain their signs',()=>{
  const positions=[{stock_code:'A',member_id:1,pnl:-20},{stock_code:'A',member_id:2,pnl:10},{stock_code:'B',member_id:1,pnl:5}];
  const items=group({positions},[{id:1,name:'one'},{id:2,name:'two'}]);
  assert.deepEqual(items.map(i=>[i.key,i.value,i.meta]),[['B',5,'one'],['A',-10,'one · two']]);
  assert.match(bar(-20,20),/left:0%;width:50%/);
  assert.match(bar(10,20),/left:50%;width:25%/);
  assert.doesNotMatch(bar(0,0),/NaN/);
  assert.equal(bar(null,0),'');
});
