// Read-only views of SSS daily snapshots and the existing valuation models.
(() => {
  'use strict';
  const dayMs=86400000, finite=Number.isFinite;
  const won=n=>Math.round(n).toLocaleString('ko-KR')+'원';
  const signed=n=>(Math.round(n)>0?'+':'')+won(n);
  const pct=n=>(n>0?'+':'')+n.toFixed(1)+'%';
  const md=s=>s.slice(5).replace('-','.');
  const kst=()=>new Date(Date.now()+32400000).toISOString().slice(0,10);
  const esc=v=>String(v??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
  const byId=id=>document.getElementById(id);
  const color=v=>v>0?'positive':v<0?'negative':'';
  const note=s=>'<p class="viz-note">'+esc(s)+'</p>';
  const help=s=>'<details class="info-note"><summary>ⓘ 계산 기준</summary>'+esc(s)+'</details>';
  const change=(a,b)=>(b-a)/a*100;
  let history=[],principal=0,compare=false,period='30',allocation=false,selectedKey='',failed=false;
  // Only presentation preferences, never the amounts or a member identifier.
  let selectedDay; // Unset follows the latest observation.
  const chartKey='sss.home.chart.v1';
  try{
    const saved=JSON.parse(sessionStorage.getItem(chartKey));
    if(['7','30','90','365','all'].includes(saved?.period))period=saved.period;
    compare=saved?.compare===true;
    if(typeof saved?.selectedDay==='string' && /^\d{4}-\d{2}-\d{2}$/.test(saved.selectedDay))selectedDay=saved.selectedDay;
  }catch{}
  function rememberChart(){
    try{sessionStorage.setItem(chartKey,JSON.stringify({period,compare,selectedDay}))}catch{}
  }
  function coverage(data,dual){
    const start=data[0].day,end=data.at(-1).day;
    const fmt=start.slice(0,4)===end.slice(0,4)?md:day=>day.replaceAll('-','.');
    return (dual?'공통 기록 ':'실제 기록 ')+data.length+'건 · '+fmt(start)+(start===end?'':' ~ '+fmt(end));
  }
  function series(rows,compare,period,today){
    const first=Date.parse(today)-(Number(period)-1)*dayMs;
    const data=rows.filter(d=>finite(d.fund) && (!compare || finite(d.mine)) &&
      (period==='all'||Date.parse(d.day)>=first) && d.day<=today);
    if(!compare)return data.map(d=>({...d,a:d.fund}));
    const start=data.findIndex(d=>d.mine>0 && d.fund>0);
    if(start<0)return [];
    return data.slice(start).map(d=>({...d,a:change(data[start].fund,d.fund),b:change(data[start].mine,d.mine)}));
  }
  // Use common observation dates. Missing days are not interpolated.
  function comparison(data){
    if(data.length<2)return null;
    let minePeak=0,fundPeak=0,mineDrop=0,fundDrop=0,ahead=0;
    for(const row of data){
      minePeak=Math.max(minePeak,row.mine);
      fundPeak=Math.max(fundPeak,row.fund);
      mineDrop=Math.min(mineDrop,change(minePeak,row.mine));
      fundDrop=Math.min(fundDrop,change(fundPeak,row.fund));
      if(row.b-row.a>1e-9)ahead++;
    }
    return {ahead,count:data.length-1,mineDrop,fundDrop};
  }
  function comparisonSummary(data){
    const stats=comparison(data);
    if(!stats)return '';
    return '<section class="viz-comparison" aria-label="선택 기간 비교">'+
      '<strong>전체보다 내 자산 증가율이 높았던 날</strong>'+
      '<b>'+stats.ahead+' / '+stats.count+'일</b>'+
      '<span>최대 낙폭</span><span>나 '+pct(stats.mineDrop)+' · 전체 '+pct(stats.fundDrop)+'</span></section>'+
      help('첫날 이후 공통 기록일만 집계합니다. 최대 낙폭은 기간 중 이전 최고 자산 대비 가장 큰 하락률입니다. 입출금도 반영됩니다.');
  }
  function months(rows,today){
    const groups=new Map(),out=[];
    for(const d of rows){
      if(!finite(d.fund)||d.day>today)continue;
      const key=d.day.slice(0,7);
      if(!groups.has(key))groups.set(key,[]);
      groups.get(key).push(d);
    }
    let prev;
    for(const [key,days] of groups){
      const from=prev && Date.parse(key+'-01')-Date.parse(prev.day)===dayMs ? prev : days[0];
      const to=days.at(-1);
      prev=to;
      if(from===to || from.fund<=0)continue;
      const full=from.day<key+'-01' && new Date(Date.parse(to.day)+dayMs).toISOString().slice(0,7)!==key;
      out.push({key,full,from:from.day,to:to.day,amount:to.fund-from.fund,value:change(from.fund,to.fund)});
    }
    return out;
  }
  // A common vertical scale, with an explicit break at every missed daily capture.
  function graph(data,base,dual){
    const values=data.flatMap(d=>dual?[d.a,d.b]:[d.a]);
    if(finite(base))values.push(base);
    const low=Math.min(...values),high=Math.max(...values);
    const start=Date.parse(data[0].day),span=Date.parse(data.at(-1).day)-start;
    const x=d=>span?4+292*(Date.parse(d.day)-start)/span:150;
    const y=v=>high===low?57:106-98*(v-low)/(high-low);
    const runs=[];
    data.forEach((d,i)=>{
      if(!i||Date.parse(d.day)-Date.parse(data[i-1].day)!==dayMs)runs.push([]);
      runs.at(-1).push(d);
    });
    function draw(k){
      return runs.map(run=>{
        const path=run.map((d,i)=>(i?'L':'M')+x(d)+','+y(d[k])).join(' ');
        const dots=run.filter((d,i)=>data.length<=12||!i||i===run.length-1);
        return (!dual?'<path fill="url(#fundTint)" d="'+path+' L'+x(run.at(-1))+',114 L'+x(run[0])+',114 Z"/>':'')+
          '<path fill="none" stroke="currentColor" stroke-width="2.3" stroke-linejoin="round" d="'+path+'"/>'+
          dots.map(d=>'<circle cx="'+x(d)+'" cy="'+y(d[k])+'" r="2.5" fill="currentColor"/>').join('');
      }).join('');
    }
    return {x,y,svg:'<svg viewBox="0 0 300 114" preserveAspectRatio="none" aria-hidden="true">'+
      '<defs><linearGradient id="fundTint" x2="0%" y2="100%"><stop stop-color="currentColor" stop-opacity=".32"/><stop offset="1" stop-color="currentColor" stop-opacity=".02"/></linearGradient></defs>'+
      [30,57,84].map(h=>'<path stroke="currentColor" opacity=".14" d="M0 '+h+' H300"/>').join('')+
      (finite(base)?'<path stroke="var(--muted)" stroke-dasharray="4 4" d="M0 '+y(base)+' H300"/>':'')+
      draw('a')+(dual?'<g class="viz-mine">'+draw('b')+'</g>':'')+'</svg>'};
  }
  function tabs(names,second){
    return '<div class="viz-tabs">'+names.map((name,i)=>'<button type="button" aria-pressed="'+(!!i===second)+'">'+name+'</button>').join('')+'</div>';
  }
  let visible=false,observer;
  function deferred(el,draw){
    if(el.parentElement?.tagName!=='DETAILS')return false;
    if(el.parentElement.open){el.parentElement.ontoggle=null;return false}
    el.parentElement.ontoggle=()=>{if(el.parentElement.open)draw()};
    return true;
  }
  function home(){
    const el=byId('studyGraph');
    if(!el)return;
    if(!visible&&typeof IntersectionObserver==='function'){
      if(!observer){
        observer=new IntersectionObserver(rows=>{
          if(rows.some(row=>row.isIntersecting)){
            visible=true;observer.disconnect();home();
          }
        },{rootMargin:'220px'});
        observer.observe(el);
      }
      return;
    }
    const data=series(history,compare,period,kst());
    el.innerHTML=tabs(['일별 자산 추이','기간별 자산 증감률 비교'],compare)+
      '<div class="viz-period">'+[['7','7일'],['30','1개월'],['90','3개월'],['365','1년'],['all','전체']].map(([v,s])=>
      '<button type="button" data-days="'+v+'" aria-pressed="'+(period===v)+'">'+s+'</button>').join('')+'</div>';
    el.querySelectorAll('.viz-tabs button').forEach((b,i)=>b.onclick=()=>{compare=!!i;rememberChart();home();el.querySelectorAll('.viz-tabs button')[i].focus({preventScroll:true})});
    el.querySelectorAll('[data-days]').forEach(b=>b.onclick=()=>{period=b.dataset.days;rememberChart();home();el.querySelector('[data-days="'+period+'"]').focus({preventScroll:true})});
    if(failed||!data.length){
      const status=document.createElement('div');
      el.append(status);
      SssView.state(status,failed?'error':'empty',failed?'자산 기록을 불러오지 못했습니다.':'선택 기간에 비교할 기록이 없습니다.',
        failed?()=>globalThis.SssHistory.refresh():null);
      return;
    }
    const base=compare?0:principal>0?principal:null;
    const chart=graph(data,base,compare);
    el.insertAdjacentHTML('beforeend',note(coverage(data,compare))+'<div class="viz-read" aria-live="polite"></div><div class="viz-chart">'+chart.svg+
      '<i></i><input type="range" min="0" max="'+(data.length-1)+'" step="1" aria-label="자산 기록 날짜" '+(data.length===1?'disabled':'')+'></div>'+
      (data.length>1?'<div class="record-nav"><button type="button" aria-label="이전 기록">‹ 이전</button><span></span><button type="button" aria-label="다음 기록">다음 ›</button></div>':'')+
      note(compare?'첫 공통 기록 기준 · 입출금 포함 · 점선 0%':'입출금 포함'+(base?' · 점선은 현재 원금 '+won(base):''))+
      (compare?comparisonSummary(data):'')+
      (period==='all'?note('조회 가능한 최근 365일 전체'):'')+(data.length===1?note('기록이 2건 이상이면 추이가 표시됩니다.'):''));
    const slider=el.querySelector('input'),read=el.querySelector('.viz-read');
    const nav=el.querySelector('.record-nav');
    globalThis.SssMotion?.draw(el);
    const marker=el.querySelector('.viz-chart i');
    if(nav){
      nav.firstElementChild.onclick=()=>select(+slider.value-1);
      nav.lastElementChild.onclick=()=>select(+slider.value+1);
    }
    function select(i,manual=true){
      if(!data[i])return;
      if(manual){
        const day=i===data.length-1?undefined:data[i].day;
        if(day!==selectedDay){selectedDay=day;rememberChart()}
      }
      const d=data[i],diff=d.a-data[0].a;
      const stamp=new Date(Date.parse(d.recorded_at)+32400000);
      const time=finite(+stamp)?stamp.toISOString().slice(11,16):'';
      const gap=d.b-d.a;
      read.innerHTML='<span>일별 기록 · '+esc(d.day.replaceAll('-','.'))+(time?' '+time:'')+'</span>'+
        (compare?'<strong>선택 기간 전체 대비 '+(gap>0?'+':'')+gap.toFixed(1)+'%p</strong><b class="viz-mine">● 나 '+pct(d.b)+'</b><b class="viz-all">● 전체 '+pct(d.a)+'</b>':
        '<b class="viz-all">'+won(d.a)+'</b><strong>기간 변동 '+signed(diff)+'</strong>');
      marker.style.left=chart.x(d)/3+'%';
      marker.style.setProperty('--selected-point',!compare && i===data.length-1 ? '#ffce60' : 'var(--viz-blue)');
      marker.style.setProperty('--current-a',chart.y(d.a)/114*100+'%');
      if(compare){
        marker.className='dual';
        marker.style.setProperty('--current-b',chart.y(d.b)/114*100+'%');
      }
      if(nav){
        nav.querySelector('span').textContent=(i+1)+' / '+data.length;
        nav.firstElementChild.disabled=i===0;
        nav.lastElementChild.disabled=i===data.length-1;
      }
      slider.value=i;
      slider.setAttribute('aria-valuetext',read.innerText);
    }
    slider.oninput=()=>select(+slider.value);
    // Snap touches to the nearest actual date even across gaps.
    function pointer(e){
      const rect=slider.getBoundingClientRect(),p=300*(e.clientX-rect.left)/rect.width;
      select(data.reduce((best,d,i)=>Math.abs(chart.x(d)-p)<Math.abs(chart.x(data[best])-p)?i:best,0));
    }
    slider.onpointerdown=e=>{if(e.button!==0)return;e.preventDefault();slider.focus({preventScroll:true});slider.setPointerCapture(e.pointerId);pointer(e)};
    slider.onpointermove=e=>{if(slider.hasPointerCapture(e.pointerId))pointer(e)};
    const restored=data.findIndex(row=>row.day===selectedDay);
    select(restored<0?data.length-1:restored,false);
  }
  function bar(value,max){
    if(!finite(value))return '';
    const size=max?Math.min(50,Math.abs(value)*50/max):0;
    return '<span class="viz-bar '+color(value)+'" aria-hidden="true"><i style="left:'+(value<0?50-size:50)+'%;width:'+size+'%"></i></span>';
  }
  function bars(items,format){
    const max=Math.max(0,...items.map(i=>Math.abs(i.value)));
    return items.map(i=>'<div class="viz-row"><div><span>'+esc(i.label)+'</span><b class="'+color(i.value)+'">'+esc(format(i.value))+'</b></div>'+
      (i.meta?'<small>'+esc(i.meta)+'</small>':'')+bar(i.value,max)+'</div>').join('');
  }
  function monthly(){
    const el=byId('studyMonths');
    if(!el)return;
    const items=months(history,kst()).reverse();
    const full=items.filter(d=>d.full);
    const wins=full.filter(d=>d.amount>0).length;
    const ranks=full.slice().sort((a,b)=>b.value-a.value);
    if(failed||!items.length){
      SssView.state(el,failed?'error':'empty',failed?'월별 기록을 불러오지 못했습니다.':'월별 변동을 계산할 기록이 부족합니다.',
        failed?()=>globalThis.SssHistory.refresh():null);
      return;
    }
    el.innerHTML=
      (full.length?note('완료 월 중 상승 '+wins+'/'+full.length+'개월 ('+(100*wins/full.length).toFixed(0)+'%) · 최고 '+ranks[0].key+' '+pct(ranks[0].value)+' · 최저 '+ranks.at(-1).key+' '+pct(ranks.at(-1).value)):note('월말 기록이 쌓이면 상승 월 비율과 최고·최저 월을 표시합니다.'))+
      bars(items.map(i=>({...i,label:i.key.replace('-','.')+(i.full?'':' · 부분 집계'),meta:md(i.from)+' ~ '+md(i.to)+'　'+signed(i.amount)})),pct)+
      help('전월 말 대비 총자산 변동 · 입출금 포함. 부분 집계는 표시된 두 날짜 기준이며 월 통계에서 제외됩니다.');
  }
  function group(snapshot,members){
    const names=new Map(members.map(m=>[String(m.id),m.name]));
    const grouped=new Map();
    for(const p of snapshot.positions){
      const key=String(p.stock_code||p.stock_name||p.pick_id||p.id);
      if(!grouped.has(key))grouped.set(key,{key,label:p.stock_name||key,value:0,owners:new Set()});
      const item=grouped.get(key);
      item.value+=p.pnl;
      item.owners.add(p.member_name||names.get(String(p.member_id))||'담당자 미정');
    }
    return [...grouped.values()].map(i=>({...i,meta:[...i.owners].join(' · ')})).sort((a,b)=>b.value-a.value);
  }
  const palette=['#418de5','#efb744','#29ac99','#c485e9','#e68466','#54badd','#98b64e','#dd7199','#8277e7','#bf975e'];
  function portfolio(snapshot,members){
    const el=byId('holdingGraph');
    if(!el)return;
    if(deferred(el,()=>portfolio(snapshot,members)))return;
    const groups=group(snapshot,members);
    el.innerHTML=tabs(['손익 기여도','보유 비중'],allocation);
    el.querySelectorAll('button').forEach((btn,i)=>btn.onclick=()=>{
      allocation=!!i;portfolio(snapshot,members);el.querySelectorAll('button')[i].focus({preventScroll:true});
    });
    if(!snapshot.hasCompletePricing||!members.length){
      el.insertAdjacentHTML('beforeend',note('전체 종목의 현재가와 참여자 정보를 확인한 뒤 표시합니다.'));return;
    }
    if(!allocation){
      el.insertAdjacentHTML('beforeend',help('전체 보유 종목 기준 · 확정손익 제외')+(groups.length?bars(groups,signed):note('보유 종목이 없습니다.')));
      return;
    }
    const rows=snapshot.allocations;
    if(!rows.length||snapshot.cash<0||!(snapshot.totalAsset>0)){
      el.insertAdjacentHTML('beforeend',note('주식과 현금의 비중을 계산할 수 없습니다.'));return;
    }
    let start=0;
    const choices=rows.map((r,i)=>{
      const shade=r.type==='cash'?'#8996aa':palette[i%palette.length];
      const end=start+r.share;
      const result={...r,shade,start,end,meta:r.type==='cash'?'전체 예수금':groups.find(g=>g.key===r.key)?.meta};
      start=end;
      return result;
    });
    el.insertAdjacentHTML('beforeend','<div class="viz-allocation"><div class="viz-wheel" aria-hidden="true"></div><div class="viz-focus" aria-live="polite"></div></div>'+
      '<div class="viz-choices">'+choices.map(c=>'<button type="button"><i style="background:'+c.shade+'"></i><span>'+esc(c.label)+'</span><b>'+c.share.toFixed(1)+'%</b></button>').join('')+'</div>');
    const wheel=el.querySelector('.viz-wheel');
    wheel.style.background='conic-gradient('+choices.map(c=>c.shade+' '+c.start+'% '+c.end+'%').join(',')+')';
    const buttons=el.querySelectorAll('.viz-choices button');
    function choose(i){
      const c=choices[i];
      selectedKey=c.key;
      buttons.forEach((b,j)=>b.setAttribute('aria-pressed',String(j===i)));
      wheel.textContent=c.share.toFixed(1)+'%';
      wheel.style.setProperty('--slice',c.shade);
      el.querySelector('.viz-focus').innerHTML='<b>'+esc(c.label)+'</b><strong>'+won(c.value)+'</strong><small>'+esc(c.meta)+'</small>';
    }
    buttons.forEach((b,i)=>b.onclick=()=>choose(i));
    wheel.onclick=e=>{
      const r=wheel.getBoundingClientRect(),dx=e.clientX-r.left-r.width/2,dy=e.clientY-r.top-r.height/2;
      if(Math.hypot(dx,dy)<r.width*.29)return;
      const angle=(Math.atan2(dx,-dy)*50/Math.PI+100)%100;
      choose(Math.max(0,choices.findIndex(c=>angle<c.end)));
    };
    choose(Math.max(0,choices.findIndex(c=>c.key===selectedKey)));
  }
  function picks(rows,prices){
    const el=byId('pickGraph');
    if(!el)return;
    el.parentElement.hidden=!rows.length;
    if(deferred(el,()=>picks(rows,prices)))return;
    const items=rows.map(r=>{
      const price=Number(prices[r.stock_code]?.price),base=Number(r.price_at);
      return {label:r.stock_name,meta:r.member_name,value:price>0&&base>0?change(base,price):null};
    }).filter(i=>finite(i.value)).sort((a,b)=>b.value-a.value);
    el.innerHTML=help('추천 기준가 대비 현재가 · 자동 연장은 기존 기준가 유지')+
      bars(items.map(i=>({...i,label:(items.findIndex(x=>x.value===i.value)+1)+'위　'+i.label})),pct)+
      (items.length<rows.length?note('가격 미확인 '+(rows.length-items.length)+'건 제외'):'');
  }
  function update(rows,error){
    history=rows||[];failed=error;home();monthly();
  }
  globalThis.SssCharts={bar,portfolio,picks,update,principal(value){if(principal===value)return;principal=value;if(history.length)home()}};
  if(typeof module!=='undefined'&&module.exports)module.exports={series,comparison,months,graph,group,bar};
})();
