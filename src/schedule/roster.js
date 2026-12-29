const PRESENTATION_MANUAL_ROSTERS_KEY = 'presentation_manual_rosters_v1';
let presentationManualRosters = {};

async function loadPresentationManualRosters() {
  const saved = await getConfigStrict(PRESENTATION_MANUAL_ROSTERS_KEY);
  presentationManualRosters = saved && typeof saved === 'object' && !Array.isArray(saved)
    ? saved : {};
}

function movePresentationInPlan(plan, sourceId, targetId, memberId) {
  const rosters = Object.fromEntries(plan.items.map(item =>
    [String(item.schedule.id), [...item.memberIds].map(String)]
  ));
  const source = String(sourceId);
  const target = String(targetId);
  const member = String(memberId);
  if (!rosters[source]?.includes(member) || !rosters[target]) {
    throw new Error('변경할 발표 일정을 다시 확인해 주세요.');
  }
  if (source === target) return rosters;
  if (rosters[target].includes(member)) {
    throw new Error('이미 해당 날짜에 발표가 배정되어 있습니다.');
  }
  rosters[source] = rosters[source].filter(id => id !== member);
  rosters[target].push(member);
  return rosters;
}

function buildPresentationSchedulePlan(
  allSchedules = [],
  allPresentations = [],
  orderedMembers = [],
  opts = {}
) {
  const requestedFromDate = opts.fromDate || toDateStr(new Date());
  const groupSize = Math.max(1, Number(opts.groupSize) || PRESENTATION_GROUP_SIZE);
  const cycleMarker = Object.prototype.hasOwnProperty.call(opts, 'cycleMarker')
    ? opts.cycleMarker
    : presentationDraftCycleMarker;
  const cycleOpts = cycleMarker === null || cycleMarker === undefined
    ? opts
    : { ...opts, cycleMarker };
  const ordered = (orderedMembers || []).filter(member => member?.id);
  const orderedIds = ordered.map(member => String(member.id));
  const requestedDaySchedules = sortPresentationSchedules(allSchedules).filter(schedule =>
    schedule.event_date === requestedFromDate && isPresentationSchedule(schedule)
  );
  const requestedDayPrimary = requestedDaySchedules[0] || null;
  const requestedDayCursor = inferPresentationCursor(
    allSchedules,
    allPresentations,
    ordered,
    requestedFromDate,
    groupSize,
    cycleOpts
  );
  const requestedDayTake = orderedIds.length
    ? Math.min(groupSize, orderedIds.length - requestedDayCursor)
    : 0;
  const requestedDayManualRoster = (opts.manualRosters || presentationManualRosters)[String(requestedDayPrimary?.id)];
  const requestedDayMemberIds = Array.isArray(requestedDayManualRoster)
    ? requestedDayManualRoster.map(String).filter(id => orderedIds.includes(id))
    : orderedIds.slice(requestedDayCursor, requestedDayCursor + requestedDayTake);
  const requestedDayRows = requestedDayPrimary
    ? getLinkedSchedulePresentations(
        requestedDayPrimary,
        allSchedules,
        allPresentations
      )
    : (allPresentations || []).filter(presentation =>
        presentation.presented_at === requestedFromDate &&
        presentation.status === 'done' &&
        ['industry', 'stock'].includes(presentation.category)
      );
  const doneMemberIds = new Set(
    requestedDayRows
      .filter(presentation => presentation.status === 'done')
      .map(presentation => String(presentation.member_id))
  );
  const todayIsComplete = (requestedDayPrimary || requestedDayRows.length > 0) &&
    requestedDayMemberIds.length > 0 &&
    requestedDayMemberIds.every(memberId => doneMemberIds.has(memberId));
  const fromDate = todayIsComplete
    ? nextScheduleDate(requestedFromDate)
    : requestedFromDate;
  let cursor = inferPresentationCursor(
    allSchedules,
    allPresentations,
    ordered,
    fromDate,
    groupSize,
    cycleOpts
  );

  const futureSchedules = sortPresentationSchedules(allSchedules)
    .filter(schedule => schedule.event_date >= fromDate);
  const primaryByDate = new Map();
  for (const schedule of futureSchedules) {
    if (!primaryByDate.has(schedule.event_date)) {
      primaryByDate.set(schedule.event_date, schedule);
    }
  }

  const items = [];
  for (const schedule of primaryByDate.values()) {
    if (!orderedIds.length) {
      items.push({ schedule, memberIds: [], members: [], cycleEnds: false });
      continue;
    }

    const remainingInCycle = orderedIds.length - cursor;
    const take = Math.min(groupSize, remainingInCycle);
    const memberIds = orderedIds.slice(cursor, cursor + take);
    const memberSet = new Set(memberIds);
    const assignedMembers = ordered.filter(member => memberSet.has(String(member.id)));
    cursor += take;
    const cycleEnds = cursor >= orderedIds.length;
    if (cycleEnds) cursor = 0;

    items.push({
      schedule,
      memberIds,
      members: assignedMembers,
      cycleEnds,
    });
  }

  // 수동 편성은 빈 배열도 유효하다. 빈자리를 다음 순번으로 채우지 않는다.
  const manualRosters = opts.manualRosters || presentationManualRosters;
  for (const item of items) {
    const roster = manualRosters[String(item.schedule.id)];
    if (!Array.isArray(roster)) continue;
    item.memberIds = [...new Set(roster.map(String))].filter(id => orderedIds.includes(id));
    item.members = item.memberIds.map(id => ordered.find(member => String(member.id) === id));
    item.isManual = true;
  }

  const previewTake = orderedIds.length
    ? Math.min(groupSize, orderedIds.length - cursor)
    : 0;
  const previewMemberIds = orderedIds.slice(cursor, cursor + previewTake);
  const firstItem = items[0] || null;

  return {
    requestedFromDate,
    fromDate,
    groupSize,
    orderedMembers: ordered,
    items,
    byScheduleId: new Map(items.map(item => [String(item.schedule.id), item])),
    nextSchedule: firstItem?.schedule || null,
    nextMemberIds: firstItem?.memberIds || previewMemberIds,
    nextMembers: firstItem?.members ||
      ordered.filter(member => previewMemberIds.includes(String(member.id))),
  };
}

function getEffectiveScheduleRoster(
  schedule,
  allSchedules = [],
  allPresentations = [],
  orderedMembers = [],
  plan = null
) {
  const actualRows = getLinkedSchedulePresentations(
    schedule,
    allSchedules,
    allPresentations
  );
  const orderIndex = new Map(
    (orderedMembers || []).map((member, index) => [String(member.id), index])
  );
  const sortRows = rows => [...rows].sort((a, b) =>
    (orderIndex.get(String(a.member_id)) ?? Number.MAX_SAFE_INTEGER) -
      (orderIndex.get(String(b.member_id)) ?? Number.MAX_SAFE_INTEGER) ||
    String(a.created_at || '').localeCompare(String(b.created_at || ''))
  );

  if (!isPresentationSchedule(schedule) || !plan) return sortRows(actualRows);
  const planItem = plan.byScheduleId instanceof Map
    ? plan.byScheduleId.get(String(schedule.id))
    : (plan.items || []).find(item => String(item.schedule?.id) === String(schedule.id));
  if (!planItem) {
    const displayFromDate = plan.requestedFromDate || plan.fromDate;
    return sortRows(
      schedule.event_date >= displayFromDate
        ? actualRows.filter(row => row.status === 'done')
        : actualRows
    );
  }

  const actualByMember = new Map();
  for (const row of actualRows) {
    const key = String(row.member_id || '');
    if (key && !actualByMember.has(key)) actualByMember.set(key, row);
  }
  const memberById = new Map(
    (orderedMembers || []).map(member => [String(member.id), member])
  );

  const expectedRows = planItem.memberIds.map((memberId, index) => {
    const actual = actualByMember.get(String(memberId));
    if (actual) {
      return { ...actual, _isAutoScheduled: true, _autoOrder: index };
    }
    const member = memberById.get(String(memberId));
    return {
      id: `auto-slot:${schedule.id}:${memberId}`,
      schedule_id: schedule.id,
      member_id: memberId,
      category: schedule.category,
      topic: null,
      presented_at: schedule.event_date,
      status: 'planned',
      members: member ? { name: member.name } : null,
      _isAutoSlot: true,
      _isAutoScheduled: true,
      _autoOrder: index,
    };
  });
  const expectedIds = new Set(planItem.memberIds.map(String));
  const extras = actualRows.filter(row =>
    !expectedIds.has(String(row.member_id)) &&
    (row.status === 'done' || schedule.event_date < plan.fromDate)
  );
  return [...expectedRows, ...sortRows(extras)];
}

function getPlanItemDoneMemberIds(
  item,
  allSchedules = [],
  allPresentations = []
) {
  if (!item?.schedule) return new Set();
  return new Set(
    getLinkedSchedulePresentations(
      item.schedule,
      allSchedules,
      allPresentations
    )
      .filter(presentation => presentation.status === 'done')
      .map(presentation => String(presentation.member_id))
  );
}

function getNextPresentationInputPlanItem(
  plan,
  memberId,
  allSchedules = [],
  allPresentations = []
) {
  const memberKey = String(memberId);
  return (plan?.items || []).find(item => {
    if (!(item.memberIds || []).map(String).includes(memberKey)) return false;
    return !getPlanItemDoneMemberIds(
      item,
      allSchedules,
      allPresentations
    ).has(memberKey);
  }) || null;
}
