const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const read=file=>fs.readFileSync(file,'utf8');

test('the running shell, page URLs and service worker use one build identifier',()=>{
  const build=read('app.html').match(/data-build="([a-f0-9]{12})"/)?.[1];
  assert.ok(build);
  assert.ok(read('sw.js').includes('-notice5-ui'+build+'"'));
  const source=read('js/app-navigation.js');
  const ctx={document:{documentElement:{dataset:{build}}},URLSearchParams};
  vm.runInNewContext(source.slice(0,source.indexOf('function updateActiveNavigation')),ctx);
  assert.equal(new URL(ctx.routeFrameSrc('more'),'https://example.org/').searchParams.get('v'),build);
  assert.ok(read('js/app-refresh.js').includes("info.textContent='v'+screenBuild"));
});
test('home separates current valuation from dated observations and cumulative from period changes',()=>{
  const home=read('index.html'),chart=read('study-charts.js');
  assert.match(home,/현재 평가액<strong id="totalAsset"/);
  assert.match(home,/평가액 조회 /);
  assert.match(read('js/home-insights.js'),/누적 수익률 차이/);
  for(const label of ['일별 기록 · ','기간별 자산 증감률 비교','선택 기간 전체 대비','입출금 포함'])assert.ok(chart.includes(label));
});
