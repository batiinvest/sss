let selectedBuyStock = null;
let members  = [];
let allPicks = [];
let allTrades = [];
let me    = null;
let admin = false;
let availableSellQuantity = 0;
let sellBalanceRequest = 0;
let sellBalanceReady = false;
let historyPage = 0;
let historyRequest = 0;
const tradeParams = new URLSearchParams(location.search);

async function init() {
  const session = await requireAuth();
  if (!session) return;
  if (!await isAdmin()) {
    document.querySelector('main').textContent='거래 수동 보정은 관리자 전용입니다.';
    navigateToAppRoute('members?desk=1&side='+(new URLSearchParams(location.search).get('type')==='sell'?'sell':'buy'));
    return;
  }
  setupTradeStockSearch();

  const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Seoul' });
  document.getElementById('buy-date').value = today;
  document.getElementById('sell-date').value = today;

  // 멤버·탑픽·거래 내역·본인정보 병렬 로드
  try {
    [members, allPicks, me, admin] = await Promise.all([
    fetchMembers({ strict: true }),
    fetchTradePositions({}, { strict: true }),
    getCurrentMember(),
    isAdmin(),
  ]);
  } catch (error) {
    const notice = document.getElementById('tradeAuthNotice');
    notice.hidden = false;
    notice.textContent = '매매 정보를 불러오지 못했습니다. 새로고침해 다시 시도하세요. ' + error.message;
    document.querySelectorAll('.trade-form-card input, .trade-form-card select, .trade-form-card button').forEach(el => { el.disabled = true; });
    return false;
  }

  // 셀렉트 채우기
  ['buy-member','sell-member'].forEach(id => {
    const el = document.getElementById(id);
    members.forEach(m => {
      const disabled = (!admin && (!me || m.id !== me.id)) ? ' disabled' : '';
      el.innerHTML += `<option value="${escapeHtml(m.id)}"${disabled}>${escapeHtml(m.name)}</option>`;
    });
    if (me && el) el.value = me.id;
  });
  const fltEl = document.getElementById('tradeFilterMember');
  members.forEach(m => fltEl.innerHTML += `<option value="${escapeHtml(m.id)}">${escapeHtml(m.name)}</option>`);

  document.getElementById('buy-member').addEventListener('change', () => updatePickSelect('buy'));
  document.getElementById('sell-member').addEventListener('change', () => updatePickSelect('sell'));
  document.getElementById('sell-pick').addEventListener('change', loadAvailableSellQuantity);

  await filterTrades();

  // 자동 선택 후 pick 목록 갱신
  if (me) {
    updatePickSelect('buy');
    updatePickSelect('sell');
  }

  if (!me && !admin) {
    const notice = document.getElementById('tradeAuthNotice');
    notice.hidden = false;
    notice.textContent = '멤버 정보와 연결되지 않은 계정은 매매를 등록할 수 없습니다. 관리자에게 계정 연결을 요청해 주세요.';
    document.querySelectorAll('.trade-form-card input, .trade-form-card select, .trade-form-card button').forEach(el => { el.disabled = true; });
  }

  const requestedType = tradeParams.get('type') === 'sell' ? 'sell' : 'buy';
  showTradeForm(requestedType);
  await preselectRequestedPick(requestedType, tradeParams.get('pick'));
  await showPendingTrade();
}

async function showPendingTrade() {
  const notice = document.getElementById('pendingTradeNotice');
  try {
    const request = await getPendingCorporateTrade();
    notice.hidden = !request;
    if (request) {
      const p = request.payload;
      document.getElementById('pendingTradeText').textContent =
        `${p.stock_name} ${p.trade_type === 'buy' ? '매수' : '매도'} ${p.quantity}주 · 처리 결과를 확인하지 못했습니다. 원래 요청으로 결과를 확인하세요.`;
    }
  } catch (error) {
    notice.hidden = false;
    document.getElementById('pendingTradeText').textContent = '거래 복구 정보를 읽지 못했습니다. ' + error.message;
  }
}

async function resolvePendingTrade() {
  const button = document.getElementById('pendingTradeRetry');
  if (button.disabled) return;
  button.disabled = true;
  let saved = false;
  try {
    const request = await getPendingCorporateTrade();
    if (!request) return;
    await submitCorporateTrade(request.payload);
    saved = true;
    clearTradeInputs(request.payload.trade_type);
    await reloadTradeState(request.payload.trade_type, request.payload.member_id);
    toast('거래 저장 결과를 확인했습니다.');
  } catch (error) {
    toast(saved ? '거래는 저장됐지만 화면 갱신에 실패했습니다. 새로고침해 주세요.' : error.message);
  } finally {
    button.disabled = false;
    await showPendingTrade();
  }
}

function showTradeForm(type) {
  const isSell = type === 'sell';
  document.getElementById('buyFormCard').classList.toggle('active', !isSell);
  document.getElementById('sellFormCard').classList.toggle('active', isSell);
  document.getElementById('mobileBuyTab').setAttribute('aria-selected', String(!isSell));
  document.getElementById('mobileSellTab').setAttribute('aria-selected', String(isSell));
}

async function preselectRequestedPick(type, pickId) {
  if (!pickId) return;
  const pick = allPicks.find(item => String(item.pick_id || item.id) === String(pickId));
  if (!pick) { toast('선택한 거래 종목을 찾지 못했습니다.'); return; }
  if (!admin && (!me || pick.member_id !== me.id)) { toast('본인의 거래만 등록할 수 있습니다.'); return; }
  const memberSelect = document.getElementById(`${type}-member`);
  memberSelect.value = pick.member_id;
  updatePickSelect(type);
  const pickSelect = document.getElementById(`${type}-pick`);
  if (type === 'buy') setBuyStockMode('existing');
  pickSelect.value = pick.pick_id || pick.id;
  if (type === 'sell') await loadAvailableSellQuantity();
}

function updatePickSelect(type) {
  const memberId = document.getElementById(`${type}-member`).value;
  const pickSel  = document.getElementById(`${type}-pick`);
  const previous = pickSel.value;
  pickSel.innerHTML = '<option value="">선택</option>';

  const filtered = allPicks.filter(p => {
    if (p.member_id !== memberId) return false;
    if (type === 'buy') {
      // Completed holdings may be bought again; the server calculates new cost.
      return true;
    } else {
      return Number(p.buy_price) > 0 && (Number(p.buy_quantity) > 0 || p.status === 'sold');
    }
  });

  if (!filtered.length) {
    pickSel.innerHTML += type === 'buy'
      ? '<option value="" disabled>기존 거래 없음 · 위에서 종목 검색</option>'
      : '<option value="" disabled>보유 중인 종목 없음</option>';
    document.getElementById(type + 'PickHelp').textContent = !memberId ? '담당자를 먼저 선택하세요.' : type === 'buy'
      ? '이 담당자의 거래 기록이 없습니다. 위에서 종목을 검색해 바로 매수하세요.'
      : '이 담당자에게 매수 기록이 있는 종목이 없습니다.';
    if (type === 'sell') loadAvailableSellQuantity();
    return;
  }

  filtered.forEach(p => {
    const label = type === 'buy'
      ? `${p.stock_name} · ${p.month || ''}${p.status === 'sold' ? ' (재매수)' : p.buy_price ? ' (추가 매수)' : ''}`
      : `${p.stock_name} · ${p.month || ''} (${p.status === 'sold' ? '현재 잔고 없음 · 과거 거래 확인' : '평균 매수가 ' + Number(p.buy_price).toLocaleString() + '원'})`;
    pickSel.innerHTML += `<option value="${escapeHtml(p.pick_id || p.id)}" data-buy="${p.buy_price||''}" data-qty="${p.buy_quantity||''}">${escapeHtml(label)}</option>`;
  });
  if (filtered.some(p => String(p.pick_id || p.id) === String(previous))) pickSel.value = previous;
  document.getElementById(type + 'PickHelp').textContent = type === 'buy'
    ? '추가 매수할 기존 기록을 선택하거나 위에서 새 종목을 검색하세요.'
    : '현재 잔고가 없는 종목도 과거 매도일의 잔고를 확인할 수 있습니다.';
  if (type === 'sell') loadAvailableSellQuantity();
}

function setBuyStockMode(mode) {
  const existing = mode === 'existing';
  if (document.getElementById(existing ? 'buyExistingMode' : 'buySearchMode').getAttribute('aria-pressed') === 'true') return;
  document.getElementById('buySearchPanel').hidden = existing;
  document.getElementById('buyExistingPanel').hidden = !existing;
  document.getElementById('buySearchMode').setAttribute('aria-pressed', String(!existing));
  document.getElementById('buyExistingMode').setAttribute('aria-pressed', String(existing));
  selectedBuyStock = null;
  document.getElementById('buy-stock').value = '';
  document.getElementById('buy-pick').value = '';
  document.getElementById('buy-stock-results').style.display = 'none';
  document.getElementById('buyStockSelected').textContent = '검색 결과에서 매수할 종목을 선택하세요.';
}

function setupTradeStockSearch() {
  const input = document.getElementById('buy-stock');
  input.addEventListener('input', () => {
    selectedBuyStock = null;
    document.getElementById('buy-pick').value = '';
    document.getElementById('buyStockSelected').textContent = '검색 결과에서 종목을 선택하세요.';
  });
  bindStockSearch(input, document.getElementById('buy-stock-results'), stock => {
    selectedBuyStock = { ...stock };
    input.value = stock.stock_name;
    document.getElementById('buy-pick').value = '';
    document.getElementById('buyStockSelected').textContent = stock.stock_name + ' · ' + stock.stock_code;
    document.getElementById('buy-price').focus();
  });
  document.getElementById('buy-pick').addEventListener('change', () => {
    selectedBuyStock = null;
    input.value = '';
    const id = document.getElementById('buy-pick').value;
    const row = allPicks.find(item => String(item.pick_id || item.id) === String(id));
    document.getElementById('buyStockSelected').textContent = row
      ? row.stock_name + ' · 기존 거래에 추가 매수' : '검색 결과에서 종목을 선택하세요.';
  });
}

async function loadAvailableSellQuantity() {
  const token = ++sellBalanceRequest;
  const pickId = document.getElementById('sell-pick').value;
  const date = document.getElementById('sell-date').value;
  const message = document.getElementById('sellAvailable');
  availableSellQuantity = 0;
  sellBalanceReady = false;
  document.getElementById('sellAllBtn').disabled = true;
  document.getElementById('sell-qty').max = '0';
  const option = document.getElementById('sell-pick').selectedOptions[0];
  if (option) option.dataset.buy = '';
  calcSellReturn();
  if (!pickId) { message.textContent = '매도 가능 수량: 종목을 선택하세요.'; return; }
  SssView.pending(message,'매도 가능 수량 확인 중…');
    try {
      if (!await corporateBackendAvailable()) throw new Error('거래일 기준 잔고를 확인할 수 없습니다. 관리자에게 문의하세요.');
      if (!date) throw new Error('매도일을 선택하세요.');
      const rows = await corporateRpc('sss_corporate_positions', {
        p_pick_ids: [pickId], p_as_of: tradeDateTime(date),
      });
      // Server returns all selected positions, including positions without actions.
      const position = (rows || []).find(row => String(row.pick_id) === String(pickId));
      if (!position) throw new Error('거래일 기준 잔고를 확인하지 못했습니다.');
      if (token !== sellBalanceRequest || document.getElementById('sell-pick').value !== pickId || document.getElementById('sell-date').value !== date) return;
      if (!Number.isFinite(Number(position.tradableQuantity)) || Number(position.tradableQuantity) < 0) throw new Error('매도 가능 수량이 올바르지 않습니다.');
      availableSellQuantity = Number(position.tradableQuantity);
      sellBalanceReady = true;
      document.getElementById('sellAllBtn').disabled = availableSellQuantity <= 0 || document.getElementById('sellSubmitBtn').disabled;
      document.getElementById('sell-qty').max = String(availableSellQuantity);
      document.getElementById('sell-pick').selectedOptions[0].dataset.buy = String(position.averagePrice);
      message.textContent = `매도 가능 ${availableSellQuantity.toLocaleString('ko-KR')}주 · 신주 미입고 ${Number(position.pendingQuantity).toLocaleString('ko-KR')}주`;
      calcSellReturn();
      return true;
    } catch (error) {
      if (token !== sellBalanceRequest) return;
      SssView.failure(message,error.message||'매도 가능 수량 조회 실패',loadAvailableSellQuantity);
      document.getElementById('sell-qty').max = '0';
      return;
    }
}

function fillAllSellQuantity() {
  if (!sellBalanceReady || availableSellQuantity <= 0 || document.getElementById('sellAllBtn').disabled) return;
  document.getElementById('sell-qty').value = String(availableSellQuantity);
  calcSellReturn();
}

function calcBuyAmount() {
  const p = tradeInteger(document.getElementById('buy-price').value) || 0;
  const q = tradeInteger(document.getElementById('buy-qty').value) || 0;
  document.getElementById('buyAmount').textContent = p && q ? won(p * q) : '—';
}

function calcSellReturn() {
  const sp = tradeInteger(document.getElementById('sell-price').value) || 0;
  const sq = tradeInteger(document.getElementById('sell-qty').value) || 0;
  const pickOpt = document.getElementById('sell-pick').selectedOptions[0];
  const bp  = Number(pickOpt?.dataset?.buy) || 0;
  const valid = sellBalanceReady && sq <= availableSellQuantity;
  document.getElementById('sellQuantityError').textContent = sellBalanceReady && sq > availableSellQuantity ? `매도 가능 수량 ${availableSellQuantity.toLocaleString('ko-KR')}주를 초과했습니다.` : '';
  document.getElementById('sellAmount').textContent = valid && sp && sq ? won(sp * sq) : '—';

  if (valid && bp && sp && sq) {
    const r = ((sp - bp) / bp * 100).toFixed(2);
    const profit = (sp - bp) * sq;
    document.getElementById('sellReturn').innerHTML = `<span class="${rCls(r)}">${pct(r)}</span>`;
    document.getElementById('sellProfit').innerHTML = `<span class="${rCls(profit)}">${profit >= 0 ? '+' : ''}${won(profit)}</span>`;
  } else {
    document.getElementById('sellReturn').textContent = '—';
    document.getElementById('sellProfit').textContent = '—';
  }
}

const pendingTradeForms = new Set();
function setTradeFormBusy(type, busy) {
  if (busy) pendingTradeForms.add(type);
  else pendingTradeForms.delete(type);
  document.sssOrderPending = pendingTradeForms.size > 0;
  document.querySelectorAll('#' + type + 'FormCard input, #' + type + 'FormCard select, #' + type + 'FormCard button')
    .forEach(element => { element.disabled = busy; });
  if (type === 'sell') document.getElementById('sellAllBtn').disabled = busy || !sellBalanceReady || availableSellQuantity <= 0;
}

function tradeInteger(value) {
  const number = Number(String(value).trim());
  return Number.isSafeInteger(number) && number > 0 && number <= 2147483647 ? number : NaN;
}

async function submitBuy() {
  if (document.getElementById('buySubmitBtn').disabled) return;
  const memberId = document.getElementById('buy-member').value;
  const pickId    = document.getElementById('buy-pick').value;
  const price = tradeInteger(document.getElementById('buy-price').value);
  const quantity = tradeInteger(document.getElementById('buy-qty').value);
  const note      = document.getElementById('buy-note').value.trim();
  const date      = document.getElementById('buy-date').value;
  const pick      = allPicks.find(item => String(item.pick_id || item.id) === String(pickId));

  setTradeError('buy', '');
  if (!admin && (!me || memberId !== me.id)) return setTradeError('buy', '본인의 매수만 등록할 수 있습니다.');
  if (!memberId || (!pickId && !selectedBuyStock?.stock_code) || !date || !Number.isFinite(price) || price <= 0 || !Number.isFinite(quantity) || quantity <= 0) {
    return setTradeError('buy', '종목, 매수일, 매수가와 매수 수량을 모두 확인해 주세요.');
  }
  if (pickId && (!pick || pick.member_id !== memberId)) return setTradeError('buy', '담당자와 거래 종목 정보가 일치하지 않습니다.');

  const button = document.getElementById('buySubmitBtn');
  setTradeFormBusy('buy', true);
  button.disabled = true;
  button.textContent = '저장 중…';
  let saved = false;

  try {
    await submitTrade({ member_id: memberId, ...(pickId ? { position_id: pickId } : { stock_code: selectedBuyStock.stock_code }), trade_type: 'buy',
      stock_name: pick?.stock_name || selectedBuyStock.stock_name, price, quantity, note: note || null,
      traded_at: tradeDateTime(date) });
    saved = true;
    clearTradeInputs('buy');
    selectedBuyStock = null;
    document.getElementById('buy-stock').value = '';
    document.getElementById('buyStockSelected').textContent = '검색 결과에서 종목을 선택하세요.';
    await reloadTradeState('buy', memberId);
    toast('매수를 저장했습니다. 보유·완료 화면에서 확인할 수 있습니다.');
  } catch(e) {
    setTradeError('buy', saved ? '매수는 저장됐지만 화면 갱신에 실패했습니다. 새로고침해 주세요.' : await tradeFailureMessage(e));
  } finally {
    setTradeFormBusy('buy', false);
    button.disabled = false;
    button.textContent = '매수 저장';
    await showPendingTrade();
  }
}

async function submitSell() {
  if (document.getElementById('sellSubmitBtn').disabled) return;
  const memberId = document.getElementById('sell-member').value;
  const pickId    = document.getElementById('sell-pick').value;
  const price = tradeInteger(document.getElementById('sell-price').value);
  const quantity = tradeInteger(document.getElementById('sell-qty').value);
  const note      = document.getElementById('sell-note').value.trim();
  const date      = document.getElementById('sell-date').value;
  const pick      = allPicks.find(item => String(item.pick_id || item.id) === String(pickId));

  setTradeError('sell', '');
  if (!admin && (!me || memberId !== me.id)) return setTradeError('sell', '본인의 매도만 등록할 수 있습니다.');
  if (!memberId || !pickId || !date || !Number.isFinite(price) || price <= 0 || !Number.isFinite(quantity) || quantity <= 0) {
    return setTradeError('sell', '보유종목, 매도일, 매도가와 수량을 모두 확인해 주세요.');
  }
  if (!pick || pick.member_id !== memberId) return setTradeError('sell', '담당자와 보유종목 정보가 일치하지 않습니다.');
  const button = document.getElementById('sellSubmitBtn');
  setTradeFormBusy('sell', true);
  button.disabled = true;
  button.textContent = '저장 중…';
  let saved = false;

  try {
    // Resolve an uncertain original request before considering its reduced balance.
    if (!await getPendingCorporateTrade()) {
      if (!await loadAvailableSellQuantity()) return setTradeError('sell', '매도 가능 수량을 확인한 후 다시 시도하세요.');
      if (quantity > availableSellQuantity) return setTradeError('sell', `매도 가능 수량 ${availableSellQuantity.toLocaleString('ko-KR')}주를 초과해 매도할 수 없습니다.`);
    }
    await submitTrade({ member_id: memberId, position_id: pickId, trade_type: 'sell',
      stock_name: pick.stock_name, price, quantity, note: note || null,
      traded_at: tradeDateTime(date) });
    saved = true;
    clearTradeInputs('sell');
    await reloadTradeState('sell', memberId);
    toast('매도를 저장했습니다. 남은 보유수량을 다시 계산했습니다.');
  } catch(e) {
    setTradeError('sell', saved ? '매도는 저장됐지만 화면 갱신에 실패했습니다. 새로고침해 주세요.' : await tradeFailureMessage(e));
  } finally {
    setTradeFormBusy('sell', false);
    button.disabled = false;
    button.textContent = '매도 저장';
    await showPendingTrade();
  }
}

async function tradeFailureMessage(error) {
  try {
    if (await getPendingCorporateTrade()) return '처리 결과를 확인하지 못했습니다. 위의 미확인 거래 결과 확인 버튼을 눌러 주세요. ' + (error.message || '');
  } catch (_) { return '거래 복구 정보를 확인하지 못했습니다. 새로고침 후 확인해 주세요. ' + (error.message || ''); }
  return error.message || '저장하지 못했습니다. 입력값을 확인해 주세요.';
}

function tradeDateTime(date) {
  const time = new Date(date + 'T12:00:00+09:00').getTime();
  const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Seoul' });
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(time) || new Date(time).toLocaleDateString('sv-SE', { timeZone: 'Asia/Seoul' }) !== date) throw new Error('올바른 거래일을 선택하세요.');
  if (date > today) throw new Error('미래 날짜의 거래는 등록할 수 없습니다.');
  return new Date(date === today ? Math.min(time, Date.now()) : time).toISOString();
}

function setTradeError(type, message) {
  const element = document.getElementById(type + '-error');
  element.textContent = message;
  if (message) element.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

function clearTradeInputs(type) {
  ['price', 'qty', 'note'].forEach(suffix => { document.getElementById(type + '-' + suffix).value = ''; });
}

async function reloadTradeState(type, memberId) {
  allPicks = await fetchTradePositions({}, { strict: true });
  await filterTrades();
  document.getElementById(type + '-member').value = memberId;
  updatePickSelect('buy');
  updatePickSelect('sell');
  ['price', 'qty', 'note'].forEach(suffix => { document.getElementById(type + '-' + suffix).value = ''; });
  if (type === 'buy') calcBuyAmount();
  else calcSellReturn();
}

function renderTrades(trades) {
  const tbody = document.getElementById('tradesTbody');
  const mobile = document.getElementById('mobileTradeHistory');
  if (!trades.length) {
    tbody.innerHTML = '<tr><td colspan="8" class="empty-cell">매매 내역이 없습니다</td></tr>';
    mobile.innerHTML = '<div class="mobile-empty-state"><strong>아직 거래 내역이 없습니다.</strong><span>첫 매수 또는 매도를 등록해 보세요.</span></div>';
    return;
  }
  mobile.innerHTML = trades.map(t => {
    const typeLabel = t.trade_type === 'buy' ? '매수' : '매도';
    return `<article class="mobile-stock-card">
      <span class="mobile-stock-card-head"><strong>${escapeHtml(t.stock_name)}</strong><span class="badge ${t.trade_type === 'buy' ? 'b-buy' : 'b-sell'}">${typeLabel}</span></span>
      <span class="mobile-stock-card-meta">${escapeHtml(t.members?.name || '담당자 미정')} · ${escapeHtml(fmtDateTime(t.traded_at))}</span>
      <span class="mobile-stock-card-metrics">
        <span>체결가<strong>${won(t.price)}</strong></span>
        <span>수량<strong>${Number(t.quantity).toLocaleString('ko-KR')}주</strong></span>
        <span>거래금액<strong>${won(t.price * t.quantity)}</strong></span>
      </span>
      <span class="mobile-stock-card-foot">${escapeHtml(t.note || '메모 없음')}</span>
    </article>`;
  }).join('');
  tbody.innerHTML = trades.map(t => {
    const ds = fmtDateTime(t.traded_at);
    const typeBadge = t.trade_type === 'buy'
      ? '<span class="badge b-buy">매수</span>'
      : '<span class="badge b-sell">매도</span>';
    return `<tr>
      <td class="muted" style="white-space:nowrap;">${ds}</td>
      <td>${escapeHtml(t.members?.name || '-')}</td>
      <td style="font-weight:500;">${escapeHtml(t.stock_name)}</td>
      <td>${typeBadge}</td>
      <td>${won(t.price)}</td>
      <td>${t.quantity}주</td>
      <td>${won(t.price * t.quantity)}</td>
      <td class="muted" style="font-size:12px;">${escapeHtml(t.note || '-')}</td>
    </tr>`;
  }).join('');
}

async function filterTrades(page = 0) {
  const token = ++historyRequest;
  const prev = document.getElementById('historyPrev'), next = document.getElementById('historyNext');
  const status = document.getElementById('historyStatus');
  prev.disabled = next.disabled = true;
  SssView.pending(status,'거래 내역 조회 중…');
  document.getElementById('tradesTbody').replaceChildren();
  document.getElementById('mobileTradeHistory').replaceChildren();
  try {
    const result = await fetchTradeHistory({
      memberId: document.getElementById('tradeFilterMember').value,
      type: document.getElementById('tradeFilterType').value,
      from: document.getElementById('tradeFilterFrom').value,
      to: document.getElementById('tradeFilterTo').value,
      page,
    });
    if (token !== historyRequest) return;
    historyPage = page;
    allTrades = result.data;
    renderTrades(allTrades);
    status.textContent = `총 ${result.count.toLocaleString('ko-KR')}건 · ${page + 1}페이지`;
    prev.disabled = page === 0;
    next.disabled = (page + 1) * 50 >= result.count;
  } catch (error) {
    if (token !== historyRequest) return;
    SssView.failure(status,'거래 내역을 조회하지 못했습니다.',()=>filterTrades(page));
  }
}


document.getElementById('historyPrev').onclick = () => filterTrades(historyPage - 1);
document.getElementById('historyNext').onclick = () => filterTrades(historyPage + 1);
document.sssInitialLoad = init();

// HTML handlers and cross-frame navigation.
Object.assign(window, {
  resolvePendingTrade,
  showTradeForm,
  setBuyStockMode,
  loadAvailableSellQuantity,
  fillAllSellQuantity,
  calcBuyAmount,
  calcSellReturn,
  submitBuy,
  submitSell,
  filterTrades
});
