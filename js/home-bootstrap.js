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
    sb.from('presentations')
      .select('*, members(name)')
      .not('presented_at', 'is', null)
      .order('presented_at', { ascending: false, nullsFirst: false })
      .order('created_at', { ascending: false })
      .limit(12),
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
