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
    const { data: presRows, error: presError } = await sb.from('presentations')
      .select('id, member_id, category, topic, stock_code, price_at, price_adjusted_at, price_date, price_source, presented_at, status')
      .not('stock_code', 'is', null)
      .not('price_at', 'is', null);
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
      sb.from('members').select('id, name')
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
