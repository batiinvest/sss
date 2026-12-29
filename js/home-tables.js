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
