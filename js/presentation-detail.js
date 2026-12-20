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
    const { data } = await sb.from('investment_ideas')
      .select('pick_id,stock_name,stock_code,status,member_name,month,target_price,target_cap,reason,buy_price,buy_quantity,sell_price,realized_return')
      .eq('stock_code', item.stock_code)
      .order('month', { ascending: false })
      .limit(1);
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
