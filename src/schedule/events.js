// ============================================================
// js/schedule-shared.js  v20260725
// schedule-calendar.html + schedule-order.html 공통 모듈
// ============================================================

// ── 타임존 안전한 날짜 문자열
function toDateStr(date) {
  return date.getFullYear() + '-' +
    String(date.getMonth() + 1).padStart(2, '0') + '-' +
    String(date.getDate()).padStart(2, '0');
}

function addDaysToLocalDate(dateValue, days) {
  const match = String(dateValue || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const date = new Date(
    Number(match[1]),
    Number(match[2]) - 1,
    Number(match[3]),
    12
  );
  if (
    date.getFullYear() !== Number(match[1]) ||
    date.getMonth() !== Number(match[2]) - 1 ||
    date.getDate() !== Number(match[3])
  ) {
    return null;
  }
  date.setDate(date.getDate() + Number(days || 0));
  return toDateStr(date);
}

const SCHEDULE_AUTO_TITLES = {
  study: '스터디',
  dinner: '회식',
  other: '기타 일정',
};

const PRESENTATION_SCHEDULE_AUTO_TITLES = {
  industry: '산업 분석',
  stock: '기업 분석',
};

function getScheduleEventType(category) {
  if (['industry', 'stock'].includes(category)) return 'study';
  if (category === 'dinner') return 'dinner';
  return 'other';
}

function getScheduleCategoryForEventType(eventType, presentationTheme = 'industry') {
  if (eventType === 'study') {
    return ['industry', 'stock'].includes(presentationTheme)
      ? presentationTheme
      : 'industry';
  }
  return eventType === 'dinner' ? 'dinner' : 'other';
}

function getAutomaticScheduleTitle(eventType, category) {
  if (eventType === 'study' && PRESENTATION_SCHEDULE_AUTO_TITLES[category]) {
    return PRESENTATION_SCHEDULE_AUTO_TITLES[category];
  }
  return SCHEDULE_AUTO_TITLES[eventType] || '일정';
}

function resolveScheduleTitle({
  eventType,
  category,
  otherTitle,
  editing = false,
  originalEventType,
  originalCategory,
  originalTitle,
} = {}) {
  if (eventType === 'other') {
    return String(otherTitle || '').trim() || getAutomaticScheduleTitle('other');
  }
  const storedTitle = String(originalTitle || '').trim();
  const samePresentationTheme =
    eventType !== 'study' || originalCategory === category;
  const legacyGenericTitle = ['스터디', '종목 분석'].includes(storedTitle);
  const categoryStampedTitle =
    /^(기업 분석|종목 분석|산업 분석)\s*—\s*.+$/.test(storedTitle);
  const customPresentationTitle =
    eventType === 'study' &&
    !isManagedPresentationScheduleTitle(storedTitle) &&
    !categoryStampedTitle;
  if (
    editing &&
    originalEventType === eventType &&
    storedTitle &&
    !legacyGenericTitle &&
    (samePresentationTheme || customPresentationTitle)
  ) {
    return storedTitle;
  }
  return getAutomaticScheduleTitle(eventType, category);
}

function uniqueScheduleTitleParts(values = []) {
  const seen = new Set();
  return values.reduce((result, value) => {
    const normalized = String(value || '').trim();
    const key = normalized.toLocaleLowerCase();
    if (!normalized || seen.has(key)) return result;
    seen.add(key);
    result.push(normalized);
    return result;
  }, []);
}

function getPresentationScheduleTopicParts(presentation) {
  const topic = String(presentation?.topic || '').trim();
  if (!topic) return { industry: '', subject: '' };
  if (topic === '[자유 주제]' || topic.startsWith('[자유 주제] ')) {
    return { industry: '', subject: topic };
  }
  const marker = topic.match(/>\s*(\[자유 주제\](?:\s|$))/);
  if (marker) {
    return { industry: presentation?.category === 'industry' ? topic.slice(0, marker.index).trim() : '',
      subject: topic.slice(marker.index + marker[0].indexOf('[')).trim() };
  }
  const parts = topic.split('>');
  return {
    industry:
      presentation?.category === 'industry' && parts.length > 1
        ? parts[0].trim()
        : '',
    subject: (parts.length > 1 ? parts.slice(1).join('>') : parts[0]).trim(),
  };
}

function getAutomaticPresentationScheduleTitle(
  category,
  linkedPresentations = [],
  opts = {}
) {
  const baseTitle =
    PRESENTATION_SCHEDULE_AUTO_TITLES[category] ||
    getAutomaticScheduleTitle('study', category);
  const configuredIndustryName = String(opts.industryName || '').trim();
  const inferredIndustryNames = category === 'industry'
    ? uniqueScheduleTitleParts(
        linkedPresentations.map(presentation =>
          getPresentationScheduleTopicParts(presentation).industry
        )
      )
    : [];
  const detailParts = category === 'industry'
    ? configuredIndustryName
      ? [configuredIndustryName]
      : inferredIndustryNames.length === 1
        ? inferredIndustryNames
        : []
    : [];
  return detailParts.length
    ? `${baseTitle} — ${detailParts.join('·')}`
    : baseTitle;
}

function isManagedPresentationScheduleTitle(title) {
  const normalized = String(title || '').trim();
  if (!normalized) return true;
  return ['스터디', '기업 분석', '종목 분석', '산업 분석'].includes(normalized);
}

function getScheduleDisplayTitle(schedule, linkedPresentations = [], opts = {}) {
  if (!schedule) return '일정';
  const storedTitle = String(schedule.title || '').trim();
  if (!isPresentationSchedule(schedule)) {
    return storedTitle || getAutomaticScheduleTitle(
      getScheduleEventType(schedule.category),
      schedule.category
    );
  }
  if (schedule.category === 'stock' && /^(기업 분석|종목 분석)\s*[—–-]\s*.+$/.test(storedTitle)) {
    return PRESENTATION_SCHEDULE_AUTO_TITLES.stock;
  }
  if (storedTitle && !isManagedPresentationScheduleTitle(storedTitle)) {
    return storedTitle;
  }

  const automaticTitle = getAutomaticPresentationScheduleTitle(
    schedule.category,
    linkedPresentations,
    opts
  );
  const baseTitle = PRESENTATION_SCHEDULE_AUTO_TITLES[schedule.category];
  return automaticTitle;
}

function normalizeScheduleSeriesField(key, value) {
  if (key === 'event_time') return String(value || '').slice(0, 5);
  return String(value ?? '').trim();
}

function isSameScheduleSeriesEntry(existing, candidate) {
  return [
    'title',
    'category',
    'event_date',
    'event_time',
    'location',
    'created_by',
    'description',
  ].every(key =>
    normalizeScheduleSeriesField(key, existing?.[key]) ===
    normalizeScheduleSeriesField(key, candidate?.[key])
  );
}

function planBiweeklyPresentationSchedules(
  existingSchedules = [],
  basePayload = {},
  opts = {}
) {
  const count = Math.max(1, Number(opts.count) || 3);
  const intervalDays = Math.max(1, Number(opts.intervalDays) || 14);
  if (!isPresentationSchedule(basePayload)) {
    return {
      candidates: [{ ...basePayload }],
      rowsToCreate: [{ ...basePayload }],
      reused: [],
      conflicts: [],
    };
  }
  const startDate = addDaysToLocalDate(basePayload.event_date, 0);
  if (!startDate) throw new Error('자동 등록 시작일이 올바르지 않습니다.');

  const candidates = Array.from({ length: count }, (_, index) => ({
    ...basePayload,
    event_date: addDaysToLocalDate(startDate, index * intervalDays),
  }));
  const rowsToCreate = [];
  const reused = [];
  const conflicts = [];

  candidates.forEach(candidate => {
    const sameDate = (existingSchedules || []).filter(schedule =>
      String(schedule.event_date || '') === candidate.event_date
    );
    const exactRows = sameDate.filter(schedule =>
      isSameScheduleSeriesEntry(schedule, candidate)
    );
    const otherRows = sameDate.filter(schedule =>
      !isSameScheduleSeriesEntry(schedule, candidate)
    );
    if (otherRows.length || exactRows.length > 1) {
      conflicts.push({
        event_date: candidate.event_date,
        schedules: sameDate,
      });
    } else if (exactRows.length) {
      reused.push(exactRows[0]);
    } else {
      rowsToCreate.push(candidate);
    }
  });
  return { candidates, rowsToCreate, reused, conflicts };
}

function normalizePresentationDate(value) {
  const match = String(value || '').match(/^(\d{4}-\d{2}-\d{2})/);
  return match ? match[1] : null;
}

function getNextStudyCycleState(allSchedules, orderedMembers, opts = {}) {
  return getPresentationTurnState(opts.presentations || [], orderedMembers, {
    schedules: allSchedules,
    untilDate: opts.startDate || opts.today || toDateStr(new Date()),
  });
}

// Each completed turn alternates industry/company, restarting the saved order.
function planStudyCycle(existingSchedules, payload, orderedMembers, opts = {}) {
  const ordered = normalizePresentationOrder(orderedMembers);
  if (!ordered.length) throw new Error('활동 중인 발표자가 없습니다.');
  const today = opts.today || toDateStr(new Date());
  if (!payload.event_date || payload.event_date < today) {
    throw new Error('스터디 시작일은 오늘 이후로 선택하세요.');
  }
  const turn = getNextStudyCycleState(existingSchedules, ordered, {
    ...opts, startDate: payload.event_date,
  });
  if (turn.completedCount > 0) {
    throw new Error('진행 중인 스터디가 아직 끝나지 않았습니다. 마지막 회차 이후의 시작일을 선택하세요.');
  }
  const category = turn.category;
  const plan = planBiweeklyPresentationSchedules(existingSchedules, {
    ...payload, category, title: getAutomaticScheduleTitle('study', category),
  }, { count: Math.ceil(ordered.length / PRESENTATION_GROUP_SIZE) });
  const sessions = plan.candidates.map((candidate, index) => ({
    ...candidate,
    members: ordered.slice(index * PRESENTATION_GROUP_SIZE, (index + 1) * PRESENTATION_GROUP_SIZE),
  }));
  const dates = new Set(sessions.map(session => session.event_date));
  for (const schedule of existingSchedules) {
    if (isPresentationSchedule(schedule) && schedule.event_date >= sessions[0].event_date &&
        schedule.event_date <= sessions.at(-1).event_date && !dates.has(schedule.event_date)) {
      plan.conflicts.push({ event_date: schedule.event_date, schedules: [schedule] });
    }
  }
  return { ...plan, category, sessions };
}

async function prepareStudyCycleRosters(plan, allPresentations = [], opts = {}) {
  if (plan.conflicts.length) throw new Error('기존 일정과 겹쳐 스터디를 등록하지 않았습니다.');
  const saved = await getConfigStrict(PRESENTATION_MANUAL_ROSTERS_KEY);
  const rosters = saved && typeof saved === 'object' && !Array.isArray(saved) ? { ...saved } : {};
  const newRows = plan.rowsToCreate.map(row => ({ ...row, id: (opts.createId || (() => crypto.randomUUID()))() }));
  const rows = [...plan.reused, ...newRows];
  for (const session of plan.sessions) {
    const matches = rows.filter(row => row.event_date === session.event_date);
    if (matches.length !== 1) throw new Error('회차별 일정을 확인하지 못했습니다.');
    const row = matches[0];
    const ids = session.members.map(member => String(member.id));
    if (Array.isArray(rosters[row.id]) && JSON.stringify(rosters[row.id].map(String)) !== JSON.stringify(ids)) {
      throw new Error('기존 일정의 수동 발표 순서가 다릅니다. 시작일을 바꾸거나 기존 일정을 확인하세요.');
    }
    if (allPresentations.some(p => String(p.schedule_id) === String(row.id) &&
        (p.status === 'done' || !ids.includes(String(p.member_id))))) {
      throw new Error('기존 일정에 다른 발표 기록이 있습니다. 시작일을 바꿔 주세요.');
    }
    rosters[row.id] = ids;
  }
  // Persist rosters before inserting schedules: even an interrupted response
  // cannot leave newly created schedules assigned to the wrong presenters.
  await setConfig(PRESENTATION_MANUAL_ROSTERS_KEY, rosters);
  presentationManualRosters = rosters;
  await ensurePresentationCycleRegistry([], [], [{
    scheduleIds: plan.sessions.map(session => String(rows.find(row => row.event_date === session.event_date).id)),
    category: plan.category || plan.sessions[0]?.category,
    participantIds: [...new Set(plan.sessions.flatMap(session => session.members.map(member => String(member.id))))],
  }]);
  return newRows;
}

// 운영 DB의 presentations.presented_at은 필수다. 아직 일정이 없는 초안은
// 오늘을 저장용 기준일로 사용하고, 일정이 생기면 자동 편성에서 실제 날짜로 바꾼다.
function buildPresentationDraftStoragePayload(payload = {}, opts = {}) {
  const presentedAt =
    normalizePresentationDate(payload.presented_at) ||
    normalizePresentationDate(opts.existingDate) ||
    normalizePresentationDate(opts.today) ||
    toDateStr(opts.now instanceof Date ? opts.now : new Date());
  return { ...payload, presented_at: presentedAt };
}
