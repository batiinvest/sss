'use strict';
function adminQuantityMatch(valuations,prices){
  if(!prices)return false;
  const totals=new Map();
  for(const v of valuations)for(const p of v.positions){
    totals.set(p.stock_code,(totals.get(p.stock_code)||0)+p.quantity);
  }
  return totals.size===Object.keys(prices).length&&
    [...totals].every(([code,qty])=>prices[code]?.quantity===qty);
}

function setupAdminOverview(doc){
  const el=id=>doc.getElementById(id);
  const retry=el('retryOps');
  const badge=(id,message)=>{
    el(id).textContent=message;
    el(id).hidden=!message;
  };
  async function refresh(){
    if(retry.disabled||!canShowAdminMenu())return;
    retry.disabled=true;
    el('network').textContent='조회 중';
    const today=new Date(Date.now()+32400000).toISOString().slice(0,10);
    const throughMonth=today.slice(0,7);
    const people=fetchMembers({includeInactive:true,strict:true});
    const active=people.then(rows=>rows.filter(m=>m.is_active));
    const tasks=[
      active.then(rows=>{el('people').textContent=rows.length+'명'}),
      Promise.all([people,readLedgerRows('study_fees','*','paid_at'),readLedgerRows('study_expenses','*','spent_at')])
        .then(([members,fees,expenses])=>{
          const api=SSSFeeAutomation,options={throughMonth,startMonth:'2026-04',monthlyFee:20000};
          const total=api.summarizeFundBalance(api.buildEffectiveFees(fees,members,options),
            api.buildEffectiveExpenses(expenses,options),throughMonth);
          el('balance').textContent=total.balance.toLocaleString('ko-KR')+'원';
        }),
      sb.rpc('sss_trade_desk',{p:{}}).then(({data,error})=>{
        if(error||!data?.admin||!Array.isArray(data.items))throw Error('매매 조회 실패');
        const pending=data.items.filter(x=>x.state==='pending').length;
        const approved=data.items.filter(x=>x.state==='approved').length;
        el('waiting').textContent=pending+'건';
        badge('orderBadge',[pending?'대기 '+pending:'',approved?'처리 중 '+approved:''].filter(Boolean).join(' · '));
      }),
      Promise.all([sb.rpc('sss_toss_money'),active,fetchTradePositions(),fetchAllTrades()])
        .then(([result,rows,positions,trades])=>{
          if(result.error)throw result.error;
          const money=result.data;
          const time=Date.parse(money?.checked);
          if(!Number.isFinite(time)){
            el('sync').textContent='기록 없음';el('stamp').textContent='동기화 기록 없음';
            badge('syncBadge','확인 필요');return;
          }
          const values=rows.map(m=>buildMemberPortfolioValuation(m,positions,trades,{},0));
          const same=adminQuantityMatch(values,money.prices);
          el('sync').textContent=same?'수량 일치':'수량 확인';
          el('stamp').textContent='토스 기준 '+new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false}).format(time);
          badge('syncBadge',[same?'':'수량 확인',money.unmatched>0?'미연결 '+money.unmatched:''].filter(Boolean).join(' · '));
        }),
      fetchSchedules({strict:true}).then(rows=>{
        const next=rows.find(row=>row.event_date>=today);
        el('dateBadge').textContent=next?'다음 '+next.event_date.slice(5).replace('-','/'):'일정 없음';
        el('dateBadge').classList.toggle('alert',!next);
      })
    ];
    const results=await Promise.allSettled(tasks);
    results.forEach((result,i)=>{
      if(result.status==='fulfilled')return;
      el(['people','balance','waiting','sync','dateBadge'][i]).textContent='조회 실패';
      if(i===2)badge('orderBadge','');
      if(i===3){badge('syncBadge','조회 실패');el('stamp').textContent='토스 기준 시각 확인 불가'}
    });
    el('network').textContent=!navigator.onLine?'오프라인':results.some(r=>r.status==='rejected')?'일부 조회 실패':'온라인';
    retry.disabled=false;
  }
  retry.onclick=refresh;
  refresh();
}
