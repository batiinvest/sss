let assetRequest=0;
async function loadHomeAssets(memberTask = fetchMemberStats(), profileTask = getCurrentMember(), forceQuotes=false) {
  const request=++assetRequest;
  const notice=document.getElementById('assetNotice');
  const checked=document.getElementById('assetChecked');
  const total=document.getElementById('totalAsset');
  const profit=document.getElementById('totalProfit');
  if(!checked.textContent){
    notice.hidden=false;
    notice.className='asset-loading';
    notice.textContent='투자 자산 조회 중…';
    total.textContent='—';
    profit.textContent='조회 중…';
  }
  try {
    const core=await fetchHomeAssets(memberTask,profileTask,request,forceQuotes);
    notice.hidden=true;
    notice.className='';
    checked.textContent='평가액 조회 '+new Date().toLocaleString('ko-KR',{
      timeZone:'Asia/Seoul',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false
    })+' (한국 시간)';
    const stamp=document.getElementById('ownChecked');
    if(stamp?.firstElementChild)stamp.firstElementChild.textContent=checked.textContent;
    document.getElementById('memberGuide').hidden=!!core.me;
    return core;
  } catch(error) {
    if(request!==assetRequest)throw error;
    notice.hidden=false;
    notice.className='';
    notice.textContent=checked.textContent
      ? '자산 갱신 실패 · 이전 자료 표시 중 · '+checked.textContent
      : '투자 자산을 조회하지 못했습니다.';
    if(!checked.textContent){
      total.textContent='조회 실패';
      profit.textContent='홈에서 다시 조회해 주세요.';
      globalThis.SssHistory?.refresh();
    }
    throw error;
  }
}

async function fetchHomeAssets(memberTask,profileTask,request,forceQuotes) {
  const tossTask=sb.rpc('sss_toss_money').then(r=>r.data||{},()=>({}));
  const positionsTask=fetchTradePositions();
  const quotesTask=Promise.all([memberTask,positionsTask]).then(([members,holdings])=>{
    const active=new Set(members.map(row=>String(row.id)));
    const codes=[...new Set(holdings.filter(row=>active.has(String(row.member_id))).map(row=>row.stock_code).filter(Boolean))];
    const load=()=>fetchPriceMapByCodes(codes,{strict:true});
    const local=forceQuotes?load():codes.length?displayPrices(codes,load):Promise.resolve({});
    return local.then(
      prices=>investmentQuotes(codes,prices,tossTask),
      async error=>{
        const fallback=await investmentQuotes(codes,{},tossTask);
        if(codes.some(code=>!(fallback[code]?.price>0)))throw error;
        return fallback;
      }
    );
  });
  const [members, holdings, allTradesData, me, prices] = await Promise.all([
    memberTask, positionsTask, fetchAllTrades(), profileTask, quotesTask
  ]);
  if(request!==assetRequest)throw Error('새 자산 조회가 시작되었습니다.');
  const core={members, holdings, allTradesData, me, trades:allTradesData.slice(0,8)};
  currentMembers=members;
  currentPortfolioContext=core;
  globalPriceMap=prices;
  const snapshot=renderPortfolioOverview(currentPortfolioContext, globalPriceMap);
  renderMyStocks(core,snapshot.memberValuations);
  document.getElementById('priceUpdated').textContent=portfolioPriceAsOf(snapshot.positions,globalPriceMap);
  renderHomeScore(core,snapshot.memberValuations);
  return core;
}

async function loadDashboardData(resuming=false) {
  const month=currentMonth();
  const members=fetchMemberStats();
  const profile=getCurrentMember();
  // Initial loads must finish draft recovery first. Resume performs reads only.
  const [core,{picks,myPicks},turnData,presentations]=await Promise.all([
    loadHomeAssets(members,profile),
    loadDashboardPicks(month,members,profile),
    loadPresentationOrderData(members,resuming),
    resuming ? profile.then(me=>me ? loadMyPresentations(me.id) : null) : null
  ]);
  const myData=presentations ? {picks:myPicks,presentations} : null;
  const allPicks=[...core.holdings,...picks.filter(p=>p._isCarryFallback)];
  return {...core,picks,allPicks,turnData,myPicks,myData};
}
