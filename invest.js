async function investmentQuotes(codes, local, snapshot) {
  const [quotes, money] = await Promise.all([local, snapshot || investmentRepo.money(sb).then(r=>r.data,()=>null)]);
  globalThis.SssPerformance?.remember(money?.checked);
  const result={...quotes};
  const checked=Date.parse(money?.checked);
  if(!Number.isFinite(checked)) return result;
  for(const code of codes){
    const price=Number(money.prices?.[code]?.price);
    const old=result[code];
    if(old?.quoteDate || old?.quote_date) continue; // Never replace verified KRX data with an undated account snapshot.
    if(!(price>0 && Number.isFinite(price)) || Date.parse(old?.fetchedAt||old?.updatedAt||old?.updated_at)>checked) continue;
    result[code]={...old,price,updatedAt:null,updated_at:null,quoteDate:null,quote_date:null,fetchedAt:money.checked,change:null,change_rate:null,source:'Toss'};
  }
  return result;
}
function investBadge(data){
  const badge=document.getElementById('manageBadge');
  if(!badge||!data?.items)return;
  const count=data.items.filter(x=>x.state==='pending'||x.state==='approved').length;
  badge.hidden=!count;
  badge.textContent=count||'';
  badge.setAttribute('aria-label','진행 중 '+count+'건');
}

const SssPerformance=(()=>{
  const won=n=>Math.round(n).toLocaleString('ko-KR')+'원';
  const signed=n=>(n>0?'+':'')+won(n);
  const pct=n=>n==null?'—':(n>0?'+':'')+n.toFixed(1)+'%';
  function prior(rows,total,now=Date.now()){
    const day=new Date(now+9*3600000-86400000).toISOString().slice(0,10);
    const previous=rows?.find(r=>r.day===day)?.mine;
    if(!Number.isFinite(previous)||!Number.isFinite(total))return null;
    const diff=total-previous;
    return {day,previous,diff,rate:previous>0?100*diff/previous:null};
  }
  function compare(rows,failed){
    const el=document.getElementById('dayChange');
    if(!el)return;
    const total=el.dataset.value;
    const result=prior(rows,total===''?null:Number(total));
    el.textContent=failed?'전일 기록 조회 실패':!total?'전일 대비 평가 대기':!result?'어제 자산 기록 없음':
      '전일 대비 '+signed(result.diff)+(result.rate==null?'':' ('+pct(result.rate)+')');
    el.title='어제 기록 대비 자산 증감입니다. 입출금 및 기준금액 변동이 포함됩니다.';
  }
  function sales(trades,settles,member){
    const realized=new Map();
    for(const s of settles){
      if(!s.source_trade_id)continue;
      const n=s.net_profit;
      realized.set(s.source_trade_id,(realized.get(s.source_trade_id)??0)+(n==null?NaN:Number(n)));
    }
    const sold=trades.filter(t=>t.trade_type==='sell'&&(!member||t.member_id===member));
    const values=sold.map(t=>realized.get(t.id)).filter(Number.isFinite);
    const wins=values.filter(n=>n>0).length,losses=values.filter(n=>n<0).length;
    return {wins,losses,flat:values.length-wins-losses,count:values.length,missing:sold.length-values.length,
      rate:values.length?wins*100/values.length:null,net:values.reduce((a,b)=>a+b,0)};
  }
  function salePanel(trades,settles,me,masked){
    const section=(name,r)=>'<div class="perfRow"><strong>'+name+'</strong><b>'+(r.count?r.rate.toFixed(1)+'%':'—')+'</b><small>'+
      r.wins+'승 '+r.losses+'패 '+r.flat+'보합 · 정산손익 '+(masked?'••••':r.count?signed(r.net):'—')+
      (r.missing?' · 정산 미확인 '+r.missing+'건':'')+'</small></div>';
    return (me?section('내 매매',sales(trades,settles,me)):'')+section('스터디 전체',sales(trades,settles))+
      '<p>전체 기간 · 정산 순손익이 양수인 매도 건수 ÷ 정산된 매도 건수. 부분 매도는 각각 집계하며 보합을 포함합니다.</p>';
  }
  function ideas(rows,prices,monthly=false){
    const groups=new Map();
    for(const r of rows){
      if(r._isCarryFallback||r.carried_from)continue;
      const id=monthly?(r.month||'월 미확인'):r.member_id;
      if(!groups.has(id))groups.set(id,{name:monthly?id:(r.member_name||'미지정'),total:0,rates:[]});
      const group=groups.get(id);group.total++;
      const price=Number(prices[r.stock_code]?.price),base=Number(r.price_at);
      if(price>0&&base>0&&Number.isFinite(price/base))group.rates.push(100*(price/base-1));
    }
    return [...groups.values()].map(g=>({...g,average:g.rates.length?g.rates.reduce((a,b)=>a+b,0)/g.rates.length:null,
      hits:g.rates.filter(n=>n>0).length})).sort((a,b)=>monthly?String(b.name).localeCompare(String(a.name)):(b.average??-Infinity)-(a.average??-Infinity));
  }
  function ideaPanel(rows,prices){
    const el=document.getElementById('ideaHistory');
    if(!el)return;
    const groups=ideas(rows,prices);
    const renderRows=groups=>groups.map(g=>'<div class="perfRow"><strong>'+escapeHtml(g.name)+'</strong><b>'+pct(g.average)+
      '</b><small>직접 추천 '+g.total+'건 · '+(g.rates.length?'상승 '+g.hits+'/'+g.rates.length+'건':'수익률 산출 대기')+
      (g.total>g.rates.length?' · 가격 미확인 '+(g.total-g.rates.length)+'건':'')+'</small></div>').join('');
    const open=el.querySelector('details')?.open;
    el.innerHTML=groups.length?renderRows(groups)+'<details '+(open?'open':'')+'><summary>추천 월별 평균 수익률</summary>'+
      renderRows(ideas(rows,prices,true))+'</details>':'직접 추천 기록이 없습니다.';
  }
  // KST weekdays, including substitute holidays. Review the KASI calendar annually.
  const closed=new Set([
    '2026-02-16','2026-02-17','2026-02-18','2026-03-02','2026-05-25','2026-06-03',
    '2026-08-17','2026-09-24','2026-09-25','2026-10-05',
    '2027-02-08','2027-02-09','2027-05-03','2027-05-13','2027-07-19',
    '2027-08-16','2027-09-14','2027-09-15','2027-09-16','2027-10-04','2027-10-11','2027-12-27'
  ]);
  const fixed=new Set(['01-01','03-01','05-01','05-05','06-06','07-17','08-15','10-03','10-09','12-25']);
  function tradingDay(day){
    const d=new Date(day),iso=d.toISOString().slice(0,10);
    if(d.getUTCDay()%6===0||closed.has(iso)||fixed.has(iso.slice(5)))return false;
    // Last weekday of December is the exchange's year-end closure.
    return !(d.getUTCMonth()===11 && d.getUTCDate()+(d.getUTCDay()===5?3:1)>31);
  }
  function freshness(time,kind,now=Date.now()){
    const stamp=Date.parse(time),age=now-stamp;
    if(!Number.isFinite(stamp)||age< -300000)return '확인 불가';
    if(kind!=='quote')return age>86400000?'지연':'';
    const local=now+32400000;
    let day=local-local%86400000;
    const minutes=(local-day)/60000;
    const firstSession=new Date(day).toISOString().slice(5,10);
    const start=['01-02','01-03','01-04'].includes(firstSession)&&
      !tradingDay(day-86400000)?630:570;
    if(tradingDay(day)&&minutes>=start&&minutes<=930)return age>1800000?'지연':'';
    if(minutes<start)day-=86400000;
    while(!tradingDay(day))day-=86400000;
    return stamp+32400000<day+900*60000?'지연':'';
  }
  function quoteWarning(positions,prices,now=Date.now()){
    let missing=0,late=0;
    for(const {stock_code} of positions){
      const q=prices[stock_code];
      // KRX date-only observations can be checked against expected session, not minute-level freshness.
      const quoteDate=q?.quoteDate || q?.quote_date;
      let result;
      if(quoteDate){
        const local=now+32400000;
        let day=local-local%86400000;
        const minutes=(local-day)/60000;
        const iso=new Date(day).toISOString().slice(0,10);
        const start=iso==='2027-01-04'?600:540;
        if(minutes<start)day-=86400000;
        while(!tradingDay(day))day-=86400000;
        const expected=new Date(day).toISOString().slice(0,10);
        result=quoteDate>expected?'확인 불가':quoteDate<expected?'지연':'';
      }else result=freshness(q?.updatedAt||q?.updated_at,'quote',now);
      if(!(Number(q?.price)>0)||result==='확인 불가')missing++;
      else if(result)late++;
    }
    return [missing?'시세 미확인 '+missing+'건':'',late?'시세 지연 '+late+'건':''].filter(Boolean).join(' · ');
  }
  let lastToss, timer;
  function status(el,positions,prices,money){
    if(!el)return;
    clearInterval(timer);
    const checked=money?money.checked:lastToss;
    function paint(){
      const warning=quoteWarning(positions,prices);
      const toss=money?.unavailable?'조회 실패':freshness(checked,'toss');
      const date=Date.parse(checked);
      const label=Number.isFinite(date)?new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}).format(date):'';
      const detail=document.getElementById('syncDetail');
      if(detail){
        const {times,partial}=portfolioPriceTimes(positions,prices);
        const row=(name,value)=>{
          const line=document.createElement('span'),stamp=document.createElement('span');
          line.className='price-stamp';
          stamp.textContent=value;
          line.append(name,stamp);
          return line;
        };
        const lines=[];
        if(positions.length){
          lines.push(row('가격 기준',times[0]||'시각 확인 불가'));
          if(times.length>1)lines.push(row('~',times[1]));
        }
        lines.push(row('토스 연동',money?.unavailable?'조회 실패':label||'시각 확인 불가'));
        const note=document.createElement('span');
        note.className='price-zone';
        note.textContent=(partial?'일부 기준 시각 미확인 · ':'')+'한국 시간';
        detail.replaceChildren(...lines,note);
      }
      el.textContent=[warning,money&&toss?'토스 '+toss:''].filter(Boolean).join(' · ');
      el.classList.toggle('toss-only',!money&&!!toss&&!warning);
      if(!money&&toss){
        const sync=document.createElement('span');
        sync.className='toss-warning';
        sync.textContent=(warning?' · ':'')+'토스 '+toss;
        el.append(sync);
      }
      el.hidden=!el.textContent;
      el.classList.toggle('delayed',!el.hidden);
    }
    paint();
    timer=setInterval(()=>{if(!el.isConnected)clearInterval(timer);else if(!document.hidden)paint()},60000);
  }
  return {prior,compare,sales,salePanel,ideas,ideaPanel,freshness,quoteWarning,status,remember(value){lastToss=value}};
})();
globalThis.SssPerformance=SssPerformance;

