import { homeRepo } from '../repositories/home.js?v=e9a3fe2a6076';

'use strict';
function setupTossRefresh() {
  const bar=document.getElementById('tossRefreshBar');
  const button=document.getElementById('tossRefreshButton');
  const status=document.getElementById('tossRefreshStatus');
  if (!bar || !button || !status || button.onclick) return;
  const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  async function read(request) {
    const {data,error}=await homeRepo.refresh(sb, request);
    if (error || !data?.checked_at) throw Error('unavailable');
    return data;
  }
  let stampSeen;
  async function update(request) {
    if(button.disabled)return;
    button.disabled=true;
    bar.hidden=false;
    SssView.pending(status,'조회 상태 확인 중…');
    try {
      let data=await read(request);
      const queued=data.pending;
      for(let i=0; data.pending && i<18; i++) {
        SssView.pending(status,'토스 매매내역 조회 대기 중…');
        await wait(5000);
        data=await read(false);
      }
      if (data.pending) {
        status.textContent='요청 대기 중 · 서버 연결 후 처리됩니다.';
        return;
      }
      if (request || queued || (stampSeen && stampSeen!==data.checked_at)) {
        const ok=await reloadHomeDashboard();
        if(ok===false)throw Error('refresh failed');
        if(request)globalThis.toast?.('매매내역 갱신 완료');
      }
      stampSeen=data.checked_at;
      const stamp=new Date(data.checked_at).toLocaleString('ko-KR',{
        timeZone:'Asia/Seoul',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'
      });
      document.getElementById('tradeSyncDetail').textContent='마지막 매매 조회 '+stamp+' · 앱 주문은 접수 후 자동 확인 · 전체 대조는 매일 20:30 예약';
      status.textContent=globalThis.SssPerformance?.freshness(data.checked_at,'toss')?'매매내역 갱신 지연':'';
    } catch {
      SssView.failure(status,'매매내역 조회 실패',()=>update(false));
    } finally {button.disabled=false;}
  }
  button.onclick=()=>update(true);
  async function checkLedger(){
    if(document.hidden||window.frameElement?.style.display==='none'||button.disabled)return;
    try{
      const latest=await read(false);
      if(!button.disabled&&latest.checked_at!==stampSeen)await update(false);
    }catch{}
  }
  setInterval(checkLedger,30000);
  document.addEventListener('visibilitychange',checkLedger);
  return update(false);
}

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

let topPresentationReturnScope = 'all';

function setTopPresentationReturnScope(scope) {
  topPresentationReturnScope = scope === 'year' ? 'year' : 'all';
  document.getElementById('topReturnTabAll')?.classList.toggle('active', topPresentationReturnScope === 'all');
  document.getElementById('topReturnTabYear')?.classList.toggle('active', topPresentationReturnScope === 'year');
  loadTopPresentationReturns(topPresentationReturnScope);
}

async function loadTopPresentationReturns(scope = topPresentationReturnScope) {
  const list = document.getElementById('topPresentationReturns');
  if (!list) return;
  SssView.state(list,'loading','발표종목 수익률을 불러오는 중…');

  try {
    const { data: presRows, error: presError } = await homeRepo.rankings(sb);
    if (presError) throw presError;

    let presentations = (presRows || []).filter(p =>
      (p.status || 'done') === 'done' &&
      p.stock_code &&
      Number(p.price_at) > 0
    );
    if (scope === 'year') {
      const year = new Date().getFullYear();
      presentations = presentations.filter(p => {
        const d = p.presented_at ? new Date(p.presented_at) : null;
        return d && !Number.isNaN(d.getTime()) && d.getFullYear() === year;
      });
    }

    if (!presentations.length) {
      SssView.state(list,'empty',(scope==='year'?'올해 ':'')+'발표가가 입력된 발표종목이 없습니다.');
      return;
    }

    const codes = [...new Set(presentations.map(p => p.stock_code).filter(Boolean))];
    const [priceMap, memberRes] = await Promise.all([
      fetchPriceMapByCodes(codes),
      homeRepo.names(sb)
    ]);
    if (memberRes.error) throw memberRes.error;

    const memberNameMap = new Map();
    (currentMembers || []).forEach(m => memberNameMap.set(m.id, m.name));
    (memberRes.data || []).forEach(m => memberNameMap.set(m.id, m.name));

    const ranked = presentations.map(p => {
      const currentPrice = priceMap[p.stock_code]?.price;
      const basePrice = getPresentationReturnBase(p);
      const returnRate = calcReturnRate(basePrice, currentPrice);
      if (returnRate === null) return null;
      return {
        ...p,
        currentPrice,
        basePrice,
        returnRate,
        presenter: memberNameMap.get(p.member_id) || '-'
      };
    }).filter(Boolean).sort((a, b) => b.returnRate - a.returnRate).slice(0, 5);

    if (!ranked.length) {
      SssView.state(list,'empty','현재가를 찾을 수 있는 발표종목이 없습니다.');
      return;
    }

    list.innerHTML = ranked.map((p, i) => {
      const d = p.presented_at ? new Date(p.presented_at) : null;
      const dateText = d && !Number.isNaN(d.getTime()) ? `${d.getFullYear()}.${d.getMonth()+1}.${d.getDate()}` : '-';
      const stockName = parsePresentationStockName(p) || '-';
      const categoryText = getPresentationCategoryLabel(p.category);
      return `<div class="rank-item">
        <div class="rank-num">${i + 1}</div>
        <div class="rank-main">
          <div class="rank-name">${stockName}<span class="rank-tag ${p.category === 'industry' ? 'rank-tag-industry' : 'rank-tag-stock'}">${categoryText}</span></div>
          <div class="rank-meta">${p.stock_code || '-'} · ${p.presenter} · ${dateText}</div>
        </div>
        <div class="rank-price" title="${escapeHtml(getPresentationPriceTitle(p))}">
          ${won(p.price_at)} → ${won(p.currentPrice)}
        </div>
        <div class="rank-return ${rCls(p.returnRate)}">${pct(p.returnRate)}</div>
      </div>`;
    }).join('');
  } catch (e) {
    console.error('loadTopPresentationReturns 오류:', e);
    SssView.state(list,'error','발표종목 수익률을 불러오지 못했습니다.',()=>loadTopPresentationReturns(scope));
  }
}

let currentPicks   = [];
let currentMembers = [];
let allCurrentPicks = [];
bindHomeShortcuts();
let globalPriceMap = {};   // 현재가 캐시 (내 섹션에서도 재사용)
let dashboardPresentationSchedules = [];
let currentPortfolioContext = { members: [], holdings: [], allTradesData: [] };
let currentHomeDashboardData = null;
let currentHomeMyData = null;
const mobileHomeQuery = window.matchMedia('(max-width: 768px)');

function formatDataLoadError(error) {
  const details = [
    error?.code,
    error?.message,
    error?.details,
    error?.hint,
  ].filter(Boolean);
  return details.length ? details.join(' · ') : String(error || '알 수 없는 오류');
}

// ── 팝업: modal-pick.js + modal-pres.js 참조
// 콜백 등록: 제출/닫기 후 내 섹션 갱신
document.addEventListener("DOMContentLoaded", () => {
  ModalPick.mount();
  ModalPick._onSubmit = async () => { await reloadHomeDashboard(); };
  ModalPres.mount();
  ModalPres._onClose = async () => { await reloadHomeDashboard(); };
});

// ── 초기화
async function init() {
  const session = await requireAuth();
  if (!session) return;
  document.getElementById('db-banner')?.remove();

  const now = new Date();
  document.getElementById('updatedAt').textContent =
    `${now.toLocaleDateString('ko-KR')} ${now.toLocaleTimeString('ko-KR',{hour:'2-digit',minute:'2-digit'})} · 화면 조회 시각`;

  const loaded = await reloadHomeDashboard();
  if (typeof setupTossRefresh==='function') setupTossRefresh();
  return loaded;
}

async function reloadHomeDashboard({resuming=false}={}) {
  const status=document.getElementById('updatedAt');
  const cards=document.querySelectorAll('#mobileActionHome [data-home-action]');
  for(const card of cards){
    if(card.dataset.loadState==='error'){
      setHomePriorityCard(card.dataset.homeAction,{state:'확인 중',title:'다시 불러오는 중…',meta:'',loadState:'loading'});
    }
  }
  try {
    await refreshHomeData(resuming);
    document.getElementById('homeError').hidden=true;
    status.textContent='마지막 조회 '+new Date().toLocaleString('ko-KR');
    if(!resuming)window.sssResume=()=>reloadHomeDashboard({resuming:true});
  } catch(error) {
    console.error(error);
    for(const card of cards){
      if(card.dataset.loadState==='ready'||card.dataset.loadState==='error')continue;
      setHomePriorityCard(card.dataset.homeAction,{
        state:'조회 실패',title:'정보를 불러오지 못했습니다',meta:'',loadState:'error'
      });
    }
    // The shell provides the retry banner on tab resume.
    if(!resuming){
      status.textContent='';
      const banner=document.getElementById('homeError');
      banner.hidden=false;
      SssView.state(banner,'error','홈의 일부 정보를 불러오지 못했습니다. 이전 자료가 포함될 수 있습니다.',()=>reloadHomeDashboard());
    }
    if(resuming)throw error;
    return false;
  }
}
async function refreshHomeData(resuming) {

  let dashboardData;
  try {
    [dashboardData] = await Promise.all([loadDashboardData(resuming), loadKrxCalendar()]);
  } catch (error) {
    console.error('대시보드 데이터 로드 오류:', formatDataLoadError(error), error);
    throw error;
  }
  const { members, picks, allPicks, trades, allTradesData, me } = dashboardData;
  currentPicks = picks;
  allCurrentPicks = allPicks;
  const previous=resuming ? currentHomeDashboardData : null;
  currentHomeDashboardData = dashboardData;
  renderStudyEvents(dashboardData);
  renderDashboard(dashboardData,previous);
  if(!dashboardData.myData)renderHomePriorities(dashboardData, null, true);
  try {
    if(!resuming)await activatePresentationDraftCycle(members, dashboardData.turnData);
  } catch (error) {
    console.error('발표 초안 사이클 확인 오류:', error);
    throw error;
  }

  currentHomeMyData = null;
  if (me) {
    const myData = dashboardData.myData ?? {
      picks:dashboardData.myPicks, presentations:await loadMyPresentations(me.id)
    };
    currentHomeMyData = myData;
    document.getElementById('mySection').style.display = 'grid';
    document.getElementById('myMemberNotice').style.display = 'none';
    renderMyPicksData(me, myData.picks);
    renderHomePriorities(dashboardData, myData, true);
    await renderMyPresData(me, myData.presentations, globalPriceMap || {});
  } else {
    document.getElementById('myMemberNotice').style.display = 'block';
  }
}

async function initMobileHome(now = new Date()) {
  const dateEl = document.getElementById('mobileHomeDate');
  dateEl.textContent = now.toLocaleDateString('ko-KR', { month: 'long', day: 'numeric', weekday: 'short' });

  const month = currentMonth();
  const [me, presentationResult, picks, activeMembers, turnData] = await Promise.all([
    getCurrentMember(),
    homeRepo.recentPresentations(sb),
    fetchTradePositions(),
    fetchMembers(),
    loadPresentationOrderData(), loadKrxCalendar(),
  ]);

  if (me?.name) {
    document.getElementById('mobileHomeGreeting').textContent = `${me.name}님, 오늘 확인할 종목부터 살펴보세요.`;
  }

  await activatePresentationDraftCycle(activeMembers, turnData);
  const completedIds = new Set((turnData.completedIds || []).map(String));
  const presentations = (presentationResult.data || [])
    .map(item =>
      completedIds.has(String(item.id)) ? { ...item, status: 'done' } : item
    )
    .filter(item =>
      item.status !== 'planned' ||
      !!item.schedule_id ||
      isCurrentUnassignedPresentationDraft(item, presentationDraftEpoch)
    );
  const codes = [...new Set([
    ...presentations.map(item => item.stock_code),
    ...picks.map(item => item.stock_code),
  ].filter(Boolean))];
  globalPriceMap = await investmentQuotes(codes,fetchPriceMapByCodes(codes));
  renderDashboardPresentationOrder(activeMembers, turnData);
  renderMobileRecentPresentations(presentations.slice(0, 4));
  renderMobileActiveInvestments(picks.filter(item => item.status !== 'sold').slice(0, 4));
}

async function activatePresentationDraftCycle(memberRows, turnData) {
  dashboardPresentationSchedules = turnData?.schedules || [];
  const orderedMembers = normalizePresentationOrder(
    (memberRows || []).filter(Boolean),
    turnData?.order || []
  );
  const draftCycleState = getPresentationDraftCycleState(
    turnData?.schedules || [],
    turnData?.presentations || [],
    orderedMembers,
    { fromDate: toDateStr(new Date()) }
  );
  const draftCycle = await ensurePresentationDraftCycle(
    draftCycleState.cycleKey,
    { cycleMarker: draftCycleState.cycleMarker }
  );
  presentationDraftEpoch = draftCycle.startedAt;
  await recoverInitialPresentationDrafts(
    sb,
    turnData?.schedules || [],
    turnData?.presentations || [],
    orderedMembers,
    {
      fromDate: toDateStr(new Date()),
      cycleState: draftCycleState,
    }
  );
  return draftCycle;
}

function mobilePresentationName(item) {
  return parsePresentationStockName(item);
}

function renderMobileRecentPresentations(items) {
  const container = document.getElementById('mobileRecentPresentations');
  if (!items.length) {
    container.innerHTML = '<div class="mobile-empty-state"><strong>아직 발표종목이 없습니다.</strong><span>준비 중 화면에서 다음 발표 종목을 입력해 보세요.</span><button type="button" class="btn btn-primary" onclick="navigateToAppRoute(\'presentations?view=prepare\')">발표 준비</button></div>';
    return;
  }
  container.innerHTML = items.map(item => {
    const current = globalPriceMap[item.stock_code]?.price || null;
    const rate = calcReturnRate(getPresentationReturnBase(item), current);
    const name = mobilePresentationName(item);
    const status = item.status === 'planned' ? '발표 예정' : '발표 완료';
    const presentationDate = item.status === 'planned' && !item.schedule_id
      ? '날짜 미정'
      : (item.presented_at || '날짜 미정');
    const route = item.status === 'planned'
      ? 'presentations?view=prepare' + (item.schedule_id ? '&schedule=' + encodeURIComponent(item.schedule_id) : '')
      : 'presentations?view=history&id=' + encodeURIComponent(item.id);
    return `<button type="button" class="mobile-stock-card" onclick="navigateToAppRoute('${route}')">
      <span class="mobile-stock-card-head"><strong>${escapeHtml(name)}</strong><span class="badge ${item.status === 'planned' ? 'b-warn' : 'b-sold'}">${status}</span></span>
      <span class="mobile-stock-card-meta">${escapeHtml(item.members?.name || '발표자 미정')} · ${escapeHtml(presentationDate)}</span>
      ${isFreePresentation(item) ? `<span class="mobile-stock-card-meta presentation-topic-summary">기타 · ${escapeHtml(item.reason || '발표 내용 미입력')}</span>` : `<span class="mobile-stock-card-metrics">
        <span>발표가<strong>${presentationCloseLabel(item)}</strong></span>
        <span>현재가<strong>${current ? Number(current).toLocaleString('ko-KR') + '원' : '—'}</strong></span>
        <span>발표 후 수익률<strong class="${rCls(rate)}">${rate === null ? '—' : pct(rate)}</strong></span>
      </span>`}
    </button>`;
  }).join('');
}

function automaticPickLabel(pick) {
  if (!pick?._isCarryFallback) return '';
  const sourceMonth = String(pick.carried_from || '').replace('-', '년 ');
  return sourceMonth ? `자동 연장 · ${sourceMonth}월부터` : '자동 연장';
}

function renderMobileActiveInvestments(items) {
  const container = document.getElementById('mobileActiveInvestments');
  if (!items.length) {
    container.innerHTML = '<div class="mobile-empty-state"><strong>현재 보유 종목이 없습니다.</strong><span>매수가 체결되면 보유 수량과 매수 금액이 표시됩니다.</span><button type="button" class="btn btn-primary" onclick="navigateToAppRoute(\'members?desk=1&side=buy\')">매수 주문</button></div>';
    return;
  }
  container.innerHTML = items.map(item => {
    const current = globalPriceMap[item.stock_code]?.price || null;
    const buyPrice = Number(item.buy_price || item.price_at || 0) || null;
    const rate = buyPrice && current ? (current - buyPrice) / buyPrice * 100 : null;
    const state = Number(item.buy_quantity) > 0 || Number(item.buy_price) > 0 ? '보유 중' : '탑픽';
    const detailRoute = `picks?id=${encodeURIComponent(item.pick_id || item.id)}${item._isCarryFallback ? `&month=${encodeURIComponent(item.month)}` : ''}`;
    return `<button type="button" class="mobile-stock-card" onclick="navigateToAppRoute('${detailRoute}')">
      <span class="mobile-stock-card-head"><strong>${escapeHtml(item.stock_name || '종목 미입력')}</strong><span class="badge ${state === '보유 중' ? 'b-buy' : 'b-warn'}">${state}</span></span>
      <span class="mobile-stock-card-meta">${escapeHtml(item.member_name || '담당자 미정')} · ${escapeHtml(item.stock_code || '')}${item._isCarryFallback ? ` · ${escapeHtml(automaticPickLabel(item))}` : ''}</span>
      <span class="mobile-stock-card-metrics">
        <span>평균 매수가<strong>${buyPrice ? buyPrice.toLocaleString('ko-KR') + '원' : '—'}</strong></span>
        <span>현재가<strong>${current ? Number(current).toLocaleString('ko-KR') + '원' : '—'}</strong></span>
        <span>수익률<strong class="${rCls(rate)}">${rate === null ? '—' : pct(rate)}</strong></span>
      </span>
    </button>`;
  }).join('');
}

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
  const tossTask=homeRepo.money(sb).then(r=>r.data||{},()=>({}));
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

async function loadPresentationOrderData(memberTask,resuming=false) {
  const [presentationResult, scheduleResult, memberResult, savedOrder] = await Promise.all([
    readAllRows(()=>homeRepo.turns(sb)).then(data=>({data})),
    loadHomeSchedules(),
    memberTask ? memberTask.then(data=>({data})) : homeRepo.activeMembers(sb),
    getConfigStrict('pres_order'),
    loadPresentationManualRosters(),
  ]);
  if (presentationResult.error) throw presentationResult.error;
  if (memberResult.error) throw memberResult.error;
  let presentationRows = presentationResult.data || [];
  let completedIds = [];
  const orderedMembers = normalizePresentationOrder(
    memberResult.data || [],
    savedOrder
  );
  const completion = resuming ? {patches:[],carryoverPatches:[]} : await syncPastScheduledPresentationsDone(
    sb,
    scheduleResult.data || [],
    presentationRows,
    { orderedMembers }
  );
  completedIds = completion.patches.map(patch => patch.id);
  const completedIdSet = new Set(completedIds.map(String));
  const carryoverIdSet = new Set(
    completion.carryoverPatches.map(patch => String(patch.id))
  );
  presentationRows = presentationRows.map(row => {
    if (completedIdSet.has(String(row.id))) return { ...row, status: 'done' };
    if (carryoverIdSet.has(String(row.id))) {
      return { ...row, schedule_id: null };
    }
    return row;
  });
  return {
    presentations: presentationRows,
    schedules: scheduleResult.data,
    order: Array.isArray(savedOrder) ? savedOrder : [],
    completedIds,
    carryoverIds: [...carryoverIdSet],
  };
}

function renderDashboardPresentationOrder(memberRows, turnData) {
  const roots = document.querySelectorAll('.dashboard-presentation-order');
  const safeMembers = (memberRows || []).filter(Boolean);
  const orderedMembers = normalizePresentationOrder(safeMembers, turnData?.order || []);
  const plan = buildPresentationSchedulePlan(
    turnData?.schedules || [],
    turnData?.presentations || [],
    orderedMembers,
    { fromDate: toDateStr(new Date()) }
  );
  const nextIds = new Set(plan.nextMemberIds.map(String));

  roots.forEach(root => {
    const statusEl = root.querySelector('.presentation-order-status');
    const listEl = root.querySelector('.presentation-order-list');
    if (!orderedMembers.length) {
      statusEl.textContent = '등록된 발표자가 없습니다.';
      listEl.innerHTML = '';
      return;
    }

    const nextNames = plan.nextMembers.map(member => member.name);
    statusEl.innerHTML = nextNames.length
      ? plan.nextSchedule
        ? `<strong>${escapeHtml(plan.nextSchedule.event_date)}</strong> · ${nextNames.map(escapeHtml).join(', ')}`
        : `다음 스터디 등록 시 <strong>${nextNames.map(escapeHtml).join(', ')}</strong>`
      : '등록된 발표자가 없습니다.';

    listEl.innerHTML = orderedMembers.map((member, index) => {
      const isNext = nextIds.has(String(member.id));
      return `<li class="presentation-order-person${isNext ? ' is-next' : ''}">
        <span class="presentation-order-number">${index + 1}</span>
        <span class="presentation-order-name">${escapeHtml(member.name)}</span>
        <span class="presentation-order-state">${isNext ? '이번' : ''}</span>
      </li>`;
    }).join('');
  });
}

function setHomePriorityCard(action, { state, title, meta, tone = 'neutral', until, progress, loadState='ready' }) {
  const card = document.querySelector(`[data-home-action="${action}"]`);
  if (!card) return;
  card.dataset.loadState=loadState;
  const urgent=until>=0&&until<=3;
  card.dataset.urgent=urgent?'yes':'no';
  if(progress)state=progress;
  if(urgent)state=(until?'D-'+until:'오늘')+' · '+state;
  card.classList.remove('is-ready', 'needs-action', 'is-neutral');
  card.classList.add(tone === 'ready' ? 'is-ready' : tone === 'attention' ? 'needs-action' : 'is-neutral');
  const prefix = action === 'next-study'
    ? 'homeNextStudy'
    : action === 'next-presentation'
      ? 'homeNextPresentation'
      : action === 'monthly-idea'
        ? 'homeMonthlyIdea'
        : 'homeFund';
  document.getElementById(`${prefix}State`).textContent = state;
  document.getElementById(`${prefix}Title`).textContent = title;
  document.getElementById(`${prefix}Meta`).textContent = meta;
}

function formatHomeScheduleDate(value) {
  if (!value) return '날짜 미정';
  const dateValue = String(value).slice(0, 10);
  const date = new Date(`${dateValue}T00:00:00`);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString('ko-KR', { month: 'long', day: 'numeric', weekday: 'short' });
}

function renderMyStocks({me,members=[],holdings=[],allTradesData=[]}, valuations) {
  const box=document.getElementById('myStocks');
  if(!me?.id || me.is_active===false) {
    box.hidden=true;
    box.replaceChildren();
    delete box.viewKey;
    globalThis.SssHistory?.refresh();
    return;
  }
  const owner=members.find(m=>String(m.id)===String(me.id))||me;
  const account=valuations?.find(v=>v.memberId===String(me.id)) ?? buildMemberPortfolioValuation(owner,holdings,allTradesData,globalPriceMap||{},typeof BASE_AMOUNT==='undefined'?500000:BASE_AMOUNT);
  const positions=account.positions.filter(p=>p.quantity>0 && String(p.member_id)===String(me.id));
  const priced=owner.base_amount!=null && account.totalAsset!=null && account.totalReturnRate!=null;
  const viewKey=JSON.stringify([me.id,me.name,priced,account.totalAsset,account.totalProfit,
    account.totalReturnRate,account.initialAmount,owner.base_amount,account.cash,account.totalCost,
    positions.map(p=>[p.stock_code,p.stock_name,p.quantity,p.buyPrice,p.returnRate,p.hasLivePrice,p.currentPrice])]);
  function showAssetTimes(){
    const stamp=box.querySelector('#ownChecked');
    if(!stamp)return;
    const label=document.createElement('span');
    label.textContent=document.getElementById('assetChecked')?.textContent||'';
    stamp.replaceChildren(label);
    if(positions.length)stamp.append(document.createElement('br'),portfolioPriceAsOf(positions,globalPriceMap));
  }
  if(!box.hidden && box.viewKey===viewKey && box.querySelector('.own-list')){
    showAssetTimes();
    globalThis.SssPerformance?.status(box.querySelector('#syncTimes'),positions,globalPriceMap);
    globalThis.SssHistory?.refresh();
    return;
  }
  const sign=account.totalProfit>0?'+':'';
  const result=priced?'누적 손익 <span class="profit-won">'+sign+won(account.totalProfit)+'</span>  (<span class="profit-rate">'+pct(account.totalReturnRate)+'</span>)':'시세와 잔액을 확인하고 있습니다';
  const tone=priced && account.totalProfit ? (account.totalProfit>0?' gain':' loss') : '';
  const expanded=box.querySelector('.facts-toggle')?.getAttribute('aria-expanded')==='true';
  box.innerHTML='<header><h2 id="ownTitle">'+escapeHtml(me.name||'회원')+'님의 투자 자산</h2><button type="button">내 거래 내역 ›</button>' +
    '<div class="own-total"><span>'+(priced?won(account.totalAsset):'평가 대기')+'</span><button type="button" data-mask class="eye-toggle" aria-label="홈 금액 숨기기"><svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M2 12Q12 -3 22 12Q12 27 2 12Z"/><circle cx="12" cy="12" r="3"/><path class="eye-slash" d="M3 3L21 21"/></svg></button><button type="button" class="quote-info" aria-expanded="false" aria-controls="syncDetail" aria-label="시세 정보" onclick="const panel=document.getElementById(&quot;syncDetail&quot;);panel.hidden=!panel.hidden;this.setAttribute(&quot;aria-expanded&quot;,String(!panel.hidden))">ⓘ</button></div><div class="own-result'+tone+'">'+result+'</div>'+
    '<div id="dayChange" data-value="'+(priced?account.totalAsset:'')+'">전일 기록 확인 중</div><div id="syncTimes" class="syncTimes"></div>'+
    '<small id="ownChecked" class="quote-time"></small>'+
    '<small id="syncDetail" class="quote-time" hidden></small>'+
    '<button type="button" class="facts-toggle" aria-controls="assetFacts" aria-expanded="'+expanded+'">원금·예수금·매수 금액</button>'+
    '<dl class="asset-facts" id="assetFacts"><div><dt>투자 원금</dt><dd>'+won(account.initialAmount)+'</dd></div>' +
    '<div><dt>배정 예수금</dt><dd>'+(owner.base_amount==null?'—':won(account.cash))+'</dd></div>' +
    '<div><dt>매수 금액</dt><dd>'+won(account.totalCost)+'</dd></div></dl><div id="myTrend" class="asset-trend"><span class="view-state view-loading" role="status">내 자산 추이 조회 중…</span></div></header>' +
    '<div class="own-list"><div class="own-title"><span>내 보유 종목 '+positions.length+'</span></div></div>';
  globalThis.SssPerformance?.status(box.querySelector('#syncTimes'),positions,globalPriceMap);
  showAssetTimes();
  const ownList=box.querySelector('.own-list');
  const factsToggle=box.querySelector('.facts-toggle');
  factsToggle.onclick=()=>factsToggle.setAttribute('aria-expanded',String(factsToggle.getAttribute('aria-expanded')!=='true'));
  box.querySelector('button').onclick=()=>navigateToAppRoute('members?member='+encodeURIComponent(me.id));
  const addBuy=document.createElement('button');
  addBuy.type='button';addBuy.className='btn btn-primary';addBuy.textContent='매수 주문';
  addBuy.onclick=()=>navigateToAppRoute('members?desk=1&side=buy');
  ownList.querySelector('.own-title span').after(addBuy);
  for(const p of positions){
    const row=document.createElement('div');row.className='own-row';
    const name=p.stock_name||p.stock_code||'종목명 미확인';
    const code=String(p.stock_code||'');
    const qty=Number(p.quantity).toLocaleString('ko-KR',{maximumFractionDigits:6});
    const trend=p.returnRate>0?'own-up':p.returnRate<0?'own-down':'';
    row.innerHTML='<div class="own-name"><strong>'+escapeHtml(name)+'</strong><small>'+qty+'주 <span>평균 '+won(p.buyPrice)+'</span></small></div>' +
      '<div class="own-price"><strong class="'+trend+'">'+(p.returnRate==null?'—':pct(p.returnRate))+'</strong><small>'+(p.hasLivePrice?'현재 '+won(p.currentPrice):'시세 대기')+'</small></div>';
    if(/^[A-Z0-9]{6}$/.test(code) && positions.filter(x=>x.stock_code===p.stock_code).length===1){
      const sell=document.createElement('button');sell.type='button';sell.textContent='매도 주문';
      sell.setAttribute('aria-label',name+' 매도 주문');
      sell.onclick=()=>navigateToAppRoute('members?'+new URLSearchParams({desk:'1',member:me.id,code,side:'sell'}));
      row.append(sell);
    }else row.insertAdjacentHTML('beforeend','<small>종목 확인 필요</small>');
    ownList.append(row);
  }
  if(!positions.length)ownList.insertAdjacentHTML('beforeend','<p class="view-state view-empty" role="status">현재 보유 중인 종목이 없습니다.</p>');
  box.viewKey=viewKey;
  box.hidden=false;
  globalThis.parent?.SssDisplay?.home?.(box);
  globalThis.SssMotion?.roll('asset:'+me.id,box.querySelector('.own-total>span'),priced ? account.totalAsset : null);
  globalThis.SssMotion?.roll('profit:'+me.id,box.querySelector('.profit-won'),priced ? account.totalProfit : null);
  globalThis.SssMotion?.roll('rate:'+me.id,box.querySelector('.profit-rate'),priced ? account.totalReturnRate : null);
  globalThis.SssHistory?.refresh();
}
function nextHomeEvent(rows, today) {
  const key = s => s.event_date + 'T' + (s.event_time || '99:99');
  return rows.filter(s => s.event_date >= today).sort((a,b) => key(a).localeCompare(key(b)))[0];
}

let homeScheduleRequest=0;
let latestHomeSchedules=null;
async function loadHomeSchedules() {
  const request=++homeScheduleRequest;
  try {
    const data=await fetchSchedules({strict:true});
    if(!Array.isArray(data))throw new Error('일정 응답을 확인할 수 없습니다.');
    if(request===homeScheduleRequest){
      latestHomeSchedules=data;
      renderNextHomeEvent(data);
    }
    return {data};
  } catch(error) {
    if(request===homeScheduleRequest){
      latestHomeSchedules=null;
      setHomePriorityCard('next-study',{
        state:'조회 실패',title:'일정을 확인할 수 없습니다',meta:'일정 탭에서 다시 확인해 주세요.',loadState:'error'
      });
      const link=document.getElementById('homeNextStudyLink');
      link.textContent='일정 보기 →';
      link.onclick=()=>navigateToAppRoute('schedule-calendar');
    }
    throw error;
  }
}

function renderNextHomeEvent(rows, plan) {
  const nextSchedule = nextHomeEvent(rows, toDateStr(new Date()));
  const presenting = nextSchedule && isPresentationSchedule(nextSchedule);
  const names = presenting && plan?.nextSchedule?.id === nextSchedule.id
    ? plan.nextMembers.map(member => member.name).join(', ') : '';
  const label = nextSchedule?.category === 'dinner' ? '회식' : presenting ? '스터디' : '기타 일정';
  const title = nextSchedule?.title?.trim() || label;
  const nextStudyTitle = nextSchedule
    ? `${formatHomeScheduleDate(nextSchedule.event_date)} · ${title}`
    : '예정된 일정이 없습니다';
  const nextStudyMeta = nextSchedule
    ? [
        nextSchedule.event_time?.slice(0, 5) || '시간 미정',
        nextSchedule.location?.trim(),
        names ? '발표 ' + names : '',
      ].filter(Boolean).join(' · ')
    : '일정 조회 완료 · 새 일정이 등록되면 여기에 표시됩니다.';
  const days = nextSchedule ? Math.round((Date.parse(nextSchedule.event_date)-Date.parse(toDateStr(new Date())))/86400000) : null;
  setHomePriorityCard('next-study', {
    state: nextSchedule ? (days===0 ? '오늘' : days>0 ? 'D-'+days : label) : '일정 없음',
    title: nextStudyTitle,
    meta: nextStudyMeta,
    tone: nextSchedule ? 'ready' : 'attention',
  });
  const studyLink = document.getElementById('homeNextStudyLink');
  studyLink.textContent = nextSchedule ? '일정 상세 →' : '일정 보기 →';
  studyLink.onclick = () => navigateToAppRoute(
    nextSchedule?.id
      ? `schedule-calendar?schedule=${encodeURIComponent(nextSchedule.id)}`
      : 'schedule-calendar'
  );
}

function renderHomePriorities(dashboardData, myData, assetsReady=false) {
  if (!dashboardData) return;
  if(!assetsReady){
    renderMyStocks(dashboardData);
    renderHomeScore(dashboardData);
  }
  const now = new Date();
  const { members = [], picks = [], holdings = [], allTradesData = [], turnData = {}, me = null } = dashboardData;
  document.getElementById('mobileHomeDate').textContent = now.toLocaleDateString('ko-KR', {
    year: 'numeric', month: 'long', day: 'numeric', weekday: 'short',
  });
  document.getElementById('mobileHomeGreeting').textContent = me?.name
    ? `${me.name}님, 오늘 일정과 투자 현황을 확인하세요.`
    : '다음 일정과 펀드 상태를 한곳에서 확인하세요.';

  const orderedMembers = normalizePresentationOrder(members.filter(Boolean), turnData.order || []);
  const plan = buildPresentationSchedulePlan(
    turnData.schedules || [],
    turnData.presentations || [],
    orderedMembers,
    { fromDate: toDateStr(now) }
  );
  // A late price refresh can carry schedules from an earlier dashboard.
  if(latestHomeSchedules && turnData.schedules===latestHomeSchedules){
    renderNextHomeEvent(turnData.schedules, plan);
  }

  if (!me) {
    setHomePriorityCard('next-presentation', {
      state: '연동 필요',
      title: '멤버 정보가 연결되지 않았습니다',
      meta: '관리자에게 계정 이메일 연결을 요청해 주세요.',
      tone: 'attention',
    });
    setHomePriorityCard('monthly-idea', {
      state: '연동 필요',
      title: '내 탑픽 상태를 확인할 수 없습니다',
      meta: '멤버 연결 후 직접 등록·자동 연장 상태가 표시됩니다.',
      tone: 'attention',
    });
  } else if (!myData) {
    // A late price refresh must not restart a failed personal-data load.
    if(document.querySelector('#mobileActionHome [data-load-state="error"]'))return;
    setHomePriorityCard('next-presentation', {
      state: '확인 중', title: '내 발표 상태를 불러오는 중...', meta: '잠시만 기다려 주세요.', loadState:'loading',
    });
    setHomePriorityCard('monthly-idea', {
      state: '확인 중', title: '내 탑픽 상태를 불러오는 중...', meta: '잠시만 기다려 주세요.', loadState:'loading',
    });
  } else {
    const mySchedule = getNextPresentationInputPlanItem(
      plan, me.id, turnData.schedules, turnData.presentations
    )?.schedule;
    const until=mySchedule ? (Date.parse(mySchedule.event_date)-Date.parse(toDateStr(now)))/86400000 : Infinity;
    if (!mySchedule) {
      setHomePriorityCard('next-presentation', {
        state: '배정 대기',
        title: globalThis.StudyOverview?.orderLabel(orderedMembers,me.id) || '',
        meta: '날짜 미정',
        tone: 'neutral',
      });
    } else {
      const turn = getPresentationTurnState(turnData.presentations || [], orderedMembers, {
        schedules: turnData.schedules, untilDate: toDateStr(now),
      });
      const draft = findCurrentPresentationDraft(myData.presentations, me.id, {
        scheduleId: mySchedule.id,
        category: mySchedule.category,
        afterDate: turn.completedThrough,
        draftEpoch: presentationDraftEpoch,
      });
      const topic = draft && mobilePresentationName(draft);
      const hasTopic = !!topic && topic !== '종목 미입력';
      setHomePriorityCard('next-presentation', {
        state: hasTopic ? '준비 중' : '주제 입력 필요',
        until, progress: hasTopic ? (draft.reason?.trim()?'내용 등록':'주제 등록') : null,
        title: hasTopic ? topic : '발표 주제를 입력해 주세요',
        meta: [formatHomeScheduleDate(mySchedule.event_date), mySchedule.title || '스터디'].join(' · '),
        tone: hasTopic ? 'ready' : 'attention',
      });
    }

    const month = currentMonth();
    const myPicks = myData.picks || [];
    const directPick = myPicks.find(pick => pick.month === month);
    const effectivePick = buildCarryForwardPicks(
      month,
      myPicks.filter(pick => pick.month === month),
      myPicks,
      { activeMemberIds: me.is_active === false ? new Set() : new Set([me.id]) }
    ).find(pick => String(pick.member_id) === String(me.id));
    const ideaLink = document.getElementById('homeMonthlyIdeaLink');
    if (directPick && effectivePick) {
      setHomePriorityCard('monthly-idea', {
        state: directPick.is_auto_pick ? '자동 반영' : '직접 등록',
        title: directPick.stock_name || '이번 달 탑픽 등록 완료',
        meta: directPick.is_auto_pick ? '보유 종목 중 가장 최근에 매수한 종목입니다.' : `${month.replace('-', '년 ')}월 탑픽을 직접 등록했습니다.`,
        tone: 'ready',
      });
      ideaLink.textContent = '탑픽 변경 →';
      ideaLink.onclick = () => navigateToAppRoute('top-picks?action=new&view=ideas');
    } else if (effectivePick?._isCarryFallback) {
      setHomePriorityCard('monthly-idea', {
        state: '자동 연장',
        title: effectivePick.stock_name || '이전 탑픽 유지 중',
        meta: `${automaticPickLabel(effectivePick)}`,
        tone: 'ready',
      });
      ideaLink.textContent = '탑픽 변경 →';
      ideaLink.onclick = () => navigateToAppRoute('top-picks?action=new&view=ideas');
    } else {
      setHomePriorityCard('monthly-idea', {
        state: '미등록',
        title: '보유 종목이 없습니다',
        meta: '매수 내역이 반영되면 탑픽이 자동으로 등록됩니다.',
        tone: 'neutral',
      });
      ideaLink.textContent = '탑픽 보기 →';
      ideaLink.onclick = () => navigateToAppRoute('top-picks');
    }
  }

}

async function loadDashboardPicks(month,memberTask,profileTask) {
  const [rows,me,current,prior]=await Promise.all([
    memberTask,profileTask,fetchPicksByMonth(month),fetchCarryForwardSourcePicks(month)
  ]);
  const activeMemberIds=new Set(rows.map(m=>m.id));
  const picks=buildCarryForwardPicks(month,current,prior,{activeMemberIds});
  // Keep original months so personal cards distinguish direct picks from carryovers.
  const mine=pick=>pick.member_id===me.id;
  const myPicks=me ? [...current.filter(mine),...prior.filter(mine)] : [];
  return {picks,myPicks};
}

async function loadMyPresentations(memberId) {
  const [planned,recent]=await Promise.all([
    readAllRows(() => homeRepo.planned(sb, memberId)),
    homeRepo.recent(sb, memberId)
  ]);
  if(recent.error)throw recent.error;
  const completed=new Set(recent.data.map(row=>row.id));
  return [...planned.filter(row=>!completed.has(row.id)),...recent.data];
}

async function loadPersonalHomePicks(memberId) {
  const month=currentMonth();
  const {data,error}=await homeRepo.ideas(sb, memberId, month);
  if(error)throw error;
  return attachCorporatePositions(data);
}

function renderDashboard(data,previous) {
  const { members, picks, holdings, trades, allTradesData, turnData }=data;
  currentPortfolioContext = { members, holdings: holdings || [], allTradesData };
  renderDashboardPresentationOrder(members, turnData);
  if(!renderDashboard.lastPrices)previous=null;
  const changed=(key,fields)=>{
    if(!previous)return true;
    const before=previous[key],after=data[key];
    if(before===after)return false;
    if(!before || !after || before.length!==after.length)return true;
    return after.some((row,i)=>fields.some(field=>typeof field==='function'
      ? field(row)!==field(before[i]) : row[field]!==before[i][field]));
  };
  const priceKey=JSON.stringify(Object.entries(globalPriceMap).map(([code,quote])=>
    [code,quote?.price ?? (typeof quote==='number' ? quote : null),quote?.change]));
  const prices=!previous || renderDashboard.lastPrices!==priceKey;
  renderDashboard.lastPrices=null;
  const people=changed('members',['id','name','return_rate']);
  const selections=changed('picks',['member_id','member_name','stock_code','stock_name','status',
    'price_at','buy_price','buy_price_ref','target_price','realized_return','_priceAdjusted','_isCarryFallback','carried_from']);
  const panels=[
    [people||selections,()=>renderMetrics(members, picks, holdings, allTradesData)],
    [people||selections||prices,()=>renderPicksTable(picks, globalPriceMap, members)],
    [people||prices||changed('allPicks',['member_id','status','stock_code','buy_price','buy_quantity']),()=>renderMemberBars(members)],
    [people,()=>renderNotices(members)],
    [changed('trades',['traded_at',t=>t.members?.name,'stock_name','trade_type','price','quantity']),()=>renderTradesTable(trades)]
  ];
  for(const [dirty,draw] of panels)if(dirty)draw();
  renderDashboard.lastPrices=priceKey;
  window.sssRenderStats=panels.filter(([dirty])=>dirty).length+'/'+panels.length;
  if (!mobileHomeQuery.matches) loadTopPresentationReturns();
}

function renderPortfolioOverview(context = currentPortfolioContext, prices = globalPriceMap) {
  const donut = document.getElementById('portfolioDonut');
  const snapshot = buildPortfolioSnapshot(
    context?.members || [],
    context?.holdings || [],
    context?.allTradesData || [],
    prices || {},
    BASE_AMOUNT
  );
  const coverageEl = document.getElementById('portfolioPriceCoverage');
  const personalTotal=snapshot.memberValuations.reduce((sum,m)=>sum+m.estimatedTotalAsset,0);
  if(!Number.isFinite(personalTotal)||Math.abs(personalTotal-snapshot.estimatedTotalAsset)>0.5)
    throw Error('참여자별 자산 합계 불일치');
  const countEl = document.getElementById('portfolioHoldingCount');
  countEl.textContent = '참여자 '+context.members.length+'명 · 보유 '+snapshot.allocations.filter(row=>row.type==='holding').length+'종목';
  coverageEl.textContent=globalThis.SssPerformance?.quoteWarning(snapshot.positions,prices)||'';
  coverageEl.hidden=!coverageEl.textContent;
  countEl.title=portfolioPriceAsOf(snapshot.positions,prices);

  const fundAssetEl = document.getElementById('totalAsset');
  const fundProfitEl = document.getElementById('totalProfit');
  const initialFund = (context?.members || []).length * BASE_AMOUNT;
  const hasMembers=context.members.length>0;
  const hasBalances=hasMembers && context.members.every(m=>m.id!=null && m.base_amount!=null &&
    String(m.base_amount).trim()!=='' && Number.isFinite(Number(m.base_amount)));
  const available=hasBalances && Number.isFinite(snapshot.totalAsset);
  globalThis.SssCharts?.principal(hasMembers?initialFund:null);
  if (fundAssetEl && fundProfitEl) {
    fundProfitEl.className='';
    if(!hasBalances){
      fundAssetEl.textContent=hasMembers?'평가 대기':'참여자 없음';
      fundAssetEl.className='metric-value';
      fundProfitEl.textContent=hasMembers?'참여자 잔액 확인 필요':'참여자 등록 후 자산을 표시합니다.';
    } else if (!available) {
      fundAssetEl.textContent = '평가 대기';
      fundAssetEl.className = 'metric-value';
      fundProfitEl.textContent = `현재가 ${snapshot.priceMatchedCount}/${snapshot.holdingCount} 확인`;
    } else {
      const totalProfit = snapshot.totalAsset - initialFund;
      fundAssetEl.textContent = won(snapshot.totalAsset);
      fundAssetEl.className = `metric-value ${rCls(totalProfit)}`;
      fundProfitEl.textContent = `원금 대비 ${totalProfit >= 0 ? '+' : ''}${won(totalProfit)}`;
      if(initialFund>0) fundProfitEl.textContent += ' ('+pct(totalProfit/initialFund*100)+')';
      fundProfitEl.className=rCls(totalProfit);
    }
  }

  globalThis.SssMotion?.roll('fund',fundAssetEl,available?snapshot.totalAsset:null);
  const priced = available && snapshot.totalAsset > 0 && snapshot.cash >= 0;
  const weight = priced ? snapshot.totalPositionValue / snapshot.totalAsset * 100 : 0;

  donut.hidden = !priced;
  donut.style.background = 'conic-gradient(#152e59 '+weight+'%,#ffcf64 '+weight+'%)';
  donut.dataset.center = priced ? '주식\n'+weight.toFixed(0)+'%' : '';
  donut.setAttribute('aria-label','주식 '+weight.toFixed(1)+'%, 현금 '+(100-weight).toFixed(1)+'%');
  return snapshot;
}


// ════════════════════════════════════════
// 내 탑픽 + 내 발표종목 (데이터 주입 방식)
// ════════════════════════════════════════

// 외부에서도 호출 가능하도록 유지 (팝업 갱신 등)
async function renderMySection() {
  const me = await getCurrentMember();
  if (!me) { document.getElementById('myMemberNotice').style.display = 'block'; return; }
  document.getElementById('mySection').style.display = 'grid';
  const [picks,presentations]=await Promise.all([loadPersonalHomePicks(me.id),loadMyPresentations(me.id)]);
  renderMyPicksData(me,picks);
  await renderMyPresData(me,presentations,globalPriceMap);
}

// 데이터를 받아 바로 렌더 (DB 호출 없음)
function renderMyPicksData(me, picks) {
  const month = currentMonth();
  const effectivePick = buildCarryForwardPicks(month, picks.filter(p => p.month === month), picks,
    { activeMemberIds: me.is_active === false ? new Set() : new Set([me.id]) }).find(p => p.member_id === me.id);
  const banner = document.getElementById('myPickBanner');
  banner.style.display = 'block';
  banner.innerHTML = effectivePick
    ? `<p>${escapeHtml(month)} · ${effectivePick.is_auto_pick ? '보유 종목 자동 반영' : effectivePick?._isCarryFallback ? '탑픽 자동 연장' : '탑픽 직접 등록'} — ${escapeHtml(effectivePick.stock_name)}</p>`
    : '<p>이번 달 탑픽 미등록 · 보유 종목이 없습니다.</p>';
  const cards = document.getElementById('myPickCards');
  if (!effectivePick) { cards.innerHTML = ''; return; }
  const p = effectivePick;
  cards.innerHTML = `<div class="card" style="padding:14px">
    <strong>${escapeHtml(p.stock_name)}</strong> <span class="badge">탑픽</span>
    <p>탑픽 기준가 ${p.price_at ? Number(p.price_at).toLocaleString('ko-KR') + '원' : '—'} · 목표가 ${p.target_price ? Number(p.target_price).toLocaleString('ko-KR') + '원' : '—'}</p>
    <p style="white-space:pre-wrap">${escapeHtml(p.reason || '')}</p>
    <button class="btn" onclick="navigateToAppRoute('top-picks')">탑픽 보기·수정</button>
  </div>`;
}

async function renderMyPresData(me, presData, priceMap) {
  const planned   = presData.filter(p =>
    p.status === 'planned' &&
    (
      !!p.schedule_id ||
      isCurrentUnassignedPresentationDraft(p, presentationDraftEpoch)
    )
  );
  const plannedEl = document.getElementById('myPresPlanned');
  if (planned.length) {
    plannedEl.style.display = 'block';
    plannedEl.innerHTML = planned.map(p => {
      const topicName = formatPresentationTopicLabel(p, '—');
      const display = getPresentationDisplayInfo(p, dashboardPresentationSchedules);
      const catBadge  = display.category === 'industry' ? '<span class="industry-tag">산업</span>' : '<span class="stock-tag">기업</span>';
      const scheduleText = p.schedule_id ? (display.date || '일정 미정') : '일정 미정';
      return `<div style="background:var(--amberbg);border:0.5px solid #f0c070;border-radius:var(--r-md);padding:8px 12px;font-size:12px;color:var(--amber);display:flex;align-items:center;gap:8px;">
        📋 ${catBadge} <strong style="color:var(--text);">${escapeHtml(topicName)}</strong>
        <span style="color:var(--muted);">${scheduleText} 예정</span>
      </div>`;
    }).join('');
  } else {
    plannedEl.style.display = 'none';
  }

  const done  = presData.filter(p => p.status === 'done' || !p.status);
  const tbody = document.getElementById('myPresTbody');
  if (!done.length) {
    tbody.innerHTML = '<tr><td colspan="5" class="empty-cell">발표 이력이 없습니다</td></tr>';
    return;
  }

  // priceMap에 없는 발표종목 코드 추가 조회
  const missingCodes = [...new Set(
    done.slice(0, 6).filter(p => p.stock_code && !priceMap[p.stock_code]).map(p => p.stock_code)
  )];
  const mergedMap = { ...priceMap };
  if (missingCodes.length) {
    try {
      Object.assign(mergedMap, await fetchPriceMapByCodes(missingCodes));
    } catch(e) { console.error('발표종목 현재가 조회 오류:', e); }
  }

  tbody.innerHTML = done.slice(0, 6).map(p => {
    const topicName = formatPresentationTopicLabel(p, '—');
    const cur       = p.stock_code ? mergedMap[p.stock_code] : null;
    const curPrice  = cur?.price;
    const ret       = calcReturnRate(getPresentationReturnBase(p), curPrice);
    const catBadge  = p.category === 'industry' ? '<span class="industry-tag">산업</span>' : '<span class="stock-tag">기업</span>';
    return `<tr>
      <td class="muted" style="white-space:nowrap;font-size:12px;">${p.presented_at || '—'}</td>
      <td>${catBadge} <span style="font-weight:500;">${escapeHtml(topicName)}</span></td>
      <td>${presentationCloseLabel(p)}</td>
      <td>${curPrice ? curPrice.toLocaleString()+'원' : '—'}</td>
      <td class="${ret !== null ? rCls(ret) : ''}" style="font-weight:500;">
        ${ret !== null ? (ret>=0?'+':'')+ret.toFixed(1)+'%' : '—'}
      </td>
    </tr>`;
  }).join('');
}

// 하위 호환 (팝업 닫힐 때 호출되는 기존 함수명 유지)
async function renderMyPicks(me) {
  renderMyPicksData(me,await loadPersonalHomePicks(me.id));
}
async function renderMyPresentations(me) {
  await renderMyPresData(me,await loadMyPresentations(me.id),globalPriceMap);
}

// ════════════════════════════════════════
// 기존 함수들 (변경 없음)
// ════════════════════════════════════════

async function triggerAndRefresh() {
  const btn = document.getElementById('priceRefreshBtn');
  if (!btn || btn.disabled || document.sssPriceLoading || document.sssLoading) return;
  document.sssPriceLoading=true;
  btn.disabled = true;
  btn.setAttribute('aria-busy','true');
  try {
    const warning=await refreshPrices();
    toast(warning || '저장된 최신 현재가를 불러왔습니다.', 1800);
  } catch (error) {
    toast('현재가를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.');
  } finally {
    document.sssPriceLoading=false;
    btn.disabled = false;
    btn.removeAttribute('aria-busy');
  }
}

async function refreshPrices() {
  // Revalue balances, positions and the personal card from one consistent read.
  const core=await loadHomeAssets(fetchMemberStats(),getCurrentMember(),true);
  if(currentHomeDashboardData)Object.assign(currentHomeDashboardData,core);
  renderPicksTable(currentPicks,globalPriceMap,core.members);
  return document.getElementById('portfolioPriceCoverage').textContent;
}

function renderMetrics(members, picks, holdings = [], allTrades = []) {
  document.getElementById('memberCount').textContent = members.length + '명';


  const submitted = picks.length;
  const missing   = members.filter(m => !picks.find(p => p.member_id === m.id));
  const mobileMissing = document.getElementById('homeMonthlyIdeaMissing');
  if (mobileMissing) mobileMissing.textContent = missing.map(m => m.name + ' · 미등록').join(', ');
  const automatic = picks.filter(p => p._isCarryFallback);
  const directCount = submitted - automatic.length;
  document.getElementById('pickStatus').textContent = `${submitted} / ${members.length}`;
  const pickInfo=document.getElementById('pickMissing');
  pickInfo.innerHTML  = missing.length
    ? `<span class="badge b-warn">${missing.map(m=>escapeHtml(m.name)).join(', ')} 미등록${automatic.length ? ` · 자동 연장 ${automatic.length}명` : ''}</span>`
    : picks.some(p=>p.is_auto_pick) ? '<span class="badge b-sold">전원 등록</span>'
    : automatic.length
      ? `<span class="badge b-hold">직접 ${directCount}명 · 자동 연장 ${automatic.length}명</span>`
      : '<span class="badge b-sold">전원 직접 등록</span>';
  if(automatic.length){
    const names=members.filter(m=>automatic.some(p=>p.member_id===m.id)).map(m=>m.name);
    const details=document.createElement('details');
    const summary=document.createElement('summary');
    summary.textContent='탑픽 자동 연장 명단';
    details.append(summary,names.join(', '));
    pickInfo.append(details);
  }
}

function renderPicksTable(picks, prices, members = []) {
  const tbody = document.getElementById('picksTbody');
  const registered = new Set(picks.map(p => p.member_id));
  const missingRows = members.filter(m => !registered.has(m.id)).map(m =>
    `<tr><td>${escapeHtml(m.name)}</td><td colspan="7"><span class="badge b-warn">미등록</span></td></tr>`
  ).join('');
  if (!picks.length && !missingRows) {
    tbody.innerHTML = '<tr><td colspan="8" class="muted" style="text-align:center;padding:1.5rem;">이번 달 탑픽이 없습니다</td></tr>';
    return;
  }

  const withRate = picks.map(p => {
    const priceInfo = prices[p.stock_code];
    const curPrice  = priceInfo?.price;

    // 이번 달 추천 수익률 (price_at 기준)
    const recRate = calcReturnRate(p.price_at, curPrice);

    // 실질 보유 수익률 (buy_price 또는 buy_price_ref 기준)
    const refPrice = p.buy_price || p.buy_price_ref;
    let holdRate = null;
    if (p.status === 'hold' && curPrice && refPrice) {
      holdRate = calcReturnRate(refPrice, curPrice);
    } else if (p.status === 'sold') {
      holdRate = p.realized_return ?? null;
    }

    // 정렬 기준: 추천 수익률 우선, 없으면 실질 수익률
    const sortVal = recRate ?? holdRate;
    return { ...p, _recRate: recRate, _holdRate: holdRate, _sortVal: sortVal };
  }).sort((a, b) => {
    if (a._sortVal == null && b._sortVal == null) return 0;
    if (a._sortVal == null) return 1;
    if (b._sortVal == null) return -1;
    return b._sortVal - a._sortVal;
  });

  tbody.innerHTML = withRate.map((p, i) => {
    const priceInfo  = prices[p.stock_code];
    const curPrice   = priceInfo?.price;
    const dayChange  = priceInfo?.change;
    const recRate    = p._recRate;
    const holdRate   = p._holdRate;
    const refPrice   = p.price_at || p.buy_price || p.buy_price_ref;
    const upside     = p.target_price && (curPrice || refPrice)
      ? (((p.target_price - (curPrice||refPrice)) / (curPrice||refPrice)) * 100).toFixed(1)
      : null;
    const badgeHtml = '<span class="badge">탑픽</span>';
    const isCarried  = !!p.carried_from;
    const dayChangeEl = dayChange != null
      ? `<span style="font-size:11px;" class="${rCls(dayChange)}">${dayChange>=0?'+':''}${dayChange}%</span>`
      : '<span class="muted" style="font-size:11px;">-</span>';

    const origRate = null; // 탑픽 성과에는 실제 보유 원가를 섞지 않는다.

    // 수익률 셀
    let rateCell;
    if (recRate != null) {
      rateCell = `<span class="${rCls(recRate)}">${pct(recRate)}</span>`;
      if (isCarried && origRate != null) {
        rateCell += `<br><span style="font-size:11px;color:var(--muted);">(${pct(origRate)})</span>`;
      }
    } else if (holdRate != null) {
      rateCell = `<span class="${rCls(holdRate)}">${pct(holdRate)}</span>`;
    } else {
      rateCell = '<span class="muted">-</span>';
    }

    return `<tr>
      <td><div class="flex"><div class="avatar ${avCls[i%6]}">${(p.member_name||'').slice(0,2)}</div>${p.member_name}</div></td>
      <td style="font-weight:500;">${p.stock_name}<br><span style="font-size:11px;color:var(--muted);">${p.stock_code||''}${p._isCarryFallback ? ` · ${escapeHtml(automaticPickLabel(p))}` : ''}</span></td>
      <td>${refPrice ? won(refPrice) : '<span class="muted">-</span>'}${p._priceAdjusted ? '<br><small>무상증자 조정</small>' : ''}</td>
      <td>${curPrice ? won(curPrice) : '<span class="muted">-</span>'}</td>
      <td>${dayChangeEl}</td>
      <td>${rateCell}</td>
      <td style="color:var(--green);">${p.target_price ? won(p.target_price)+(upside?`<br><span style="font-size:11px;">(+${upside}%)</span>`:'') : '-'}</td>
      <td>${badgeHtml}</td>
    </tr>`;
  }).join('') + missingRows;
}

function renderMemberBars(members) {
  // 이번 달 탑픽 보유 현황 + 현재가로 실시간 수익률 계산
  const enriched = members.map(m => {
    const myPicks = allCurrentPicks.filter(p =>
      p.member_id === m.id && p.status === 'hold' && p.buy_price
    );
    let liveRate = null;
    if (myPicks.length) {
      let totalCost = 0, totalVal = 0;
      myPicks.forEach(p => {
        const cur = globalPriceMap[p.stock_code]?.price;
        if (cur && p.buy_quantity) {
          totalCost += p.buy_price * p.buy_quantity;
          totalVal  += cur * p.buy_quantity;
        }
      });
      if (totalCost > 0) liveRate = (totalVal - totalCost) / totalCost * 100;
    }
    // 확정 수익률(return_rate)이 있으면 우선, 없으면 실시간으로 표시
    const displayRate = m.return_rate !== 0 ? m.return_rate : (liveRate ?? m.return_rate);
    const isLive      = m.return_rate === 0 && liveRate !== null;
    return { ...m, displayRate, isLive };
  });

  const sorted = [...enriched].sort((a, b) => b.displayRate - a.displayRate);
  const maxAbs = Math.max(...sorted.map(m => Math.abs(m.displayRate)), 1);

  document.getElementById('memberBars').innerHTML = sorted.map((m, i) => {
    const w   = Math.round(Math.abs(m.displayRate) / maxAbs * 100);
    const tip = m.isLive
      ? `<span style="font-size:10px;color:var(--muted);margin-left:2px;">평가</span>`
      : '';
    return `<div style="display:flex;align-items:center;gap:10px;padding:7px 10px;background:var(--bg);border-radius:var(--r-md);">
      <div class="avatar ${avCls[i%6]}" style="width:28px;height:28px;font-size:11px;">${m.name.slice(0,2)}</div>
      <div style="font-size:13px;font-weight:500;width:52px;flex-shrink:0;">${m.name}</div>
      <div style="flex:1;height:6px;background:var(--border);border-radius:4px;overflow:hidden;">
        <div class="prog-bar ${m.displayRate>=0?'bar-up':'bar-dn'}" style="width:${w}%;"></div>
      </div>
      <div class="${rCls(m.displayRate)}" style="font-size:12px;min-width:46px;text-align:right;">
        ${pct(m.displayRate)}${tip}
      </div>
    </div>`;
  }).join('');
}

function renderNotices(members) {
  const items = [];
  members.filter(m => m.return_rate < 0).forEach(m =>
    items.push(`<div class="notice"><div class="nd nd-info"></div>${escapeHtml(m.name)}님 누적 ${pct(m.return_rate)} · 손실 중</div>`)
  );
  document.getElementById('notices').innerHTML = items.length
    ? items.join('') : '<div class="notice"><div class="nd nd-ok"></div>누적 손실 참여자 없음</div>';
}

function renderTradesTable(trades) {
  const tbody = document.getElementById('tradesTbody');
  if (!trades.length) {
    tbody.innerHTML = '<tr><td colspan="7" class="muted" style="text-align:center;padding:1.5rem;">매매 내역이 없습니다</td></tr>';
    return;
  }
  tbody.innerHTML = trades.map(t => {
    const d = new Date(t.traded_at);
    const ds = `${d.getMonth()+1}/${d.getDate()} ${d.getHours().toString().padStart(2,'0')}:${d.getMinutes().toString().padStart(2,'0')}`;
    return `<tr>
      <td class="muted">${ds}</td>
      <td>${t.members?.name||'-'}</td>
      <td style="font-weight:500;">${t.stock_name}</td>
      <td>${statusBadge(t.trade_type)}</td>
      <td>${won(t.price)}</td>
      <td>${t.quantity}주</td>
      <td>${won(t.price*t.quantity)}</td>
    </tr>`;
  }).join('');
}

document.sssInitialLoad = init().then(loaded => {
  if (new URLSearchParams(location.search).get('action') === 'presentation') {
    openPresModal();
  }
  return loaded;
});

// HTML event handlers and calls from other frames.
Object.assign(window, {
  setTopPresentationReturnScope,
  reloadHomeDashboard,
  renderMyPicks,
  renderMyPresentations,
  triggerAndRefresh,
  renderMetrics
});
