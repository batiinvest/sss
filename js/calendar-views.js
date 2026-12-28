function renderCalendar() {
  document.getElementById('calTitle').textContent = `${calYear}년 ${MONTH_KR[calMonth]}`;
  const grid = document.getElementById('calGrid');
  // 헤더 7개는 유지
  const headers = Array.from(grid.children).slice(0, 7);
  grid.innerHTML = '';
  headers.forEach(h => grid.appendChild(h));

  const first   = new Date(calYear, calMonth, 1);
  const last    = new Date(calYear, calMonth+1, 0);
  const startDay= first.getDay();

  // 이전 달 빈 칸
  for (let i = 0; i < startDay; i++) {
    const prevDate = new Date(calYear, calMonth, -startDay + i + 1);
    grid.appendChild(makeDay(prevDate, true));
  }
  // 이번 달
  for (let d = 1; d <= last.getDate(); d++) {
    const date  = new Date(calYear, calMonth, d);
    const isToday = toDateStr(date) === studyClock().day;
    grid.appendChild(makeDay(date, false, isToday));
  }
  // 다음 달 빈 칸
  const remaining = 7 - ((startDay + last.getDate()) % 7);
  if (remaining < 7) {
    for (let d = 1; d <= remaining; d++) {
      grid.appendChild(makeDay(new Date(calYear, calMonth+1, d), true));
    }
  }
}

function makeDay(date, otherMonth, isToday=false) {
  const cell = document.createElement('div');
  cell.className = 'cal-day' + (otherMonth?' other-month':'') + (isToday?' today':'');
  const dateStr = toDateStr(date);
  const dayEvents = schedules.filter(s => s.event_date === dateStr);
  cell.dataset.date = dateStr;
  if(isToday)cell.setAttribute('aria-current','date');
  cell.classList.toggle('elapsed',dateStr<studyClock().day);
  cell.classList.toggle('scheduled',dayEvents.length>0 && dateStr>=studyClock().day);
  cell.tabIndex = 0;
  cell.setAttribute('role', 'button');
  cell.setAttribute('aria-label', `${formatScheduleDate(dateStr)}, 일정 ${dayEvents.length}건. 선택해서 일정 확인 또는 추가`);
  cell.addEventListener('click', (e) => {
    if (e.target.closest('button')) return;
    showDayPanel(dateStr, { reveal: true });
  });
  cell.addEventListener('keydown', (e) => {
    if (e.target !== cell) return;
    if (e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault();
    showDayPanel(dateStr, { reveal: true });
  });
  cell.title = '선택: 일정 확인 또는 추가';

  const numDiv = document.createElement('div');
  numDiv.className = 'cal-day-num';
  numDiv.textContent = date.getDate();
  cell.appendChild(numDiv);

  if (dayEvents.length) {
    const count = document.createElement('span');
    count.className = 'cal-day-count';
    count.textContent = dayEvents.length + '건';
    cell.appendChild(count);
  }

  dayEvents.slice(0,3).forEach(ev => {
    const isPresentationEvent = ['stock', 'industry'].includes(ev.category);
    const eventPresentations = isPresentationEvent
      ? getSchedulePresentations(ev.id, dateStr)
      : [];
    const evDiv = document.createElement('div');
    evDiv.className = 'cal-event ' + (CAT_CLASS[ev.category]||'ev-other');
    const renderedTitle = getRenderedScheduleTitle(ev, eventPresentations);
    evDiv.textContent = renderedTitle;
    evDiv.title = `${renderedTitle} 상세 보기`;
    evDiv.addEventListener('click', e => { e.stopPropagation(); showDetail(ev.id, e); });
    cell.appendChild(evDiv);

    // 발표자+종목 표시 (산업/기업 분석 일정만)
    if (isPresentationEvent) {
      eventPresentations.forEach(p => {
        const pDiv = document.createElement('div');
        pDiv.className = 'cal-presenter-line';
        const name  = p.members?.name?.slice(0,2) || '';
        const topic = getPresentationTopicLabel(p);
        pDiv.textContent = name + ' · ' + topic;
        cell.appendChild(pDiv);
      });
    }
  });

  if (dayEvents.length > 3) {
    const more = document.createElement('div');
    more.className = 'cal-more';
    more.textContent = '+' + (dayEvents.length-3) + '개';
    more.title = `${formatScheduleDate(dateStr)} 일정 모두 보기`;
    more.addEventListener('click', e => { e.stopPropagation(); showDayPanel(dateStr, { reveal: true }); });
    cell.appendChild(more);
  }

  return cell;
}

function showDayPanel(dateStr, { reveal = false } = {}) {
  selectedCalendarDate = dateStr;
  document.querySelectorAll('.cal-day').forEach(cell => {
    cell.classList.toggle('selected', cell.dataset.date === dateStr);
  });

  const panel = document.getElementById('selectedDayPanel');
  const dayEvents = schedules
    .filter(schedule => schedule.event_date === dateStr)
    .sort((a, b) => String(a.event_time || '').localeCompare(String(b.event_time || '')));
  panel.hidden = false;
  panel.innerHTML = `
    <div class="selected-day-head">
      <strong>${escapeHtml(formatScheduleDate(dateStr))}</strong>
      <button type="button" class="btn btn-primary" onclick="openForm({event_date:'${dateStr}'})">+ 이 날 일정</button>
    </div>
    <div class="selected-day-list">
      ${dayEvents.length ? dayEvents.map(schedule => `
        <button type="button" class="selected-day-event" onclick="showDetail('${schedule.id}',event)">
          <span class="ev-badge ${CAT_CLASS[schedule.category] || 'ev-other'}">${escapeHtml(CAT_LABEL[schedule.category] || '기타')}</span>
          <strong>${escapeHtml(getRenderedScheduleTitle(schedule))}</strong>
          <small>${escapeHtml(schedule.event_time ? schedule.event_time.slice(0, 5) : '시간 미정')}</small>
        </button>`).join('') : '<div class="selected-day-empty">등록된 일정이 없습니다. 위 버튼으로 바로 추가할 수 있습니다.</div>'}
    </div>`;

  if (reveal && window.matchMedia?.('(max-width: 768px)').matches) {
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    requestAnimationFrame(() => panel.scrollIntoView({
      behavior: reduceMotion ? 'auto' : 'smooth',
      block: 'center',
    }));
  }
}

function clearSelectedDay() {
  selectedCalendarDate = null;
  document.getElementById('selectedDayPanel').hidden = true;
}

// ── 달력 탐색 (sessionStorage로 두 페이지 간 월 상태 공유)
function _saveCalState() {
  try { sessionStorage.setItem('sss_cal', JSON.stringify({y:calYear, m:calMonth})); } catch(e){}
}
function _loadCalState() {
  try {
    const s = sessionStorage.getItem('sss_cal');
    if (s) { const d = JSON.parse(s); calYear = d.y; calMonth = d.m; }
  } catch(e){}
}
function prevMonth() { calMonth--; if(calMonth<0){calMonth=11;calYear--;} clearSelectedDay(); renderCalendar(); _saveCalState(); }
function nextMonth() { calMonth++; if(calMonth>11){calMonth=0;calYear++;} clearSelectedDay(); renderCalendar(); _saveCalState(); }
function goToday()   { const t=new Date(); calYear=t.getFullYear(); calMonth=t.getMonth(); renderCalendar(); showDayPanel(toDateStr(t), { reveal: true }); _saveCalState(); }

// ── 다가오는 일정
function studyClock(now = Date.now()) {
  const iso = new Date(now + 9 * 3600000).toISOString();
  return {day:iso.slice(0,10),time:iso.slice(11,19)};
}
function isUpcomingEvent(s, clock) {
  return s.event_date >= clock.day;
}
let lastStudyClock = '';
function refreshStudyTime() {
  if (!scheduleDataReady || document.hidden || lastStudyClock===studyClock().day) return;
  renderCalendar();
  if(!document.getElementById('detailModal').hidden)closeDetail();
  renderUpcoming();
  renderScheduleList();
}
function renderUpcoming() {
  const clock = studyClock();
  lastStudyClock = clock.day;
  const today = clock.day;
  const ordered = normalizePresentationOrder(members,presOrder);
  const plan = buildPresentationSchedulePlan(schedules,presentations,ordered,{fromDate:today});
  renderStudyTurn(plan,today);
  const todayDate = new Date(today + 'T00:00:00');
  const future = schedules
    .filter(s => isUpcomingEvent(s,clock))
    .sort((a,b) => a.event_date.localeCompare(b.event_date) || (a.event_time||"24").localeCompare(b.event_time||"24"));
  const nextStudy = future.find(s=>isPresentationSchedule(s));
  const upcoming = [...new Set([nextStudy, future[0]].filter(Boolean))];
  document.getElementById('nextStudyTitle').textContent = nextStudy ? '다음 스터디' : '다가오는 일정';
  const el = document.getElementById('upcomingList');
  el.featuredIds=new Set(upcoming.map(s=>s.id));
  if (!upcoming.length) {
    el.innerHTML = `<div class="mobile-empty-state">
      <strong>${scheduleDataReady?'예정된 일정이 없습니다.':'예정 일정을 확인할 수 없습니다.'}</strong>
      ${schedules.length ? '<button type="button" class="btn" onclick="choosePeriod(true);document.querySelector(\'#periodSwitch button:last-child\').focus()">지난 일정 보기</button>'
        : scheduleDataReady ? '<span>새 일정이 등록되면 여기에 표시됩니다.</span>' : '<span>위의 ‘다시 조회’를 눌러 주세요.</span>'}

    </div>`;
    return;
  }

  el.innerHTML = upcoming.map(s => {
    const d     = new Date(s.event_date + 'T00:00:00');
    const mon   = MONTH_KR[d.getMonth()];
    const day   = d.getDate();
    const dow   = ['일','월','화','수','목','금','토'][d.getDay()];
    const dDiff = Math.round((d - todayDate) / 86400000);
    const dStr  = dDiff === 0 ? '오늘' : dDiff === 1 ? '내일' : `D-${dDiff}`;

    // 이 일정의 발표자·종목 목록
    const schedulePresentations = getEffectiveScheduleRoster(s,schedules,presentations,ordered,plan);
    const progress = schedulePresentations.map(p=>{
      let draft = p;
      if (p._isAutoSlot) {
        const next = getNextPresentationInputPlanItem(plan,p.member_id,schedules,presentations);
        if (next?.schedule.id === s.id) draft = findCurrentPresentationDraft(presentations,p.member_id,{scheduleId:s.id,draftEpoch:presentationDraftEpoch}) || p;
      }
      return {...p, topic:draft.topic, progress:p.status==='done'?'발표 완료':getPresentationReadiness(draft)};
    });
    const pres = progress.filter(p => p.status === 'planned' || p.status === 'done');


    const presHtml = pres.length
      ? `<div class="upcoming-presenters agenda-topics">

          ${pres.map((p, i) => {
            const name  = p.members?.name || '—';
            const topic = p.topic ? getPresentationTopicLabel(p) : '주제 미정';
            return `<div class="upcoming-presenter${studyMember && String(studyMember.id)===String(p.member_id)?" is-me":""}">

              <strong>${escapeHtml(name)}</strong>
              <span>${escapeHtml(topic)}</span>

            </div>`;
          }).join('')}
        </div>`
      : `<div class="upcoming-meta">발표자·종목 미등록</div>`;

    return `<article class="upcoming-item" data-kind="${escapeHtml(s.category||'other')}">
      <div class="upcoming-content">
        <div class="upcoming-date">
          <div class="upcoming-month">${mon}</div>
          <div class="upcoming-day">${day}</div>
          <div style="font-size:10px;color:var(--muted);">${dow}요일</div>
        </div>
        <div class="upcoming-copy">
          <div style="display:flex;align-items:center;gap:6px;margin-bottom:4px;">
            <span class="ev-badge ${CAT_CLASS[s.category]||'ev-other'}">${escapeHtml(CAT_LABEL[s.category]||'기타')}</span>
            <span class="study-countdown">${dStr}</span>
          </div>
          <div class="upcoming-title">${escapeHtml(getRenderedScheduleTitle(s, schedulePresentations))}</div>
          <div class="upcoming-meta">${escapeHtml(s.event_time ? s.event_time.slice(0,5) : '시간 미정')} <span class="study-venue">${s.location?escapeHtml(s.location):'<span class="studyMissing">장소 미정</span>'}</span></div>
          ${(s.category === 'stock' || s.category === 'industry') ? presHtml : ''}
        </div>
      </div>
      <div class="upcoming-actions">
        <button type="button" class="btn btn-primary" onclick="showDetail('${s.id}',event)">상세 보기</button>
        <button type="button" class="btn" onclick="copyScheduleToClipboard('${s.id}',event)">안내문 복사</button>
      </div>
    </article>`;
  }).join('');
}

// ── 전체 목록
let viewingRecords=false;
function clearScheduleFilters() {
  const search=document.getElementById('filterQuery');
  search.value='';
  document.getElementById('filterCat').value='';
  renderScheduleList();
  search.focus();
}

function choosePeriod(past) {
  viewingRecords=past;
  renderScheduleList();
}

const recordPrices=new Map();
function recordChange(p,quote) {
  if(p.status!=='done'||!p.stock_code||!quote)return null;
  const time=Date.parse(quote.updatedAt);
  if(!Number.isFinite(time)||!p.presented_at||studyClock(time).day<p.presented_at.slice(0,10))return null;
  return calcReturnRate(getPresentationReturnBase(p),quote.price);
}

async function fillRecordRates(host,rows) {
  const codes=[...new Set(rows.map(p=>p.stock_code).filter(code=>code&&!recordPrices.has(code)))];
  if(codes.length){
    const status=document.createElement('div');
    host.prepend(status);
    SssView.pending(status,'발표 이후 수익률 조회 중…');
    try{
      const quotes=await fetchPriceMapByCodes(codes,{strict:true});
      for(const code of codes)if(quotes[code])recordPrices.set(code,quotes[code]);
      status.remove();
    }catch{
      SssView.failure(status,'수익률을 불러오지 못했습니다.',()=>{
        status.remove();
        return fillRecordRates(host,rows);
      });
    }
  }
  if(!host.isConnected)return;
  host.querySelectorAll('[data-return-index]').forEach(el=>{
    const p=rows[Number(el.dataset.returnIndex)];
    const quote=recordPrices.get(p.stock_code);
    const rate=recordChange(p,quote);
    el.textContent=rate==null?'—':pct(rate);
    if(rate!=null){
      el.className=rate>0?'positive':rate<0?'negative':'';
      const stamp=studyClock(Date.parse(quote.updatedAt));
      el.title='가격 기준 '+stamp.day+' '+stamp.time.slice(0,5)+' (한국 시간)';
      el.setAttribute('aria-label','발표 이후 '+pct(rate)+' · '+el.title);
    }
  });
}

function renderRecords(archive,list,roster) {
  const rows=[];
  let month='';
  const content=document.createElement('div');
  content.innerHTML=list.map(s=>{
    const group=s.event_date.slice(0,7);
    const heading=month===group?'':'<h3>'+escapeHtml(group.slice(0,4))+'년 '+Number(group.slice(5))+'월</h3>';
    month=group;
    const talks=roster(s).filter(p=>!p._isAutoSlot);
    const lines=talks.map(p=>{
      const eligible=p.status==='done' && !isFreePresentation(p);
      const metric=eligible?'<b data-return-index="'+(rows.push(p)-1)+'">—</b>':'';
      return '<span class="record-talk"><span>'+escapeHtml(p.members?.name||'발표자 미정')+' · '+escapeHtml(getPresentationTopicLabel(p))+'</span>'+metric+'</span>';
    }).join('');
    return heading+'<button class="record-row" type="button" data-event="'+escapeHtml(s.id)+'">'+
      '<span class="record-title"><time>'+escapeHtml(s.event_date.slice(5).replace('-','.'))+'</time><strong>'+
      escapeHtml(getRenderedScheduleTitle(s,talks))+'</strong><small>종료</small><span aria-hidden="true">›</span></span>'+lines+'</button>';
  }).join('');
  if(!list.length){
    const filtered=document.getElementById('filterQuery').value.trim()||document.getElementById('filterCat').value;
    content.innerHTML=filtered
      ? '<div class="mobile-empty-state"><strong>조건에 맞는 지난 일정이 없습니다.</strong><button type="button" class="btn" onclick="clearScheduleFilters()">검색 조건 초기화</button></div>'
      : '<div class="mobile-empty-state"><strong>지난 일정이 없습니다.</strong><button type="button" class="btn" onclick="choosePeriod(false)">예정 일정 보기</button></div>';
  }
  if(rows.length)content.insertAdjacentHTML('afterbegin','<details class="info-note"><summary>ⓘ 수익률 기준</summary>발표 이후 최근 저장 시세 기준입니다. — 표시는 기준가 또는 시세가 없는 경우입니다.</details>');
  content.onclick=e=>{
    const row=e.target.closest('button[data-event]');
    if(row)showDetail(row.dataset.event,e);
  };
  archive.replaceChildren(content);
  if(rows.length)fillRecordRates(content,rows);
}

function renderScheduleList() {
  const cat = document.getElementById('filterCat').value;
  const when = viewingRecords ? 'past':'upcoming';
  const query = document.getElementById('filterQuery').value.trim().toLowerCase();
  const clock = studyClock();
  const listPresentationsByScheduleId = new Map();
  const getListPresentations = (schedule) => {
    if (!['industry', 'stock'].includes(schedule.category)) return [];
    const key = String(schedule.id);
    if (!listPresentationsByScheduleId.has(key)) {
      listPresentationsByScheduleId.set(
        key,
        getSchedulePresentations(schedule.id, schedule.event_date),
      );
    }
    return listPresentationsByScheduleId.get(key);
  };
  const matches = schedules.filter(s => {
    if (cat && s.category !== cat) return false;
    if (!query) return true;
    const presText = getListPresentations(s)
      .map(p => `${p.members?.name || ''} ${p.topic || ''}`).join(' ');
    return [getRenderedScheduleTitle(s, getListPresentations(s)), s.location, s.description, presText]
      .filter(Boolean).join(' ').toLowerCase().includes(query);
  });
  const dateKey=s=>s.event_date+(s.event_time||'24');
  const future=matches.filter(s=>isUpcomingEvent(s,clock));
  const history=matches.filter(s=>!isUpcomingEvent(s,clock));
  document.getElementById('futureCount').textContent=future.length;
  document.getElementById('pastCount').textContent=history.length;
  document.querySelectorAll('#periodSwitch button').forEach((b,i)=>b.setAttribute('aria-pressed',String(viewingRecords===(i===1))));
  const archive=document.getElementById('studyArchive');
  archive.hidden=!viewingRecords;
  archive.closest('.schedule-list-card').classList.toggle('show-records',viewingRecords);
  const tbody = document.getElementById('scheduleListTbody');
  const featured=document.getElementById('upcomingList');
  const showFeatured=!viewingRecords&&!query&&!cat;
  featured.closest('.schedule-upcoming-card').hidden=!showFeatured;
  const hint=document.getElementById('studyListHint');
  const table=tbody.closest('.schedule-desktop-table');
  hint.hidden=true;table.hidden=false;
  if(when==='past'){
    tbody.replaceChildren();
    document.getElementById('scheduleMobileList').replaceChildren();
    renderRecords(archive,history.sort((a,b)=>dateKey(b).localeCompare(dateKey(a))),getListPresentations);
    return;
  }
  const list=future.filter(s=>!showFeatured||!featured.featuredIds?.has(s.id)).sort((a,b)=>dateKey(a).localeCompare(dateKey(b)));
  const mobileList = document.getElementById('scheduleMobileList');
  if(showFeatured && !list.length){
    table.hidden=true;tbody.replaceChildren();mobileList.replaceChildren();
    hint.hidden=!future.length;
    hint.textContent='예정 일정 '+future.length+'건을 위에 모두 표시했습니다.';
    return;
  }
  if (!list.length) {
    tbody.innerHTML = '<tr><td colspan="8" class="muted" style="text-align:center;padding:1.5rem;">조건에 맞는 일정이 없습니다</td></tr>';
    mobileList.innerHTML = '<div class="mobile-empty-state"><strong>조건에 맞는 일정이 없습니다.</strong><button type="button" class="btn" onclick="clearScheduleFilters()">검색 조건 초기화</button></div>';
    return;
  }
  tbody.innerHTML = list.map(s => {
    const memo = extractScheduleMemo(s.description);
    const pres = getListPresentations(s);
    const presHtml = pres.length
      ? pres.map((p, index) => `<div class="schedule-table-presentation">
          <span class="schedule-table-presenter">${index + 1}. ${escapeHtml(p.members?.name || '발표자 미정')}</span>
          <span class="schedule-table-topic">${escapeHtml(getPresentationTopicLabel(p))}</span>
        </div>`).join('')
      : `<span class="muted">${['industry', 'stock'].includes(s.category) ? '발표자·종목 미정' : '—'}</span>`;
    return `<tr>
      <td style="white-space:nowrap;">${escapeHtml(s.event_date)}</td>
      <td style="font-weight:500;">${escapeHtml(getRenderedScheduleTitle(s, pres))}</td>
      <td><span class="ev-badge ${CAT_CLASS[s.category]||'ev-other'}">${escapeHtml(CAT_LABEL[s.category]||'기타')}</span></td>
      <td class="muted">${escapeHtml(s.event_time ? s.event_time.slice(0,5) : '-')}</td>
      <td class="muted">${escapeHtml(s.location||'-')}</td>
      <td class="schedule-table-presentations">${presHtml}</td>
      <td class="muted" style="font-size:12px;max-width:180px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(memo || '-')}</td>
      <td>
        <div style="display:flex;gap:4px;flex-wrap:wrap;">
          <button type="button" class="btn" onclick="copyScheduleToClipboard('${s.id}',event)">안내문 복사</button>
          <button type="button" class="btn" onclick="editSchedule('${s.id}')">수정</button>
          <button type="button" class="btn" style="color:var(--up);border-color:var(--up);" onclick="confirmDelete('${s.id}')">삭제</button>
        </div>
      </td>
    </tr>`;
  }).join('');

  mobileList.innerHTML = list.map(s => {
    const pres = getListPresentations(s);
    const presHtml = pres.length ? pres.map((p, index) => {
      return `${index + 1}. ${escapeHtml(p.members?.name || '발표자 미정')} · ${escapeHtml(getPresentationTopicLabel(p))}`;
    }).join('<br>') : '';
    return `<article class="schedule-mobile-card">
      <div class="schedule-mobile-card-head">
        <div>
          <div class="schedule-mobile-card-date">${escapeHtml(formatScheduleDate(s.event_date))}</div>
          <h3>${escapeHtml(getRenderedScheduleTitle(s, pres))}</h3>
        </div>
        <span class="ev-badge ${CAT_CLASS[s.category]||'ev-other'}">${escapeHtml(CAT_LABEL[s.category]||'기타')}</span>
      </div>
      <div class="schedule-mobile-card-meta">${escapeHtml(s.event_time ? s.event_time.slice(0,5) : '시간 미정')}${s.location ? ' · ' + escapeHtml(s.location) : ''}</div>
      ${presHtml ? `<div class="schedule-mobile-card-pres">${presHtml}</div>` : ''}
      <div class="schedule-mobile-card-actions">
        <button type="button" class="btn btn-primary" onclick="showDetail('${s.id}',event)">상세 보기</button>
        <button type="button" class="btn" onclick="copyScheduleToClipboard('${s.id}',event)">안내문 복사</button>
        <button type="button" class="btn" onclick="editSchedule('${s.id}')">수정</button>
      </div>
    </article>`;
  }).join('');
}

// ── 폼
