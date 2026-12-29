import { feeLedger } from '../repositories/fees.js?v=c14b93fa0b92';

const {monthlyFee:REGULAR_FEE,startMonth:AUTO_LEDGER_START_MONTH}=SSSFeeAutomation.defaults;
const {
  buildEffectiveFees,
  buildEffectiveExpenses,
  compareFeeRecency,
  summarizeFundBalance,
  summarizeFundMonth,
} = window.SSSFeeAutomation;

function amountOf(record) {
  const amount = Number(record?.amount);
  return Number.isFinite(amount) ? amount : 0;
}
function feeWon(n) { return Math.abs(Math.round(Number(n) || 0)).toLocaleString() + '원'; }
function signedFeeWon(n) { return (n < 0 ? '-' : n > 0 ? '+' : '') + feeWon(n); }
function localDateKey(date = new Date()) {
  return date.getFullYear() + '-' +
    String(date.getMonth() + 1).padStart(2, '0') + '-' +
    String(date.getDate()).padStart(2, '0');
}
function monthLabel(month) {
  const [year, monthIndex] = String(month || '').split('-');
  return year && monthIndex ? year + '년 ' + Number(monthIndex) + '월' : '';
}
function shortMonthLabel(month) {
  const [year, monthIndex] = String(month || '').split('-');
  return year && monthIndex ? year.slice(2) + '.' + String(Number(monthIndex)) : '';
}
function makeElement(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}
function setTone(element, amount) {
  element.classList.remove('positive', 'negative', 'neutral');
  element.classList.add(amount > 0 ? 'positive' : amount < 0 ? 'negative' : 'neutral');
}
const CAT_LABEL = { room:'스터디룸', drink:'음료', dinner:'회식', other:'기타' };
const CAT_CLASS = { room:'cat-room', drink:'cat-drink', dinner:'cat-dinner', other:'cat-other' };

let members = [], storedFees = [], storedExpenses = [], fees = [], expenses = [];
let currentMember = null, isAdminUser = false;
let feeCurrentMonth = localDateKey().slice(0,7);
let modalReturnFocus = null;
let showAllExpenses = false;

function currentMonthKey() { return localDateKey().slice(0, 7); }
function selectedMonthSummary() {
  return summarizeFundMonth(fees, expenses, members, feeCurrentMonth, {
    monthlyFee: REGULAR_FEE,
    startMonth: AUTO_LEDGER_START_MONTH,
  });
}
function renderAll() {
  renderSummary();
  renderFees();
  renderExpenses();
  renderMonthlySummary();
}

// ── 월 이동
function changeMonth(delta) {
  const [y, m] = feeCurrentMonth.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  const nextMonth = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
  if (nextMonth > currentMonthKey()) return;
  feeCurrentMonth = nextMonth;
  renderAll();
}

function goToCurrentMonth() {
  feeCurrentMonth = currentMonthKey();
  renderAll();
}

// ── 데이터 렌더
function renderSummary() {
  const cutoffMonth = currentMonthKey();
  const { totalFees: totalFeeAmt, totalExpenses: totalExpAmt, balance } =
    summarizeFundBalance(fees, expenses, cutoffMonth);
  const monthSummary = selectedMonthSummary();

  document.getElementById('totalBalance').textContent = (balance < 0 ? '-' : '') + feeWon(balance);
  document.getElementById('totalFees').textContent     = feeWon(totalFeeAmt);
  document.getElementById('totalExpenses').textContent = feeWon(totalExpAmt);
  const netElement = document.getElementById('thisMonthNet');
  netElement.textContent = signedFeeWon(monthSummary.net);
  setTone(netElement, monthSummary.net);
}

function renderFees() {
  const summary = selectedMonthSummary();
  const todayMonth = currentMonthKey();
  const beforeAutoStart = feeCurrentMonth < AUTO_LEDGER_START_MONTH;
  const storedRegular = storedFees.filter(fee =>
    fee.fee_type === 'regular' && String(fee.month || '').slice(0, 7) === feeCurrentMonth
  );

  document.getElementById('currentMonthLabel').textContent = monthLabel(feeCurrentMonth);
  const nextButton = document.getElementById('nextMonthBtn');
  nextButton.disabled = feeCurrentMonth >= todayMonth;
  nextButton.setAttribute('aria-disabled', String(nextButton.disabled));
  document.getElementById('monthTodayBtn').hidden = feeCurrentMonth === todayMonth;

  const status = document.getElementById('monthFlowStatus');
  status.className = 'fund-month-status';
  if (beforeAutoStart) {
    status.classList.add('is-muted');
    status.textContent = '2026년 4월 이전은 저장된 직접 기록만 표시합니다.';
  } else if (storedRegular.length) {
    status.classList.add('is-attention');
    status.textContent = '기존 정기 회비 기록 ' + storedRegular.length + '건을 자동 계산보다 우선 적용하고 있습니다.';
  } else if (feeCurrentMonth === todayMonth) {
    status.classList.add('is-complete');
    status.textContent = monthLabel(feeCurrentMonth) + ' 정기 항목이 자동 장부에 반영됐습니다.';
  } else {
    status.classList.add('is-complete');
    status.textContent = monthLabel(feeCurrentMonth) + ' 자동 장부 내역입니다.';
  }

  document.getElementById('monthRegularIncome').textContent = '+' + feeWon(summary.regularIncome);
  document.getElementById('monthExtraIncome').textContent = summary.extraIncome ? '+' + feeWon(summary.extraIncome) : feeWon(0);
  document.getElementById('monthExpenseTotal').textContent = summary.totalExpense ? '-' + feeWon(summary.totalExpense) : feeWon(0);
  const monthNetElement = document.getElementById('monthNet');
  monthNetElement.textContent = signedFeeWon(summary.net);
  setTone(monthNetElement, summary.net);

  const regularAdjustment = summary.regularAdjustment;
  document.getElementById('monthRegularMeta').textContent = beforeAutoStart
    ? '자동 반영 시작 전'
    : '활성 ' + summary.activeMemberCount + '명 × ' + feeWon(REGULAR_FEE) +
      (regularAdjustment ? ' · 기준 대비 ' + signedFeeWon(regularAdjustment) : '');
  document.getElementById('monthExtraMeta').textContent = summary.extraCount
    ? '직접 등록 ' + summary.extraCount + '건'
    : '직접 등록 없음';
  document.getElementById('monthExpenseMeta').textContent =
    '스터디룸 ' + feeWon(summary.roomExpense) + ' · 기타 ' + feeWon(summary.variableExpense);
  document.getElementById('monthNetMeta').textContent = summary.net > 0
    ? feeWon(summary.net) + '이 남았습니다.'
    : summary.net < 0
      ? feeWon(summary.net) + '을 초과 지출했습니다.'
      : '수입과 지출이 같습니다.';
  document.getElementById('monthFlowFormula').textContent =
    '정기 ' + feeWon(summary.regularIncome) +
    ' + 일회성 ' + feeWon(summary.extraIncome) +
    ' − 스터디룸 ' + feeWon(summary.roomExpense) +
    ' − 기타 ' + feeWon(summary.variableExpense) +
    ' = ' + signedFeeWon(summary.net);

  renderMonthFlow(summary);
  renderAutomationRules(summary, beforeAutoStart);
  renderExceptions();
}

function createLedgerRow({ sign, title, meta, amount, badge, badgeClass }) {
  const row = makeElement('article', 'fund-ledger-row');
  const icon = makeElement('div', 'fund-ledger-sign ' + (sign === '+' ? 'income' : 'expense'), sign);
  icon.setAttribute('aria-hidden', 'true');
  const body = makeElement('div', 'fund-ledger-body');
  body.appendChild(makeElement('strong', '', title));
  body.appendChild(makeElement('p', '', meta));
  const chip = makeElement('span', 'fee-badge ' + (badgeClass || 'fee-auto'), badge);
  const value = makeElement('div', 'fund-ledger-amount ' + (sign === '+' ? 'positive' : 'negative'),
    amount ? sign + feeWon(amount) : feeWon(0));
  row.append(icon, body, chip, value);
  return row;
}

function renderMonthFlow(summary) {
  const list = document.getElementById('monthFlowList');
  list.replaceChildren();
  const beforeAutoStart = feeCurrentMonth < AUTO_LEDGER_START_MONTH;

  list.appendChild(createLedgerRow({
    sign: '+',
    title: beforeAutoStart ? '저장된 정기 회비' : '정기 회비 자동 반영',
    meta: beforeAutoStart
      ? '자동 장부 시작 전 직접 기록'
      : '활성 회원 ' + summary.activeMemberCount + '명 × ' + feeWon(REGULAR_FEE),
    amount: summary.regularIncome,
    badge: beforeAutoStart ? '직접 기록' : '자동',
    badgeClass: beforeAutoStart ? 'fee-extra' : 'fee-auto',
  }));

  if (summary.extraCount) {
    list.appendChild(createLedgerRow({
      sign: '+', title: '일회성 회비',
      meta: '직접 등록 ' + summary.extraCount + '건',
      amount: summary.extraIncome, badge: '직접 등록', badgeClass: 'fee-extra',
    }));
  }

  const roomStopped = summary.roomExpenses.some(expense => amountOf(expense) === 0);
  if (summary.roomCount || roomStopped) {
    const automaticRoom = summary.roomExpenses.find(expense => expense.is_auto);
    list.appendChild(createLedgerRow({
      sign: '-',
      title: roomStopped && summary.roomExpense === 0 ? '스터디룸 자동 반복 중지' : '스터디룸 이용료',
      meta: automaticRoom?.source_month
        ? monthLabel(automaticRoom.source_month) + ' 직접 등록 금액 기준'
        : '이번 달 직접 등록 · 이후 월 기준 금액',
      amount: summary.roomExpense,
      badge: automaticRoom ? '자동' : '직접 등록',
      badgeClass: automaticRoom ? 'fee-auto' : 'cat-room',
    }));
  }

  summary.variableExpenses
    .slice()
    .sort((a, b) => String(a.spent_at).localeCompare(String(b.spent_at)))
    .forEach(expense => {
      list.appendChild(createLedgerRow({
        sign: '-',
        title: expense.note || CAT_LABEL[expense.category] || '기타 지출',
        meta: expense.spent_at + ' · 직접 등록',
        amount: amountOf(expense),
        badge: CAT_LABEL[expense.category] || '기타',
        badgeClass: CAT_CLASS[expense.category] || 'cat-other',
      }));
    });

  if (!summary.roomCount && !summary.variableCount) {
    const empty = makeElement('div', 'fund-inline-note', '이 달에는 등록된 지출이 없습니다.');
    list.appendChild(empty);
  }
}

function getRoomRuleState(month) {
  const actualRoom = storedExpenses
    .filter(expense => expense.category === 'room' && String(expense.spent_at || '').slice(0, 7) <= month)
    .sort((a, b) => String(a.spent_at).localeCompare(String(b.spent_at)));
  if (!actualRoom.length) return { state: 'empty', amount: 0, sourceMonth: '' };

  const sourceMonth = String(actualRoom[actualRoom.length - 1].spent_at).slice(0, 7);
  const sourceEntries = actualRoom.filter(expense => String(expense.spent_at).slice(0, 7) === sourceMonth);
  if (sourceEntries.some(expense => amountOf(expense) === 0)) {
    return { state: 'stopped', amount: 0, sourceMonth };
  }
  return {
    state: 'active',
    amount: sourceEntries.reduce((sum, expense) => sum + amountOf(expense), 0),
    sourceMonth,
  };
}

function appendRule(container, label, value, meta, stateText, stateClass) {
  const row = makeElement('div', 'fund-rule-row');
  const body = makeElement('div', 'fund-rule-body');
  body.appendChild(makeElement('div', 'fund-rule-label', label));
  body.appendChild(makeElement('strong', '', value));
  body.appendChild(makeElement('p', '', meta));
  row.appendChild(body);
  row.appendChild(makeElement('span', 'fund-rule-state ' + stateClass, stateText));
  container.appendChild(row);
}

function renderAutomationRules(summary, beforeAutoStart) {
  const container = document.getElementById('automationRules');
  container.replaceChildren();
  appendRule(
    container,
    '정기 회비',
    summary.activeMemberCount + '명 × ' + feeWon(REGULAR_FEE),
    beforeAutoStart ? '2026년 4월부터 자동 반영' : '활성 회원 기준 · 매월 1일 장부 반영',
    beforeAutoStart ? '시작 전' : '자동',
    beforeAutoStart ? 'is-muted' : 'is-active'
  );

  const roomState = getRoomRuleState(feeCurrentMonth);
  if (beforeAutoStart) {
    appendRule(
      container, '스터디룸', '자동 반복 시작 전',
      '2026년 4월부터 마지막 직접 등록 금액을 반복',
      '시작 전', 'is-muted'
    );
  } else if (roomState.state === 'active') {
    appendRule(
      container, '스터디룸', feeWon(roomState.amount),
      monthLabel(roomState.sourceMonth) + ' 직접 등록 금액 기준',
      '자동 반복', 'is-active'
    );
  } else if (roomState.state === 'stopped') {
    appendRule(
      container, '스터디룸', '반복 중지',
      monthLabel(roomState.sourceMonth) + ' 0원 기록 기준',
      '중지', 'is-stopped'
    );
  } else {
    appendRule(
      container, '스터디룸', '기준 금액 없음',
      '첫 실제 지출을 등록하면 다음 달부터 반복',
      '등록 필요', 'is-attention'
    );
  }

  appendRule(
    container, '변동 항목', '일회성 회비 · 기타 지출',
    '등록한 달에만 한 번 반영', '직접 등록', 'is-manual'
  );
}

function renderExceptions() {
  const card = document.getElementById('exceptionsCard');
  const container = document.getElementById('automationExceptions');
  container.replaceChildren();
  if (!isAdminUser) {
    card.hidden = true;
    return;
  }

  const selectedRegular = storedFees.filter(fee =>
    fee.fee_type === 'regular' && String(fee.month || '').slice(0, 7) === feeCurrentMonth && fee.id
  );
  const selectedExtras = storedFees.filter(fee =>
    fee.fee_type === 'extra' && String(fee.month || '').slice(0, 7) === feeCurrentMonth && fee.id
  );
  const eligibleMemberIds = new Set(selectedMonthSummary().activeMembers.map(member => member.id));
  const convertibleRegular = feeCurrentMonth >= AUTO_LEDGER_START_MONTH
    ? selectedRegular.filter(fee => eligibleMemberIds.has(fee.member_id))
    : [];

  if (selectedRegular.length) {
    const latestByMember = new Map();
    selectedRegular.forEach(fee => {
      const current = latestByMember.get(fee.member_id);
      if (!current || compareFeeRecency(fee, current) > 0) latestByMember.set(fee.member_id, fee);
    });
    const duplicateCount = selectedRegular.length - latestByMember.size;
    const adjustmentCount = [...latestByMember.values()].filter(fee => amountOf(fee) !== REGULAR_FEE).length;
    const row = makeElement('div', 'fund-exception-row');
    const body = makeElement('div', 'fund-exception-body');
    body.appendChild(makeElement('strong', '', '기존 정기 회비 기록 ' + selectedRegular.length + '건'));
    const details = [latestByMember.size + '명 기록'];
    if (duplicateCount) details.push('중복 ' + duplicateCount + '건 합계 제외');
    if (adjustmentCount) details.push('기준 금액과 다른 기록 ' + adjustmentCount + '건');
    if (convertibleRegular.length) {
      if (convertibleRegular.length < selectedRegular.length) {
        details.push('자동 대체 불가 ' + (selectedRegular.length - convertibleRegular.length) + '건 보존');
      }
      body.appendChild(makeElement('p', '', details.join(' · ') + ' · 자동 계산보다 우선 적용 중'));
      const button = makeElement('button', 'btn fund-exception-action', '자동 계산으로 전환');
      button.type = 'button';
      button.onclick = convertMonthRegularFees;
      row.append(body, button);
    } else {
      body.appendChild(makeElement(
        'p', '',
        details.join(' · ') + (feeCurrentMonth < AUTO_LEDGER_START_MONTH
          ? ' · 자동 장부 시작 전 기록으로 보존됩니다.'
          : ' · 현재 회원 기준으로 자동 대체할 수 없어 보존됩니다.')
      ));
      row.appendChild(body);
    }
    container.appendChild(row);
  }

  selectedExtras.forEach(fee => {
    const row = makeElement('div', 'fund-exception-row');
    const body = makeElement('div', 'fund-exception-body');
    const memberName = fee.members?.name || '멤버';
    body.appendChild(makeElement('strong', '', memberName + ' · 일회성 회비 +' + feeWon(amountOf(fee))));
    body.appendChild(makeElement('p', '', fee.note || '메모 없음'));
    const button = makeElement('button', 'fund-icon-action', '삭제');
    button.type = 'button';
    button.setAttribute('aria-label', memberName + ' 일회성 회비 삭제');
    button.onclick = () => deleteExtraFee(fee.id, memberName);
    row.append(body, button);
    container.appendChild(row);
  });

  card.hidden = !container.children.length;
}

async function convertMonthRegularFees() {
  if (feeCurrentMonth < AUTO_LEDGER_START_MONTH) {
    toast('자동 장부 시작 전 기록은 자동 계산으로 전환할 수 없습니다.');
    return;
  }
  const eligibleMemberIds = new Set(selectedMonthSummary().activeMembers.map(member => member.id));
  const rows = storedFees.filter(fee =>
    fee.fee_type === 'regular' &&
    String(fee.month || '').slice(0, 7) === feeCurrentMonth &&
    eligibleMemberIds.has(fee.member_id) &&
    fee.id
  );
  if (!rows.length) return;
  if (!confirm(monthLabel(feeCurrentMonth) + ' 정기 회비 기록 ' + rows.length + '건을 삭제하고 자동 계산으로 전환할까요?')) return;
  const { error } = await feeLedger.removeRegular(rows.map(fee => fee.id));
  if (error) {
    toast('자동 계산 전환 오류: ' + error.message);
    return;
  }
  toast('✅ 자동 계산으로 전환했습니다.');
  await loadData();
}

async function deleteExtraFee(id, memberName) {
  if (!confirm(memberName + '님의 일회성 회비를 삭제할까요?')) return;
  const { error } = await feeLedger.removeExtra(id);
  if (error) {
    toast('일회성 회비 삭제 오류: ' + error.message);
    return;
  }
  await loadData();
}

function renderExpenses() {
  const category = document.getElementById('expenseFilter').value;
  const cutoffMonth = currentMonthKey();
  const list = expenses
    .filter(expense => String(expense.spent_at || '').slice(0, 7) <= cutoffMonth)
    .filter(expense => !category || expense.category === category)
    .sort((a, b) => String(b.spent_at).localeCompare(String(a.spent_at)));
  const container = document.getElementById('expenseList');
  const toggle = document.getElementById('expenseShowAll');
  container.replaceChildren();

  if (!list.length) {
    toggle.hidden = true;
    container.appendChild(makeElement('div', 'fund-empty-state', '아직 등록된 지출이 없습니다.'));
    return;
  }

  const visibleExpenses = showAllExpenses ? list : list.slice(0, 8);
  toggle.hidden = list.length <= 8;
  toggle.textContent = showAllExpenses ? '최근 8건만 보기' : '전체 ' + list.length + '건 보기';
  visibleExpenses.forEach(expense => {
    const row = makeElement('article', 'fund-expense-row');
    const body = makeElement('div', 'fund-expense-body');
    const titleLine = makeElement('div', 'fund-expense-title');
    titleLine.appendChild(makeElement(
      'span',
      'fee-badge ' + (expense.is_auto ? 'fee-auto' : (CAT_CLASS[expense.category] || 'cat-other')),
      (CAT_LABEL[expense.category] || '기타') + (expense.is_auto ? ' · 자동' : '')
    ));
    titleLine.appendChild(makeElement('strong', '', expense.note || CAT_LABEL[expense.category] || '지출'));
    body.appendChild(titleLine);
    body.appendChild(makeElement(
      'p', '',
      expense.spent_at + (expense.is_auto && expense.source_month
        ? ' · ' + monthLabel(expense.source_month) + ' 직접 등록 금액 기준'
        : ' · 직접 등록')
    ));

    const amount = makeElement(
      'div', 'fund-expense-amount',
      expense.category === 'room' && amountOf(expense) === 0 ? '반복 중지' : '-' + feeWon(amountOf(expense))
    );
    row.append(body, amount);

    if (isAdminUser && !expense.is_auto && expense.id) {
      const button = makeElement('button', 'fund-icon-action', '삭제');
      button.type = 'button';
      button.setAttribute('aria-label', (expense.note || CAT_LABEL[expense.category] || '지출') + ' 삭제');
      button.onclick = () => deleteExpense(expense);
      row.appendChild(button);
    }
    container.appendChild(row);
  });
}

function toggleExpenseList() {
  showAllExpenses = !showAllExpenses;
  renderExpenses();
}

async function deleteExpense(expense) {
  const message = expense.category === 'room'
    ? '이 스터디룸 직접 기록을 삭제하면 이후 월의 자동 반복 금액도 바뀔 수 있습니다. 삭제할까요?'
    : '이 지출 내역을 삭제할까요?';
  if (!confirm(message)) return;
  const { error } = await feeLedger.removeExpense(expense.id);
  if (error) {
    toast('지출 삭제 오류: ' + error.message);
    return;
  }
  await loadData();
}

function renderMonthlySummary() {
  const months = [];
  const now = new Date();
  for (let i = 5; i >= 0; i--) {
    const date = new Date(now.getFullYear(), now.getMonth() - i, 1);
    months.push(date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0'));
  }
  const summaries = months.map(month => summarizeFundMonth(fees, expenses, members, month, {
    monthlyFee: REGULAR_FEE,
    startMonth: AUTO_LEDGER_START_MONTH,
  }));
  const maxAmount = Math.max(...summaries.flatMap(summary => [summary.totalIncome, summary.totalExpense]), 1);
  const container = document.getElementById('monthlySummary');
  container.replaceChildren();

  summaries.forEach(summary => {
    const button = makeElement('button', 'fund-trend-item');
    button.type = 'button';
    button.classList.toggle('is-selected', summary.month === feeCurrentMonth);
    button.setAttribute('aria-pressed', String(summary.month === feeCurrentMonth));
    button.setAttribute(
      'aria-label',
      monthLabel(summary.month) +
      ', 회비 ' + feeWon(summary.totalIncome) +
      ', 지출 ' + feeWon(summary.totalExpense) +
      ', 순증감 ' + signedFeeWon(summary.net) +
      ', 장부 보기'
    );
    button.onclick = () => {
      feeCurrentMonth = summary.month;
      renderAll();
    };

    const header = makeElement('div', 'fund-trend-month');
    header.appendChild(makeElement('strong', '', shortMonthLabel(summary.month)));
    header.appendChild(makeElement('span', '', signedFeeWon(summary.net)));
    setTone(header.lastElementChild, summary.net);
    button.appendChild(header);

    [
      { label: '회비', value: summary.totalIncome, type: 'income' },
      { label: '지출', value: summary.totalExpense, type: 'expense' },
    ].forEach(item => {
      const line = makeElement('div', 'fund-trend-line');
      const labels = makeElement('div', 'fund-trend-labels');
      labels.append(makeElement('span', '', item.label), makeElement('span', '', feeWon(item.value)));
      const track = makeElement('div', 'fund-trend-track');
      const fill = makeElement('div', 'fund-trend-fill ' + item.type);
      fill.style.width = Math.max(item.value ? 5 : 0, Math.round(item.value / maxAmount * 100)) + '%';
      track.appendChild(fill);
      line.append(labels, track);
      button.appendChild(line);
    });
    container.appendChild(button);
  });
}

// ── 데이터 로드
async function loadData() {
  try {
    const [paid,spent]=await feeLedger.read();
    storedFees=paid;
    storedExpenses=spent;

    const throughMonth = localDateKey().slice(0,7);
    fees = buildEffectiveFees(storedFees, members, {
      monthlyFee: REGULAR_FEE,
      startMonth: AUTO_LEDGER_START_MONTH,
      throughMonth,
    });
    expenses = buildEffectiveExpenses(storedExpenses, {
      startMonth: AUTO_LEDGER_START_MONTH,
      throughMonth,
    });

    document.getElementById('updatedAt').textContent =
      monthLabel(currentMonthKey()) + ' 기준';
    renderAll();
  } catch(e) {
    const status=document.getElementById('updatedAt');
    status.textContent='회비 갱신 실패 · 이전 내역일 수 있습니다. ';
    const retry=document.createElement('button');
    retry.textContent='다시 조회';retry.onclick=loadData;status.append(retry);
    console.error('loadData 오류:', e);
    toast('데이터 로드 오류: ' + (e.message || '알 수 없는 오류'));
    return false;
  }
}

function showFundModal(id, firstInputId) {
  const modal = document.getElementById(id);
  modalReturnFocus = document.activeElement;
  modal.style.display = 'flex';
  modal.setAttribute('aria-hidden', 'false');
  document.querySelector('.layout')?.setAttribute('inert', '');
  document.body.classList.add('fund-modal-open');
  requestAnimationFrame(() => document.getElementById(firstInputId)?.focus());
}

function hideFundModal(id) {
  const modal = document.getElementById(id);
  modal.style.display = 'none';
  modal.setAttribute('aria-hidden', 'true');
  document.querySelector('.layout')?.removeAttribute('inert');
  document.body.classList.remove('fund-modal-open');
  modalReturnFocus?.focus?.();
  modalReturnFocus = null;
}

// ── 일회성 회비 등록 모달
function openFeeModal() {
  const sel = document.getElementById('fee-member');
  sel.replaceChildren();
  members.forEach(member => {
    const option = document.createElement('option');
    option.value = member.id;
    option.textContent = member.name;
    sel.appendChild(option);
  });
  document.getElementById('fee-month').value  = feeCurrentMonth;
  document.getElementById('fee-month').max = currentMonthKey();
  document.getElementById('fee-amount').value = '';
  document.getElementById('fee-note').value   = '';
  showFundModal('feeModal', 'fee-member');
}
function closeFeeModal() { hideFundModal('feeModal'); }

async function saveFee() {
  const memberId = document.getElementById('fee-member').value;
  const month    = document.getElementById('fee-month').value;
  const amount   = parseInt(document.getElementById('fee-amount').value);
  const note     = document.getElementById('fee-note').value.trim() || null;

  if (!memberId || !month || !Number.isFinite(amount) || amount <= 0) {
    toast('멤버, 반영 월, 추가 금액을 확인하세요.');
    return;
  }
  if (month > currentMonthKey()) {
    toast('일회성 회비는 이번 달까지만 등록할 수 있습니다.');
    return;
  }

  const btn = document.querySelector('#feeModal .btn-primary');
  if (btn?.disabled) return;
  if (btn) { btn.textContent = '등록 중...'; btn.disabled = true; }

  try {
    const check=await feeLedger.findExtra(memberId, month, amount);
    if(check.error)throw check.error;
    if(check.data.length&&!confirm('같은 회원·월·금액의 추가 회비가 있습니다. 한 건 더 등록할까요?'))return;
    const { error } = await feeLedger.addExtra(memberId, month, amount, note);
    if (error) throw error;
    toast('✅ 일회성 회비를 등록했습니다.');
    closeFeeModal();
    await loadData();
  } catch(e) {
    toast('저장 오류: ' + (e.message || '알 수 없는 오류'));
  } finally {
    if (btn) { btn.textContent = '등록'; btn.disabled = false; }
  }
}

// ── 지출 등록 모달
function openExpenseModal() {
  const today = localDateKey();
  document.getElementById('exp-date').value     = today;
  document.getElementById('exp-amount').value   = '';
  document.getElementById('exp-note').value     = '';
  document.getElementById('exp-category').value = 'room';
  document.getElementById('exp-date').max = today;
  showFundModal('expenseModal', 'exp-category');
}
function closeExpenseModal() { hideFundModal('expenseModal'); }

async function saveExpense() {
  const category = document.getElementById('exp-category').value;
  const amount   = parseInt(document.getElementById('exp-amount').value);
  const spentAt  = document.getElementById('exp-date').value;
  let note       = document.getElementById('exp-note').value.trim() || null;

  const validAmount = Number.isFinite(amount) && amount >= 0 && (category === 'room' || amount > 0);
  if (!validAmount || !spentAt) { toast('금액과 날짜를 확인하세요.'); return; }
  if (spentAt > localDateKey()) { toast('지출일은 오늘 이후로 등록할 수 없습니다.'); return; }
  if (category === 'room' && amount === 0 && !note) note = '스터디룸 자동 반복 중지';

  const btn = document.querySelector('#expenseModal .btn-primary');
  if (btn?.disabled) return;
  if (btn) { btn.textContent = '등록 중...'; btn.disabled = true; }

  try {
    const { error } = await feeLedger.addExpense(category, amount, spentAt, note, currentMember?.id || null);
    if (error) throw error;
    toast(category === 'room'
      ? (amount === 0 ? '✅ 스터디룸 자동 반복을 중지했습니다.' : '✅ 스터디룸 실제 금액 등록 완료 · 이후 월에 자동 반복됩니다.')
      : '✅ 지출 등록 완료');
    closeExpenseModal();
    await loadData();
  } catch(e) {
    toast('저장 오류: ' + (e.message || '알 수 없는 오류'));
  } finally {
    if (btn) { btn.textContent = '등록'; btn.disabled = false; }
  }
}

document.querySelectorAll('.fund-modal').forEach(modal => {
  modal.addEventListener('click', event => {
    if (event.target !== modal) return;
    if (modal.id === 'feeModal') closeFeeModal();
    if (modal.id === 'expenseModal') closeExpenseModal();
  });
});
document.addEventListener('keydown', event => {
  const openModal = [...document.querySelectorAll('.fund-modal')]
    .reverse()
    .find(modal => modal.getAttribute('aria-hidden') === 'false');
  if (event.key === 'Tab' && openModal) {
    const focusable = [...openModal.querySelectorAll(
      'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
    )].filter(element => getComputedStyle(element).display !== 'none');
    if (focusable.length) {
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
    return;
  }
  if (event.key !== 'Escape' || !openModal) return;
  if (document.getElementById('feeModal').style.display === 'flex') closeFeeModal();
  if (document.getElementById('expenseModal').style.display === 'flex') closeExpenseModal();
});

// ── 초기화
async function init() {
  await requireAuth();
  checkDBConnection();

  try {
    const [mem, me, adminFlag] = await Promise.all([
      fetchMembers({ includeInactive: true, strict: true }), getCurrentMember(), isAdmin()
    ]);
    members       = mem || [];
    currentMember = me;
    isAdminUser   = adminFlag;

    if (isAdminUser) {
      document.getElementById('adminBtns').hidden = false;
    }

    return await loadData();
  } catch(e) {
    console.error('init 오류:', e);
    toast('페이지 초기화 오류: ' + (e.message || '알 수 없는 오류'));
    return false;
  }
}


const actions = {
  previous: () => changeMonth(-1),
  next: () => changeMonth(1),
  goToCurrentMonth, toggleExpenseList,
  openFeeModal, closeFeeModal, saveFee,
  openExpenseModal, closeExpenseModal, saveExpense,
};
for (const button of document.querySelectorAll('[data-fee-action]')) {
  // Do not pass the click event as an optional modal argument.
  const action = actions[button.dataset.feeAction];
  button.addEventListener('click', () => action());
}
document.getElementById('expenseFilter').addEventListener('change', renderExpenses);
document.sssInitialLoad = init();
