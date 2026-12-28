async function showDetail(id, e) {
  if (e) e.stopPropagation();
  detailReturnFocus = document.activeElement;
  let s = schedules.find(s => s.id === id);
  // schedules에 없으면 DB에서 다시 조회
  if (!s) {
    schedules = await fetchSchedules();
    s = schedules.find(s => s.id === id);
  }
  if (!s) { console.warn('일정을 찾을 수 없음:', id); return; }

  const past=!isUpcomingEvent(s,studyClock());
  const tools=document.getElementById('recordTools');
  tools.hidden=!past||!scheduleAdmin;
  tools.open=false;
  document.getElementById('upcomingTools').hidden=past;
  document.querySelector('#detailModal .presentation-order-eyebrow').textContent=past?'지난 일정 · 종료':'스터디 일정';
  document.querySelector('#plannedSection h3').textContent=past?'발표 기록':'자동 발표 순서';
  document.getElementById('detailTitle').textContent = getRenderedScheduleTitle(s);
  document.getElementById('detailBody').innerHTML = [
    '<div><span>날짜</span><strong>' + escapeHtml(formatScheduleDate(s.event_date)) + '</strong></div>',
    '<div><span>시간</span><strong>' + escapeHtml(s.event_time ? s.event_time.slice(0,5) : '미정') + '</strong></div>',
    '<div><span>장소</span><strong>' + escapeHtml(s.location || '미정') + '</strong></div>',
    '<div><span>구분</span><strong>' + escapeHtml(CAT_LABEL[s.category]||'기타') + '</strong></div>',
  ].join('');
  const detailMemo = extractScheduleMemo(s.description);
  const noteSection = document.getElementById('detailNoteSection');
  noteSection.hidden = !detailMemo;
  document.getElementById('detailNote').textContent = detailMemo;

  document.getElementById('detailEditBtn').onclick   = () => { closeDetail(); editSchedule(id); };
  document.getElementById('detailDeleteBtn').onclick = () => { closeDetail(); confirmDelete(id); };
  document.getElementById('correctRecord').onclick=document.getElementById('detailEditBtn').onclick;
  document.getElementById('removeRecord').onclick=document.getElementById('detailDeleteBtn').onclick;
  document.getElementById('scheduleMore').open=false;
  document.getElementById('calendarAdd').onclick=()=>StudyTools.calendar(s,getRenderedScheduleTitle(s));
  document.getElementById('scheduleShare').onclick=()=>StudyTools.share(getRenderedScheduleTitle(s),buildScheduleClipboardText(s),'schedule-calendar?schedule='+encodeURIComponent(id));
  document.getElementById('detailScheduleCopyBtn').onclick = (event) => copyScheduleToClipboard(id, event);
  document.getElementById('detailPresentationBtn').onclick = () =>
    goToSchedulePage('presentations?view=prepare&schedule=' + encodeURIComponent(id));
  const modal = document.getElementById('detailModal');
  modal.hidden = false;
  requestAnimationFrame(() => modal.classList.add('open'));
  document.body.classList.add('sheet-open');
  setTimeout(() => modal.querySelector('.detail-close')?.focus(), 0);

  // 발표 종목 로드
  await loadPlannedItems(id, s);
}

async function loadPlannedItems(scheduleId, s) {
  const listEl  = document.getElementById('plannedList');
  const section = document.getElementById('plannedSection');
  if (!listEl) return;

  const isTalk = s.category === 'stock' || s.category === 'industry';
  if (section) section.style.display = isTalk ? 'block' : 'none';
  if (!isTalk) return;

  // 실제 발표 내용과 자동 편성된 발표자 슬롯을 함께 표시한다.
  const past=!isUpcomingEvent(s,studyClock());
  const filteredItems = getSchedulePresentations(scheduleId, s.event_date).filter(p=>!past||!p._isAutoSlot);
  const manageButton = document.getElementById('detailPresentationBtn');
  if (manageButton) {
    manageButton.hidden = !filteredItems.length || past;
  }

  listEl.innerHTML = '';
  if (!filteredItems || !filteredItems.length) {
    listEl.innerHTML = '<div style="font-size:12px;color:var(--muted);padding:4px 0;">편성된 발표자가 없습니다.</div>';
    return;
  }

  const details=document.createElement('div');
  const rates=[];
  filteredItems.forEach(item => {
    const topicName = getPresentationTopicLabel(item);
    const memberName = item.members?.name || '—';
    const isDone     = item.status === 'done';

    const row = document.createElement('div');
    row.style.cssText = 'display:flex;align-items:center;gap:8px;padding:6px 8px;background:var(--bg);border-radius:var(--r-md);font-size:13px;margin-bottom:4px;';

    const dot = document.createElement('span');
    dot.style.cssText = isDone
      ? 'width:8px;height:8px;border-radius:50%;background:#0f6e56;flex-shrink:0;display:inline-block;'
      : 'width:8px;height:8px;border-radius:50%;background:#b5d4f4;border:1px solid #0c447c;flex-shrink:0;display:inline-block;';

    const nameSpan = document.createElement('span');
    nameSpan.style.cssText = 'color:var(--muted);min-width:48px;font-size:12px;';
    nameSpan.textContent = memberName;

    const topicSpan = document.createElement('span');
    topicSpan.style.fontWeight = '500';
    topicSpan.style.flex = '1';
    topicSpan.textContent = topicName;

    const statusSpan = document.createElement('span');
    if (isDone) {
      statusSpan.style.cssText = 'font-size:11px;color:#0f6e56;padding:1px 6px;background:#e6f7f1;border-radius:4px;';
      statusSpan.textContent = '완료';
    } else if (item._isAutoSlot) {
      statusSpan.style.cssText = 'font-size:10px;color:#185fa5;padding:1px 6px;background:#e8f2fb;border-radius:4px;white-space:nowrap;';
      statusSpan.textContent = '자동 순서';
    } else {
      statusSpan.style.cssText = 'font-size:10px;color:var(--muted);padding:1px 6px;background:var(--surface);border:1px solid var(--border);border-radius:4px;white-space:nowrap;';
      statusSpan.textContent = past?'미확인':'예정';
    }

    row.appendChild(dot);
    row.appendChild(nameSpan);
    row.appendChild(topicSpan);
    row.appendChild(statusSpan);
    if(past && isDone && !isFreePresentation(item)){
      const rate=document.createElement('b');
      rate.dataset.returnIndex=String(rates.push(item)-1);
      rate.textContent='—';
      rate.style.whiteSpace='nowrap';
      row.replaceChild(rate,statusSpan);
    }
    details.appendChild(row);
  });
  listEl.appendChild(details);
  if(rates.length){
    details.insertAdjacentHTML('afterbegin','<details class="info-note"><summary>ⓘ 수익률 기준</summary>발표 이후 최근 저장 시세 기준입니다. — 표시는 기준가 또는 시세가 없는 경우입니다.</details>');
    fillRecordRates(details,rates);
  }
}

function closeDetail() {
  const modal = document.getElementById('detailModal');
  modal.classList.remove('open');
  modal.hidden = true;
  if (!document.getElementById('scheduleForm').classList.contains('open')) document.body.classList.remove('sheet-open');
  detailReturnFocus?.focus?.();
}
document.addEventListener('keydown', event => {
  const formModal = document.getElementById('scheduleForm');
  const detailModal = document.getElementById('detailModal');
  const openModal = formModal.classList.contains('open')
    ? formModal
    : (detailModal.classList.contains('open') ? detailModal : null);
  if (!openModal) return;

  if (event.key === 'Escape') {
    event.preventDefault();
    if (openModal === formModal) closeForm();
    else closeDetail();
    return;
  }
  if (event.key !== 'Tab') return;

  const focusable = Array.from(openModal.querySelectorAll(
    'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
  )).filter(element => !element.hidden && element.offsetParent !== null);
  if (!focusable.length) return;
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
});
