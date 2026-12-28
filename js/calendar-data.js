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
    const { data, error } = await sb
      .from('app_config')
      .select('key,value')
      .like('key', PRESENTATION_INDUSTRY_CONFIG_PREFIX + '%');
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
