import { calendarRepo } from '../repositories/calendar.js?v=98040cd4c7d4';

// ← 공통 변수는 js/schedule-shared.js 참조

let selectedCalendarDate = null;
let formReturnFocus = null;
let detailReturnFocus = null;
let formInitialState = '';
let formLegacyPresentationPrefix = '';
let formOriginalScheduleType = null;
let formOriginalScheduleCategory = null;
let formOriginalScheduleTitle = '';
let presOrder = [];
let scheduleDataReady = false;
let scheduleIndustryTitleContext = new Map();
let currentPresentationIndustryTitle = '';
let schedulePresentationOrderSyncPromise = null;
let schedulePresentationOrderSyncPending = false;

function lockScheduleData() {
  scheduleDataReady = false;
  presentationDraftEpoch = null;
  presentationDraftCycleKey = null;
  presentationDraftCycleMarker = null;
  presentationDraftCarryoverIds = new Set();
  scheduleIndustryTitleContext = new Map();
  currentPresentationIndustryTitle = '';
}

function refreshSchedulePageViews() {
  renderCalendar();
  renderUpcoming();
  renderScheduleList();
  if (selectedCalendarDate) showDayPanel(selectedCalendarDate);
}

async function syncSchedulePresentationOrder(opts = {}) {
  if (!scheduleDataReady) {
    if (opts.force === true) schedulePresentationOrderSyncPending = true;
    return false;
  }
  if (schedulePresentationOrderSyncPromise) {
    if (opts.force === true) schedulePresentationOrderSyncPending = true;
    return schedulePresentationOrderSyncPromise;
  }

  const force = opts.force === true;
  schedulePresentationOrderSyncPromise = (async () => {
    const savedOrder = await getConfigStrict('pres_order');
    const nextOrder = normalizePresentationOrder(members, savedOrder)
      .map(member => member.id);
    const orderChanged =
      nextOrder.map(String).join('|') !== presOrder.map(String).join('|');
    if (!orderChanged && !force) return false;

    await loadSharedData();
    presOrder = normalizePresentationOrder(members, savedOrder)
      .map(member => member.id);
    const orderedMembers = normalizePresentationOrder(members, presOrder);
    await syncLoadedPastPresentations(orderedMembers);
    const inferredDraftCycle = await getPresentationDraftCycleStateFromSavedMarker(
      schedules,
      presentations,
      orderedMembers,
      { fromDate: toDateStr(new Date()) }
    );
    const draftCycle = await ensurePresentationDraftCycle(
      inferredDraftCycle.cycleKey,
      { cycleMarker: inferredDraftCycle.cycleMarker }
    );
    await loadScheduleIndustryTitleContext(draftCycle.cycleKey);
    await reconcileAutomaticPresentationAssignments();
    refreshSchedulePageViews();
    if (orderChanged && opts.announce !== false) {
      toast('변경된 발표 순서를 일정에 반영했습니다.');
    }
    return orderChanged;
  })().catch(error => {
    console.error('발표 순서 일정 동기화 오류:', error);
    if (opts.announce !== false) {
      toast('발표 순서를 다시 불러오지 못했습니다. 화면을 새로고침해 주세요.');
    }
    return false;
  }).finally(() => {
    schedulePresentationOrderSyncPromise = null;
    if (schedulePresentationOrderSyncPending && scheduleDataReady) {
      schedulePresentationOrderSyncPending = false;
      void syncSchedulePresentationOrder({ force: true, announce: false });
    }
  });
  return schedulePresentationOrderSyncPromise;
}

if (typeof window.addEventListener === 'function') {
  window.addEventListener('storage', event => {
    if (event.key !== PRESENTATION_ORDER_SYNC_STORAGE_KEY) return;
    void syncSchedulePresentationOrder({ force: true });
  });
  window.addEventListener(PRESENTATION_ORDER_SYNC_EVENT, () => {
    void syncSchedulePresentationOrder({ force: true });
  });
  window.addEventListener('focus', () => {
    void syncSchedulePresentationOrder();
  });
}
if (typeof document.addEventListener === 'function') {
  if (typeof window.setInterval === 'function') window.setInterval(refreshStudyTime, 15000);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) {
      refreshStudyTime();
      void syncSchedulePresentationOrder();
    }
  });
}

function formatScheduleDate(dateString) {
  const date = new Date(dateString + 'T00:00:00');
  return `${date.getMonth() + 1}월 ${date.getDate()}일 ${['일', '월', '화', '수', '목', '금', '토'][date.getDay()]}요일`;
}


function getSchedulePresentations(scheduleId, date) {
  const schedule = schedules.find(item => String(item.id) === String(scheduleId));
  if (!schedule) return [];
  const orderedMembers = normalizePresentationOrder(members, presOrder);
  const plan = buildPresentationSchedulePlan(
    schedules,
    presentations,
    orderedMembers,
    { fromDate: toDateStr(new Date()) }
  );
  return getEffectiveScheduleRoster(
    schedule,
    schedules,
    presentations,
    orderedMembers,
    plan
  ).filter(p => p.status === 'planned' || p.status === 'done');
}

function getPresentationTopicLabel(presentation) {
  return formatPresentationTopicLabel(presentation, '종목 미입력');
}

async function loadScheduleIndustryTitleContext(cycleKey) {
  try {
    const { data, error } = await calendarRepo.industrySettings(sb, PRESENTATION_INDUSTRY_CONFIG_PREFIX);
    if (error) throw error;
    scheduleIndustryTitleContext = new Map(
      (data || []).map(item => [String(item.key), String(item.value || '').trim()])
    );
    const currentCycleKey = getPresentationIndustryConfigKey(
      null,
      presentationDraftEpoch,
      cycleKey
    );
    currentPresentationIndustryTitle = currentCycleKey
      ? scheduleIndustryTitleContext.get(currentCycleKey) || ''
      : '';
  } catch (error) {
    console.warn('일정 제목용 산업명 불러오기 오류:', error);
    scheduleIndustryTitleContext = new Map();
    currentPresentationIndustryTitle = '';
  }
}

function getConfiguredScheduleIndustryTitle(schedule) {
  return resolvePresentationIndustryTitle(schedule, schedules, presentations,
    normalizePresentationOrder(members, presOrder), scheduleIndustryTitleContext);
}

function getRenderedScheduleTitle(schedule, linkedPresentations) {
  if (!isPresentationSchedule(schedule)) {
    return getScheduleDisplayTitle(schedule, []);
  }
  const rows = linkedPresentations || getSchedulePresentations(
    schedule.id,
    schedule.event_date
  );
  return getScheduleDisplayTitle(schedule, rows, {
    industryName: getConfiguredScheduleIndustryTitle(schedule),
  });
}

async function reconcileAutomaticPresentationAssignments(fromDate = toDateStr(new Date())) {
  const orderedMembers = normalizePresentationOrder(members, presOrder);
  const result = await syncPlannedPresentationsToSchedulePlan(
    sb,
    schedules,
    presentations,
    orderedMembers,
    { fromDate }
  );
  if (result.patches.length) {
    presentations = await reloadPresentations({ strict: true });
  }
  return result.patches.length;
}

function buildScheduleClipboardText(s) {
  const lines = [
    '[SSS 스터디 일정]',
    getRenderedScheduleTitle(s),
    `일시: ${s.event_date} ${s.event_time ? s.event_time.slice(0, 5) : '시간 미정'}`,
  ];
  if (s.location?.trim()) lines.push('장소: ' + s.location.trim());
  const pres = getSchedulePresentations(s.id, s.event_date);
  if (pres.length) {
    lines.push('', '발표 순서');
    pres.forEach((p, index) => {
      lines.push(`${index + 1}. ${p.members?.name || '발표자 미정'} - ${getPresentationTopicLabel(p)}`);
    });
  }
  const memo = extractScheduleMemo(s.description);
  if (memo) lines.push('', '메모', memo);
  return lines.join('\n');
}

function copyScheduleTextWithSelection(text) {
  if (!document.body || typeof document.execCommand !== 'function') return false;
  const previousFocus = document.activeElement;
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;pointer-events:none;';
  document.body.appendChild(textarea);
  textarea.select();
  textarea.setSelectionRange(0, text.length);
  try {
    return document.execCommand('copy');
  } catch (error) {
    console.warn('일정 내용 대체 복사 오류:', error);
    return false;
  } finally {
    textarea.remove();
    previousFocus?.focus?.();
  }
}

async function writeScheduleClipboardText(text) {
  if (typeof navigator !== 'undefined' && typeof navigator.clipboard?.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (error) {
      console.warn('일정 내용 클립보드 복사 오류:', error);
    }
  }
  return copyScheduleTextWithSelection(text);
}

async function copyScheduleToClipboard(scheduleId, e) {
  if (e) e.stopPropagation();
  const s = schedules.find(item => String(item.id) === String(scheduleId));
  if (!s) {
    toast('복사할 일정을 찾을 수 없습니다.');
    return false;
  }
  const text = buildScheduleClipboardText(s);
  if (await writeScheduleClipboardText(text)) {
    toast('일정 내용을 복사했습니다. 오픈채팅방에 붙여넣어 주세요.');
    return true;
  }
  window.prompt('자동으로 복사하지 못했습니다. 아래 내용을 복사해 오픈채팅방에 붙여넣으세요.', text);
  return false;
}
let scheduleAdmin=false;
let studyMember = null;



function renderStudyTurn(plan, today) {
  const card = document.getElementById('studyTurn');
  if (!card) return;
  card.hidden = !studyMember || !scheduleDataReady;
  if (card.hidden) return;
  const turn = getNextPresentationInputPlanItem(plan,studyMember.id,schedules,presentations);
  const position=globalThis.StudyOverview?.orderLabel(normalizePresentationOrder(members,presOrder),studyMember.id)||'';
  card.classList.toggle("waiting",!turn);
  if (!turn) {
    card.innerHTML = '<div><strong>내 다음 발표</strong><p>'+position+'</p><p>배정 대기 · 날짜 미정</p></div><button type="button">발표 순서 보기</button>';
    card.querySelector('button').onclick = () => goToSchedulePage('presentations?view=prepare&focus=order');
    return;
  }
  const s = turn.schedule;
  const draft = findCurrentPresentationDraft(presentations,studyMember.id,{scheduleId:s.id,draftEpoch:presentationDraftEpoch});
  const days = Math.round((Date.parse(s.event_date)-Date.parse(today))/86400000);
  const topic = getPresentationDisplayInfo(draft,schedules).topic;
  card.innerHTML = '<div><strong>내 다음 발표</strong> <small>'+position+'</small> <span>'+(days ? 'D-'+days : '오늘')+'</span>'+
    '<h2>'+escapeHtml(formatScheduleDate(s.event_date))+' · '+escapeHtml(CAT_LABEL[s.category])+'</h2>'+
    '<p>'+escapeHtml([topic,getPresentationReadiness(draft)].filter(Boolean).join(' · '))+'</p></div>'+
    '<button type="button">'+(draft?.topic?(getPresentationReadiness(draft)==='준비 완료'?'내 발표 수정':'발표 내용 작성'):'발표 주제 등록')+'</button>';
  card.querySelector('button').onclick = () => goToSchedulePage('presentations?view=prepare&schedule='+encodeURIComponent(s.id)+'&focus=mine');
}

function toggleStudyCalendar() {
  const calendar = document.getElementById('studyCalendar');
  calendar.hidden = !calendar.hidden;
  const button = document.getElementById('studyView');
  button.setAttribute('aria-expanded',String(!calendar.hidden));
  button.querySelector('span').textContent = calendar.hidden ? '달력 보기' : '달력 닫기';
  if (!calendar.hidden) renderCalendar();
}

async function init() {
  await requireAuth();
  [scheduleAdmin, studyMember] = await Promise.all([isAdmin(),getCurrentMember().catch(()=>null)]);
  document.documentElement.classList.toggle('can-schedule',scheduleAdmin);
  document.getElementById('db-banner')?.remove();
  _loadCalState();   // 발표순서에서 이동한 달 상태 복원

  try {
    const [,savedOrder] = await Promise.all([loadSharedData(),getConfigStrict('pres_order'),loadKrxCalendar()]);
    presOrder = normalizePresentationOrder(members, savedOrder).map(member => member.id);
    const orderedMembers = normalizePresentationOrder(members, presOrder);
    await syncLoadedPastPresentations(orderedMembers);
    const inferredDraftCycle = await getPresentationDraftCycleStateFromSavedMarker(
      schedules,
      presentations,
      orderedMembers,
      { fromDate: toDateStr(new Date()) }
    );
    const draftCycle = await ensurePresentationDraftCycle(
      inferredDraftCycle.cycleKey,
      { cycleMarker: inferredDraftCycle.cycleMarker }
    );
    await loadScheduleIndustryTitleContext(draftCycle.cycleKey);
    await recoverInitialPresentationDrafts(
      sb,
      schedules,
      presentations,
      orderedMembers,
      {
        fromDate: toDateStr(new Date()),
        cycleState: draftCycle,
      }
    );
    await reconcileAutomaticPresentationAssignments();
    scheduleDataReady = true;
    if (schedulePresentationOrderSyncPending) {
      schedulePresentationOrderSyncPending = false;
      void syncSchedulePresentationOrder({ force: true, announce: false });
    }
  } catch(e) {
    console.error('일정 데이터 로드 오류:', e.message);
    lockScheduleData();
    document.getElementById('scheduleLoadError').hidden=false;
  }

  const sel = document.getElementById('s-member');
  if (sel) members.forEach(m => sel.innerHTML += `<option value="${m.id}">${m.name}</option>`);

  renderCalendar();
  renderUpcoming();
  renderScheduleList();

  const routeParams = new URLSearchParams(location.search);
  if(scheduleDataReady)window.sssResume=async()=>{
    const [dates,active,records,order]=await Promise.all([
      fetchSchedules({strict:true}),fetchMembers({strict:true}),
      fetchSchedulePresentations(),
      getConfigStrict('pres_order'),loadPresentationManualRosters()
    ]);
    schedules=dates;members=active;presentations=records;
    presOrder=normalizePresentationOrder(active,order).map(m=>m.id);
    renderCalendar();renderUpcoming();renderScheduleList();
  };
  const sharedScheduleId = routeParams.get('schedule');
  if (sharedScheduleId) {
    setTimeout(() => showDetail(sharedScheduleId), 0);
  } else if (routeParams.get('action') === 'new') {
    setTimeout(() => openForm({ event_date: routeParams.get('date') || '' }), 0);
    if (window.parent && typeof window.parent.replaceRouteState === 'function') {
      window.parent.replaceRouteState('schedule-calendar');
    }
  }
  return scheduleDataReady;
}

// ── 달력 렌더링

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

function splitScheduleDescription(description) {
  let text = String(description || '').replace(/\r/g, '').trim();
  const presentationBlocks = [];
  while (text) {
    const lines = text.split('\n');
    if (!/^[《【].+[》】]$/.test((lines[0] || '').trim())) break;
    let index = 1;
    let foundPresentation = false;
    while (index < lines.length && /^\d+\.\s+.+\s+[—-]\s+.+$/.test(lines[index].trim())) {
      foundPresentation = true;
      index += 1;
    }
    if (!foundPresentation) break;
    presentationBlocks.push(lines.slice(0, index).join('\n').trim());
    while (index < lines.length && !lines[index].trim()) index += 1;
    text = lines.slice(index).join('\n').trim();
  }
  return {
    presentationPrefix: presentationBlocks.join('\n\n'),
    memo: text,
  };
}

function extractScheduleMemo(description) {
  return splitScheduleDescription(description).memo;
}

function showScheduleFormError(message, field) {
  const error = document.getElementById('scheduleFormError');
  error.textContent = message || '';
  document.querySelectorAll('#scheduleForm [aria-invalid="true"]').forEach(input => input.removeAttribute('aria-invalid'));
  if (field) {
    field.setAttribute('aria-invalid', 'true');
    field.focus();
  }
}

function getSelectedScheduleEventType() {
  const type = document.getElementById('s-event-type').value;
  return type === 'cycle' ? 'study' : type || 'study';
}

const STUDY_VENUE='슈가맨워크 수지성복역점';
function usesStudyVenue(type,date,original){
  if(type!=='study')return false;
  // An unrelated edit must not rewrite an earlier meeting's venue.
  return !(original?.id && isPresentationSchedule(original) && date===original.event_date && date<studyClock().day);
}
function syncStudyVenue(){
  const input=document.getElementById('s-location');
  if(!input)return;
  const original=editingScheduleId?schedules.find(row=>String(row.id)===String(editingScheduleId)):null;
  const fixed=usesStudyVenue(getSelectedScheduleEventType(),document.getElementById('s-date').value,original);
  if(fixed&&!input.readOnly)input.dataset.manual=input.value;
  if(!fixed&&input.readOnly)input.value=input.dataset.manual||'';
  input.readOnly=fixed;
  if(fixed)input.value=STUDY_VENUE;
  document.getElementById('venueHint').hidden=!fixed;
}
function getSelectedScheduleCategory() {
  return getScheduleCategoryForEventType(
    getSelectedScheduleEventType(),
    document.getElementById('s-category').value
  );
}

function getResolvedScheduleTitle() {
  const category = getSelectedScheduleCategory();
  return resolveScheduleTitle({
    eventType: getSelectedScheduleEventType(),
    category,
    otherTitle: document.getElementById('s-title').value,
    editing: Boolean(editingScheduleId),
    originalEventType: formOriginalScheduleType,
    originalCategory: formOriginalScheduleCategory,
    originalTitle: formOriginalScheduleTitle,
  });
}

function updateScheduleTypeFields(resetSeries = false) {
  const eventType = getSelectedScheduleEventType();
  const themeGroup = document.getElementById('s-theme-group');
  const themeSelect = document.getElementById('s-category');
  const otherTitleGroup = document.getElementById('s-other-title-group');
  const otherTitleInput = document.getElementById('s-title');
  const isStudy = eventType === 'study';
  const isOther = eventType === 'other';

  syncStudyVenue();
  themeGroup.hidden = !isStudy;
  themeSelect.disabled = !isStudy;
  otherTitleGroup.hidden = !isOther;
  otherTitleInput.disabled = !isOther;
  if (isOther && !otherTitleInput.value.trim()) {
    otherTitleInput.value = getAutomaticScheduleTitle('other');
  }
  updateScheduleSeriesPreview(resetSeries);
}

function handleScheduleTypeChange() {
  updateScheduleTypeFields(true);
}

function handleScheduleThemeChange() {
  updateScheduleSeriesPreview();
}

function registrationMode() {
  return editingScheduleId ? 'single' : document.getElementById('s-event-type').value;
}

function isScheduleSeriesEnabled() {
  const category = getSelectedScheduleCategory();
  return !editingScheduleId &&
    isPresentationSchedule({ category }) &&
    registrationMode() === 'cycle';
}

function updateScheduleSeriesPreview() {
  const eventType = getSelectedScheduleEventType();
  const themeSelect = document.getElementById('s-category');
  const studyCycleMode = registrationMode() === 'cycle';
  if (studyCycleMode && !editingScheduleId && eventType === 'study') {
    themeSelect.value = getNextStudyCycleState(schedules, normalizePresentationOrder(members, presOrder), {
      startDate: document.getElementById('s-date').value, presentations,
    }).category;
    themeSelect.disabled = true;
  }
  const category = getSelectedScheduleCategory();
  const studyName = category === 'stock' ? '기업스터디' : '산업스터디';
  const eligible = !editingScheduleId && isPresentationSchedule({ category });
  const section = document.getElementById('scheduleSeriesSection');
  const series = isScheduleSeriesEnabled();
  const preview = document.getElementById('scheduleSeriesPreview');
  const saveButton = document.getElementById('saveScheduleBtn');
  const guide = document.getElementById('scheduleFormGuide');


  const sessionCount = Math.ceil(normalizePresentationOrder(members, presOrder).length / PRESENTATION_GROUP_SIZE);
  document.getElementById('scheduleSeriesLabel').textContent =
    `2주 간격 · 회당 최대 ${PRESENTATION_GROUP_SIZE}명 · 총 ${sessionCount}회 자동 편성`;

  section.hidden = !series;
  guide.textContent = editingScheduleId
    ? '선택한 일정 한 건만 수정하며, 연결된 발표 순서는 저장 후 자동으로 다시 맞춰집니다.'
    : eligible
      ? (series ? '시작일에 따라 산업 분석과 기업 분석을 번갈아 자동 선택합니다.' : '선택한 날짜에 스터디 한 건만 등록합니다.')
      : eventType === 'dinner'
        ? '회식은 선택한 날짜에 한 번 등록되며 제목은 자동으로 정해집니다.'
        : '기타 일정은 선택한 날짜에 한 번만 등록됩니다.';


  if (!eligible) {
    preview.textContent = '';
  } else if (!series) {
    preview.textContent = '이번 일정만 1회 등록합니다.';
  } else {
    const startDate = document.getElementById('s-date').value;
    if (!startDate) {
      preview.textContent = '시작일을 선택하면 회차별 날짜와 발표자를 미리 보여드립니다.';
    } else {
      try {
        const plan = planStudyCycle(schedules, { category, event_date: startDate }, normalizePresentationOrder(members, presOrder), { presentations });
        preview.innerHTML = plan.sessions.map((session, index) =>
          `<span class="schedule-series-date">${index + 1}회 · ${escapeHtml(formatScheduleDate(session.event_date))} · ${session.members.map(member => escapeHtml(member.name)).join(' → ')}</span>`
        ).join('');
      } catch (error) {
        preview.textContent = error.message;
      }
    }
  }

  if (!saveButton.disabled) {
    saveButton.textContent = series ? `${sessionCount}회 ${studyName} 저장` : '일정 저장';
  }
}

function getScheduleFormState() {
  return JSON.stringify(Array.from(
    document.querySelectorAll('#scheduleFormElement input, #scheduleFormElement select, #scheduleFormElement textarea')
  ).map(field => [
    field.id || field.className,
    field.disabled
      ? null
      : field.type === 'checkbox'
        ? field.checked
        : field.value,
    field.dataset.presentationId || '',
  ]));
}

function isScheduleFormDirty() {
  return Boolean(formInitialState) && getScheduleFormState() !== formInitialState;
}

let originalSchedule;
function openForm(prefill={}) {
  if(!scheduleAdmin)return;
  if (!scheduleDataReady) {
    toast('일정 데이터를 모두 확인한 뒤 편집할 수 있습니다. 새로고침해 주세요.');
    return;
  }
  formReturnFocus = document.activeElement;
  originalSchedule={...prefill};
  editingScheduleId = prefill.id || null;
  const eventSelect = document.getElementById('s-event-type');
  const cycleOption = eventSelect.querySelector('option[value="cycle"]');
  cycleOption.hidden = cycleOption.disabled = Boolean(editingScheduleId);
  eventSelect.querySelector('option[value="study"]').textContent = editingScheduleId ? '스터디 · 이 일정만 수정' : '추가 스터디 · 1회';
  document.getElementById('formTitle').textContent = editingScheduleId ? '일정 수정' : '일정 등록';
  showScheduleFormError('');
  const catVal = prefill.category || getPresentationTurnState(
    presentations, normalizePresentationOrder(members, presOrder), { schedules }
  ).category;
  const eventType = getScheduleEventType(catVal);
  formOriginalScheduleType = editingScheduleId ? eventType : null;
  formOriginalScheduleCategory = editingScheduleId ? catVal : null;
  formOriginalScheduleTitle = editingScheduleId ? String(prefill.title || '') : '';
  eventSelect.value = !editingScheduleId && eventType === 'study' ? 'cycle' : eventType;
  document.getElementById('s-category').value = isPresentationSchedule({ category: catVal })
    ? catVal
    : 'industry';
  document.getElementById('s-title').value = eventType === 'other'
    ? (prefill.title || getAutomaticScheduleTitle('other'))
    : '';
  document.getElementById('s-date').value     = prefill.event_date  || '';
  document.getElementById('s-time').value     = prefill.event_time
    ? prefill.event_time.slice(0,5)
    : (editingScheduleId ? '' : '20:00');
  const venueInput=document.getElementById('s-location');
  venueInput.readOnly=false;
  venueInput.value=prefill.location||'';
  if(eventType==='study'&&usesStudyVenue(eventType,prefill.event_date,prefill))venueInput.value='';
  document.getElementById('s-member').value   = prefill.created_by  || '';
  const descriptionParts = splitScheduleDescription(prefill.description);
  const hasStoredTopics = prefill.id && getLinkedSchedulePresentations(
    prefill,
    schedules,
    presentations
  ).some(presentation => presentation.topic);
  formLegacyPresentationPrefix = hasStoredTopics
    ? ''
    : descriptionParts.presentationPrefix;
  document.getElementById('s-desc').value = descriptionParts.memo;
  updateScheduleTypeFields(true);

  formInitialState = getScheduleFormState();

  const modal = document.getElementById('scheduleForm');
  modal.hidden = false;
  requestAnimationFrame(() => modal.classList.add('open'));
  document.body.classList.add('sheet-open');
  setTimeout(() => document.getElementById('s-event-type').focus(), 0);
}

function closeForm(force = false) {
  if (!force && isScheduleFormDirty() && !confirm('작성 중인 내용이 있습니다. 입력을 취소할까요?')) return false;
  editingScheduleId = null;
  formInitialState = '';
  formLegacyPresentationPrefix = '';
  formOriginalScheduleType = null;
  formOriginalScheduleCategory = null;
  formOriginalScheduleTitle = '';
  const modal = document.getElementById('scheduleForm');
  modal.classList.remove('open');
  modal.hidden = true;
  if (!document.getElementById('detailModal').classList.contains('open')) document.body.classList.remove('sheet-open');
  formReturnFocus?.focus?.();
  return true;
}

function editSchedule(id) {
  const s = schedules.find(s => s.id === id);
  if (s) openForm(s);
}

async function saveSchedule(event) {
  event?.preventDefault?.();
  if(!scheduleAdmin)return;
  if (!scheduleDataReady) {
    showScheduleFormError('일정 데이터를 모두 확인하지 못해 저장하지 않았습니다. 새로고침해 주세요.');
    return;
  }
  const category = getSelectedScheduleCategory();
  const title    = getResolvedScheduleTitle();
  const date     = document.getElementById('s-date').value;
  const time     = document.getElementById('s-time').value || null;
  const memberId = document.getElementById('s-member').value || null;
  const memo     = document.getElementById('s-desc').value.trim();
  const desc     = [formLegacyPresentationPrefix, memo].filter(Boolean).join('\n\n') || null;
  const previousSchedule = editingScheduleId
    ? schedules.find(schedule => String(schedule.id) === String(editingScheduleId))
    : null;
  const previousCategory = previousSchedule?.category || null;
  const fixedVenue=usesStudyVenue(getSelectedScheduleEventType(),date,previousSchedule);
  const location=fixedVenue?STUDY_VENUE:(document.getElementById('s-location').value.trim()||null);

  showScheduleFormError('');

  if (!date) {
    showScheduleFormError('일정 날짜를 선택하세요.', document.getElementById('s-date'));
    return;
  }

  const saveAsSeries = isScheduleSeriesEnabled();
  if (saveAsSeries) {
    try {
      planStudyCycle(schedules, { category, event_date: date }, normalizePresentationOrder(members, presOrder), { presentations });
    } catch (error) {
      showScheduleFormError(error.message, document.getElementById('s-date'));
      return;
    }
  }
  const btn = document.getElementById('saveScheduleBtn');
  if(btn.disabled)return;
  btn.textContent = saveAsSeries ? '스터디 저장 중...' : '저장 중...';
  btn.disabled = true;

  let reopenedDoneIds = [];
  let reopenedDoneRows = false;
  let seriesPlan = null;
  let seriesWriteAttempted = false;
  let seriesRowsCommitted = false;
  let seriesResponseMismatch = false;
  let keepFormLocked = false;
  try {
    const payload = { title, category, event_date: date, event_time: time, location, created_by: memberId, description: desc };
    let savedSchedule = null;
    const wasEditing = Boolean(editingScheduleId);
    // Saving a prefilled venue alone should not recalculate the roster or replace other fields.
    if(fixedVenue && previousSchedule && previousSchedule.location!==location && !isScheduleFormDirty()){
      const {data,error}=await calendarRepo.changeLocation(sb, location, previousSchedule);
      if(error||data?.location!==location)throw Error('장소를 저장하지 못했습니다. 일정을 다시 확인하세요.');
      previousSchedule.location=data.location;
      closeForm(true);
      refreshSchedulePageViews();
      toast('스터디 장소를 저장했습니다.');
      return;
    }
    if (editingScheduleId) {
      if (previousSchedule && (previousSchedule.event_date !== date || previousSchedule.category !== category)) {
        const names = getSchedulePresentations(previousSchedule.id, previousSchedule.event_date)
          .map(p => p.members?.name || '발표자').join(', ');
        const impact = isPresentationSchedule(previousSchedule) && !isPresentationSchedule(payload)
          ? '이 회차의 발표는 이후 스터디로 순연되고 뒤 회차의 편성도 달라질 수 있습니다.'
          : '연결된 발표 날짜·테마와 이후 자동 편성이 변경될 수 있습니다.';
        if (!confirm('일정 변경 내용을 확인해 주세요.\n' +
          previousSchedule.event_date + ' · ' + CAT_LABEL[previousSchedule.category] + ' → ' + date + ' · ' + CAT_LABEL[category] +
          (names ? '\n현재 발표자: ' + names : '') + '\n' + impact + '\n저장할까요?')) return;
      }
      if (
        isPresentationSchedule(previousSchedule) &&
        !['industry', 'stock'].includes(category)
      ) {
        const { data: doneRows, error: doneRowsError } = await calendarRepo.completed(sb, editingScheduleId);
        if (doneRowsError) throw doneRowsError;
        reopenedDoneIds = (doneRows || []).map(presentation => presentation.id);
        if (reopenedDoneIds.length) {
          await registerPresentationDraftCarryoverIds(reopenedDoneIds);
          const { error: reopenError } = await calendarRepo.reopen(sb, reopenedDoneIds);
          if (reopenError) throw reopenError;
          reopenedDoneRows = true;
        }
      }
      try {
        await updateSchedule(editingScheduleId, payload, originalSchedule);
      } catch (updateError) {
        if (reopenedDoneRows) {
          const { error: rollbackError } = await calendarRepo.restoreCompleted(sb, reopenedDoneIds);
          if (rollbackError) {
            throw new Error(
              (updateError.message || '일정 저장 실패') +
              ' · 발표 상태 복구에도 실패했습니다: ' +
              rollbackError.message
            );
          }
        }
        throw updateError;
      }
    } else if (saveAsSeries) {
      const latestSchedules = await fetchSchedules({ strict: true });
      const [latestMembers, latestOrder] = await Promise.all([
        fetchMembers({ strict: true }), getConfigStrict('pres_order'),
      ]);
      const ordered = normalizePresentationOrder(latestMembers, latestOrder);
      if (JSON.stringify(ordered.map(m => String(m.id))) !==
          JSON.stringify(normalizePresentationOrder(members, presOrder).map(m => String(m.id)))) {
        members = latestMembers;
        presOrder = ordered.map(m => m.id);
        showScheduleFormError('발표 순서 또는 멤버가 변경됐습니다. 갱신된 미리보기를 확인한 뒤 다시 저장하세요.');
        return;
      }
      seriesPlan = planStudyCycle(latestSchedules, payload, ordered, { presentations });
      if (seriesPlan.category !== category) {
        schedules = latestSchedules;
        showScheduleFormError('스터디 순서가 변경됐습니다. 갱신된 종류와 미리보기를 확인한 뒤 다시 저장하세요.');
        return;
      }
      if (seriesPlan.conflicts.length) {
        const conflictDates = seriesPlan.conflicts
          .map(conflict => formatScheduleDate(conflict.event_date))
          .join(', ');
        showScheduleFormError(
          `${conflictDates}에 이미 다른 일정이 있습니다. 시작일을 바꾸거나 자동 등록을 해제하세요.`,
          document.getElementById('s-date')
        );
        return;
      }
      const latestPresentations = await reloadPresentations({ strict: true });
      seriesPlan.rowsToCreate = await prepareStudyCycleRosters(seriesPlan, latestPresentations);
      if (seriesPlan.rowsToCreate.length) {
        seriesWriteAttempted = true;
        const createdRows = await submitSchedules(seriesPlan.rowsToCreate);
        seriesRowsCommitted = true;
        if (createdRows.length !== seriesPlan.rowsToCreate.length) {
          seriesResponseMismatch = true;
          throw new Error('자동 등록된 일정 수를 확인하지 못했습니다.');
        }
      }
    } else {
      if (isPresentationSchedule(payload)) {
        const latestSchedules = await fetchSchedules({ strict: true });
        const existingTalk = latestSchedules.find(schedule =>
          schedule.event_date === payload.event_date &&
          isPresentationSchedule(schedule)
        );
        if (existingTalk) {
          showScheduleFormError(
            `${formatScheduleDate(payload.event_date)}에 발표 일정이 이미 있습니다. 기존 일정을 수정하거나 다른 날짜를 선택하세요.`,
            document.getElementById('s-date')
          );
          return;
        }
      }
      savedSchedule = await submitSchedule(payload);
      // 발표 저장이 실패해도 재시도 시 같은 일정을 수정하도록 새 ID를 즉시 보존한다.
      editingScheduleId = savedSchedule?.id || null;
      if (!editingScheduleId) throw new Error('저장된 일정 ID를 확인하지 못했습니다.');
    }

    if (
      editingScheduleId &&
      previousCategory &&
      previousCategory !== category &&
      ['industry', 'stock'].includes(category)
    ) {
      const linkedPlanned = presentations.filter(presentation =>
        String(presentation.schedule_id || '') === String(editingScheduleId) &&
        presentation.status === 'planned'
      );
      const results = await Promise.all(linkedPlanned.map(presentation => {
        const topic = category === 'stock' && presentation.topic?.includes('>')
          ? presentationTopicTail(presentation)
          : presentation.topic;
        return calendarRepo.updateTopic(sb, category, topic, presentation);
      }));
      const failed = results.find(result => result.error);
      if (failed?.error) throw failed.error;
    }

    // 발표 목록과 일정 목록을 함께 갱신해 모든 화면의 연결 상태를 맞춘다.
    presentations = await reloadPresentations({ strict: true });
    schedules = await fetchSchedules({ strict: true });
    await ensurePresentationCycleRegistry(schedules, await fetchMembers({ strict: true, includeInactive: true }));
    const today = toDateStr(new Date());
    await reconcileAutomaticPresentationAssignments(today);
    refreshSchedulePageViews();
    if (saveAsSeries) {
      const reusedCount = seriesPlan?.reused.length || 0;
      const createdCount = seriesPlan?.rowsToCreate.length || 0;
      toast(reusedCount
        ? `기존 ${reusedCount}회 유지 · 새 ${createdCount}회 등록 후 발표 순서를 반영했습니다.`
        : `${seriesPlan.sessions.length}회 스터디와 발표 순서를 등록했습니다.`);
    } else {
      toast(wasEditing
        ? '일정과 발표 순서가 자동으로 조정되었습니다.'
        : '일정이 추가되고 발표 순서가 자동 반영되었습니다!');
    }
    closeForm(true);
  } catch(e) {
    if (saveAsSeries && seriesRowsCommitted) {
      keepFormLocked = true;
      lockScheduleData();
      showScheduleFormError(seriesResponseMismatch
        ? '일정 저장은 완료됐지만 저장된 건수를 확인하지 못했습니다. 중복 등록하지 말고 새로고침해 주세요.'
        : '일정 저장은 완료됐지만 발표 순서를 반영하지 못했습니다. 중복 등록하지 말고 새로고침해 주세요.');
    } else if (saveAsSeries && seriesWriteAttempted && e?.code) {
      showScheduleFormError('스터디 일정은 저장되지 않았습니다. ' + (e.message || '입력값과 권한을 확인해 주세요.'));
    } else if (saveAsSeries && seriesWriteAttempted) {
      keepFormLocked = true;
      lockScheduleData();
      showScheduleFormError('일정 저장 결과를 확정하지 못했습니다. 중복 등록을 피하려면 새로고침한 뒤 일정을 확인해 주세요.');
    } else {
      keepFormLocked = true;
      lockScheduleData();
      showScheduleFormError('저장하지 못했습니다. ' + (e.message || '잠시 후 다시 시도하세요.'));
    }
    toast('오류: ' + e.message);
  }
  finally {
    if (keepFormLocked) {
      btn.disabled = true;
      btn.textContent = '새로고침 후 확인';
    } else {
      btn.disabled = false;
      updateScheduleSeriesPreview();
    }
  }
}

async function confirmDelete(id) {
  if(!scheduleAdmin)return;
  if (!scheduleDataReady) {
    toast('일정 데이터를 모두 확인하지 못해 삭제하지 않았습니다. 새로고침해 주세요.');
    return;
  }
  const s = schedules.find(s => s.id === id);
  if (!s || !confirm(`"${getRenderedScheduleTitle(s)}" 일정을 삭제할까요?`)) return;
  const { data: linkedRowsData, error: linkedRowsError } = await calendarRepo.linked(sb, id);
  if (linkedRowsError) {
    toast('연결된 발표를 확인하지 못해 일정을 삭제하지 않았습니다: ' + linkedRowsError.message);
    return;
  }
  const linkedRows = linkedRowsData || [];
  const plannedIds = linkedRows
    .filter(p => p.status === 'planned')
    .map(p => p.id);
  const historyIds = linkedRows
    .filter(p => p.status !== 'planned')
    .map(p => p.id);
  let plannedDetached = false;
  let historyDetached = false;
  let scheduleDeleted = false;
  let rollbackFailed = false;
  try {
    if (plannedIds.length) {
      await registerPresentationDraftCarryoverIds(plannedIds);
      const { error } = await calendarRepo.detachPlanned(sb, plannedIds);
      if (error) throw error;
      plannedDetached = true;
    }
    if (historyIds.length) {
      const { error } = await calendarRepo.detachHistory(sb, historyIds);
      if (error) throw error;
      historyDetached = true;
    }
    await deleteSchedule(id,s);
    scheduleDeleted = true;
    schedules = await fetchSchedules({ strict: true });
    presentations = await reloadPresentations({ strict: true });
    const today = toDateStr(new Date());
    await reconcileAutomaticPresentationAssignments(today);
    refreshSchedulePageViews();
    toast('일정이 삭제되고 이후 발표 순서가 자동으로 조정되었습니다.');
  } catch(e) {
    lockScheduleData();
    if (!scheduleDeleted && (plannedDetached || historyDetached)) {
      const rollbackTasks = [];
      if (plannedDetached) {
        linkedRows
          .filter(row => row.status === 'planned')
          .forEach(row => {
            rollbackTasks.push(
              calendarRepo.restorePlanned(sb, id, row)
            );
          });
      }
      if (historyDetached) {
        rollbackTasks.push(
          calendarRepo.restoreHistory(sb, id, historyIds)
        );
      }
      const rollbackResults = await Promise.allSettled(rollbackTasks);
      rollbackFailed = rollbackResults.some(result =>
        result.status === 'rejected' || result.value?.error
      );
      if (rollbackFailed) {
        console.error('일정 삭제 롤백 오류:', rollbackResults);
      }
      presentations = await reloadPresentations();
    }
    if (scheduleDeleted) {
      refreshSchedulePageViews();
      toast('일정은 삭제됐지만 이후 발표 순서를 조정하지 못했습니다. 화면을 다시 열어 주세요.');
      return;
    }
    toast(rollbackFailed
      ? '일정 삭제와 발표 연결 복구에 실패했습니다. 화면을 다시 열고 연결 상태를 확인해 주세요.'
      : '일정을 삭제하지 못했습니다. 기존 발표 연결을 복구했습니다: ' + e.message);
  }
}

// ── 상세 모달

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

document.sssInitialLoad = init();

// HTML event handlers and calls from other frames.
Object.assign(window, {
  getRenderedScheduleTitle,
  buildScheduleClipboardText,
  copyScheduleToClipboard,
  toggleStudyCalendar,
  renderCalendar,
  showDayPanel,
  clearSelectedDay,
  _saveCalState,
  prevMonth,
  nextMonth,
  goToday,
  refreshStudyTime,
  clearScheduleFilters,
  choosePeriod,
  renderScheduleList,
  syncStudyVenue,
  handleScheduleTypeChange,
  handleScheduleThemeChange,
  updateScheduleSeriesPreview,
  openForm,
  closeForm,
  editSchedule,
  saveSchedule,
  confirmDelete,
  showDetail,
  closeDetail
});
