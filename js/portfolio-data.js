function updateMoney(snapshot){
  if(snapshot.error)money={...money,unavailable:true};
  else money=snapshot.data||{};
}
async function loadLedger() {
  const [snapshot,owners,positions,paid,traded]=await Promise.all([
    sb.rpc('sss_toss_money'),
    fetchMembers({strict:true}),
    fetchTradePositions(),
    fetchSettlements(),
    fetchAllTrades(),
  ]);
  updateMoney(snapshot);
  [members,allPicks,settlements,allTrades]=[owners,positions,paid,traded];
}
async function init() {
  await requireAuth();
  document.querySelector('[data-fund="'+(requestView?'manage':'members')+'"]').setAttribute('aria-current','page');
  if(fundParams.get('reconcile')==='1'){
    const main=document.querySelector('main');
    const panel=document.getElementById('fundPanel');
    main.replaceChildren(panel);
    panel.setAttribute('aria-label','토스증권 연동');
    if(!await isAdmin()){panel.textContent='관리자만 확인할 수 있습니다.';return}
    const retry=document.createElement('button');
    retry.className='btn';retry.textContent='다시 조회';
    const status=document.createElement('p');status.setAttribute('role','status');
    main.prepend(retry,status);
    retry.onclick=async()=>{
      retry.disabled=true;SssView.pending(status,'장부와 연동 자료 확인 중…');
      try{
        await loadLedger();
        const values=members.map(member=>memberValuation(member,{}));
        const cash=values.reduce((n,v)=>n+v.cash,0);
        panel.innerHTML=cashPanel(cash,values);
        const delayed=globalThis.SssPerformance?.freshness(money.checked,'toss');
        status.textContent=money.unavailable?'토스 조회 실패':money.checked?(delayed?'토스 자료 지연 · 기준 시각을 확인하세요.':'장부 대조 완료 · 아래 기준 시각을 확인하세요.'):'연동 기록 없음';
      }catch{status.textContent='장부 조회 실패 · 다시 시도하세요.';return false}
      finally{retry.disabled=false}
    };
    return retry.onclick();
  }
  await loadLedger();
  document.getElementById('desk').hidden=!requestView;
  document.getElementById('ivManage').hidden=!requestView;
  document.getElementById('deskForm').hidden=!['buy','sell'].includes(fundParams.get('side'));
  document.getElementById('personView').hidden=requestView;
  document.getElementById('deskHelp').hidden=!requestView;
  document.getElementById('deskWarning').hidden=document.getElementById('deskForm').hidden;
  document.getElementById('memberCards').hidden=requestView;
  const reloadDesk=setupTradeDesk();
  expandedId=fundParams.get('member');
  renderMemberCards();
  // Wait for the desk identity, order form and list as well as the ledger.
  const [deskLoaded,pricesLoaded]=await Promise.all([
    reloadDesk(),tradeView ? undefined : refreshMemberPrices()
  ]);
  if(tradeView)document.getElementById('fundPanel').scrollIntoView();
  if(!requestView)window.sssResume=async()=>{
    await loadLedger();
    const results=await Promise.all([reloadDesk(),refreshMemberPrices()]);
    if(results.includes(false))throw Error('참여자 자료 조회 실패');
  };

  if(expandedId&&!document.getElementById('desk').open)focusPerson();
  return deskLoaded!==false && pricesLoaded!==false;
}
