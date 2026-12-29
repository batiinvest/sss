import { ideasRepo } from '../repositories/ideas.js?v=a988bf9fdfa5';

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
async function loadOrderBadge(retry=false){
  const status=document.getElementById('ideaOrderStatus');
  if(retry)SssView.pending(status,'진행 중인 주문 확인 중…');
  try{
    const {data,error}=await ideasRepo.access(sb);
    if(error||!Array.isArray(data?.items))throw Error();
    investBadge(data);
    status.replaceChildren();
  }catch{
    SssView.failure(status,'진행 중인 주문 건수 조회 실패',()=>loadOrderBadge(true));
    return false;
  }
}
async function reloadIdeas() {
  const select=document.getElementById('ideaMember');
  const selected=select.value;
  [ideas,ideaMembers]=await Promise.all([fetchAllPicks({},{strict:true}),fetchMembers({strict:true})]);
  select.replaceChildren(new Option('전체 담당자',''),...ideaMembers.map(m=>new Option(m.name,m.id)));
  select.value=ideaMembers.some(m=>String(m.id)===selected)?selected:'';
  await Promise.all([priceIdeas(),loadOrderBadge()]);
}
async function priceIdeas() {
  const codes=[...new Set(ideas.map(x=>x.stock_code).filter(Boolean))];
  try{ideaPrices=await investmentQuotes(codes,displayPrices(codes,()=>fetchCurrentPrices(codes)))}catch{ideaPrices={}}
  globalThis.SssPerformance?.ideaPanel(ideas,ideaPrices);
  renderIdeas();
}
function stepIdeaMonth(delta) {
  const input=document.getElementById('ideaMonth');
  const [y,m]=(input.value||currentMonth()).split('-').map(Number);
  const index=y*12+m-1+delta;
  if(index<12 || index>=120000)return;
  input.value=String(Math.floor(index/12)).padStart(4,'0')+'-'+String(index%12+1).padStart(2,'0');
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
  document.getElementById('ideaTotal').textContent=month?'등록 '+(ideaMembers.length-missing.length)+'/'+ideaMembers.length+'명 · 자동 연장 '+carried+'명':'전체 기간';
  document.querySelector('[data-idea-mode="missing"]').textContent=month?'미등록 '+missing.length:'미등록';
  const filter=document.getElementById('filterIdeas');
  filter.textContent=member||query?'필터 적용 중':'필터';
  const action=document.getElementById('newIdea');
  const targetId=ideaAdmin&&member?member:ideaMe?.id;
  const mine=targetId===ideaMe?.id;
  const editing=month&&effective.some(r=>r.member_id===targetId&&!r._isCarryFallback);
  action.textContent=targetId&&month?((mine?'내 ':'선택 회원 ')+'탑픽 '+(editing?'수정':'등록')):'탑픽 등록·수정';
  document.getElementById('ideaMember').disabled=ideaMode==='mine';
  document.getElementById('ideaSearch').disabled=ideaMode==='missing';
  const missingCards = month ? missing.filter(m =>
    (!member || m.id===member) && (ideaMode!=='mine' || m.id===ideaMe?.id) &&
    (ideaMode==='missing' || !query || m.name.toLowerCase().includes(query))
  ).map(m=>'<div class="card iv-missing">'+escapeHtml(m.name)+' · 미등록</div>').join('') : '';
  if(ideaMode==='missing'){
    globalThis.SssCharts?.picks([],ideaPrices);
    document.getElementById('ideaNotice').textContent=month?(missingCards?'':'해당하는 미등록 회원이 없습니다.'):'추천 월을 선택하세요.';
    document.getElementById('ideaList').innerHTML=missingCards;
    return;
  }
  const rows = effective.filter(row => (ideaMode!=='mine'||row.member_id===ideaMe?.id)&&(!member || row.member_id === member) &&
    (!query || [row.stock_name, row.stock_code, row.reason, row.member_name].join(' ').toLowerCase().includes(query)));
  document.getElementById('ideaNotice').textContent = rows.length
    ? (member||query||ideaMode==='mine'?rows.length+'건':'')
    : missingCards ? '' : '조건에 맞는 탑픽이 없습니다. 추천 월이나 담당자를 변경하거나 탑픽을 등록하세요.';
  globalThis.SssCharts?.picks(rows,ideaPrices);
  document.getElementById('ideaList').innerHTML = rows.map(row => {
    const price=ideaPrices[row.stock_code]?.price;
    return `<article class="card iv-idea" id="idea-${escapeHtml(row.pick_id || row.id)}">
    <div class="iv-line"><strong>${escapeHtml(row.stock_name)}</strong><span class="idea-return"><span class="sr-only">추천 후 수익률</span>${ideaRate(price,row.price_at)}</span></div>
    <small>${escapeHtml(row.member_name||'')} · ${escapeHtml(row.stock_code||'')}${month?'':' · '+escapeHtml(row.month)} <span class="idea-badge ${row._isCarryFallback?'carry':''}">${row._isCarryFallback?'자동 연장':row.is_auto_pick?'보유 종목 자동 반영':'직접 등록'}</span></small>
    <div class="iv-metrics"><div>추천 기준가<b>${row.price_at>0?won(row.price_at):'—'}</b></div><div>현재가<b>${price?won(price):'—'}</b></div>${row.target_price>0?`<div>목표가<b>${won(row.target_price)}</b></div>`:''}</div>
    ${row.target_price>0&&price>0?`<div class="iv-line">목표가까지 ${ideaRate(row.target_price,price)}</div>`:''}
    <div class="idea-foot"><details><summary>추천 이유</summary><p>${escapeHtml(row.reason||'투자 의견 없음')}</p>${row.target_cap?'목표 시가총액 '+Number(row.target_cap).toLocaleString('ko-KR')+'억원':''}</details>
    <div class="iv-line">${(ideaAdmin || ideaMe?.id === row.member_id) ? `<details class="idea-more" name="idea-actions"><summary aria-label="${escapeHtml(row.stock_name)} 더보기">•••</summary><button class="btn" data-edit-idea="${escapeHtml(row.pick_id || row.id)}">탑픽 수정</button></details>` : ''}
    ${/^[0-9A-Z]{6}$/.test(row.stock_code||'')?`<button class="btn iv-buy" onclick="navigateToAppRoute('members?desk=1&side=buy&ideaCode=${row.stock_code}')">매수 주문</button>`:''}</div></div>
    </article>`;
  }).join('') + missingCards;
  document.querySelectorAll('[data-edit-idea]').forEach(button => button.addEventListener('click', () => {
    button.closest("details").open=false;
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
    [ideaMembers, ideaMe, ideaAdmin, ideas] = await Promise.all([
      sharedRead('directory',0,()=>fetchMembers({ strict:true })), getCurrentMember(), isAdmin(),
      sharedRead('ideas',0,()=>fetchAllPicks({}, { strict:true }))
    ]);
    const orders=loadOrderBadge();
    const params = new URLSearchParams(location.search);
    document.getElementById('ideaMonth').value = params.get('month') || currentMonth();
    document.getElementById('ideaSearch').value = params.get('search') || '';
    document.getElementById('ideaMember').innerHTML = '<option value="">전체 담당자</option>' + ideaMembers.map(m => `<option value="${escapeHtml(m.id)}">${escapeHtml(m.name)}</option>`).join('');
    document.getElementById('newIdea').disabled = !ideaMe && !ideaAdmin;
    ModalPick.mount();
    ModalPick._onSubmit = reloadIdeas;
    const [,ordersLoaded]=await Promise.all([priceIdeas(),orders]);
    window.sssResume=reloadIdeas;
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
    return ordersLoaded!==false;
  } catch (error) {
    document.getElementById('ideaList').replaceChildren();
    document.getElementById('ideaNotice').textContent = '탑픽을 불러오지 못했습니다. 새로고침해 주세요. ' + (error.message || '');
    return false;
  }
}
document.sssInitialLoad = initIdeas();

async function openPickFromPresentation(presentationId) {
  const { data: presentation, error } = await ideasRepo.presentation(sb, presentationId);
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
    const { data } = await ideasRepo.stock(sb, presentation);
    stock = data || null;
  }
  if (!stock && !presentation.stock_code && stockName.length >= 2) {
    const matches = await searchStockPrices(stockName, 5);
    const exact=matches.filter(item=>item.stock_name===stockName);
    stock=exact.length===1?exact[0]:null;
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

// HTML event handlers and calls from other frames.
Object.assign(window, {
  reloadIdeas,
  stepIdeaMonth,
  renderIdeas,
  openPickForm
});
