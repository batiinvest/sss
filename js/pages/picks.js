import { investmentQueries } from '../repositories/picks.js?v=a3f698b0fdbc';

let allPicks = [];
let members  = [];
let selMonth = currentMonth();
let investmentPriceMap = {};
let investmentTrades = [];
let holdingSortKey = 'currentValue';
let holdingSortDirection = 'desc';
let investmentSearchTerm = '';
let activeInvestmentView = 'holding';
let investmentDetailId = null;
let investmentDetailReturnFocus = null;
const investmentViews = ['holding', 'completed'];

function recentMonthsFrom(month, count = 8) {
  const [year, mon] = String(month || currentMonth()).split('-').map(Number);
  if (!year || !mon) return [currentMonth()];

  const months = [];
  for (let i = 0; i < count; i++) {
    const d = new Date(year, mon - 1 - i, 1);
    months.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
  }
  return months;
}

async function reloadPicksData() {
  [allPicks, investmentTrades, members] = await Promise.all([fetchTradePositions(), fetchAllTrades(), fetchMembers({strict:true})]);
  const codes = [...new Set(allPicks.map(p => p.stock_code).filter(Boolean))];
  investmentPriceMap = await investmentQuotes(codes,displayPrices(codes,()=>fetchCurrentPrices(codes)));
}

let holdingDeskAccess=null;
function holdingDeskButtons(row){
 const member=row.member_id,code=row.stock_code;
 if(!holdingDeskAccess||(!holdingDeskAccess.admin&&holdingDeskAccess.me!==member)||!/^[a-f0-9-]{36}$/i.test(member)||!/^[0-9A-Z]{6}$/.test(code))return '';
 return '<div style="display:flex;gap:6px;margin:5px 0">'+['buy','sell'].map(side=>
   '<button type="button" class="btn" style="min-height:34px;padding:6px 10px;color:'+(side==='buy'?'#d64049':'#2473d5')+'" data-desk-route="members?member='+member+'&amp;code='+code+'&amp;side='+side+'">'+(side==='buy'?'매수':'매도')+'</button>').join('')+'</div>';
}
document.addEventListener('click',e=>{
 const button=e.target.closest('[data-desk-route]');
 if(button)navigateToAppRoute(button.dataset.deskRoute);
});
async function init() {
  const session = await requireAuth();
  if (!session) return;
  const legacyParams = new URLSearchParams(location.search);
  if (legacyParams.get('view') === 'ideas' || legacyParams.get('action') === 'new') {
    navigateToAppRoute('top-picks?' + legacyParams.toString()); return;
  }
  document.getElementById('db-banner')?.remove();
  const access=(async()=>{try{
    const {data}=await investmentQueries.access();
    if(data)holdingDeskAccess={admin:data.admin,me:data.me};
    investBadge(data);
  }catch{}})();

  // 조회 화면은 DB를 변경하지 않는다. 이월 항목은 화면에서만 합성한다.
  [members, allPicks, investmentTrades] = await Promise.all([
    fetchMembers({strict:true}),
    fetchTradePositions(),
    fetchAllTrades(),
  ]);
  const quoteCodes=[...new Set(allPicks.map(p=>p.stock_code).filter(Boolean))];
  [investmentPriceMap] = await Promise.all([investmentQuotes(quoteCodes,displayPrices(quoteCodes,()=>fetchCurrentPrices(quoteCodes))),access]);
  window.sssResume=async()=>{
    await reloadPicksData();
    applyFilter();
  };

  const flt = document.getElementById('filterMember');
  members.forEach(m => {
    flt.innerHTML += `<option value="${escapeHtml(m.id)}">${escapeHtml(m.name)}</option>`;
  });
  document.getElementById('mobileInvestmentMember').innerHTML = '<option value="">전체 담당자</option>' + members.map(member =>
    `<option value="${escapeHtml(member.id)}">${escapeHtml(member.name)}</option>`
  ).join('');

  const params = new URLSearchParams(location.search);
  activeInvestmentView = investmentViews.includes(params.get('view')) ? params.get('view') : 'holding';
  const search = params.get('search');
  if (search) {
    investmentSearchTerm = search.trim().toLowerCase();
    document.getElementById('investmentSearch').value = search;
    toggleStockQuery(true);
  }

  buildMonthTabs();
  renderMonthPicks(selMonth);
  renderHistory(allPicks.filter(matchesInvestmentFilters));
  renderInvestmentWorkspace();
  setInvestmentView(activeInvestmentView, { updateRoute: false });

  // 탑픽 제출 후 목록 자동 갱신
  ModalPick.mount();
  ModalPick._onSubmit = async () => {
    await reloadPicksData();
    buildMonthTabs();
    renderMonthPicks(selMonth);
    applyFilter();
  };

  const detailId = params.get('id');
  if (detailId) openInvestmentDetail(detailId, params.get('month') || '');

  if (params.get('action') === 'new') {
    const presentationId = params.get('presentation');
    if (presentationId) await openPickFromPresentation(presentationId);
    else openPickForm();
  }
}

// ── 월 탭
function buildMonthTabs() {
  const months = [...new Set([
    ...recentMonthsFrom(currentMonth(), 8),
    ...allPicks.map(p => p.month),
    selMonth,
  ].filter(Boolean))].sort().reverse();
  const visibleMonths = months.slice(0, 8);
  if (!visibleMonths.includes(selMonth)) {
    visibleMonths.pop();
    visibleMonths.unshift(selMonth);
  }
  document.getElementById('monthTabs').innerHTML = visibleMonths.map(m => {
    const label = m.replace('-','년 ') + '월';
    return `<button type="button" class="tab ${m===selMonth?'active':''}" aria-pressed="${m===selMonth?'true':'false'}" onclick="switchMonth('${m}',this)">${label}</button>`;
  }).join('');
}

async function switchMonth(month, el) {
  selMonth = month;
  document.querySelectorAll('#monthTabs .tab').forEach(t => t.classList.remove('active'));
  el?.classList.add('active');
  document.getElementById('monthPicksTbody').innerHTML = '<tr><td colspan="9" class="empty-cell">불러오는 중...</td></tr>';

  await reloadPicksData();
  buildMonthTabs();
  renderMonthPicks(month);
  applyFilter();
}

function investmentState(pick) {
  if (pick.status === 'sold') return { key: 'sold', label: '매도 완료', cls: 'b-sold' };
  if (Number(pick.buy_quantity) > 0 || Number(pick.buy_price) > 0) return { key: 'investing', label: '보유 중', cls: 'b-buy' };
  return { key: 'waiting', label: '탑픽', cls: 'b-warn' };
}

function investmentCurrentPrice(pick) {
  if (pick._corporatePosition && Object.prototype.hasOwnProperty.call(pick, 'currentPrice')) return pick.currentPrice;
  return investmentPriceMap[pick.stock_code]?.price || null;
}

function investmentBuyPrice(pick) {
  return Number(pick?.buy_price || pick?.price_at || pick?.buy_price_ref || 0) || null;
}

function investmentReturn(pick) {
  if (pick.status === 'sold' && pick.realized_return != null) return Number(pick.realized_return);
  const current = investmentCurrentPrice(pick);
  const buy = investmentBuyPrice(pick);
  return current && buy ? (current - buy) / buy * 100 : null;
}

function automaticPickLabel(pick) {
  if (!pick?._isCarryFallback) return '';
  const sourceMonth = String(pick.carried_from || '').replace('-', '년 ');
  return sourceMonth ? `자동 연장 · ${sourceMonth}월부터` : '자동 연장';
}

function partitionInvestmentItems(month, sourcePicks = allPicks, activeMembers = members) {
  const activeMemberIds = new Set((activeMembers || []).map(member => member.id));
  const directMonthPicks = (sourcePicks || []).filter(pick => pick.month === month);
  const effectiveMonthPicks = buildCarryForwardPicks(
    month,
    directMonthPicks,
    sourcePicks || [],
    { activeMemberIds }
  );
  return {
    ideas: [],
    holding: (sourcePicks || [])
      .filter(pick => investmentState(pick).key === 'investing'),
    completed: (sourcePicks || [])
      .filter(pick => investmentState(pick).key === 'sold')
      .sort((a, b) => String(b.month || '').localeCompare(String(a.month || ''))),
  };
}

function resolveLatestInvestmentChainPick(pick, sourcePicks = allPicks) {
  if (!pick) return null;
  if (pick._corporatePosition) return pick;
  const memberKey = String(pick.member_id || '');
  const stockCode = String(pick.stock_code || '').trim().toUpperCase();
  const stockName = String(pick.stock_name || '').trim().toLowerCase();
  const originMonth = String(pick.carried_from || pick.month || '');
  const sameChain = (sourcePicks || []).filter(candidate => {
    if (!candidate || String(candidate.member_id || '') !== memberKey) return false;
    const sameStock = stockCode
      ? String(candidate.stock_code || '').trim().toUpperCase() === stockCode
      : String(candidate.stock_name || '').trim().toLowerCase() === stockName;
    return sameStock && String(candidate.carried_from || candidate.month || '') === originMonth;
  });
  return sameChain.sort((a, b) => comparePickRecency(b, a))[0] || pick;
}

function investmentCardMarkup(pick, mode) {
  const state = investmentState(pick);
  const current = investmentCurrentPrice(pick);
  const buy = investmentBuyPrice(pick);
  const quantity = Number(pick.buy_quantity || 0);
  const id = pick.pick_id || pick.id;
  const displayMonth = pick._isCarryFallback ? (pick.month || '') : '';
  const open = `openInvestmentDetail('${escapeHtml(id)}','${escapeHtml(displayMonth)}')`;
  const stockName = escapeHtml(pick.stock_name || '종목 미입력');
  const stockMeta = [pick.member_name || '담당자 미정', pick.stock_code || '', pick._isCarryFallback ? automaticPickLabel(pick) : '',
    typeof corporatePositionLabel === 'function' ? corporatePositionLabel(pick) : '']
    .filter(Boolean).map(escapeHtml).join(' · ');

  const heading = `<span class="investment-stage-card-head"><span><strong>${stockName}</strong><small>${stockMeta}</small></span><span class="badge ${state.cls}">${state.label}</span></span>`;
  const tone = value => value == null || value === 0 ? '' : value > 0 ? 'up' : 'dn';
  const price = value => Number(value).toLocaleString('ko-KR') + '원';
  function position(secondLabel, secondValue, results) {
    return `<button type="button" class="investment-stage-card stock-position" onclick="${open}">
      ${heading}
      <span class="position-prices">
        <span>평균 매수가<strong>${buy ? price(buy) : '—'}</strong></span>
        <span>${secondLabel}<strong>${secondValue}</strong></span>
      </span>
      <span class="position-results">${results}</span>
      <span class="position-link">상세 보기 →</span>
    </button>`;
  }
  if (mode === 'completed') {
    const realized = pick.realized_return == null ? null : Number(pick.realized_return);
    return position('매도가', pick.sell_price ? price(pick.sell_price) : '—',
      `<span>탑픽 월<strong>${pick.month ? escapeHtml(pick.month.replace('-', '년 '))+'월' : '—'}</strong></span>
       <span>확정 수익률<strong class="position-rate ${tone(realized)}">${realized == null ? '—' : pct(realized)}</strong></span>`);
  }
  const rate = investmentReturn(pick);
  if (mode === 'holding') {
    const profit = buy && current && quantity ? (current - buy) * quantity : null;
    const profitText = profit === null ? '평가 대기' : (profit >= 0 ? '+' : '') + price(profit);
    return position('현재가', current ? price(current) : '평가 대기',
      `<span>보유수량<strong>${quantity.toLocaleString('ko-KR')}주</strong></span>
       <span>평가손익<strong class="${tone(profit)}">${profitText}</strong></span>
       <span>수익률<strong class="position-rate ${tone(rate)}">${rate == null ? '—' : pct(rate)}</strong></span>`);
  }

  const target = Number(pick.target_price || 0) || null;
  const upside = target && current ? (target - current) / current * 100 : null;
  return `<button type="button" class="investment-stage-card" onclick="${open}">
    <span class="investment-stage-card-head"><span><strong>${stockName}</strong><small>${stockMeta}</small></span><span class="badge ${state.cls}">${state.label}</span></span>
    <span class="investment-stage-metrics">
      <span>기준가<strong>${buy ? buy.toLocaleString('ko-KR') + '원' : '—'}</strong></span>
      <span>현재가<strong>${current ? Number(current).toLocaleString('ko-KR') + '원' : '—'}</strong></span>
      <span>목표가<strong>${target ? target.toLocaleString('ko-KR') + '원' : '—'}</strong></span>
    </span>
    <span class="investment-stage-card-reason">${escapeHtml(pick.reason || '투자 의견이 아직 입력되지 않았습니다.')}</span>
    <span class="investment-stage-card-foot">${upside === null ? `${(pick.month || '').replace('-', '년 ')}월` : `목표가까지 ${upside >= 0 ? '+' : ''}${upside.toFixed(1)}%`}<span>상세 보기 →</span></span>
  </button>`;
}

function renderInvestmentStage(items, containerId, mode) {
  const container = document.getElementById(containerId);
  if (!container) return;
  if (!items.length) {
    const empty = mode === 'ideas'
      ? ['이번 달 탑픽이 없습니다.', '새 탑픽을 등록하거나 보유 중 탭을 확인하세요.', '탑픽 등록', 'openPickForm()']
      : mode === 'holding'
        ? ['현재 보유 중인 종목이 없습니다.', '매수 거래를 등록하면 이곳에서 수량과 평가 현황을 확인할 수 있습니다.', '매수 주문', "navigateToAppRoute('members?desk=1&side=buy')"]
        : ['매도 완료 내역이 없습니다.', '매도가 완료되면 확정 성과가 이곳에 쌓입니다.', '매수 주문', "navigateToAppRoute('members?desk=1&side=buy')"];
    container.innerHTML = `<div class="investment-stage-empty"><strong>${empty[0]}</strong><p>${empty[1]}</p><button type="button" class="btn" onclick="${empty[3]}">${empty[2]}</button></div>`;
    return;
  }
  container.innerHTML = items.map(pick => {
    const card=investmentCardMarkup(pick,mode);
    const buttons=mode==='holding'?holdingDeskButtons(pick):'';
    return buttons?'<div class="iv-position">'+card+buttons+'</div>':card;
  }).join('');
}

function setHoldingSort(key) {
  holdingSortDirection = holdingSortKey === key && holdingSortDirection === 'desc' ? 'asc' : 'desc';
  holdingSortKey = key;
  renderInvestmentWorkspace();
}

function renderHoldingTable(rows) {
  const money = value => value === null || value === undefined ? '평가 대기' : Math.round(value).toLocaleString('ko-KR') + '원';
  const body = document.getElementById('investmentHoldingTableBody');
  const sorted = sortPortfolioHoldings(rows, holdingSortKey, holdingSortDirection);
  body.innerHTML = sorted.length ? sorted.map(row => '<tr>' +
    '<td><strong>' + escapeHtml(row.stock_name || '종목 미정') + '</strong><small>' + escapeHtml(row.stock_code || '') + '</small><small>' + escapeHtml(corporatePositionLabel(row)) + '</small>'+holdingDeskButtons(row)+'</td>' +
    '<td>' + escapeHtml(row.member_name) + '</td>' +
    '<td>' + row.quantity.toLocaleString('ko-KR') + '주</td>' +
    '<td>' + money(row.buyPrice) + '</td><td>' + money(row.currentPrice) + '</td>' +
    '<td>' + money(row.currentValue) + '</td>' +
    '<td class="' + (row.returnRate === null ? '' : row.returnRate >= 0 ? 'up' : 'dn') + '">' + (row.returnRate === null ? '평가 대기' : (row.returnRate >= 0 ? '+' : '') + row.returnRate.toFixed(1) + '%') + '</td>' +
    '<td class="' + (row.pnl === null ? '' : row.pnl >= 0 ? 'up' : 'dn') + '">' + money(row.pnl) + '</td>' +
    '<td><button type="button" class="btn" data-holding-id="' + escapeHtml(String(row.pick_id || row.id)) + '" aria-label="' + escapeHtml(row.stock_name || '종목') + ' 상세 보기">보기</button></td></tr>').join('')
    : '<tr><td colspan="9" class="empty-cell">조건에 맞는 보유종목이 없습니다.</td></tr>';
  body.querySelectorAll('[data-holding-id]').forEach(button => {
    button.onclick = () => openInvestmentDetail(button.dataset.holdingId);
  });
  document.querySelectorAll('[data-holding-sort]').forEach(header => {
    header.setAttribute('aria-sort', header.dataset.holdingSort === holdingSortKey
      ? holdingSortDirection === 'asc' ? 'ascending' : 'descending' : 'none');
  });
}

function renderInvestmentFundSummary(snapshot) {
  const money = value => value === null ? '평가 대기' : Math.round(value).toLocaleString('ko-KR') + '원';
  const stockCount = snapshot.allocations.filter(row => row.type === 'holding').length;
  document.getElementById('investmentFundSummary').innerHTML =
    '<div class="fund-summary-grid">' + [
      ['총자산', money(snapshot.totalAsset)],
      ['현금', money(snapshot.cash)],
      ['전체 평가손익', money(snapshot.unrealizedPnl)],
      ['보유 구성', stockCount + '종목 · ' + snapshot.holdingCount + '건'],
    ].map(([label, value]) => '<div><span>' + label + '</span><strong>' + escapeHtml(value) + '</strong></div>').join('') +
    '</div><details class="info-note"><summary>ⓘ 전체 참여자 기준</summary>필터 적용 전 · ' +
    escapeHtml(portfolioPriceAsOf(snapshot.positions, investmentPriceMap)) + '</details>' +
    '<div class="fund-price-note" role="status">'+escapeHtml(globalThis.SssPerformance?.quoteWarning(snapshot.positions,investmentPriceMap)||
    (snapshot.hasCompletePricing?'':'일부 현재가가 없어 전체 평가를 기다리고 있습니다.'))+'</div>';
}

function renderInvestmentWorkspace() {
  const ideaMonth = currentMonth();
  const partition = partitionInvestmentItems(ideaMonth, allPicks, members);
  const snapshot = buildPortfolioSnapshot(members, allPicks, investmentTrades, investmentPriceMap);
  partition.holding = portfolioHoldingRows(snapshot, members);
  renderInvestmentFundSummary(snapshot);
  globalThis.SssCharts?.portfolio(snapshot,members);
  const visible = {
    ideas: partition.ideas.filter(matchesInvestmentFilters),
    holding: partition.holding.filter(matchesInvestmentFilters),
    completed: partition.completed.filter(matchesInvestmentFilters),
  };
  document.getElementById('investmentIdeasCount').textContent = visible.ideas.length;
  const stage=document.getElementById('stockStage');
  stage.value=activeInvestmentView;
  stage.options[0].textContent='보유 중 '+visible.holding.length;
  stage.options[1].textContent='매도 완료 '+visible.completed.length;
  document.getElementById('stockFind').classList.toggle('has-query',!!investmentSearchTerm);
  document.querySelector('.mobile-filter-toggle').textContent=document.getElementById('filterMember').value?'필터 적용':'필터';
  document.getElementById('investmentHoldingCount').textContent = visible.holding.length;
  document.getElementById('investmentCompletedCount').textContent = visible.completed.length;
  renderInvestmentStage(visible.ideas, 'investmentIdeasList', 'ideas');
  renderInvestmentStage(visible.holding, 'investmentHoldingList', 'holding');
  renderHoldingTable(visible.holding);
  renderInvestmentStage(visible.completed, 'investmentCompletedList', 'completed');
  const summary = activeInvestmentView === 'ideas'
    ? `${ideaMonth.replace('-', '년 ')}월 · 탑픽 ${visible.ideas.length}건`
    : activeInvestmentView === 'holding'
      ? `보유 내역 ${visible.holding.length}건 · 전체 ${snapshot.holdingCount}건`
      : `매도 완료 기록 ${visible.completed.length}건`;
  document.getElementById('investmentViewSummary').textContent = summary;
}

function syncInvestmentViewRoute(view) {
  const params = new URLSearchParams(location.search);
  if (view === 'ideas') params.delete('view');
  else params.set('view', view);
  params.delete('v');
  const route = `picks${params.toString() ? `?${params.toString()}` : ''}`;
  if (window.parent !== window && typeof window.parent.replaceRouteState === 'function') {
    window.parent.replaceRouteState(route);
  } else {
    history.replaceState(null, '', `${location.pathname}${params.toString() ? `?${params.toString()}` : ''}`);
  }
}

function setInvestmentView(view, { updateRoute = true, focus = false } = {}) {
  activeInvestmentView = investmentViews.includes(view) ? view : 'holding';
  document.querySelectorAll('[data-investment-view]').forEach(tab => {
    const selected = tab.dataset.investmentView === activeInvestmentView;
    tab.setAttribute('aria-selected', String(selected));
    tab.tabIndex = selected ? 0 : -1;
    if (selected && focus) tab.focus();
  });
  const panelMap = {
    ideas: 'investmentPanelIdeas',
    holding: 'investmentPanelHolding',
    completed: 'investmentPanelCompleted',
  };
  Object.entries(panelMap).forEach(([key, id]) => {
    document.getElementById(id).hidden = key !== activeInvestmentView;
  });
  renderInvestmentWorkspace();
  if (updateRoute) syncInvestmentViewRoute(activeInvestmentView);
}

function renderInvestmentCards(picks, containerId, emptyMessage) {
  const container = document.getElementById(containerId);
  if (!container) return;
  if (!picks.length) {
    container.innerHTML = `<div class="mobile-empty-state"><strong>${escapeHtml(emptyMessage)}</strong><span>필터를 초기화하거나 탑픽을 등록해 보세요.</span><button type="button" class="btn btn-primary" onclick="navigateToAppRoute('members?desk=1&side=buy')">매수·매도 주문</button></div>`;
    return;
  }
  container.innerHTML = picks.map(pick => {
    const state = investmentState(pick);
    const current = investmentCurrentPrice(pick);
    const buy = investmentBuyPrice(pick);
    const rate = investmentReturn(pick);
    const quantity = Number(pick.buy_quantity || 0);
    const profit = buy && current && quantity ? (current - buy) * quantity : null;
    const id = pick.pick_id || pick.id;
    const displayMonth = pick._isCarryFallback ? (pick.month || '') : '';
    return `<button type="button" class="mobile-stock-card" onclick="openInvestmentDetail('${escapeHtml(id)}','${escapeHtml(displayMonth)}')">
      <span class="mobile-stock-card-head"><strong>${escapeHtml(pick.stock_name || '종목 미입력')}</strong><span class="badge ${state.cls}">${state.label}</span></span>
      <span class="mobile-stock-card-meta">${escapeHtml(pick.member_name || '담당자 미정')} · ${escapeHtml(pick.stock_code || '')}${pick._isCarryFallback ? ` · ${escapeHtml(automaticPickLabel(pick))}` : ''}</span>
      <span class="mobile-stock-card-metrics">
        <span>평균 매수가<strong>${buy ? buy.toLocaleString('ko-KR') + '원' : '—'}</strong></span>
        <span>현재가<strong>${current ? Number(current).toLocaleString('ko-KR') + '원' : '—'}</strong></span>
        <span>수익률<strong class="${rate === null ? '' : rate >= 0 ? 'up' : 'dn'}">${rate === null ? '—' : pct(rate)}</strong></span>
      </span>
      <span class="mobile-stock-card-foot">${profit === null ? '평가손익 계산 전' : `평가손익 ${profit >= 0 ? '+' : ''}${Number(profit).toLocaleString('ko-KR')}원`} · ${escapeHtml((pick.month || '').replace('-', '년 ') + (pick.month ? '월' : ''))}</span>
    </button>`;
  }).join('');
}

function renderMonthPicks(month) {
  const activeMemberIds = new Set((members || []).map(m => m.id));
  const currentPicks = allPicks.filter(p => p.month === month);
  const picks = buildCarryForwardPicks(month, currentPicks, allPicks, { activeMemberIds })
    .filter(matchesInvestmentFilters);
  const tbody = document.getElementById('monthPicksTbody');
  if (!picks.length) {
    tbody.innerHTML = `<tr><td colspan="9" class="empty-cell">${month} 투자 기록 없음</td></tr>`;
    document.getElementById('reasonCards').innerHTML = '';
    renderInvestmentCards([], 'mobileMonthInvestments', `${month.replace('-', '년 ')}월 투자 기록이 없습니다.`);
    return;
  }
  renderInvestmentCards(picks, 'mobileMonthInvestments', '이번 달 투자 기록이 없습니다.');
  tbody.innerHTML = picks.map((p, i) => {
    const r = p.realized_return;
    const buy = investmentBuyPrice(p);
    const upside = p.target_cap && p.current_cap
      ? (((p.target_cap - p.current_cap) / p.current_cap) * 100).toFixed(1) : null;
    const badgeHtml = p.status==='sold'
      ? statusBadge('sold') : statusBadge('hold');
    return `<tr>
      <td><div class="flex"><div class="avatar ${avCls[i%6]}">${escapeHtml((p.member_name||'').slice(0,2))}</div>${escapeHtml(p.member_name)}</div></td>
      <td style="font-weight:500;">${escapeHtml(p.stock_name)}<br><span style="font-size:11px;color:var(--muted);">${escapeHtml(p.stock_code||'')}${p._isCarryFallback ? ` · ${escapeHtml(automaticPickLabel(p))}` : p.carried_from ? ` · ${escapeHtml(p.carried_from.replace('-','년 '))}월 이월` : ''}</span></td>
      <td><span class="badge b-hold">${p.market||'KOSPI'}</span></td>
      <td>${won(buy)}</td>
      <td>${won(p.sell_price)}</td>
      <td class="${rCls(r)}">${pct(r)}</td>
      <td style="color:var(--green);">${won(p.target_price)}</td>
      <td>${upside ? `<span style="color:var(--green);">+${upside}%</span>` : '-'}</td>
      <td>${badgeHtml}</td>
    </tr>`;
  }).join('');

  document.getElementById('reasonCards').innerHTML = picks.map(p => `
    <div style="background:var(--bg);border-radius:var(--r-md);padding:12px 14px;">
      <div style="font-size:13px;font-weight:500;margin-bottom:4px;">${escapeHtml(p.member_name)} · ${escapeHtml(p.stock_name)}
        ${p.stock_code ? `<span style="font-size:11px;color:var(--muted);font-weight:400;">(${escapeHtml(p.stock_code)})</span>` : ''}
        ${p._isCarryFallback ? `<span class="badge b-hold" style="margin-left:4px;">${escapeHtml(automaticPickLabel(p))}</span>` : ''}
      </div>
      <div style="font-size:12px;color:var(--muted);line-height:1.7;">${escapeHtml(p.reason||'사유 미입력')}</div>
    </div>`).join('');
}

function renderHistory(filtered) {
  const picks = filtered || allPicks;
  const tbody = document.getElementById('historyTbody');
  if (!picks.length) {
    tbody.innerHTML = '<tr><td colspan="9" class="empty-cell">데이터 없음</td></tr>';
    renderInvestmentCards([], 'mobileInvestmentHistory', '조건에 맞는 투자 기록이 없습니다.');
    return;
  }
  renderInvestmentCards(picks, 'mobileInvestmentHistory', '투자 이력이 없습니다.');
  tbody.innerHTML = picks.map((p, i) => {
    const r = p.realized_return;
    const badgeHtml = p.status==='sold'
      ? statusBadge('sold') : statusBadge('hold');
    return `<tr>
      <td class="muted">${(p.month||'').replace('-','년 ')}월</td>
      <td><div class="flex"><div class="avatar ${avCls[i%6]}">${escapeHtml((p.member_name||'').slice(0,2))}</div></div></td>
      <td style="font-weight:500;">${escapeHtml(p.stock_name)}</td>
      <td class="muted">${escapeHtml(p.market||'')}</td>
      <td>${won(p.buy_price)}</td>
      <td>${won(p.sell_price)}</td>
      <td class="${rCls(r)}">${pct(r)}</td>
      <td>${badgeHtml}</td>
      <td style="font-size:12px;color:var(--muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:200px;">${escapeHtml(p.reason||'-')}</td>
    </tr>`;
  }).join('');
}

function applyFilter() {
  renderMonthPicks(selMonth);
  renderHistory(allPicks.filter(matchesInvestmentFilters));
  renderInvestmentWorkspace();
}

function matchesInvestmentFilters(p) {
  const memberId = document.getElementById('filterMember').value;
  const haystack = [p.stock_name, p.stock_code, p.member_name, p.reason].filter(Boolean).join(' ').toLowerCase();
  return (!memberId || p.member_id === memberId) &&
    (!investmentSearchTerm || haystack.includes(investmentSearchTerm));
}

// picks.html: ModalPick(modal-pick.js)으로 위임
function openPickForm(options = {}) {
  ModalPick.open({ month: currentMonth(), ...options });
}

async function openPickFromPresentation(presentationId) {
  const { data: presentation, error } = await investmentQueries.presentation(presentationId);
  if (error || !presentation) {
    toast('연결할 발표종목을 찾지 못했습니다.');
    openPickForm();
    return;
  }
  if (isFreePresentation(presentation)) {
    toast('기타 발표입니다. 투자종목은 종목을 선택해 별도로 등록해 주세요.');
    return;
  }
  const stockName = parsePresentationStockName(presentation);
  let stock = null;
  if (presentation.stock_code) {
    const { data } = await investmentQueries.stock(presentation.stock_code);
    stock = data || null;
  }
  if (!stock && stockName.length >= 2) {
    const matches = await searchStockPrices(stockName, 5);
    stock = matches.find(item => item.stock_name === stockName) || matches[0] || null;
  }
  openPickForm({
    prefill: {
      stock_name: stock?.stock_name || stockName,
      stock_code: stock?.stock_code || presentation.stock_code || '',
      market: stock?.market || 'KOSPI',
      price: stock?.price || null,
      market_cap: stock?.market_cap || null,
      target_cap: presentation.target_cap || null,
      reason: presentation.reason || '',
      source_presentation_id: presentation.id,
    }
  });
}

function toggleStockQuery(open) {
  const button=document.getElementById('stockFind');
  const show=open ?? button.getAttribute('aria-expanded')!=='true';
  button.setAttribute('aria-expanded',String(show));
  document.getElementById('stockQuery').classList.toggle('show-query',show);
  if(show && open===undefined) document.getElementById('investmentSearch').focus();
}
function toggleInvestmentFilters() {
  const panel = document.getElementById('investmentMobileFilters');
  const button = document.querySelector('.mobile-filter-toggle');
  const willOpen = panel.hidden;
  panel.hidden = !willOpen;
  button.setAttribute('aria-expanded', String(willOpen));
}

function applyMobileInvestmentFilters() {
  document.getElementById('filterMember').value = document.getElementById('mobileInvestmentMember').value;
  applyFilter();
}

function resetInvestmentFilters() {
  investmentSearchTerm = '';
  document.getElementById('investmentSearch').value = '';
  document.getElementById('mobileInvestmentMember').value = '';
  document.getElementById('filterMember').value = '';
  applyFilter();
}

async function openInvestmentDetail(id, displayMonth = '') {
  const activeMemberIds = new Set((members || []).map(member => member.id));
  const effectivePicks = displayMonth
    ? buildCarryForwardPicks(
        displayMonth,
        allPicks.filter(item => item.month === displayMonth),
        allPicks,
        { activeMemberIds }
      )
    : [];
  let pick = effectivePicks.find(item => String(item.pick_id || item.id) === String(id));
  if (!pick && displayMonth) {
    toast('해당 월의 자동 연장 상태가 변경되었습니다. 최신 목록을 확인해 주세요.');
    return;
  }
  const rawPick = allPicks.find(item => String(item.pick_id || item.id) === String(id));
  const holding = activeInvestmentView === 'holding' && !displayMonth
    ? portfolioHoldingRows(buildPortfolioSnapshot(members, allPicks, investmentTrades, investmentPriceMap), members)
      .find(item => String(item.pick_id || item.id) === String(id))
    : null;
  pick = pick || holding || resolveLatestInvestmentChainPick(rawPick, allPicks);
  if (!pick) {
    // Old shared links to an unpurchased idea still reach the separate top-pick page.
    const { data: idea, error } = await investmentQueries.idea(id);
    if (!error && idea) navigateToAppRoute('top-picks?id=' + encodeURIComponent(id));
    else toast('투자 기록을 찾을 수 없습니다.');
    return;
  }
  const detailToken = String(id) + '|' + String(displayMonth || pick.month || '');
  investmentDetailId = detailToken;
  investmentDetailReturnFocus = document.activeElement;
  const modal = document.getElementById('investmentDetailModal');
  document.getElementById('investmentDetailTitle').textContent = pick.stock_name || '투자 상세';
  document.getElementById('investmentDetailSubtitle').textContent = [
    pick.stock_code,
    pick.member_name,
    pick.month,
    pick._isCarryFallback ? automaticPickLabel(pick) : '',
  ].filter(Boolean).join(' · ');
  modal.classList.add('open');
  document.body.style.overflow = 'hidden';
  modal.querySelector('.detail-close').focus();
  const detailBody = document.getElementById('investmentDetailBody');
  const detailShareButton = document.getElementById('investmentShareBtn');
  const detailBuyButton = document.getElementById('investmentBuyBtn');
  const detailSellButton = document.getElementById('investmentSellBtn');
  detailBody.innerHTML = '<div class="detail-loading" role="status">투자 상세와 거래 내역을 불러오는 중...</div>';
  detailShareButton.disabled = true;
  detailShareButton.onclick = null;
  detailBuyButton.hidden = true;
  detailBuyButton.disabled = true;
  detailBuyButton.onclick = null;
  detailSellButton.hidden = true;
  detailSellButton.disabled = true;
  detailSellButton.onclick = null;

  const current = investmentCurrentPrice(pick);
  const buy = investmentBuyPrice(pick);
  const quantity = Number(pick.buy_quantity || 0);
  const rate = investmentReturn(pick);
  const profit = buy && current && quantity ? (current - buy) * quantity : null;
  const state = investmentState(pick);
  const stateHelp = state.key === 'waiting'
    ? '탑픽과 목표가를 확인한 뒤 매수 주문을 진행하세요.'
    : state.key === 'investing'
      ? '현재 보유 중입니다. 추가 매수나 일부 매도를 기록할 수 있습니다.'
      : '매도가 완료된 기록입니다. 성과와 거래 내역을 확인하세요.';
  const { data: trades } = await investmentQueries.recentTrades(pick.pick_id || pick.id);
  if (investmentDetailId !== detailToken) return;

  const tradeHtml = (trades || []).length
    ? `<div class="detail-trade-list">${trades.map(trade => `<div><span>${trade.trade_type === 'buy' ? '매수' : '매도'} · ${escapeHtml(fmtDateTime(trade.traded_at))}</span><strong>${Number(trade.price).toLocaleString('ko-KR')}원 · ${Number(trade.quantity).toLocaleString('ko-KR')}주</strong></div>`).join('')}</div>`
    : '<p class="muted-copy">아직 등록된 거래 내역이 없습니다.</p>';
  const realized = pick.realized_return == null ? null : Number(pick.realized_return);
  const detailHero = state.key === 'sold'
    ? `<div class="detail-hero">
        <div><span>평균 매수가</span><strong>${buy ? buy.toLocaleString('ko-KR') + '원' : '—'}</strong></div>
        <div><span>매도가</span><strong>${pick.sell_price ? Number(pick.sell_price).toLocaleString('ko-KR') + '원' : '—'}</strong></div>
        <div><span>확정 수익률</span><strong class="${realized === null ? '' : realized >= 0 ? 'up' : 'dn'}">${realized === null ? '—' : pct(realized)}</strong></div>
        <div><span>상태</span><strong>${state.label}</strong></div>
      </div>`
    : `<div class="detail-hero">
        <div><span>현재가</span><strong>${current ? Number(current).toLocaleString('ko-KR') + '원' : '—'}</strong></div>
        <div><span>수익률</span><strong class="${rate === null ? '' : rate >= 0 ? 'up' : 'dn'}">${rate === null ? '—' : pct(rate)}</strong></div>
        <div><span>평가손익</span><strong class="${profit === null ? '' : profit >= 0 ? 'up' : 'dn'}">${profit === null ? '—' : (profit >= 0 ? '+' : '') + Number(profit).toLocaleString('ko-KR') + '원'}</strong></div>
        <div><span>평균 매수가</span><strong>${buy ? buy.toLocaleString('ko-KR') + '원' : '—'}</strong></div>
        <div><span>보유수량</span><strong>${quantity ? quantity.toLocaleString('ko-KR') + '주' : '0주'}</strong></div>
        <div><span>상태</span><strong>${state.label}</strong></div>
      </div>`;
  detailBody.innerHTML = `
    ${detailHero}
    ${typeof corporateHistoryMarkup === 'function' ? corporateHistoryMarkup(pick) : ''}
    ${pick._priceAdjusted ? '<section class="detail-section"><h3>가격 조정</h3><p>탑픽 기준가와 목표가는 무상증자 비율을 반영했습니다. 원래 기준가 ' + won(pick._originalPriceAt) + '</p></section>' : ''}
    ${pick._isCarryFallback ? `<section class="detail-section"><h3>자동 연장</h3><p>${escapeHtml(pick.month)}에는 별도 변경이 없어 ${escapeHtml(pick.carried_from || '이전')} 탑픽을 그대로 유지하고 있습니다.</p></section>` : ''}
    <section class="detail-section"><h3>현재 상태와 다음 단계</h3><p>${stateHelp}</p></section>
    <section class="detail-section"><h3>거래 내역</h3>${tradeHtml}</section>`;

  detailShareButton.disabled = false;
  detailShareButton.onclick = () => copyShareLink(
    `picks?id=${encodeURIComponent(pick.pick_id || pick.id)}${pick._isCarryFallback ? `&month=${encodeURIComponent(pick.month)}` : ''}`
  );
  const allowed = !!holdingDeskAccess && (holdingDeskAccess.admin || String(holdingDeskAccess.me)===String(pick.member_id));
  const requestRoute = side => 'members?' + new URLSearchParams({desk:'1',side, ...(allowed && state.key==='investing' ? {member:pick.member_id,code:pick.stock_code} : {})});
  detailBuyButton.hidden = !allowed;
  detailBuyButton.disabled = false;
  detailBuyButton.onclick = () => navigateToAppRoute(requestRoute('buy'));
  detailSellButton.hidden = !allowed || state.key !== 'investing';
  detailSellButton.disabled = (pick._corporatePosition ? Number(pick._corporatePosition.tradableQuantity) : quantity) <= 0;
  detailSellButton.textContent = detailSellButton.disabled ? '보유수량 없음' : '매도 주문';
  detailSellButton.onclick = () => navigateToAppRoute(requestRoute('sell'));
}

function closeInvestmentDetail() {
  investmentDetailId = null;
  document.getElementById('investmentDetailModal').classList.remove('open');
  document.body.style.overflow = '';
  const params = new URLSearchParams(location.search);
  params.delete('id'); params.delete('month'); params.delete('v');
  if (activeInvestmentView === 'ideas') params.delete('view');
  else params.set('view', activeInvestmentView);
  if (window.parent !== window && typeof window.parent.replaceRouteState === 'function') {
    window.parent.replaceRouteState('picks' + (params.toString() ? '?' + params.toString() : ''));
  } else {
    history.replaceState(null, '', `${location.pathname}${params.toString() ? `?${params.toString()}` : ''}`);
  }
  investmentDetailReturnFocus?.focus?.();
}

document.getElementById('investmentSearch').addEventListener('input', event => {
  investmentSearchTerm = event.target.value.trim().toLowerCase();
  applyFilter();
});
document.getElementById('investmentViewTabs').addEventListener('keydown', event => {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
  event.preventDefault();
  const currentIndex = investmentViews.indexOf(activeInvestmentView);
  const nextIndex = event.key === 'Home'
    ? 0
    : event.key === 'End'
      ? investmentViews.length - 1
      : (currentIndex + (event.key === 'ArrowRight' ? 1 : -1) + investmentViews.length) % investmentViews.length;
  setInvestmentView(investmentViews[nextIndex], { focus: true });
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && document.getElementById('investmentDetailModal').classList.contains('open')) closeInvestmentDetail();
});

document.sssInitialLoad = init().catch(()=>{
  toast('보유 종목을 불러오지 못했습니다. 새로고침해 주세요.');
  return false;
});

// HTML handlers and cross-frame navigation.
Object.assign(window, {
  holdingDeskButtons,
  switchMonth,
  automaticPickLabel,
  setHoldingSort,
  setInvestmentView,
  applyFilter,
  openPickForm,
  openPickFromPresentation,
  toggleStockQuery,
  toggleInvestmentFilters,
  applyMobileInvestmentFilters,
  resetInvestmentFilters,
  openInvestmentDetail,
  closeInvestmentDetail
});
