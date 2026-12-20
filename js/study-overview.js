// Use the same completed records and adjusted return basis as the history table.
globalThis.StudyOverview=(()=>{
  function inPeriod(row,year,month){
    const date=String(row.presented_at||'');
    return (!year||date.slice(0,4)===year)&&(!month||date.slice(5,7)===month);
  }
  function periods(rows){
    const years=document.getElementById('studyYear'),months=document.getElementById('studyMonth');
    if(!years||!months)return;
    for(const year of [...new Set(rows.filter(x=>(x.status||'done')==='done').map(x=>String(x.presented_at||'').slice(0,4)))].filter(y=>/^\d{4}$/.test(y)).sort().reverse())
      years.add(new Option(year+'년',year));
    for(let m=1;m<=12;m++)months.add(new Option(m+'월',String(m).padStart(2,'0')));
  }
  function totals(rows,rate,industry){
    const groups=new Map(),sectors=new Map();
    const blank=name=>({name,n:0,valid:0,positive:0,sum:0});
    const all=blank('전체');
    function add(g,r){
      g.n++;
      if(Number.isFinite(r)){g.valid++;g.sum+=r;if(r>0)g.positive++}
    }
    function by(map,key,label,r){
      if(!map.has(key))map.set(key,blank(label));
      add(map.get(key),r);
    }
    for(const row of rows){
      if((row.status||'done')!=='done')continue;
      const r=rate(row),name=row.members?.name||'발표자 미정';
      add(all,r);
      by(groups,row.member_id||name,name,r);
      if(row.category==='industry'){
        const sector=industry(row)||'기타';
        by(sectors,sector,sector,r);
      }
    }
    const sort=map=>[...map.values()].sort((a,b)=>b.n-a.n||a.name.localeCompare(b.name,'ko'));
    return {all,members:sort(groups),sectors:sort(sectors)};
  }
  function render(rows){
    const panel=document.getElementById('studyReport');
    if(!panel)return;
    const {all,members,sectors}=totals(rows,r=>isFreePresentation(r)?null:getReturn(r),parseIndustry);
    const avg=g=>g.valid?((g.sum>0?'+':'')+(g.sum/g.valid).toFixed(1)+'%'):'—';
    const tone=g=>g.sum>0?'up':g.sum<0?'dn':'';
    const breakdown=list=>list.map(g=>'<div class="studyStat"><strong>'+escapeHtml(g.name)+'</strong><span>'+g.n+'회</span><b class="'+tone(g)+'">'+avg(g)+'</b><small>산출 '+g.valid+'건 · 상승 '+g.positive+'건 · 제외 '+(g.n-g.valid)+'건</small></div>').join('');
    document.getElementById('studyReportTitle').textContent='발표 성과 · '+all.n+'건';
    document.getElementById('studyReportRate').textContent=all.valid?'평균 '+avg(all):'';
    panel.innerHTML=all.n?'<div class="studyNumbers"><div>평균 수익률<b class="'+tone(all)+'">'+avg(all)+'</b></div><div>상승 비율<b>'+(all.valid?(100*all.positive/all.valid).toFixed(1)+'%':'—')+'</b></div><div>산출 대상<b>'+all.valid+'건</b></div></div>'+
      '<details class="info-note"><summary>ⓘ 평균 수익률 기준</summary>완료 발표의 발표일 기준가 대비 현재가 등락률을 단순 평균합니다. 자동 가격은 수정종가를 사용합니다.</details>'+
      (all.n>all.valid?'<p>기타 발표·가격 미확인 '+(all.n-all.valid)+'건 제외</p>':'')+
      '<h3>발표자별 횟수와 평균 수익률</h3>'+breakdown(members)+
      (sectors.length?'<h3>산업 분석 주제별 성과</h3>'+breakdown(sectors):''):'<p>선택한 조건에 완료된 발표가 없습니다.</p>';
  }
  function orderLabel(order,id){
    const i=order.findIndex(x=>String(x.id??x)===String(id));
    return i<0?'':'발표 순서 '+(i+1)+' / '+order.length;
  }
  function bars(entries){
    if(!entries.length)return '<p>배정된 발표자가 없습니다.</p>';
    const n=entries.length;
    const bar=(title,count,cls)=>'<div class="studyMeter '+cls+'"><div><b>'+title+'</b><span>'+count+'/'+n+'명 · '+Math.round(count/n*100)+'%</span></div><progress aria-label="'+title+'" max="'+n+'" value="'+count+'"></progress></div>';
    return bar('주제 등록',entries.filter(x=>x.state!=='미등록').length,'topics')+
      bar('준비 완료',entries.filter(x=>x.state.endsWith('완료')).length,'ready');
  }
  return {periods,inPeriod,totals,render,orderLabel,bars};
})();
