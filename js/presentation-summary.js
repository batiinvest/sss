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
