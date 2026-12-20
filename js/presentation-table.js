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
