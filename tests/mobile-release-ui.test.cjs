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
  assert.match(read('app.html'),/data-release-date="\d{4}\.\d{2}\.\d{2}"/);
  const refresh=read('js/app-refresh.js');
  assert.ok(refresh.includes("info.textContent='v'+(releaseDate||screenBuild)"));
  assert.ok(refresh.includes("detail.textContent='빌드 '+screenBuild"));
});
test('home separates current valuation from dated observations and cumulative from period changes',()=>{
  const home=read('index.html'),chart=read('study-charts.js');
  assert.match(home,/현재 평가액<strong id="totalAsset"/);
  assert.match(home,/평가액 조회 /);
  assert.match(read('js/home-insights.js'),/누적 수익률 차이/);
  for(const label of ['일별 기록 · ','기간별 자산 증감률 비교','선택 기간 전체 대비','입출금 포함'])assert.ok(chart.includes(label));
});

test('home remembers only chart mode and valid period when its frame is recreated',()=>{
  let saved;
  const storage={getItem:()=>saved,setItem:(_,value)=>{saved=value}};
  function open(sessionStorage){
    const tabs=[{},{}],week={dataset:{days:'7'},focus(){}};
    const panel={querySelectorAll:s=>s.includes('viz-tabs')?tabs:[week],
      querySelector:()=>week,append(){}};
    for(const button of tabs)button.focus=()=>{};
    const ctx={sessionStorage,SssView:{state(){}},document:{
      getElementById:id=>id==='studyGraph'?panel:null,createElement:()=>({})}};
    vm.runInNewContext(read('study-charts.js'),ctx);
    ctx.SssCharts.update([],false);
    return {tabs,week,panel};
  }
  const first=open(storage);
  first.tabs[1].onclick(); first.week.onclick();
  assert.deepEqual(JSON.parse(saved),{period:'7',compare:true});
  const restored=open(storage).panel.innerHTML;
  assert.match(restored,/aria-pressed="true">기간별 자산 증감률 비교/);
  assert.match(restored,/data-days="7" aria-pressed="true"/);
  for(const bad of ['{','{"period":"bad","compare":"true"}']){
    saved=bad;
    assert.match(open(storage).panel.innerHTML,/data-days="30" aria-pressed="true"/);
  }
  const blocked=open({getItem(){throw Error()},setItem(){throw Error()}});
  blocked.week.onclick();
  assert.match(blocked.panel.innerHTML,/data-days="7" aria-pressed="true"/);
});
test('home and calendar use the same rotation label when waiting for a date',()=>{
  const ctx={};
  vm.runInNewContext(read('js/study-overview.js'),ctx);
  const order=[1,2,3,4,5,6,7,8].map(id=>({id}));
  assert.equal(ctx.StudyOverview.orderLabel(order,'4'),'발표 순서 4 / 8');
  for(const page of ['index.html','schedule-calendar.html']){
    const source=read(page);
    assert.match(source,/StudyOverview\?\.orderLabel/);
    assert.match(source,/배정 대기/);
    assert.match(source,/날짜 미정/);
  }
});
