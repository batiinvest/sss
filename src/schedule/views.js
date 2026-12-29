// ── 공통 데이터 로드 (schedules + members + presentations 동시 조회)
async function loadSharedData() {
  const [s, cycleMembers, p] = await Promise.all([
    fetchSchedules({ strict: true }),
    fetchMembers({ strict: true, includeInactive: true }),
    fetchSchedulePresentations(),
    loadPresentationManualRosters()
  ]);
  schedules     = s;
  // Use one joined_at-ordered snapshot for the active roster and historical cycles.
  members       = cycleMembers.filter(member => member.is_active === true);
  presentations = p;
  await ensurePresentationCycleRegistry(s, cycleMembers);
}

async function syncLoadedPastPresentations(orderedMembers) {
  const result = await syncPastScheduledPresentationsDone(
    sb,
    schedules,
    presentations,
    { orderedMembers }
  );
  if (result.patches.length || result.carryoverPatches.length) {
    presentations = await reloadPresentations({ strict: true });
  }
  return result;
}

function fetchSchedulePresentations() {
  return readAllRows(()=>studyRepo.presentations(sb));
}

async function reloadPresentations(opts = {}) {
  const data=await fetchSchedulePresentations();
  presentations = data || [];
  return presentations;
}

function refreshPresentationScheduleViews() {
  if (typeof renderMemberPresPanel === 'function') renderMemberPresPanel();
  if (typeof updatePanelGuide === 'function') updatePanelGuide();
}

// ── 탭 버튼 전환 헬퍼 (app.html iframe 또는 직접 이동)
function goToSchedulePage(pageName) {
  if (window.parent && window.parent.loadPage) {
    window.parent.loadPage(pageName);
  } else {
    const [page, query = ''] = String(pageName).split('?');
    location.href = page + '.html' + (query ? '?' + query : '');
  }
}

function getPresentationDisplayInfo(presentation, allSchedules = []) {
  const linked = presentation?.status === 'planned' && presentation.schedule_id
    ? allSchedules.find(schedule => String(schedule.id) === String(presentation.schedule_id) && isPresentationSchedule(schedule))
    : null;
  return {
    category: linked?.category || presentation?.category,
    date: linked?.event_date || presentation?.presented_at || null,
    topic: getPresentationScheduleTopicParts(presentation).subject.replace('[자유 주제]', '[기타]'),
  };
}
