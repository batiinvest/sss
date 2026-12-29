const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('./helpers/page-vm.cjs');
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
  const home=require('./page-source.cjs')('index.html'),chart=read('study-charts.js');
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
    const source=require('./page-source.cjs')(page);
    assert.match(source,/StudyOverview\?\.orderLabel/);
    assert.match(source,/배정 대기/);
    assert.match(source,/날짜 미정/);
  }
});
test('a chosen day survives changed row indexes, a reload and a temporary gap',()=>{
  let saved=JSON.stringify({period:'all',compare:false});
  const rows=['2025-12-31','2026-01-02','2026-01-04','2026-01-05','2026-01-06']
    .map((day,i)=>({day,fund:100+i,mine:i===1?null:100}));
  function open(){
    const slider={setAttribute(){}},readout={},nav={firstElementChild:{},lastElementChild:{},querySelector:()=>({})};
    const nodes={'input':slider,'.viz-read':readout,'.record-nav':nav,'.viz-chart i':{style:{setProperty(){}}}};
    const panel={querySelectorAll:()=>[],querySelector:s=>nodes[s],insertAdjacentHTML(_,html){this.chart=html}};
    const ctx={sessionStorage:{getItem:()=>saved,setItem:(_,v)=>saved=v},document:{getElementById:id=>id==='studyGraph'?panel:null}};
    vm.runInNewContext(read('study-charts.js'),ctx);
    return {draw:data=>ctx.SssCharts.update(data,false),slider,readout,nav,panel};
  }
  const initial=open();
  initial.draw(rows.slice(1,3));
  initial.nav.firstElementChild.onclick();
  assert.equal(JSON.parse(saved).selectedDay,'2026-01-02');
  initial.draw(rows.slice(0,4));
  assert.match(initial.readout.innerHTML,/2026.01.02/);
  assert.ok(initial.panel.chart.includes('실제 기록 4건 · 2025.12.31 ~ 2026.01.05'));
  const restored=open();
  restored.draw(rows.slice(2,4));
  assert.match(restored.readout.innerHTML,/2026.01.05/);
  restored.draw(rows.slice(0,4));
  assert.equal(restored.slider.value,1);
  restored.slider.value=3;restored.slider.oninput();
  restored.draw(rows);
  assert.equal(restored.slider.value,4);
  saved=JSON.stringify({period:'all',compare:true});
  const dual=open();
  dual.draw(rows);
  assert.ok(dual.panel.chart.includes('공통 기록 4건'));
});
test('quote details preserve mixed timestamps and a partial data warning',()=>{
  const detail={replaceChildren(...rows){this.rows=rows}};
  const ctx={clearInterval(){},setInterval(){},document:{getElementById:()=>detail,createElement:()=>({append(...parts){this.parts=parts}})}};
  vm.runInNewContext(read('js/utils/portfolio.js')+'\n'+read('invest.js'),ctx);
  ctx.SssPerformance.status({classList:{toggle(){}}},['A','B','C'].map(stock_code=>({stock_code})),
    {A:{price:100,updatedAt:'2026-12-01T01:00Z'},B:{price:101,updatedAt:'2026-12-02T02:00Z'}},{checked:'2026-12-02T03:00Z'});
  assert.equal(detail.rows[0].parts[0],'가격 기준');
  assert.match(detail.rows[0].parts[1].textContent,/10:00/);
  assert.match(detail.rows[1].parts[1].textContent,/11:00/);
  assert.equal(detail.rows[2].parts[0],'토스 연동');
  assert.match(detail.rows[2].parts[1].textContent,/12:00/);
  assert.match(detail.rows[3].textContent,/일부 기준 시각 미확인/);
});
