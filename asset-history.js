(() => {
  'use strict';
  let records, loadedAt=0, epoch, failed = false, busy = false;
  const periods = {mine:30, fund:30};
  const date = d => d.slice(5).replace('-', '.');
  const money = v => v.toLocaleString('ko-KR') + '원';
  const stamp = t => new Date(Date.parse(t)+32400000).toISOString().slice(5,16).replace('T',' ').replace('-','.');
  function recent(days) {
    const end = Date.now()+32400000;
    const first = (Math.floor(end/86400000)-days+1)*86400000;
    return records.filter(d => Date.parse(d.day)>=first);
  }

  // Preserve calendar spacing and break the line across missing valuations.
  function plot(points, height) {
    const values = points.map(p=>p.v);
    const low = Math.min(...values), span = Math.max(...values)-low;
    const start = Date.parse(points[0].day);
    const duration = Date.parse(points.at(-1).day)-start;
    const coords = points.map(p=>({
      x:2+296*(Date.parse(p.day)-start)/duration,
      y:span ? 3+(height-6)*(1-(p.v-low)/span) : height/2
    }));
    const path = coords.map(({x,y},i)=>
      (i && Date.parse(points[i].day)-Date.parse(points[i-1].day)===86400000?'L':'M')+x+','+y
    ).join(' ');
    const dots = coords.map(({x,y},i)=> !i || i===coords.length-1 || coords.length<10 ||
      Date.parse(points[i+1].day)-Date.parse(points[i-1].day)>172800000 ?
      '<circle cx="'+x+'" cy="'+y+'" r="2" fill="currentColor"/>' : '').join('');
    // Close each continuous run independently so missing days remain empty.
    const shade = height===90 ? '<defs><linearGradient id="myTrendFill" x2="0%" y2="100%"><stop stop-color="currentColor" stop-opacity=".26"/><stop offset="1" stop-color="currentColor" stop-opacity="0"/></linearGradient></defs>' +
      path.split('M').filter(Boolean).map(run=>{
        const pts=run.trim().split(/\s*L/);
        return '<path fill="url(#myTrendFill)" d="M'+run+' L'+pts[pts.length-1].split(',')[0]+','+height+' L'+pts[0].split(',')[0]+','+height+' Z"/>';
      }).join('') : '';
    return {coords,svg:'<svg viewBox="0 0 300 '+height+'" preserveAspectRatio="none" aria-hidden="true">'+
      shade+'<path d="'+path+'" fill="none" stroke="currentColor" stroke-width="2" vector-effect="non-scaling-stroke" stroke-linejoin="round"/>'+dots+'</svg>'};
  }

  function paint(id, key) {
    const box = document.getElementById(id);
    if (!box) return;
    const title = key==='mine'?'내 자산 추이':'전체 자산 추이';
    if (failed) {
      SssView.state(box,'error','자산 기록을 불러오지 못했습니다.',refresh);
      return;
    }
    if (!records) return;
    const days = periods[key];
    const points = recent(days).filter(d=>Number.isFinite(d[key])).map(d=>({...d,v:d[key]}));
    const options = records.some(d=>Number.isFinite(d[key]) && !points.some(p=>p.day===d.day)) || points.length>1;
    box.innerHTML = '<div class="trend-line"><strong>'+title+'</strong>'+
      (options ? '<select aria-label="'+title+' 기간">'+[7,30,90,365].map(n=>
        '<option value="'+n+'" '+(days===n?'selected':'')+'>'+(n===365?'1년':n+'일')+'</option>').join('')+'</select>' :
        '<span>매일 21:30 기록</span>')+'</div>';
    if (!points.length) box.insertAdjacentHTML('beforeend','<div class="view-state view-empty" role="status">선택 기간에 자산 기록이 없습니다.</div>');
    if (points.length===1) {
      box.insertAdjacentHTML('beforeend','<span>'+stamp(points[0].recorded_at)+' 기록 · '+money(points[0].v)+' · 기록 1건</span>');
    }
    if (points.length>1) {
      const {coords,svg} = plot(points,key==='mine'?90:76);
      const low=points.reduce((a,b)=>a.v<=b.v?a:b);
      const high=points.reduce((a,b)=>a.v>=b.v?a:b);
      const extent=(label,p)=>'<div><span>'+label+' · '+date(p.day)+'</span><b>'+money(p.v)+'</b></div>';
      box.insertAdjacentHTML('beforeend','<div class="trend-line" aria-live="polite"><span></span><b></b></div>'+
        '<div class="trend-plot">'+svg+'<i></i><input type="range" aria-label="'+title+' 날짜 선택" min="0" max="'+(points.length-1)+'"></div>'+
        '<div class="trend-line"><span>'+date(points[0].day)+'</span><span>'+points.length+'일 기록</span><span>'+date(points.at(-1).day)+'</span></div>'+
        '<div class="trend-range">'+extent('기간 최저',low)+extent('기간 최고',high)+'</div>');
      globalThis.SssMotion?.draw(box);
      const input = box.querySelector('input');
      function select(i) {
        const p = points[i], diff = p.v-points[0].v;
        const label = stamp(p.recorded_at)+' 기록 · '+money(p.v);
        input.value = i;
        const delta='첫 기록 대비 '+(diff>0?'+':'')+money(diff);
        input.setAttribute('aria-valuetext',label+' · '+delta);
        box.querySelector('[aria-live] span').textContent = label;
        box.querySelector('b').textContent = delta;
        box.querySelector('i').style.setProperty('--point-y',coords[i].y/(key==='mine'?90:76)*100+'%');
        box.querySelector('i').style.left = coords[i].x/3+'%';
        box.querySelector('i').style.setProperty('--selected-point', i===points.length-1 ? '#ffce60' : 'currentColor');
      }
      input.oninput = () => select(+input.value);
      // Align touches with actual calendar positions when records have gaps.
      function nearest(event){
        const rect=input.getBoundingClientRect();
        if(!rect.width)return;
        const x=(event.clientX-rect.left)*300/rect.width;
        select(coords.reduce((best,p,i)=>Math.abs(p.x-x)<Math.abs(coords[best].x-x)?i:best,0));
      }
      input.onpointerdown=e=>{
        if(e.button!==0)return;
        e.preventDefault();
        input.focus({preventScroll:true});
        input.setPointerCapture(e.pointerId);
        nearest(e);
      };
      input.onpointermove=e=>{if(input.hasPointerCapture(e.pointerId))nearest(e)};
      select(points.length-1);
    }
    if (options) box.querySelector('select').onchange = e=>{
      periods[key] = Number(e.target.value);
      paint(id,key);
      box.querySelector('select').focus({preventScroll:true});
    };
  }

  function bar(p,max) {
    if (!Number.isFinite(p.returnRate)) return '';
    const r=p.returnRate, width=50*Math.abs(r)/max;
    const id=String(p.pick_id ?? p.id ?? ''), code=String(p.stock_code || '');
    const attrs=/^[a-f0-9-]+$/i.test(id) && /^[a-z0-9]+$/i.test(code) ? ' data-lot="'+id+'" data-symbol="'+code+'"' : '';
    return '<span class="return-track" aria-hidden="true"><i style="left:'+(r<0?50-width:50)+'%;width:'+width+'%;background:'+
      (r<0?'#2862cf':'#dc394b')+'"></i></span><span class="return-spark"'+attrs+'></span>';
  }

  function sparks() {
    if (!records) return;
    const history=recent(30);
    document.querySelectorAll('.return-spark[data-lot]').forEach(el=>{
      const points=[];
      for (const d of history) {
        const p=d.positions?.[el.dataset.lot];
        if (p?.code===el.dataset.symbol && Number.isFinite(p.r)) points.push({day:d.day,v:p.r});
        else points.length=0;
      }
      if (points.length<2) return;
      const label='최근 30일 수익률 추이 '+date(points[0].day)+' '+points[0].v.toFixed(2)+'% → '+date(points.at(-1).day)+' '+points.at(-1).v.toFixed(2)+'%';
      el.title=label;
      el.setAttribute('role','img');
      el.setAttribute('aria-label',label);
      el.innerHTML=plot(points,22).svg;
    });
  }

  const mobile=globalThis.matchMedia?.('(max-width:768px)');
  let pendingTrend, paintedTrend, paintedRecords;
  function placeTrend(){
    const trend=document.getElementById('myTrend');
    if(!trend)return;
    const stocks=trend.closest('#myStocks');
    if(!stocks)return;
    let fold=stocks.querySelector('.trend-fold');
    if(mobile?.matches && !fold){
      fold=document.createElement('details');
      fold.className='trend-fold';
      fold.innerHTML='<summary>내 자산 추이</summary>';
      stocks.append(fold);
      fold.append(trend);
    }else if(!mobile?.matches && fold){
      stocks.querySelector('header').append(trend);
      fold.remove();
    }
  }
  mobile?.addEventListener?.('change',placeTrend);
  function renderTrend(){
    pendingTrend?.disconnect();
    const trend=document.getElementById('myTrend');
    if(!trend)return;
    placeTrend();
    if(!failed && trend===paintedTrend && records===paintedRecords)return;
    const draw=()=>{
      if(!trend.isConnected)return;
      paint('myTrend','mine');
      paintedTrend=trend;
      paintedRecords=failed?null:records;
    };
    if(typeof IntersectionObserver!=='function')return draw();
    const observer=pendingTrend=new IntersectionObserver(entries=>{
      if(observer!==pendingTrend || !entries.some(e=>e.isIntersecting))return;
      observer.disconnect();
      draw();
    });
    observer.observe(trend);
  }
  function render() {
    globalThis.SssPerformance?.compare(records,failed);
    globalThis.SssCharts?.update(records,failed);
    renderTrend();
    paint('fundTrend','fund');
    sparks();
  }
  async function refresh() {
    placeTrend();
    if (busy) return;
    const version=typeof sharedRuntime==='undefined'?0:sharedRuntime?.epoch;
    if (!failed && records && epoch===version && Date.now()-loadedAt<1800000) return render();
    busy=true;
    for(const id of ['myTrend','fundTrend','studyGraph','studyMonths']){
      const box=document.getElementById(id);
      if(box?.querySelector?.('.view-error'))SssView.pending(box,'자산 기록 조회 중…');
    }
    try {
      const load=()=>sb.rpc('sss_daily_assets');
      const {data,error}=await (!failed&&typeof sharedRead==='function'?sharedRead('history',readPolicy.history,load):load());
      if (error || !Array.isArray(data)) throw Error();
      const seen=new Set();
      for(const row of data){
        if(!/^\d{4}-\d{2}-\d{2}$/.test(row.day)||!Number.isFinite(Date.parse(row.day))||
          seen.has(row.day)||[row.mine,row.fund].some(v=>v!=null&&!Number.isFinite(v)))throw Error('자산 기록 오류');
        seen.add(row.day);
      }
      if(typeof sharedRuntime!=='undefined' && version!==sharedRuntime?.epoch)throw Error('자료 변경');
      records=data.slice().sort((a,b)=>a.day.localeCompare(b.day));
      loadedAt=Date.now();
      epoch=version;
      failed=false;
    } catch { failed=true; }
    finally { busy=false; }
    render();
  }
  globalThis.SssHistory={refresh,bar,sparks};
})();
