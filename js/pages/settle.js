import { annualLedger } from '../repositories/settle.js?v=31f99dc13866';

let allSettles = [];
let annualAdmin = false;
let annualSettlementLocked = false;

function labelAnnualRows(){
  for(const table of document.querySelectorAll('#annualSection table')){
    const labels=Array.from(table.querySelectorAll('thead th'),th=>th.textContent);
    for(const row of table.querySelectorAll('tbody tr'))Array.from(row.cells).forEach((cell,i)=>cell.dataset.label=labels[i]||'');
  }
}
async function init() {
  await requireAuth();
  checkDBConnection();
  annualAdmin = await isAdmin() && new URLSearchParams(location.search).get('manage')==='1';
  if(!annualAdmin) document.querySelector('.page-title').textContent='결산 내역';
  document.getElementById('annualOpenBtn').hidden = !annualAdmin;

  if(!annualAdmin)document.getElementById("annualSection").before(document.getElementById("closedPanel"));
  // 멤버 & 결산 내역 병렬 로드
  [members, allSettles] = await Promise.all([
    fetchMembers(),
    fetchSettlements()
  ]);

  renderSettles(allSettles);
  await loadAnnualHistory();
}

function renderSettles(settles) {
  const tbody = document.getElementById('settleTbody');
  document.getElementById('settleCount').textContent=settles.length+'건';
  document.getElementById('closedTrades').innerHTML=settles.map(s=>{
    const net=s.net_profit, rate=s.return_rate;
    return `<article class="closedTrade">
      <div class="closeRow"><strong>${escapeHtml(s.picks?.stock_name||'종목 미정')}</strong>
        <b class="${rCls(net)}">${net==null?'—':(net>0?'+':'')+won(net)}</b></div>
      <div class="closeRow"><span>${escapeHtml(s.members?.name||'—')} · ${escapeHtml(fmtDate(s.settled_at))}</span>
        <b class="${rCls(rate)}">${rate==null?'—':pct(rate)}</b></div>
      <details><summary>상세 보기</summary>
        <div class="closeRow"><span>매수가</span><b>${won(s.buy_price)}</b></div>
        <div class="closeRow"><span>매도가</span><b>${won(s.sell_price)}</b></div>
        <div class="closeRow"><span>수수료</span><b>${won(s.tax_fee)}</b></div>
        <div class="closeRow"><span>결산 후 기준금액</span><b>${won(s.new_base_amount)}</b></div>
        ${s.corporate_note?'<p>'+escapeHtml(s.corporate_note)+'</p>':''}
      </details></article>`;
  }).join('')||'<p class="muted">아직 결산 내역이 없습니다.</p>';
  if (!settles.length) {
    tbody.innerHTML = '<tr><td colspan="9" class="empty-cell">결산 내역이 없습니다</td></tr>';
    return;
  }
  tbody.innerHTML = settles.map(s => {
    const ds = fmtDate(s.settled_at);
    return `<tr>
      <td class="muted">${ds}</td>
      <td>${escapeHtml(s.members?.name || '-')}</td>
      <td style="font-weight:500;">${escapeHtml(s.picks?.stock_name || '-')}${s.corporate_note ? '<br><small>' + escapeHtml(s.corporate_note) + '</small>' : ''}</td>
      <td>${won(s.buy_price)}</td>
      <td>${won(s.sell_price)}</td>
      <td class="muted">-${won(s.tax_fee)}</td>
      <td class="${rCls(s.net_profit)}">${s.net_profit>=0?'+':''}${won(s.net_profit)}</td>
      <td class="${rCls(s.return_rate)}">${pct(s.return_rate)}</td>
      <td style="font-weight:500;">${won(s.new_base_amount)}</td>
    </tr>`;
  }).join('');
}


// ── 연말 결산 관련 함수들
let members = [];
let annualData = [];

function openAnnualForm() {
  if (!annualAdmin || annualSettlementLocked) return;
  const form = document.getElementById('annualForm');
  form.style.display = 'block';
  // 현재 연도 자동 입력
  document.getElementById('a-year').value = new Date().getFullYear() - 1;
  document.getElementById('annualPreview').style.display = 'none';
  document.getElementById('annualConfirmBtn').style.display = 'none';
  form.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

let annualRead=0;
function closeAnnualForm() {
  annualRead++;
  document.getElementById('annualCalculate').disabled=false;
  document.getElementById('annualStatus').replaceChildren();
  document.getElementById('annualForm').style.display = 'none';
}

async function calcAnnualPreview() {
  const button=document.getElementById('annualCalculate'),status=document.getElementById('annualStatus');
  if(button.disabled)return;
  status.replaceChildren();
  window._annualCalc = null;
  document.getElementById('annualConfirmBtn').style.display = 'none';
  if (!annualAdmin || annualSettlementLocked) { toast('관리자 확인 또는 결산 복구가 필요합니다.'); return; }
  const year  = parseInt(document.getElementById('a-year').value);
  const prize = parseInt(document.getElementById('a-prize').value) || 0;

  if (!Number.isInteger(year) || year < 2020 || year > 2099) { toast('유효한 결산 연도를 입력하세요.'); return; }
  if (prize < 0) { toast('시상금은 0 이상이어야 합니다.'); return; }

  const read=++annualRead;
  button.disabled=true;
  SssView.pending(status,'결산 기준금액 확인 중…');
  try {
    const rows=await fetchMembers({strict:true});
    if(read!==annualRead)return;
    status.replaceChildren();
    if(year!==parseInt(document.getElementById('a-year').value) ||
       prize!==(parseInt(document.getElementById('a-prize').value)||0)){
      status.textContent='입력값이 변경되었습니다. 다시 계산하세요.';
      return;
    }
    members=rows;
  }catch{
    if(read===annualRead)SssView.failure(status,'회원 금액을 확인하지 못했습니다.',calcAnnualPreview);
    return;
  }finally{
    if(read===annualRead)button.disabled=false;
  }

  // 현재 활성 멤버의 base_amount 합산
  const activeMembers = members.filter(m => m.is_active);
  if (!activeMembers.length) { toast('활성 멤버가 없습니다.'); return; }

  const totalBefore = activeMembers.reduce((s, m) => s + (m.base_amount || 0), 0);
  if (prize > totalBefore) { toast('시상금은 전체 기준금액을 초과할 수 없습니다.'); return; }

  // 1등: base_amount가 가장 높은 멤버
  const sorted = [...activeMembers].sort((a, b) => (b.base_amount || 0) - (a.base_amount || 0) || String(a.id).localeCompare(String(b.id)));
  const winner = sorted[0];

  // 재배분 계산
  const totalAfter   = totalBefore - prize;
  const newBase      = Math.floor(totalAfter / activeMembers.length);
  const remainder    = totalAfter - newBase * activeMembers.length;  // 나머지 (버림)

  // 미리보기 렌더링
  const previewEl = document.getElementById('annualPreviewBody');
  // 미리보기 렌더링 (DOM 방식으로 중첩 백틱 문제 회피)
  const rows = sorted.map((m, i) => {
    const initBase    = (typeof BASE_AMOUNT !== "undefined" ? BASE_AMOUNT : 500000);
    const profit      = (m.base_amount || 0) - initBase;
    const isWinner    = m.id === winner.id;
    const profitStr   = (profit >= 0 ? '+' : '') + won(profit);
    const profitCls   = profit >= 0 ? 'up' : 'dn';
    const winnerStyle = isWinner ? 'background:var(--amberbg);' : '';
    const prizeStr    = isWinner ? won(prize) : '—';
    const prizeStyle  = isWinner ? 'color:var(--amber);font-weight:500;' : 'color:var(--muted)';
    return '<tr style="' + winnerStyle + '">' +
      '<td style="padding:8px;">' + (isWinner ? '🏆 ' : '') + '<strong>' + escapeHtml(m.name) + '</strong>' +
        (isWinner ? '<span style="font-size:11px;color:var(--amber);margin-left:4px;">1등</span>' : '') +
      '</td>' +
      '<td style="text-align:right;padding:8px;">' + won(m.base_amount) + '</td>' +
      '<td style="text-align:right;padding:8px;" class="' + profitCls + '">' + profitStr + '</td>' +
      '<td style="text-align:right;padding:8px;' + prizeStyle + '">' + prizeStr + '</td>' +
      '<td style="text-align:right;padding:8px;font-weight:500;color:var(--green);">' + won(newBase) + '</td>' +
      '</tr>';
  }).join('');

  const remStr = remainder > 0
    ? '<div style="font-size:12px;color:var(--muted);margin-top:8px;text-align:right;">' +
      '※ 나머지 ' + won(remainder) + '은 미배분 금액입니다. 회원별 기준금액에서 제외됩니다.</div>'
    : '';

  previewEl.innerHTML =
    '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:8px;margin-bottom:1rem;">' +
      '<div class="metric" style="padding:0.75rem;">' +
        '<div class="metric-label">총 펀드 규모</div>' +
        '<div style="font-size:16px;font-weight:500;">' + won(totalBefore) + '</div>' +
        '<div class="metric-sub">활성 ' + activeMembers.length + '명 합산</div>' +
      '</div>' +
      '<div class="metric" style="padding:0.75rem;">' +
        '<div class="metric-label">시상금 (1등)</div>' +
        '<div style="font-size:16px;font-weight:500;color:var(--amber);">' + won(prize) + '</div>' +
        '<div class="metric-sub">' + escapeHtml(winner.name) + '</div>' +
      '</div>' +
      '<div class="metric" style="padding:0.75rem;">' +
        '<div class="metric-label">1인당 새 기준금액</div>' +
        '<div style="font-size:16px;font-weight:500;color:var(--green);">' + won(newBase) + '</div>' +
        '<div class="metric-sub">재배분 후 (총 ' + won(totalAfter) + ')</div>' +
      '</div>' +
    '</div>' +
    '<table style="width:100%;font-size:13px;border-collapse:collapse;">' +
      '<thead><tr>' +
        '<th style="text-align:left;padding:6px 8px;border-bottom:0.5px solid var(--border);font-size:11px;color:var(--muted);">멤버</th>' +
        '<th style="text-align:right;padding:6px 8px;border-bottom:0.5px solid var(--border);font-size:11px;color:var(--muted);">현재 기준금액</th>' +
        '<th style="text-align:right;padding:6px 8px;border-bottom:0.5px solid var(--border);font-size:11px;color:var(--muted);">수익</th>' +
        '<th style="text-align:right;padding:6px 8px;border-bottom:0.5px solid var(--border);font-size:11px;color:var(--muted);">시상금</th>' +
        '<th style="text-align:right;padding:6px 8px;border-bottom:0.5px solid var(--border);font-size:11px;color:var(--muted);">새 기준금액</th>' +
      '</tr></thead>' +
      '<tbody>' + rows + '</tbody>' +
    '</table>' +
    remStr;
  labelAnnualRows();

  document.getElementById('annualPreview').style.display = 'block';
  document.getElementById('annualConfirmBtn').style.display = 'inline-flex';

  // 임시 저장
  window._annualCalc = { year, prize, totalBefore, totalAfter, newBase, winner, activeMembers };
}

async function executeAnnualSettlement() {
  if (!annualAdmin || annualSettlementLocked || document.getElementById('annualConfirmBtn').disabled) return;
  const calc = window._annualCalc;
  if (!calc) { toast('먼저 계산해보기를 클릭하세요.'); return; }
  if (Number(document.getElementById('a-year').value) !== calc.year ||
      Number(document.getElementById('a-prize').value) !== calc.prize) {
    window._annualCalc = null;
    toast('입력값이 변경되었습니다. 계산해보기를 다시 클릭하세요.');
    return;
  }

  const note = document.getElementById('a-note').value.trim() || `${calc.year}년 연말 결산`;
  const btn  = document.getElementById('annualConfirmBtn');
  btn.textContent = '처리 중...';
  btn.disabled = true;
  let settlementRecorded = false;

  try {
    // Freeze the entire request so an uncertain response can be retried safely.
    if (!calc.request) calc.request = {
      p_request_id: crypto.randomUUID(),
      p_year: calc.year, p_prize: calc.prize, p_note: note,
      p_expected: calc.activeMembers.map(m => ({ id: m.id, base_amount: m.base_amount })),
    };
    const { error: e1 } = await annualLedger.settle(calc.request);
    if (e1) {
      if (['PGRST202', '42883'].includes(e1.code)) {
        throw new Error('안전한 결산 기능의 DB 업데이트가 필요합니다. 관리자에게 문의하세요.');
      }
      throw e1;
    }
    settlementRecorded = true;
    annualSettlementLocked = true;

    toast(`✅ ${calc.year}년 연말 결산 완료! 1인당 ${won(calc.newBase)}으로 재배분됨`);
    closeAnnualForm();
    window._annualCalc = null;

    // 멤버 데이터 갱신
    members = await fetchMembers();
    await loadAnnualHistory();

  } catch(e) {
    toast('결산 오류: ' + e.message);
    if (settlementRecorded) {
      window._annualCalc = null;
      document.getElementById('annualPreviewBody').textContent = '결산은 완료됐지만 화면 갱신에 실패했습니다. 새로고침해 주세요.';
    }
  } finally {
    btn.textContent = '결산 확정';
    btn.disabled = false;
  }
}

async function loadAnnualHistory() {
  const histEl = document.getElementById('annualHistory');
  try {
    const { data, error } = await annualLedger.history();

    // 테이블 없는 경우 (error code 42P01)
    if (error) {
      if (error.code === '42P01' || error.message?.includes('does not exist')) {
        histEl.innerHTML = '<div style="font-size:13px;color:var(--muted);padding:0.5rem 0;">SQL Editor에서 <code>supabase_annual_settlement.sql</code>을 실행하면 연말 결산 기능이 활성화됩니다.</div>';
      } else {
        histEl.innerHTML = '<div style="font-size:13px;color:var(--muted);padding:0.5rem 0;">결산 내역 조회 실패 · 다시 확인해 주세요.</div>';
        console.error('annual_settlements 오류:', error.message);
      }
      return;
    }

    annualData = data || [];

    if (!annualData.length) {
      histEl.innerHTML = '<div class="muted" style="text-align:center;padding:1rem;font-size:13px;">연말 결산 내역이 없습니다</div>';
      return;
    }

    histEl.innerHTML = `
      <table style="width:100%;font-size:13px;border-collapse:collapse;">
        <thead>
          <tr>
            <th style="text-align:left;padding:6px 8px;border-bottom:0.5px solid var(--border);font-size:11px;color:var(--muted);">연도</th>
            <th style="text-align:left;padding:6px 8px;border-bottom:0.5px solid var(--border);font-size:11px;color:var(--muted);">1등</th>
            <th style="text-align:right;padding:6px 8px;border-bottom:0.5px solid var(--border);font-size:11px;color:var(--muted);">시상금</th>
            <th style="text-align:right;padding:6px 8px;border-bottom:0.5px solid var(--border);font-size:11px;color:var(--muted);">결산 전 총액</th>
            <th style="text-align:right;padding:6px 8px;border-bottom:0.5px solid var(--border);font-size:11px;color:var(--muted);">1인당 새 기준금액</th>
            <th style="text-align:left;padding:6px 8px;border-bottom:0.5px solid var(--border);font-size:11px;color:var(--muted);">메모</th>
          </tr>
        </thead>
        <tbody>
          ${annualData.map(a => `
            <tr>
              <td style="padding:9px 8px;border-bottom:0.5px solid var(--border);font-weight:500;">${a.year}년</td>
              <td style="padding:9px 8px;border-bottom:0.5px solid var(--border);">🏆 ${escapeHtml(a.members?.name || '—')}</td>
              <td style="padding:9px 8px;border-bottom:0.5px solid var(--border);text-align:right;color:var(--amber);font-weight:500;">${won(a.prize_amount)}</td>
              <td style="padding:9px 8px;border-bottom:0.5px solid var(--border);text-align:right;">${won(a.total_before)}</td>
              <td style="padding:9px 8px;border-bottom:0.5px solid var(--border);text-align:right;font-weight:500;color:var(--green);">${won(a.new_base_amount)}<small style="display:block">미배분 ${won(a.total_after-a.new_base_amount*a.member_count)}</small></td>
              <td style="padding:9px 8px;border-bottom:0.5px solid var(--border);color:var(--muted);font-size:12px;">${escapeHtml(a.note || '')}</td>
            </tr>
          `).join('')}
        </tbody>
      </table>`;
    labelAnnualRows();
  } catch(e) {
    histEl.innerHTML = '<div class="muted" style="text-align:center;padding:1rem;font-size:13px;">annual_settlements 테이블을 먼저 생성하세요.</div>';
  }
}


document.sssInitialLoad = init();

// HTML handlers and cross-frame navigation.
Object.assign(window, {
  openAnnualForm,
  closeAnnualForm,
  calcAnnualPreview,
  executeAnnualSettlement
});
