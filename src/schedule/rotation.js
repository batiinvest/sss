function normalizePresentationOrder(allMembers = [], savedOrder = []) {
  const activeMembers = (allMembers || []).filter(member =>
    member?.id && member.is_active !== false
  );
  const memberById = new Map(activeMembers.map(member => [String(member.id), member]));
  const ordered = [];
  const seen = new Set();

  for (const id of Array.isArray(savedOrder) ? savedOrder : []) {
    const key = String(id);
    if (!memberById.has(key) || seen.has(key)) continue;
    ordered.push(memberById.get(key));
    seen.add(key);
  }
  for (const member of activeMembers) {
    const key = String(member.id);
    if (seen.has(key)) continue;
    ordered.push(member);
    seen.add(key);
  }
  return ordered;
}

function sortPresentationSchedules(allSchedules = []) {
  return [...(allSchedules || [])]
    .filter(isPresentationSchedule)
    .sort((a, b) =>
      String(a.event_date || '').localeCompare(String(b.event_date || '')) ||
      String(a.event_time || '20:00:00').localeCompare(String(b.event_time || '20:00:00')) ||
      String(a.id || '').localeCompare(String(b.id || ''))
    );
}

function nextScheduleDate(dateString) {
  const date = new Date(String(dateString) + 'T12:00:00');
  date.setDate(date.getDate() + 1);
  return toDateStr(date);
}

function getLinkedSchedulePresentations(schedule, allSchedules = [], allPresentations = []) {
  if (!schedule) return [];
  const sameDayTalks = (allSchedules || []).filter(item =>
    item.event_date === schedule.event_date && isPresentationSchedule(item)
  );
  return (allPresentations || []).filter(presentation => {
    if (presentation.schedule_id) {
      return String(presentation.schedule_id) === String(schedule.id);
    }
    return presentation.presented_at === schedule.event_date &&
      sameDayTalks.length === 1 &&
      String(sameDayTalks[0].id) === String(schedule.id);
  });
}

function getPresentationRotationDate(presentation, allSchedules = []) {
  if (!presentation) return '';
  const linkedSchedule = presentation.schedule_id
    ? (allSchedules || []).find(schedule =>
        String(schedule.id) === String(presentation.schedule_id)
      )
    : null;
  return linkedSchedule && isPresentationSchedule(linkedSchedule)
    ? linkedSchedule.event_date
    : presentation.presented_at;
}

function inferPresentationCyclePosition(
  allSchedules,
  allPresentations,
  orderedMembers,
  fromDate,
  groupSize = PRESENTATION_GROUP_SIZE,
  opts = {}
) {
  const orderedIds = (orderedMembers || []).map(member => String(member.id));
  if (!orderedIds.length) {
    return {
      cursor: 0,
      cycleMarker: 'initial',
      cycleKey: 'rotation:initial',
    };
  }

  const scheduleById = new Map(
    (allSchedules || []).map(schedule => [String(schedule.id), schedule])
  );
  const completedHistoryDates = (allPresentations || [])
    .filter(presentation =>
      presentation.status === 'done' &&
      ['industry', 'stock'].includes(presentation.category)
    )
    .map(presentation => {
      const linkedSchedule = presentation.schedule_id
        ? scheduleById.get(String(presentation.schedule_id))
        : null;
      return linkedSchedule && isPresentationSchedule(linkedSchedule)
        ? linkedSchedule.event_date
        : presentation.presented_at;
    })
    .filter(date => date && date < fromDate);
  // 저장된 기준일은 당시의 마지막 발표자를 옮겨도 바뀌지 않는
  // 사이클 경계다. 순서에서 새 마지막 멤버를 다시 찾는 것은 fallback뿐이다.
  const configuredCycleMarker = String(opts.cycleMarker || '').trim();
  const hasConfiguredCycleMarker =
    configuredCycleMarker === 'initial' ||
    (
      /^\d{4}-\d{2}-\d{2}$/.test(configuredCycleMarker) &&
      configuredCycleMarker < fromDate
    );
  const historyDates = [...new Set([
    ...sortPresentationSchedules(allSchedules)
      .filter(schedule => schedule.event_date < fromDate)
      .map(schedule => schedule.event_date),
    ...completedHistoryDates,
    ...(
      hasConfiguredCycleMarker &&
      configuredCycleMarker !== 'initial'
        ? [configuredCycleMarker]
        : []
    ),
  ])].sort();

  let anchorIndex = -1;
  let cursor = 0;
  let cycleMarker = 'initial';
  const memberIdsByDate = new Map();
  for (let index = 0; index < historyDates.length; index += 1) {
    const date = historyDates[index];
    const daySchedules = (allSchedules || []).filter(schedule =>
      schedule.event_date === date && isPresentationSchedule(schedule)
    );
    const scheduleIds = new Set(daySchedules.map(schedule => String(schedule.id)));
    const memberIds = [...new Set(
      (allPresentations || [])
        .filter(presentation =>
          presentation.status === 'done' &&
          presentation.member_id &&
          (
            (presentation.schedule_id && scheduleIds.has(String(presentation.schedule_id))) ||
            (!presentation.schedule_id && presentation.presented_at === date) ||
            (
              presentation.status === 'done' &&
              presentation.presented_at === date &&
              ['industry', 'stock'].includes(presentation.category)
            )
          )
        )
        .map(presentation => String(presentation.member_id))
        .filter(memberId => orderedIds.includes(memberId))
    )];
    memberIdsByDate.set(date, memberIds);
  }

  if (hasConfiguredCycleMarker) {
    cycleMarker = configuredCycleMarker;
    anchorIndex = configuredCycleMarker === 'initial'
      ? -1
      : historyDates.lastIndexOf(configuredCycleMarker);
  } else {
    const lastMemberId = orderedIds[orderedIds.length - 1];
    for (let index = historyDates.length - 1; index >= 0; index -= 1) {
      const memberIds = memberIdsByDate.get(historyDates[index]) || [];
      if (!memberIds.includes(lastMemberId)) continue;
      cursor = 0;
      anchorIndex = index;
      cycleMarker = historyDates[index];
      break;
    }
  }
  // 자동 슬롯은 발표종목 행이 없어도 실제 스터디 날짜가 지나면 순서를 소비한다.
  for (let index = anchorIndex + 1; index < historyDates.length; index += 1) {
    const remainingInCycle = orderedIds.length - cursor;
    cursor += Math.min(groupSize, remainingInCycle);
    if (cursor >= orderedIds.length) {
      cursor = 0;
      cycleMarker = historyDates[index];
    }
  }
  return {
    cursor,
    cycleMarker,
    cycleKey: 'rotation:' + cycleMarker,
  };
}

function inferPresentationCursor(
  allSchedules,
  allPresentations,
  orderedMembers,
  fromDate,
  groupSize = PRESENTATION_GROUP_SIZE,
  opts = {}
) {
  return inferPresentationCyclePosition(
    allSchedules,
    allPresentations,
    orderedMembers,
    fromDate,
    groupSize,
    opts
  ).cursor;
}

function getPresentationDraftCycleState(
  allSchedules = [],
  allPresentations = [],
  orderedMembers = [],
  opts = {}
) {
  const requestedFromDate = opts.fromDate || toDateStr(new Date());
  const cycleMarker = Object.prototype.hasOwnProperty.call(opts, 'cycleMarker')
    ? opts.cycleMarker
    : presentationDraftCycleMarker;
  const cycleOpts = cycleMarker === null || cycleMarker === undefined
    ? opts
    : { ...opts, cycleMarker };
  const plan = buildPresentationSchedulePlan(
    allSchedules,
    allPresentations,
    orderedMembers,
    { ...cycleOpts, fromDate: requestedFromDate }
  );
  return inferPresentationCyclePosition(
    allSchedules,
    allPresentations,
    orderedMembers,
    plan.fromDate || requestedFromDate,
    Math.max(1, Number(opts.groupSize) || PRESENTATION_GROUP_SIZE),
    cycleOpts
  );
}

function getCurrentCycleCompletedPresentations(
  allSchedules = [],
  allPresentations = [],
  orderedMembers = [],
  opts = {}
) {
  const orderedIds = new Set(
    (orderedMembers || []).filter(member => member?.id).map(member => String(member.id))
  );
  if (!orderedIds.size) return [];

  const fromDate = opts.fromDate || toDateStr(new Date());
  const cycleState = opts.cycleState || getPresentationDraftCycleState(
    allSchedules,
    allPresentations,
    orderedMembers,
    opts
  );
  const cycleMarker = String(cycleState?.cycleMarker || 'initial');
  const category = String(opts.category || '');
  const completedThrough = getScheduledPresentationTurnState(
    allSchedules, orderedMembers, { untilDate: fromDate }
  )?.completedThrough;
  const scheduleById = new Map(allSchedules.map(schedule => [String(schedule.id), schedule]));
  const eligibleRows = (allPresentations || [])
    .filter(presentation => {
      const linkedSchedule = scheduleById.get(String(presentation.schedule_id));
      const effectiveCategory = isPresentationSchedule(linkedSchedule)
        ? linkedSchedule.category : presentation.category;
      if (
        presentation.status !== 'done' ||
        !orderedIds.has(String(presentation.member_id || '')) ||
        !['industry', 'stock'].includes(effectiveCategory)
      ) {
        return false;
      }
      if (category && effectiveCategory !== category) return false;
      const date = getPresentationRotationDate(presentation, allSchedules);
      return !!date &&
        date <= fromDate &&
        (!completedThrough || date > completedThrough) &&
        (cycleMarker === 'initial' || date > cycleMarker);
    })
    .sort((a, b) =>
      String(getPresentationRotationDate(a, allSchedules) || '').localeCompare(
        String(getPresentationRotationDate(b, allSchedules) || '')
      ) ||
      String(a.created_at || '').localeCompare(String(b.created_at || '')) ||
      String(a.id || '').localeCompare(String(b.id || ''))
    );

  const latestByMember = new Map();
  eligibleRows.forEach(presentation => {
    latestByMember.set(String(presentation.member_id), presentation);
  });
  return [...latestByMember.values()];
}

async function getPresentationDraftCycleStateFromSavedMarker(
  allSchedules = [],
  allPresentations = [],
  orderedMembers = [],
  opts = {}
) {
  const savedState = normalizePresentationDraftCycleState(
    await getConfigStrict(PRESENTATION_DRAFT_CYCLE_CONFIG_KEY)
  );
  const cycleOpts = savedState
    ? { ...opts, cycleMarker: savedState.cycleMarker }
    : opts;
  return getPresentationDraftCycleState(
    allSchedules,
    allPresentations,
    orderedMembers,
    cycleOpts
  );
}

function shouldCarryPresentationDraftToNextCycle(
  memberId,
  allSchedules = [],
  allPresentations = [],
  orderedMembers = [],
  opts = {}
) {
  const orderedIds = (orderedMembers || []).map(member => String(member.id));
  const memberIndex = orderedIds.indexOf(String(memberId || ''));
  if (memberIndex < 0) return false;
  const position = getPresentationDraftCycleState(
    allSchedules,
    allPresentations,
    orderedMembers,
    opts
  );
  return position.cursor > 0 && memberIndex < position.cursor;
}
