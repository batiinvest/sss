'use strict';

function homeStanding(rates, index) {
  if (index<0 || index>=rates.length || !rates.every(Number.isFinite)) return null;
  // All participants have the same starting principal.
  const mine=rates[index], fund=rates.reduce((sum,r)=>sum+r,0)/rates.length;
  return {mine,fund,gap:mine-fund,rank:1+rates.filter(r=>r>mine).length};
}

function renderHomeScore({members=[],holdings=[],allTradesData=[],me}, valuations) {
  const panel=document.getElementById('homeScore');
  const index=members.findIndex(m=>String(m.id)===String(me?.id));
  panel.hidden=index<0;
  if(panel.hidden)return;
  const rates=members.map((m,i)=>m.base_amount==null?null:
    (valuations?.[i] ?? buildMemberPortfolioValuation(m,holdings,allTradesData,globalPriceMap||{},BASE_AMOUNT)).totalReturnRate);
  const score=homeStanding(rates,index);
  document.getElementById('homeRank').textContent=score?score.rank+'위 / '+members.length+'명':'평가 대기';
  const items=[['내 수익률',rates[index]],['전체 수익률',score?.fund],['누적 수익률 차이',score?.gap]];
  const scale=score?Math.max(Math.abs(score.mine),Math.abs(score.fund),0.01):1;
  document.getElementById('homeRates').innerHTML=items.map(([name,value],i)=>{
    const width=score && i<2 ? 50*Math.abs(value)/scale : 0;
    const bar=score && i<2 ? '<span class="score-track" aria-hidden="true"><i style="left:'+
      (value<0?50-width:50)+'%;width:'+width+'%"></i></span>' : '';
    return '<div><dt>'+name+'</dt><dd>'+(Number.isFinite(value)?pct(value)+(i===2?'p':''):'—')+bar+'</dd></div>';
  }).join('');
}

function recentStudyEvents({members=[],trades=[],picks=[],turnData={}}) {
  const names=new Map(members.map(m=>[String(m.id),m.name]));
  const events=[];
  function add(row,when,kind,subject) {
    const at=Date.parse(when), name=names.get(String(row.member_id));
    if(!name || !subject || !Number.isFinite(at) || at>Date.now())return;
    events.push({at,kind,name,subject});
  }
  for(const t of trades){
    if(['buy','sell'].includes(t.trade_type))add(t,t.traded_at,t.trade_type==='buy'?'매수':'매도',t.stock_name||t.picks?.stock_name);
  }
  for(const p of picks)if(!p._isCarryFallback)add(p,p.created_at,'탑픽',p.stock_name);
  for(const p of turnData.presentations||[]){
    if(p.status==='done')add(p,p.presented_at,'발표',p.topic);
  }
  return events.sort((a,b)=>b.at-a.at).slice(0,5);
}

function renderStudyEvents(data) {
  const events=recentStudyEvents(data);
  const list=document.getElementById('activityList');
  list.innerHTML=events.map(({at,kind,name,subject})=>{
    const date=new Date(at+32400000).toISOString().slice(0,10);
    return '<li><time datetime="'+date+'">'+date.slice(5).replace('-','.')+'</time><span>'+
      escapeHtml(name)+' · '+escapeHtml(subject)+'</span><b>'+kind+'</b></li>';
  }).join('');
  if(!events.length)SssView.state(list,'empty','표시할 활동이 없습니다.',null,'li');
}

function bindHomeShortcuts(){
  document.querySelector('.home-jumps').addEventListener('click',event=>{
    const target=document.getElementById(event.target.dataset.section);
    if(!target)return;
    if(target.tagName==='DETAILS')target.open=true;
    const panel=target.closest('.home-block, #portfolioOverview')||target;
    const focus=target.querySelector('summary')||target;
    if(focus===target)focus.tabIndex=-1;
    focus.focus({preventScroll:true});
    panel.scrollIntoView({block:'start'});
  });
}
