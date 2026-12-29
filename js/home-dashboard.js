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
  const ordered=options=>sb.from('presentations').select('*',options).eq('member_id',memberId)
    .order('presented_at',{ascending:false,nullsFirst:false}).order('created_at',{ascending:false});
  const [planned,recent]=await Promise.all([
    readAllRows(()=>ordered({count:'exact'}).eq('status','planned')),
    ordered().or('status.eq.done,status.is.null,status.eq.""').order('id').limit(6)
  ]);
  if(recent.error)throw recent.error;
  const completed=new Set(recent.data.map(row=>row.id));
  return [...planned.filter(row=>!completed.has(row.id)),...recent.data];
}

async function loadPersonalHomePicks(memberId) {
  const month=currentMonth();
  const {data,error}=await sb.from('investment_ideas').select('*')
    .eq('member_id',memberId).lte('month',month).order('month',{ascending:false}).limit(1);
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
