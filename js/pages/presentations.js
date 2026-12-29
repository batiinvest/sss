import { historyRepo } from '../repositories/history.js?v=78bfa7a8ec2c';

let allData  = [];
let members  = [];
let priceMap = {};
let presentationSearchTerm = '';
let presentationHistoryCycles = [];
let presentationDetailId = null;
let presentationDetailReturnFocus = null;

function todayStr() {
  const d = new Date();
  return d.getFullYear() + '-' +
    String(d.getMonth() + 1).padStart(2, '0') + '-' +
    String(d.getDate()).padStart(2, '0');
}

async function init() {
  const session = await requireAuth();
  if (!session) return;
  StudyTools.init(session.user.id);
  checkDBConnection();

  const tbody = document.getElementById('histTbody');
  function failed(message){
    tbody.replaceChildren();
    const error=document.getElementById('historyLoadError');
    error.hidden=false;
    SssView.failure(error,message,()=>location.reload());
    return false;
  }
  try {
    const pageData = await loadPresentationPageData();
    if (pageData.presentations === undefined) {
      return failed('발표 기록을 사용할 수 없습니다. 관리자에게 문의해 주세요.');
    }

    // 목록 조회는 상태를 변경하지 않는다. 완료 처리는 일정/관리 흐름에서만 수행한다.
    allData = pageData.presentations || [];
    members = pageData.members || [];
    globalThis.StudyOverview?.periods(allData);
    populateMemberFilter(members);
    populateMobileMemberFilter(members);
    const owner = await getCurrentMember().catch(() => null);
    if (owner) {
      historyOwner = String(owner.id);
      document.querySelector('[data-history="mine"]').disabled = false;
      if (new URLSearchParams(location.search).get('mine') === '1')
        for (const id of ['filterMember','mobileFilterMember']) document.getElementById(id).value = historyOwner;
    }
    await loadPresentationHistoryCycles();

    if (!allData.length) {
      renderAll([]);
      return;
    }

    await loadPresentationPriceContext();
  } catch(e) {
    console.error('발표 히스토리 초기화 오류:', e.message);
    return failed('발표 기록을 불러오지 못했습니다.');
  }

  const params = new URLSearchParams(location.search);
  const search = params.get('search');
  if (search) {
    presentationSearchTerm = search.trim().toLowerCase();
    document.getElementById('presentationSearch').value = search;
    document.getElementById('presentationDesktopSearch').value = search;
  }
  renderAll(getFilteredData());

  const detailId = params.get('id');
  if (detailId) await openPresentationDetail(detailId);
}

async function loadPresentationPageData() {
  const [presentations,memberData]=await Promise.all([
    fetchPresentations(),fetchMembers({strict:true}),loadKrxCalendar()
  ]);
  return { presentations, members: memberData || [] };
}

function populateMemberFilter(memberRows) {
  const sel = document.getElementById('filterMember');
  if (!sel) return;
  sel.innerHTML = '<option value="">전체 멤버</option>';
  memberRows.forEach(m => sel.innerHTML += `<option value="${escapeHtml(m.id)}">${escapeHtml(m.name)}</option>`);
}

function populateMobileMemberFilter(memberRows) {
  const select = document.getElementById('mobileFilterMember');
  if (!select) return;
  select.innerHTML = '<option value="">전체 발표자</option>' + memberRows.map(member =>
    `<option value="${escapeHtml(member.id)}">${escapeHtml(member.name)}</option>`
  ).join('');
}

async function loadPresentationHistoryCycles() {
  try {
    const registry = await getConfigStrict('presentation_cycles_v1');
    const { data: scheduleRows, error } = await historyRepo.scheduleDates(sb);
    if (error) throw error;
    const configEntries = await Promise.all((registry?.cycles || []).map(async cycle =>
      [cycle.topicKey, await getConfigStrict(cycle.topicKey)]));
    presentationHistoryCycles = buildPresentationHistoryCycles(registry, scheduleRows, Object.fromEntries(configEntries), allData);
    const options = '<option value="">전체 사이클</option>' + presentationHistoryCycles.map(cycle =>
      '<option value="' + escapeHtml(cycle.id) + '">' + escapeHtml(cycle.label) + '</option>').join('') +
      '<option value="__unassigned__">사이클 미연결 기록</option>';
    for (const id of ['filterCycle', 'mobileFilterCycle']) document.getElementById(id).innerHTML = options;
  } catch (error) {
    console.warn('발표 사이클 필터 불러오기 실패:', error);
    for (const id of ['filterCycle', 'mobileFilterCycle']) document.getElementById(id).disabled = true;
    const status = document.getElementById('presentationCycleStatus');
    status.hidden = false;
    status.textContent = '사이클 목록을 불러오지 못했습니다. 다른 필터는 사용할 수 있습니다. 새로고침해 다시 시도하세요.';
  }
}

function togglePresentationFilters() {
  const panel = document.getElementById('presentationMobileFilters');
  const button = document.querySelector('.mobile-filter-toggle');
  const willOpen = panel.hidden;
  panel.hidden = !willOpen;
  button.setAttribute('aria-expanded', String(willOpen));
}

function applyMobilePresentationFilters() {
  document.getElementById('filterMember').value = document.getElementById('mobileFilterMember').value;
  document.getElementById('filterCategory').value = document.getElementById('mobileFilterCategory').value;
  document.getElementById('filterFormat').value = document.getElementById('mobileFilterFormat').value;
  document.getElementById('filterCycle').value = document.getElementById('mobileFilterCycle').value;
  renderAll(getFilteredData());
}

let historyOwner = '';
const historyRoute=id=>'presentations?view=history&id='+encodeURIComponent(id);
const isPinned=id=>StudyTools.hasPin(id);
const historyChoice=id=>document.getElementById(id)?.getAttribute('aria-pressed')==='true';
for(const id of ['showSaved','latestPeriod','stockOnly']){
 const b=document.getElementById(id);
 b.onclick=()=>{
  const on=!historyChoice(id);
  b.setAttribute('aria-pressed',String(on));
  if(id==='stockOnly')document.getElementById('filterFormat').value=on?'stock':'';
  applyFilter();
 };
}
document.getElementById('chooseSpeaker').onclick=()=>{
 const mobile=matchMedia('(max-width:768px)').matches;
 if(mobile&&document.getElementById('presentationMobileFilters').hidden)togglePresentationFilters();
 const select=document.getElementById(mobile?'mobileFilterMember':'filterMember');
 select.focus();try{select.showPicker?.()}catch{}
};
function quickHistory(key) {
  const mine = key === 'mine';
  const field = document.getElementById(mine ? 'filterMember' : 'filterCategory');
  const value = mine ? historyOwner : key;
  field.value = field.value === value ? '' : value;
  applyFilter();
}

function resetPresentationFilters() {
  document.querySelectorAll?.('#historyShortcuts [aria-pressed]').forEach(el=>el.setAttribute('aria-pressed','false'));
  presentationSearchTerm = '';
  document.getElementById('presentationSearch').value = '';
  document.getElementById('presentationDesktopSearch').value = '';
  document.getElementById('mobileFilterMember').value = '';
  document.getElementById('mobileFilterCategory').value = '';
  document.getElementById('mobileFilterFormat').value = '';
  document.getElementById('mobileFilterCycle').value = '';
  for(const id of ['studyYear','studyMonth'])document.getElementById(id).value='';
  applyMobilePresentationFilters();
}

async function loadPresentationPriceContext() {
  try {
    // 1. stock_code 있는 항목 - 코드로 직접 조회
    const codes = [...new Set(allData.filter(p => !isFreePresentation(p) && p.stock_code).map(p => p.stock_code))];

    // 2. stock_code 없는 항목 - 종목명 수집
    const noCodeItems  = allData.filter(p => !isFreePresentation(p) && !p.stock_code);
    const stockNames   = [...new Set(
      noCodeItems
        .map(p => parseStockName(p))
        .filter(n => n && n.length >= 2)
    )];

    // 코드 조회 + 종목명 OR 조회를 동시에 실행
    const [codePriceMap, nameRows] = await Promise.all([
      fetchPriceMapByCodes(codes),
      fetchPriceRowsByNames(stockNames)
    ]);

    const allPrices = [...Object.values(codePriceMap), ...nameRows.map(normalizePriceRow).filter(Boolean)];

    // priceMap 구성
    priceMap = mergePriceMaps(priceMap, codePriceMap, buildPriceMap(nameRows));

    // stock_code 없는 이전 데이터는 화면 안에서만 정확히 매칭한다.
    // 조회만으로 DB를 수정하지 않는다.
    for (const item of noCodeItems) {
      const sName = parseStockName(item);
      if (!sName || sName.length < 2) continue;

      // 완전 일치만 사용 (포함 검색은 "드림씨아이에스" 같은 오매칭 발생)
      const exact=Object.values(priceMap).filter(sp=>sp.stock_name===sName);
      const matched=exact.length===1?exact[0]:null;

      if (matched) {
        item.stock_code = matched.stock_code;
        priceMap[matched.stock_code] = matched;
      }
    }

    // 마지막 업데이트 시각
    const latest = allPrices
      .filter(p => p.updated_at)
      .sort((a,b) => new Date(b.updated_at) - new Date(a.updated_at))[0];
    if (latest) {
      const d = new Date(latest.updated_at);
      document.getElementById('priceUpdatedAt').textContent =
        `현재가 기준: ${d.toLocaleDateString('ko-KR')} ${d.toLocaleTimeString('ko-KR',{hour:'2-digit',minute:'2-digit'})}`;
    }
  } catch(e) {
    console.warn('현재가 조회 오류:', e.message);
  }
}

function applyFilter() {
  document.getElementById('mobileFilterMember').value = document.getElementById('filterMember').value;
  document.getElementById('mobileFilterCategory').value = document.getElementById('filterCategory').value;
  document.getElementById('mobileFilterFormat').value = document.getElementById('filterFormat').value;
  document.getElementById('mobileFilterCycle').value = document.getElementById('filterCycle').value;
  renderAll(getFilteredData());
}

function getCurPrice(p) {
  if (isFreePresentation(p)) return null;
  if(p.stock_code)return priceMap[p.stock_code]||null;
  const name=parseStockName(p);
  if(!name)return null;
  const exact=Object.values(priceMap).filter(sp=>sp.stock_name===name);
  return exact.length===1?exact[0]:null;
}

function getReturn(p) {
  const cur = getCurPrice(p);
  return calcReturnRate(getPresentationReturnBase(p), cur?.price);
}

function getCapReturn(p) {
  const cur = getCurPrice(p);
  if (!cur?.market_cap) return null;
  const basePrice = getPresentationReturnBase(p);
  if (basePrice && cur.price) {
    return calcMarketCapReturn(calcMarketCapAt(basePrice, cur.price, cur.market_cap), cur.market_cap);
  }
  return calcMarketCapReturn(p.market_cap_at, cur.market_cap);
}

// 산업명 추출 (topic = "테마명 > 종목명" 또는 "종목명")
function parseIndustry(p) {
  return parsePresentationIndustry(p);
}

function parseStockName(p) {
  return parsePresentationStockName(p);
}

function renderAll(data) {
  document.getElementById('stockOnly')?.setAttribute?.('aria-pressed',String(document.getElementById('filterFormat').value==='stock'));
  if(typeof StudyTools!=='undefined'){
   const saved=new Set(StudyTools.saved().map(x=>x.route));
   const since=new Date();since.setMonth(since.getMonth()-3);
   data=data.filter(row=>(!historyChoice('showSaved')||saved.has(historyRoute(row.id)))&&(!historyChoice('latestPeriod')||Date.parse(row.presented_at)>=+since));
   data.sort((a,b)=>Number(isPinned(b.id))-Number(isPinned(a.id)));
  }
  if (document.querySelectorAll) {
  const member = document.getElementById('filterMember').value;
  const category = document.getElementById('filterCategory').value;
  const all = !document.querySelector('#historyShortcuts [aria-pressed=true]') && !document.getElementById('studyYear')?.value && !document.getElementById('studyMonth')?.value && !member && !category && !presentationSearchTerm && !document.getElementById('filterCycle').value && !document.getElementById('filterFormat').value;
  document.querySelectorAll('[data-history]').forEach(btn => {
    const key = btn.dataset.history;
    const pressed = key === 'all' ? all : key === 'mine' ? Boolean(member && member === historyOwner) : key === category;
    btn.setAttribute('aria-pressed', String(pressed));
  });
  }
  const otherOnly = document.getElementById('filterFormat').value === 'free';
  document.getElementById('presentationHistoryContent').classList.toggle('other-presentations', otherOnly);
  globalThis.StudyOverview?.render(data);
  renderPresentationCards(data);
  if (otherOnly || window.matchMedia('(max-width: 768px)').matches) return;
  renderSummary(data);
  renderIndustryCards(data);
  renderMemberCards(data);
  renderTable(data);
}

function renderPresentationCards(data) {
  const container = document.getElementById('mobilePresentationList');
  if (!container) return;
  if (!data.length) {
    const hasFilter = document.querySelector('#historyShortcuts [aria-pressed=true]') || presentationSearchTerm || ['filterMember', 'filterCategory', 'filterFormat', 'filterCycle','studyYear','studyMonth'].some(id => document.getElementById(id).value);
    container.innerHTML = hasFilter
      ? '<div class="mobile-empty-state"><strong>조건에 맞는 발표가 없습니다.</strong><span>필터를 초기화하거나 다른 주제를 검색해 보세요.</span><button type="button" class="btn" onclick="resetPresentationFilters()">필터 초기화</button></div>'
      : '<div class="mobile-empty-state"><strong>아직 완료된 발표 기록이 없습니다.</strong><span>발표 준비 화면에서 다음 발표를 확인해 보세요.</span><button type="button" class="btn btn-primary" onclick="navigateToAppRoute(\'presentations?view=prepare\')">발표 준비 보기</button></div>';
    return;
  }

  container.innerHTML = data.map(item => {
    const current = getCurPrice(item);
    const rate = getReturn(item);
    const stockName = parseStockName(item);
    const memberName = item.members?.name || '발표자 미정';
    const status = item.status === 'planned' ? '발표 예정' : '발표 완료';
    return `<article class="studyEntry"><button type="button" class="mobile-stock-card recordCard"  onclick="openPresentationDetail('${escapeHtml(item.id)}')">
      <span class="recordMeta">${isPinned(item.id)?"📌 ":""}<span class="recordType">${item.category==='industry'?'산업 분석':isFreePresentation(item)?'기타 발표':'기업 분석'}</span> ${escapeHtml(item.presented_at || '날짜 미정')}</span>
      <span class="mobile-stock-card-head"><strong>${escapeHtml(stockName)}</strong>${item.status==='planned'?'<span class="badge b-warn">'+status+'</span>':'<span aria-hidden="true" class="recordArrow">›</span>'}</span>
      <span class="mobile-stock-card-meta">${escapeHtml(memberName)} ${item.stock_code ? '· ' + escapeHtml(item.stock_code) : ''}</span>
      ${item.reason?.trim()?'<span class="mobile-stock-card-meta presentation-topic-summary">'+escapeHtml(item.reason.trim())+'</span>':''}
      ${isFreePresentation(item) ? '' : `<span class="mobile-stock-card-metrics">
        <span title="${escapeHtml(getPresentationPriceTitle(item))}">발표일 종가<strong>${presentationCloseLabel(item)}</strong></span>
        <span>현재가<strong>${current?.price ? Number(current.price).toLocaleString('ko-KR') + '원' : '—'}</strong></span>
        <span>발표 후 수익률<strong class="${rate === null ? '' : rate >= 0 ? 'up' : 'dn'}">${rate === null ? '—' : (rate >= 0 ? '+' : '') + rate.toFixed(1) + '%'}</strong></span>
      </span>`}
    </button>
    ${!isFreePresentation(item)&&item.status!=='planned'?`<button class="studyPick" type="button" data-presentation="${escapeHtml(item.id)}" onclick="navigateToAppRoute('top-picks?action=new&presentation='+encodeURIComponent(this.dataset.presentation))">＋ 탑픽 등록</button>`:''}
    </article>`;
  }).join('');
}

function renderSummary(data) {
  const withRet = data.filter(p => getReturn(p) !== null);
  const returns = withRet.map(p => getReturn(p));
  const avg     = returns.length ? returns.reduce((s,r) => s+r, 0) / returns.length : null;
  const pos     = returns.filter(r => r > 0).length;
  const best    = returns.length ? Math.max(...returns) : null;
  const bestP   = best !== null ? withRet[returns.indexOf(best)] : null;

  document.getElementById('summaryCards').innerHTML = `
    <div class="metric">
      <div class="metric-label">총 발표</div>
      <div class="metric-value">${data.length}건</div>
      <div class="metric-sub">주가 비교 가능: ${withRet.length}건</div>
    </div>
    <div class="metric">
      <div class="metric-label">평균 수익률</div>
      <div class="metric-value ${avg === null ? '' : avg >= 0 ? 'up' : 'dn'}">
        ${avg === null ? '—' : (avg >= 0 ? '+' : '') + avg.toFixed(1) + '%'}
      </div>
      <div class="metric-sub">주가 데이터 있는 종목 기준</div>
    </div>
    <div class="metric">
      <div class="metric-label">수익 종목 비율</div>
      <div class="metric-value ${pos > 0 ? 'up' : ''}">
        ${withRet.length ? Math.round(pos/withRet.length*100) + '%' : '—'}
      </div>
      <div class="metric-sub">${pos} / ${withRet.length}건</div>
    </div>
    <div class="metric">
      <div class="metric-label">최고 수익</div>
      <div class="metric-value up">${best !== null ? '+' + best.toFixed(1) + '%' : '—'}</div>
      <div class="metric-sub">${bestP ? escapeHtml(parseStockName(bestP) + ' · ' + (bestP.members?.name||'')) : '—'}</div>
    </div>`;
}

function renderIndustryCards(data) {
  // 산업 분석만 필터링 (기업 분석 제외)
  const industryOnly = data.filter(p => p.category === 'industry');
  const industryMap = {};
  industryOnly.forEach(p => {
    const ind = parseIndustry(p) || '기타';
    if (!industryMap[ind]) industryMap[ind] = [];
    industryMap[ind].push(p);
  });

  const el = document.getElementById('industryCards');
  const entries = Object.entries(industryMap)
    .map(([ind, items]) => {
      const rets = items.map(p => getReturn(p)).filter(r => r !== null);
      const avg  = rets.length ? rets.reduce((s,r) => s+r, 0) / rets.length : null;
      return { ind, items, avg, rets };
    })
    .sort((a,b) => (b.avg||0) - (a.avg||0));

  if (!entries.length) { el.innerHTML = '<div class="muted">데이터 없음</div>'; return; }

  el.innerHTML = entries.map(({ ind, items, avg, rets }) => {
    const cls  = avg === null ? '' : avg >= 0 ? 'up' : 'dn';
    const sign = avg !== null && avg >= 0 ? '+' : '';
    const isIndustry = ind !== '기업 분석';
    return `<div class="metric" style="cursor:default;">
      <div style="display:flex;align-items:center;gap:6px;margin-bottom:4px;">
        ${isIndustry
          ? `<span class="industry-tag">${escapeHtml(ind)}</span>`
          : `<span class="stock-tag">${escapeHtml(ind)}</span>`}
      </div>
      <div class="metric-value ${cls}" style="font-size:20px;">
        ${avg === null ? '—' : sign + avg.toFixed(1) + '%'}
      </div>
      <div class="metric-sub">${items.length}종목 · 비교가능 ${rets.length}건</div>
    </div>`;
  }).join('');
}

function renderMemberCards(data) {
  const el = document.getElementById('memberCards');
  if (!el) return;

  // 기업 분석만 필터링
  const stockOnly = data.filter(p => p.category === 'stock');

  // 발표자별 그룹핑
  const memberMap = {};
  stockOnly.forEach(p => {
    const name = p.members?.name || '—';
    if (!memberMap[name]) memberMap[name] = { name, memberId: p.member_id, items: [] };
    memberMap[name].items.push(p);
  });

  const entries = Object.values(memberMap)
    .map(({ name, memberId, items }) => {
      const rets  = items.map(p => getReturn(p)).filter(r => r !== null);
      const avg   = rets.length ? rets.reduce((s,r) => s+r, 0) / rets.length : null;
      const avIdx = members.findIndex(m => m.id === memberId) % 6;
      return { name, memberId, items, avg, rets, avIdx };
    })
    .sort((a,b) => (b.avg ?? -Infinity) - (a.avg ?? -Infinity));

  if (!entries.length) {
    el.innerHTML = '<div class="muted" style="padding:1rem;text-align:center;font-size:13px;">기업 분석 발표 내역이 없습니다</div>';
    return;
  }

  el.innerHTML = entries.map(({ name, items, avg, rets, avIdx }) => {
    const cls  = avg === null ? '' : avg >= 0 ? 'up' : 'dn';
    const sign = avg !== null && avg >= 0 ? '+' : '';
    return '<div class="metric" style="cursor:default;">' +
      '<div style="display:flex;align-items:center;gap:6px;margin-bottom:6px;">' +
        '<div class="avatar ' + avCls[avIdx] + '" style="width:22px;height:22px;font-size:9px;">' + escapeHtml(name.slice(0,2)) + '</div>' +
        '<span style="font-size:13px;font-weight:500;">' + escapeHtml(name) + '</span>' +
      '</div>' +
      '<div class="metric-value ' + cls + '" style="font-size:20px;">' +
        (avg === null ? '—' : sign + avg.toFixed(1) + '%') +
      '</div>' +
      '<div class="metric-sub">' + items.length + '종목 · 비교가능 ' + rets.length + '건</div>' +
    '</div>';
  }).join('');
}

async function openPresentationDetail(id) {
  const item = allData.find(row => String(row.id) === String(id));
  if (!item) {
    toast('발표를 찾을 수 없습니다.');
    return;
  }
  if (item.status === 'planned') {
    const route = 'presentations?view=prepare' +
      (item.schedule_id ? '&schedule=' + encodeURIComponent(item.schedule_id) : '');
    navigateToAppRoute(route);
    return;
  }
  presentationDetailId = item.id;
  presentationDetailReturnFocus = document.activeElement;
  const modal = document.getElementById('presentationDetailModal');
  const title = document.getElementById('presentationDetailTitle');
  const subtitle = document.getElementById('presentationDetailSubtitle');
  const body = document.getElementById('presentationDetailBody');
  title.textContent = parseStockName(item);
  subtitle.textContent = [item.stock_code, item.members?.name, item.presented_at].filter(Boolean).join(' · ');
  modal.classList.add('open');
  document.body.style.overflow = 'hidden';
  body.innerHTML = '<div class="search-loading"><span class="loading-spinner"></span>상세 정보를 불러오는 중…</div>';
  modal.querySelector('.detail-close').focus();

  if(typeof StudyTools!=='undefined'){
    const route=historyRoute(item.id),pin=document.getElementById('presPin');
    const star=document.getElementById('presStar');
    StudyTools.star(star,route,title.textContent);
    const toggle=star.onclick;
    star.onclick=()=>{toggle();renderAll(getFilteredData())};
    document.getElementById('presShare').onclick=()=>StudyTools.share(title.textContent,'수지주식스터디 · '+title.textContent,route);
    const paint=()=>{pin.textContent=isPinned(item.id)?'고정 해제':'상단 고정';pin.setAttribute('aria-pressed',String(isPinned(item.id)))};
    paint();
    pin.onclick=()=>{StudyTools.pin(item.id);paint();renderAll(getFilteredData())};
  }
  document.getElementById('presentationShareBtn').onclick = () => copyShareLink(`presentations?view=history&id=${encodeURIComponent(item.id)}`);
  document.getElementById('presentationConvertBtn').hidden = true;
  if (isFreePresentation(item)) {
    body.innerHTML = `
      <section class="detail-section"><h3>기타 발표</h3><p>${escapeHtml(parseIndustry(item) || parseStockName(item))}</p></section>
      <section class="detail-section"><h3>핵심 전망 / 발표 내용</h3><p style="white-space:pre-wrap;overflow-wrap:anywhere;">${escapeHtml(item.reason || '아직 등록된 발표 내용이 없습니다.')}</p></section>
      <section class="detail-section"><h3>주요 변수 / 토론할 질문</h3><p style="white-space:pre-wrap;overflow-wrap:anywhere;">${escapeHtml(item.risk || '등록된 내용이 없습니다.')}</p></section>`;
    return;
  }

  let linkedPick = null;
  if (item.stock_code) {
    const { data } = await historyRepo.idea(sb, item);
    linkedPick = data?.[0] || null;
  }

  // 상세을 불러오는 동안 다른 카드를 열었으면 오래된 응답은 그리지 않는다.
  if (String(presentationDetailId) !== String(item.id)) return;
  const current = getCurPrice(item);
  const rate = getReturn(item);
  const targetPrice = linkedPick?.target_price || null;
  const targetCap = item.target_cap || linkedPick?.target_cap || null;
  const opinion = item.reason || linkedPick?.reason || '';
  const risk = item.risk || '';
  const isInvesting = linkedPick && (Number(linkedPick.buy_quantity) > 0 || Number(linkedPick.buy_price) > 0);
  const statusLabel = item.status === 'planned' ? '발표 예정' : '발표 완료';

  body.innerHTML = `
    <div class="detail-hero">
      <div><span>현재가</span><strong>${current?.price ? Number(current.price).toLocaleString('ko-KR') + '원' : '—'}</strong></div>
      <div><span>발표 후 수익률</span><strong class="${rate === null ? '' : rate >= 0 ? 'up' : 'dn'}">${rate === null ? '—' : (rate >= 0 ? '+' : '') + rate.toFixed(1) + '%'}</strong></div>
      <div><span>목표주가</span><strong>${targetPrice ? Number(targetPrice).toLocaleString('ko-KR') + '원' : '미등록'}</strong></div>
      <div title="${escapeHtml(getPresentationPriceTitle(item))}"><span>발표일 종가</span><strong>${presentationCloseLabel(item)}</strong></div>
      ${getPresentationReturnBase(item) && Number(item.price_adjusted_at) !== Number(item.price_at) && isAutomaticPresentationPrice(item)
        ? `<div><span>수익률 기준 수정종가</span><strong>${Number(item.price_adjusted_at).toLocaleString('ko-KR')}원</strong></div>` : ''}
      <div><span>상태</span><strong>${statusLabel}</strong></div>
      <div><span>최근 업데이트</span><strong>${escapeHtml(item.updated_at ? fmtDate(item.updated_at) : item.presented_at || '—')}</strong></div>
    </div>
    <section class="detail-section"><h3>발표 내용</h3><p>${escapeHtml(item.topic || parseStockName(item))}</p></section>
    <section class="detail-section"><h3>핵심 투자 의견</h3><p class="${opinion ? '' : 'muted-copy'}">${escapeHtml(opinion || '아직 등록된 투자 의견이 없습니다.')}</p></section>
    <section class="detail-section"><h3>주요 리스크</h3><p class="${risk ? '' : 'muted-copy'}">${escapeHtml(risk || '등록된 리스크가 없습니다.')}</p></section>
    <section class="detail-section"><h3>투자 연결 상태</h3><p>${linkedPick ? (isInvesting ? '현재 투자 진행 중인 종목입니다.' : '이 종목의 탑픽 기록이 있습니다.') : '이 종목의 탑픽 기록이 없습니다.'}${targetCap ? ` 목표 시가총액 ${Number(targetCap).toLocaleString('ko-KR')}억원` : ''}</p></section>`;

  document.getElementById('presentationShareBtn').onclick = () => copyShareLink(`presentations?view=history&id=${encodeURIComponent(item.id)}`);
  const convertButton = document.getElementById('presentationConvertBtn');
  convertButton.hidden=false;
  if (linkedPick?.pick_id) {
    convertButton.textContent = '최근 탑픽 보기';
    convertButton.onclick = () => navigateToAppRoute(`top-picks?id=${encodeURIComponent(linkedPick.pick_id)}`);
  } else {
    convertButton.textContent = '탑픽 등록';
    convertButton.onclick = () => navigateToAppRoute(`top-picks?action=new&presentation=${encodeURIComponent(item.id)}`);
  }
}

function closePresentationDetail() {
  presentationDetailId = null;
  document.getElementById('presentationDetailModal').classList.remove('open');
  document.body.style.overflow = '';
  if (window.parent !== window && typeof window.parent.replaceRouteState === 'function') {
    const params = new URLSearchParams(location.search);
    params.delete('id'); params.delete('v');
    params.set('view', 'history');
    window.parent.replaceRouteState('presentations?' + params.toString());
  }
  presentationDetailReturnFocus?.focus?.();
}

function renderTable(data) {
  const tbody = document.getElementById('histTbody');
  document.getElementById('countLabel').textContent = `총 ${data.length}건`;

  if (!data.length) {
    tbody.innerHTML = '<tr><td colspan="10" class="empty-cell">발표 내역이 없습니다</td></tr>';
    return;
  }

  // 날짜 + 산업별로 그룹핑해서 표시
  // 같은 날짜+산업이면 시각적으로 묶기
  let lastGroupKey = null;
  let rows = '';

  data.forEach((p, i) => {
    const ret       = getReturn(p);
    const capRet    = getCapReturn(p);
    const cur       = getCurPrice(p);
    const industry  = parseIndustry(p);
    const stockName = parseStockName(p);
    // 종목 분석은 날짜별로, 산업 분석은 날짜+산업명으로 그룹핑
    const groupKey  = p.presented_at + '|' + (industry || '__stock__');
    const memberName = p.members?.name || '—';
    const avIdx     = members.findIndex(m => m.id === p.member_id) % 6;

    // 그룹 헤더 (날짜+산업이 바뀔 때)
    if (groupKey !== lastGroupKey) {
      const groupItems = data.filter(d =>
        d.presented_at === p.presented_at &&
        (parseIndustry(d) || '') === (industry || '')
      );

      // 헤더 레이블: 산업이면 산업명, 종목 분석이면 "기업 분석"
      const headerLabel = industry
        ? industry
        : '기업 분석';
      const tagClass = industry ? 'industry-tag' : 'stock-tag';

      rows += `<tr>
        <td colspan="10" style="padding:0;">
          <div class="industry-group-header">
            <div style="display:flex;align-items:center;gap:8px;">
              <span class="${tagClass}">${escapeHtml(headerLabel)}</span>
              <span style="font-size:11px;color:var(--muted);">${p.presented_at} · ${groupItems.length}건</span>
            </div>
          </div>
        </td>
      </tr>`;
      lastGroupKey = groupKey;
    }

    // 수익률
    const retCls = ret === null ? '' : ret >= 0 ? 'up' : 'dn';
    const retStr = ret === null ? '—' : (ret >= 0 ? '+' : '') + ret.toFixed(1) + '%';
    const capRetCls = capRet === null ? '' : capRet >= 0 ? 'up' : 'dn';
    const capRetStr = capRet === null ? '—' : (capRet >= 0 ? '+' : '') + capRet.toFixed(1) + '%';

    rows += `<tr>
      <td class="muted" style="white-space:nowrap;font-size:12px;">${p.presented_at}</td>
      <td>
        <div class="flex">
          <div class="avatar ${avCls[avIdx]}" style="width:22px;height:22px;font-size:9px;">${escapeHtml(memberName.slice(0,2))}</div>
          <span style="font-size:13px;">${escapeHtml(memberName)}</span>
        </div>
      </td>
      <td>
        ${industry
          ? `<span class="industry-tag">${escapeHtml(industry)}</span>`
          : `<span class="stock-tag">기업 분석</span>`}
      </td>
      <td style="font-weight:500;">
        <button type="button" class="btn" onclick="openPresentationDetail('${escapeHtml(p.id)}')">${escapeHtml(stockName)}</button>
        ${p.reason?.trim()?'<div class="muted presentation-topic-summary">'+escapeHtml(p.reason.trim())+'</div>':''}
        ${isFreePresentation(p)?'':`<button type="button" class="btn" data-presentation="${escapeHtml(p.id)}" onclick="navigateToAppRoute('top-picks?action=new&presentation='+encodeURIComponent(this.dataset.presentation))">탑픽 등록</button>`}
        ${p.stock_code ? `<div style="font-size:11px;color:var(--muted);">${escapeHtml(p.stock_code)}</div>` : ''}
      </td>
      <td style="text-align:right;">
        ${isFreePresentation(p) ? '—' : p.status === 'planned'
          ? (cur?.price ? '<span style="font-size:13px;font-weight:500;">' + cur.price.toLocaleString() + '원</span>' : '<span style="color:var(--muted);font-size:12px;">—</span>')
          : isAutomaticPresentationPrice(p) ? `<span title="${escapeHtml(getPresentationPriceTitle(p))}">${presentationCloseLabel(p)}</span>`
          : (cur || p.price_at) ? `<div class="price-cell price-cell-editable" onclick="editPriceAt('${p.id}', ${p.price_at || 0}, this)"
              title="클릭하여 발표 당시 주가 입력"
              style="cursor:pointer;padding:3px 6px;border-radius:4px;display:inline-block;min-width:60px;text-align:right;">
              ${p.price_at ? p.price_at.toLocaleString() + '원' : '<span style=\"color:var(--accent);font-size:12px;\">입력</span>'}
            </div>` : '<span style="color:var(--hint);font-size:12px;">—</span>'
        }
      </td>
      <td style="text-align:right;font-weight:500;">${cur?.price ? cur.price.toLocaleString() + '원' : '—'}</td>
      <td style="text-align:right;" class="${retCls}"><strong>${retStr}</strong></td>
      <td style="text-align:right;font-size:12px;color:var(--muted);" class="hist-hide-mobile">
        ${(()=>{
          if (isFreePresentation(p)) return '—';
          const basePrice = getPresentationReturnBase(p);
          if (basePrice && cur?.price && cur?.market_cap) {
            const capAt = Math.round(cur.market_cap * (basePrice / cur.price));
            return capAt.toLocaleString() + '억';
          }
          return p.market_cap_at ? p.market_cap_at.toLocaleString() + '억' : '—';
        })()}
      </td>
      <td style="text-align:right;font-size:12px;color:var(--muted);" class="hist-hide-mobile">${cur?.market_cap ? cur.market_cap.toLocaleString() + '억' : '—'}</td>
      <td style="text-align:right;" class="${capRetCls} hist-hide-mobile">${capRetStr}</td>
    </tr>`;
  });

  tbody.innerHTML = rows;
}

// ── 발표 당시가 인라인 편집
function editPriceAt(id, currentPrice, cell) {
  if (isFreePresentation(allData.find(p => p.id === id))) return;
  if (isAutomaticPresentationPrice(allData.find(p => p.id === id))) return;
  // 이미 편집 중이면 무시
  if (cell.querySelector('.price-edit-input')) return;

  const oldHtml = cell.innerHTML;
  cell.innerHTML = '';

  const input = document.createElement('input');
  input.type = 'number';
  input.className = 'price-edit-input';
  input.value = currentPrice || '';
  input.placeholder = '주가 입력';

  const saveBtn = document.createElement('button');
  saveBtn.textContent = '저장';
  saveBtn.style.cssText = 'font-size:11px;margin-left:4px;padding:2px 6px;cursor:pointer;border:0.5px solid var(--border2);border-radius:4px;background:var(--accent);color:#fff;';
  saveBtn.onclick = (e) => { e.stopPropagation(); savePriceAt(id, input.value, cell); };

  const cancelBtn = document.createElement('button');
  cancelBtn.textContent = '취소';
  cancelBtn.style.cssText = 'font-size:11px;margin-left:2px;padding:2px 6px;cursor:pointer;border:0.5px solid var(--border2);border-radius:4px;background:var(--surface);';
  cancelBtn.onclick = (e) => { e.stopPropagation(); cell.innerHTML = oldHtml; };

  cell.appendChild(input);
  cell.appendChild(saveBtn);
  cell.appendChild(cancelBtn);

  input.focus();
  input.select();

  // Enter 키로 저장
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter')  savePriceAt(id, input.value, cell);
    if (e.key === 'Escape') { cell.innerHTML = oldHtml; }
  });
}

async function savePriceAt(id, priceVal, cell) {
  if (isFreePresentation(allData.find(p => p.id === id))) return;
  if (isAutomaticPresentationPrice(allData.find(p => p.id === id))) return;
  const price = parseInt(priceVal);
  if (!price || price <= 0) { toast('올바른 주가를 입력하세요.'); return; }

  try {
    // DB 업데이트
    const { error } = await historyRepo.setPrice(sb, price, id);
    if (error) throw error;

    // allData 업데이트
    const item = allData.find(p => p.id === id);
    if (item) item.price_at = price;

    // 셀 UI 업데이트
    const newDiv = document.createElement("div");
    newDiv.className = "price-cell";
    newDiv.title = "클릭하여 수정";
    newDiv.style.cssText = "cursor:pointer;padding:3px 6px;border-radius:4px;display:inline-block;min-width:60px;text-align:right;";
    newDiv.textContent = price.toLocaleString() + "원";
    newDiv.onclick = function() { editPriceAt(id, price, cell); };
    cell.innerHTML = "";
    cell.appendChild(newDiv);

    // 같은 행의 수익률·시총 셀 갱신
    const row = cell.closest('tr');
    if (row) updateRowStats(row, id);

    toast('저장되었습니다.');

    // 요약 카드와 산업별 카드 재계산
    const filtered = getFilteredData();
    renderSummary(filtered);
    renderIndustryCards(filtered);

  } catch(e) {
    toast('저장 오류: ' + e.message);
  }
}

function getFilteredData() {
  const filters = { member: document.getElementById('filterMember').value,
    category: document.getElementById('filterCategory').value,
    format: document.getElementById('filterFormat').value,
    cycle: document.getElementById('filterCycle').value, search: presentationSearchTerm };
  const year=document.getElementById('studyYear')?.value,month=document.getElementById('studyMonth')?.value;
  return allData.filter(row => matchesPresentationHistoryFilters(row, filters, presentationHistoryCycles)&&
    ((!year&&!month)||globalThis.StudyOverview.inPeriod(row,year,month)));
}

// 행의 수익률·시총 셀을 재계산해서 업데이트
function updateRowStats(row, id) {
  const p   = allData.find(d => d.id === id);
  if (!p) return;
  const cur = getCurPrice(p);

  // 수익률 (6번째 td = index 5, 0-based)
  const tds = row.querySelectorAll('td');
  if (tds.length < 10) return;

  // 수익률
  let retStr = '—'; let retCls = '';
  const basePrice = getPresentationReturnBase(p);
  if (basePrice && cur?.price) {
    const ret = calcReturnRate(basePrice, cur.price);
    retCls = ret >= 0 ? 'up' : 'dn';
    retStr = '<strong>' + (ret >= 0 ? '+' : '') + ret.toFixed(1) + '%</strong>';
  }
  tds[6].className = retCls;
  tds[6].style.textAlign = 'right';
  tds[6].innerHTML = retStr;

  // 시총(발표시) — stock_prices의 shares를 모르므로 직접 입력한 price_at 기준으로
  // market_cap_at은 별도 입력이 없으면 비율로 추정
  // 현재 시총이 있으면 비율로 발표 당시 시총 추정
  if (basePrice && cur?.price && cur?.market_cap) {
    const capAt = Math.round(cur.market_cap * (basePrice / cur.price));
    tds[7].style.textAlign = 'right'; tds[7].style.fontSize = '12px'; tds[7].style.color = 'var(--muted)';
    tds[7].textContent = capAt.toLocaleString() + '억';
    tds[8].style.textAlign = 'right'; tds[8].style.fontSize = '12px'; tds[8].style.color = 'var(--muted)';
    tds[8].textContent = cur.market_cap.toLocaleString() + '억';

    const capRet = (cur.market_cap - capAt) / capAt * 100;
    tds[9].className = capRet >= 0 ? 'up' : 'dn';
    tds[9].style.textAlign = 'right';
    tds[9].textContent = (capRet >= 0 ? '+' : '') + capRet.toFixed(1) + '%';

    // DB에 market_cap_at도 업데이트
    historyRepo.setMarketCap(sb, capAt, id);
    if (p) p.market_cap_at = capAt;
  }
}

for (const id of ['presentationSearch', 'presentationDesktopSearch']) document.getElementById(id).addEventListener('input', event => {
  presentationSearchTerm = event.target.value.trim().toLowerCase();
  document.getElementById('presentationSearch').value = event.target.value;
  document.getElementById('presentationDesktopSearch').value = event.target.value;
  renderAll(getFilteredData());
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && document.getElementById('presentationDetailModal').classList.contains('open')) {
    closePresentationDetail();
  }
});

document.sssInitialLoad = init();

// HTML event handlers and calls from other frames.
Object.assign(window, {
  togglePresentationFilters,
  applyMobilePresentationFilters,
  quickHistory,
  resetPresentationFilters,
  applyFilter,
  getReturn,
  parseIndustry,
  renderAll,
  renderMemberCards,
  openPresentationDetail,
  closePresentationDetail,
  editPriceAt,
  getFilteredData
});
