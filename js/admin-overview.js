'use strict';
function adminOrderSummary(data){
  if(!data?.admin||!Array.isArray(data.items))throw Error('매매 조회 실패');
  const pending=data.items.filter(x=>x.state==='pending').length;
  const approved=data.items.filter(x=>x.state==='approved').length;
  return {count:pending+approved,label:[pending?'대기 '+pending+'건':'',approved?'처리 중 '+approved+'건':''].filter(Boolean).join(' · ')};
}

function adminSyncSummary(money,values,now){
  if(money?.unavailable)throw Error('토스 조회 실패');
  const time=Date.parse(money?.checked);
  if(!Number.isFinite(time)||time>now+300000)
    return {label:'확인 필요',stamp:'토스 기준 시각 확인 불가',issue:'동기화 시각 확인 필요'};
  const issues=[];
  if(!portfolioQuantityMatch(values,money.prices))issues.push('수량 확인 필요');
  if(Number.isFinite(money.power)&&values.length&&values.every(v=>Number.isFinite(v.cash))){
    const gap=money.power-Math.round(values.reduce((sum,v)=>sum+v.cash,0));
    if(gap!==0)issues.push('주문가능금액과 장부 현금 차이 · 대조 필요');
  }
  if(money.unmatched>0)issues.push('비용 미연결 '+money.unmatched+'건');
  if(now-time>86400000)issues.push('동기화 24시간 초과');
  const stamp=new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false}).format(time);
  return {label:issues.length?'확인 필요':'수량 일치',stamp:'토스 기준 '+stamp,issue:issues.join(' · ')};
}

// Each source can fail independently. Never interpret a failed read as a zero.
async function readAdminOverview(today){
  const people=Promise.resolve().then(()=>fetchMembers({includeInactive:true,strict:true}));
  const active=people.then(rows=>rows.filter(m=>m.is_active));
  const reads={
    people:async()=> (await active).length,
    balance:async()=>{
      const [members,fees,expenses]=await Promise.all([people,readLedgerRows('study_fees','*','paid_at'),readLedgerRows('study_expenses','*','spent_at')]);
      const api=SSSFeeAutomation,options={...api.defaults,throughMonth:today.slice(0,7)};
      return api.summarizeFundBalance(api.buildEffectiveFees(fees,members,options),
        api.buildEffectiveExpenses(expenses,options),options.throughMonth).balance;
    },
    waiting:async()=>{
      const {data,error}=await sb.rpc('sss_trade_desk',{p:{}});
      if(error)throw error;
      return adminOrderSummary(data);
    },
    sync:async()=>{
      const [result,rows,positions,trades]=await Promise.all([sb.rpc('sss_toss_money'),active,fetchTradePositions(),fetchAllTrades()]);
      if(result.error)throw result.error;
      return adminSyncSummary(result.data,rows.map(m=>buildMemberPortfolioValuation(m,positions,trades,{},0)),Date.now());
    },
    dateBadge:async()=>fetchNextScheduleDate(today)
  };
  const results=await Promise.allSettled(Object.values(reads).map(read=>read()));
  return Object.fromEntries(Object.keys(reads).map((key,i)=>[key,results[i]]));
}

function renderAdminOverview(doc,results){
  const el=id=>doc.getElementById(id);
  const badge=(id,text)=>{el(id).textContent=text;el(id).hidden=!text};
  const sources={sync:['토스 연동','members?reconcile=1'],waiting:['주문','members?desk=1&view=manage'],
    people:['참여자','admin'],balance:['회비','fees?manage=1'],dateBadge:['일정','schedule-calendar']};
  const queue=[];
  const errors=el('opsErrors');
  if(errors?.querySelector){
    const items=globalThis.SssRuntime?.diagnostics?.()||[];
    errors.hidden=!items.length;
    errors.querySelector('ol').replaceChildren(...items.reverse().map(item=>{
      const li=doc.createElement('li');
      li.textContent=new Date(item.at).toLocaleTimeString('ko-KR')+' · '+item.area+' · '+item.status;
      return li;
    }));
  }
  const failed=Object.keys(sources).filter(k=>results[k].status==='rejected');
  const {people,balance,waiting,sync,dateBadge}=results;
  for(const key of failed){
    el(key).textContent='조회 실패';
    queue.push([key,sources[key][0]+' 조회 실패']);
  }
  if(people.status==='fulfilled')el('people').textContent=people.value+'명';
  if(balance.status==='fulfilled')el('balance').textContent=balance.value.toLocaleString('ko-KR')+'원';
  if(sync.value?.issue)queue.push(['sync',sync.value.issue]);
  if(waiting.value?.count)queue.push(['waiting',waiting.value.label]);
  if(balance.value<0)queue.push(['balance','회비 잔액 부족']);
  if(dateBadge.value===null)queue.push(['dateBadge','예정된 일정 없음']);
  if(waiting.value)el('waiting').textContent=waiting.value.count+'건';
  if(sync.value)el('sync').textContent=sync.value.label;
  el('stamp').textContent=sync.value?.stamp||'토스 기준 시각 확인 불가';
  badge('orderBadge',waiting.value?.label||'');
  badge('syncBadge',sync.value?.issue?'확인 필요':'');
  if(dateBadge.status==='fulfilled')el('dateBadge').textContent=dateBadge.value?'다음 '+dateBadge.value.slice(5).replace('-','/'):'일정 없음';
  el('dateBadge').classList.toggle('alert',!dateBadge.value);
  el('network').textContent=!navigator.onLine?'오프라인':failed.length?'일부 조회 실패':'온라인';
  el('opsTime').textContent=new Date().toLocaleTimeString('ko-KR',{timeZone:'Asia/Seoul',hour:'2-digit',minute:'2-digit'})+' 조회';
  el('queueStatus').textContent=queue.length?queue.length+'개 항목을 확인하세요.':navigator.onLine?'현재 확인할 항목이 없습니다.':'연결 후 다시 조회하세요.';
  const buttons=queue.map(([key,message])=>{
    const button=doc.createElement('button');
    button.type='button';
    button.textContent=message;
    button.onclick=()=>{if(canShowAdminMenu())loadPage(sources[key][1])};
    return button;
  });
  el('queueRows').replaceChildren(...buttons);
}

function setupAdminOverview(doc){
  if(!canShowAdminMenu())return;
  const retry=doc.getElementById('retryOps');
  async function refresh(){
    if(retry.disabled||!canShowAdminMenu())return;
    retry.disabled=true;
    doc.getElementById('network').textContent='조회 중';
    doc.getElementById('queueStatus').textContent='운영 자료를 확인하고 있습니다.';
    doc.getElementById('queueStatus').classList.toggle('sss-busy',true);
    try{
      const results=await readAdminOverview(new Date(Date.now()+32400000).toISOString().slice(0,10));
      if(!canShowAdminMenu())return false;
      renderAdminOverview(doc,results);
      return Object.values(results).every(result=>result.status==='fulfilled');
    }catch{
      doc.getElementById('network').textContent='조회 실패';
      doc.getElementById('queueStatus').textContent='운영 현황을 다시 조회하세요.';
      return false;
    }finally{retry.disabled=false;doc.getElementById('queueStatus').classList.toggle('sss-busy',false)}
  }
  retry.onclick=refresh;
  return refresh();
}
