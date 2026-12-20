// ── 발표 당시가 인라인 편집
function editPriceAt(id, currentPrice, cell) {
  if (isFreePresentation(allData.find(p => p.id === id))) return;
  if (isAutomaticPresentationPrice(allData.find(p => p.id === id))) return;
  // 이미 편집 중이면 무시
  if (cell.querySelector('.price-edit-input')) return;

  const oldHtml = cell.innerHTML;
  cell.innerHTML = '';

  const input = document.createElement('input');
  input.type = 'number';
  input.className = 'price-edit-input';
  input.value = currentPrice || '';
  input.placeholder = '주가 입력';

  const saveBtn = document.createElement('button');
  saveBtn.textContent = '저장';
  saveBtn.style.cssText = 'font-size:11px;margin-left:4px;padding:2px 6px;cursor:pointer;border:0.5px solid var(--border2);border-radius:4px;background:var(--accent);color:#fff;';
  saveBtn.onclick = (e) => { e.stopPropagation(); savePriceAt(id, input.value, cell); };

  const cancelBtn = document.createElement('button');
  cancelBtn.textContent = '취소';
  cancelBtn.style.cssText = 'font-size:11px;margin-left:2px;padding:2px 6px;cursor:pointer;border:0.5px solid var(--border2);border-radius:4px;background:var(--surface);';
  cancelBtn.onclick = (e) => { e.stopPropagation(); cell.innerHTML = oldHtml; };

  cell.appendChild(input);
  cell.appendChild(saveBtn);
  cell.appendChild(cancelBtn);

  input.focus();
  input.select();

  // Enter 키로 저장
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter')  savePriceAt(id, input.value, cell);
    if (e.key === 'Escape') { cell.innerHTML = oldHtml; }
  });
}

async function savePriceAt(id, priceVal, cell) {
  if (isFreePresentation(allData.find(p => p.id === id))) return;
  if (isAutomaticPresentationPrice(allData.find(p => p.id === id))) return;
  const price = parseInt(priceVal);
  if (!price || price <= 0) { toast('올바른 주가를 입력하세요.'); return; }

  try {
    // DB 업데이트
    const { error } = await sb.from('presentations')
      .update({ price_at: price })
      .eq('id', id);
    if (error) throw error;

    // allData 업데이트
    const item = allData.find(p => p.id === id);
    if (item) item.price_at = price;

    // 셀 UI 업데이트
    const newDiv = document.createElement("div");
    newDiv.className = "price-cell";
    newDiv.title = "클릭하여 수정";
    newDiv.style.cssText = "cursor:pointer;padding:3px 6px;border-radius:4px;display:inline-block;min-width:60px;text-align:right;";
    newDiv.textContent = price.toLocaleString() + "원";
    newDiv.onclick = function() { editPriceAt(id, price, cell); };
    cell.innerHTML = "";
    cell.appendChild(newDiv);

    // 같은 행의 수익률·시총 셀 갱신
    const row = cell.closest('tr');
    if (row) updateRowStats(row, id);

    toast('저장되었습니다.');

    // 요약 카드와 산업별 카드 재계산
    const filtered = getFilteredData();
    renderSummary(filtered);
    renderIndustryCards(filtered);

  } catch(e) {
    toast('저장 오류: ' + e.message);
  }
}

function getFilteredData() {
  const filters = { member: document.getElementById('filterMember').value,
    category: document.getElementById('filterCategory').value,
    format: document.getElementById('filterFormat').value,
    cycle: document.getElementById('filterCycle').value, search: presentationSearchTerm };
  const year=document.getElementById('studyYear')?.value,month=document.getElementById('studyMonth')?.value;
  return allData.filter(row => matchesPresentationHistoryFilters(row, filters, presentationHistoryCycles)&&
    ((!year&&!month)||globalThis.StudyOverview.inPeriod(row,year,month)));
}

// 행의 수익률·시총 셀을 재계산해서 업데이트
function updateRowStats(row, id) {
  const p   = allData.find(d => d.id === id);
  if (!p) return;
  const cur = getCurPrice(p);

  // 수익률 (6번째 td = index 5, 0-based)
  const tds = row.querySelectorAll('td');
  if (tds.length < 10) return;

  // 수익률
  let retStr = '—'; let retCls = '';
  const basePrice = getPresentationReturnBase(p);
  if (basePrice && cur?.price) {
    const ret = calcReturnRate(basePrice, cur.price);
    retCls = ret >= 0 ? 'up' : 'dn';
    retStr = '<strong>' + (ret >= 0 ? '+' : '') + ret.toFixed(1) + '%</strong>';
  }
  tds[6].className = retCls;
  tds[6].style.textAlign = 'right';
  tds[6].innerHTML = retStr;

  // 시총(발표시) — stock_prices의 shares를 모르므로 직접 입력한 price_at 기준으로
  // market_cap_at은 별도 입력이 없으면 비율로 추정
  // 현재 시총이 있으면 비율로 발표 당시 시총 추정
  if (basePrice && cur?.price && cur?.market_cap) {
    const capAt = Math.round(cur.market_cap * (basePrice / cur.price));
    tds[7].style.textAlign = 'right'; tds[7].style.fontSize = '12px'; tds[7].style.color = 'var(--muted)';
    tds[7].textContent = capAt.toLocaleString() + '억';
    tds[8].style.textAlign = 'right'; tds[8].style.fontSize = '12px'; tds[8].style.color = 'var(--muted)';
    tds[8].textContent = cur.market_cap.toLocaleString() + '억';

    const capRet = (cur.market_cap - capAt) / capAt * 100;
    tds[9].className = capRet >= 0 ? 'up' : 'dn';
    tds[9].style.textAlign = 'right';
    tds[9].textContent = (capRet >= 0 ? '+' : '') + capRet.toFixed(1) + '%';

    // DB에 market_cap_at도 업데이트
    sb.from('presentations').update({ market_cap_at: capAt }).eq('id', id);
    if (p) p.market_cap_at = capAt;
  }
}
