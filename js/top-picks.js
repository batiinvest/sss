let ideas = [], ideaMembers = [], ideaMe = null, ideaAdmin = false;
let ideaPrices={},ideaMode='all';
function ideaRate(value,base){
  if(!(value>0&&base>0))return '—';
  const n=(value/base-1)*100;
  return '<b class="'+(n>0?'iv-up':n<0?'iv-down':'')+'">'+(n>0?'+':'')+n.toFixed(1)+'%</b>';
}
document.getElementById('ideaMode').onclick=e=>{
  const mode=e.target.dataset.ideaMode;
  if(!mode)return;
  ideaMode=mode;
  document.querySelectorAll('[data-idea-mode]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.ideaMode===mode)));
  document.getElementById('ideaMember').value='';
  document.getElementById('ideaSearch').value='';
  renderIdeas();
};
async function reloadIdeas() {
  ideas = await fetchAllPicks({}, { strict: true });
  const codes=[...new Set(ideas.map(x=>x.stock_code).filter(Boolean))];
  try{ideaPrices=await investmentQuotes(codes,fetchCurrentPrices(codes))}catch{ideaPrices={}}
  renderIdeas();
}
function renderIdeas() {
  const month = document.getElementById('ideaMonth').value;
  const member = document.getElementById('ideaMember').value;
  const query = document.getElementById('ideaSearch').value.trim().toLowerCase();
  const effective = month ? buildCarryForwardPicks(month, ideas.filter(row => row.month === month), ideas,
    { activeMemberIds: new Set(ideaMembers.map(m => m.id)) }) : ideas;
  const registered=new Set(effective.map(r=>r.member_id));
  const missing=ideaMembers.filter(m=>!registered.has(m.id));
  const carried=ideaMembers.filter(m=>effective.some(r=>r.member_id===m.id&&r._isCarryFallback)).length;
  document.getElementById('ideaTotal').textContent=month?'등록 '+(ideaMembers.length-missing.length)+'/'+ideaMembers.length+'명':'전체 기간';
  document.getElementById('ideaMember').disabled=ideaMode==='mine';
  document.getElementById('ideaSearch').disabled=ideaMode==='missing';
  if(ideaMode==='missing'){
    document.getElementById('ideaNotice').textContent=month?'미등록 '+missing.length+'명 · 자동 연장 '+carried+'명 제외':'추천 월을 선택하세요.';
    document.getElementById('ideaList').innerHTML=month?missing.filter(m=>!member||m.id===member).map(m=>'<div class="card iv-missing">'+escapeHtml(m.name)+' · 미등록</div>').join(''):'';
    return;
  }
  const rows = effective.filter(row => (ideaMode!=='mine'||row.member_id===ideaMe?.id)&&(!member || row.member_id === member) &&
    (!query || [row.stock_name, row.stock_code, row.reason, row.member_name].join(' ').toLowerCase().includes(query)));
  document.getElementById('ideaNotice').textContent = rows.length
    ? `${rows.length}건${month?' · 월 전체 자동 연장 '+carried+'명 · 미등록 '+missing.length+'명':''}`
    : '조건에 맞는 탑픽이 없습니다. 추천 월이나 담당자를 변경하거나 탑픽을 등록하세요.';
  document.getElementById('ideaList').innerHTML = rows.map(row => {
    const price=ideaPrices[row.stock_code]?.price;
    return `<article class="card iv-idea" id="idea-${escapeHtml(row.pick_id || row.id)}">
    <div class="iv-line"><strong>${escapeHtml(row.stock_name)}</strong><span>${escapeHtml(row.member_name||'')}</span></div>
    <small>${escapeHtml(row.stock_code||'')} · ${escapeHtml(row.month)}${row._isCarryFallback?' · 자동 연장 탑픽':''}</small>
    <div class="iv-metrics"><div>추천 기준가<b>${row.price_at>0?won(row.price_at):'—'}</b></div><div>현재가<b>${price?won(price):'—'}</b></div><div>목표가<b>${row.target_price>0?won(row.target_price):'—'}</b></div></div>
    <div class="iv-line">추천 후 수익률 ${ideaRate(price,row.price_at)}</div>
    <div class="iv-line">목표가까지 ${ideaRate(row.target_price,price)}</div>
    <details><summary>추천 이유</summary><p>${escapeHtml(row.reason||'투자 의견 없음')}</p>목표 시가총액 ${row.target_cap?Number(row.target_cap).toLocaleString('ko-KR')+'억원':'—'}</details>
    <div class="iv-line">${(ideaAdmin || ideaMe?.id === row.member_id) ? `<button class="btn" data-edit-idea="${escapeHtml(row.pick_id || row.id)}">탑픽 수정</button>` : ''}
    ${/^[0-9A-Z]{6}$/.test(row.stock_code||'')?`<button class="btn iv-buy" onclick="navigateToAppRoute('members?desk=1&side=buy&ideaCode=${row.stock_code}')">매수 신청</button>`:''}</div>
    </article>`;
  }).join('');
  document.querySelectorAll('[data-edit-idea]').forEach(button => button.addEventListener('click', () => {
    const row = ideas.find(item => String(item.pick_id || item.id) === button.dataset.editIdea);
    if (row) openPickForm({ month: document.getElementById('ideaMonth').value || row.month, member: ideaMembers.find(m => m.id === row.member_id) });
  }));
}
function openPickForm(options = {}) {
  const selectedMember = ideaMembers.find(m => m.id === document.getElementById('ideaMember').value);
  return ModalPick.open({ month: document.getElementById('ideaMonth').value || currentMonth(),
    ...(ideaAdmin && selectedMember ? { member: selectedMember } : {}), ...options });
}
async function initIdeas() {
  if (!await requireAuth()) return;
  try {
    [ideaMembers, ideaMe, ideaAdmin] = await Promise.all([fetchMembers({ strict: true }), getCurrentMember(), isAdmin()]);
    sb.rpc('sss_trade_desk',{p:{}}).then(r=>investBadge(r.data),()=>{});
    const params = new URLSearchParams(location.search);
    document.getElementById('ideaMonth').value = params.get('month') || currentMonth();
    document.getElementById('ideaSearch').value = params.get('search') || '';
    document.getElementById('ideaMember').innerHTML = '<option value="">전체 담당자</option>' + ideaMembers.map(m => `<option value="${escapeHtml(m.id)}">${escapeHtml(m.name)}</option>`).join('');
    document.getElementById('newIdea').disabled = !ideaMe && !ideaAdmin;
    ModalPick.mount();
    ModalPick._onSubmit = reloadIdeas;
    await reloadIdeas();
    const target = ideas.find(row => String(row.pick_id || row.id) === params.get('id'));
    if (target) {
      document.getElementById('ideaMonth').value = target.month;
      renderIdeas();
      document.getElementById('idea-' + (target.pick_id || target.id))?.scrollIntoView({ block: 'center' });
    }
    if (params.get('action') === 'new') {
      if (params.get('presentation')) await openPickFromPresentation(params.get('presentation'));
      else await openPickForm();
    }
  } catch (error) {
    document.getElementById('ideaNotice').textContent = '탑픽을 불러오지 못했습니다. 새로고침해 주세요. ' + (error.message || '');
  }
}
initIdeas();

async function openPickFromPresentation(presentationId) {
  const { data: presentation, error } = await sb.from('presentations')
    .select('*').eq('id', presentationId).maybeSingle();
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
    const { data } = await sb.from('stock_prices')
      .select('stock_code,stock_name,market,price,market_cap')
      .eq('stock_code', presentation.stock_code).maybeSingle();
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
