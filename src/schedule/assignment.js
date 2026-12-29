function buildPresentationAssignmentPatches(
  allSchedules = [],
  allPresentations = [],
  plan,
  opts = {}
) {
  const fromDate = opts.fromDate || plan?.fromDate || toDateStr(new Date());
  const draftEpoch = opts.draftEpoch || presentationDraftEpoch;
  const draftCarryoverIds = opts.draftCarryoverIds ||
    presentationDraftCarryoverIds;
  const normalizedDraftCarryoverIds = normalizePresentationDraftIds(
    draftCarryoverIds
  );
  if (!plan?.items?.length) return [];
  const scheduleById = new Map(
    (allSchedules || []).map(schedule => [String(schedule.id), schedule])
  );
  const targetsByMember = new Map();
  for (const item of plan?.items || []) {
    const doneMemberIds = getPlanItemDoneMemberIds(
      item,
      allSchedules,
      allPresentations
    );
    for (const memberId of item.memberIds || []) {
      const key = String(memberId);
      if (doneMemberIds.has(key)) continue;
      if (!targetsByMember.has(key)) targetsByMember.set(key, []);
      targetsByMember.get(key).push(item.schedule);
    }
  }

  const completedThrough = getScheduledPresentationTurnState(
    allSchedules, plan.orderedMembers || [], { untilDate: fromDate }
  )?.completedThrough;
  const eligibleRows = (allPresentations || []).filter(presentation => {
    if (presentation.status !== 'planned' || !presentation.member_id) return false;
    if (!presentation.schedule_id && completedThrough &&
        String(presentation.presented_at || presentation.created_at || '').slice(0, 10) <= completedThrough) return false;
    if (!presentation.schedule_id) {
      const isCurrentDraft = isCurrentUnassignedPresentationDraft(
        presentation,
        draftEpoch,
        normalizedDraftCarryoverIds
      );
      if (draftEpoch && !isCurrentDraft) {
        return false;
      }
      return (
        isCurrentDraft ||
        normalizedDraftCarryoverIds.has(String(presentation.id || '')) ||
        !presentation.presented_at ||
        presentation.presented_at >= fromDate
      );
    }
    const schedule = scheduleById.get(String(presentation.schedule_id));
    if (schedule && !isPresentationSchedule(schedule)) return true;
    const assignedDate = schedule?.event_date || presentation.presented_at || '';
    return assignedDate >= fromDate;
  });
  const rowsByMember = new Map();
  for (const row of eligibleRows) {
    const key = String(row.member_id);
    if (!rowsByMember.has(key)) rowsByMember.set(key, []);
    rowsByMember.get(key).push(row);
  }

  const patches = [];
  for (const [memberId, rows] of rowsByMember) {
    const targets = [...(targetsByMember.get(memberId) || [])];
    const remainingRows = [...rows].sort((a, b) => {
      const aSchedule = scheduleById.get(String(a.schedule_id || ''));
      const bSchedule = scheduleById.get(String(b.schedule_id || ''));
      // 회식 전환·일정 삭제로 막 해제된 행은 기존 후속 회차보다 먼저 배정한다.
      const aDate = aSchedule?.event_date || a.presented_at || '0000-01-01';
      const bDate = bSchedule?.event_date || b.presented_at || '0000-01-01';
      return aDate.localeCompare(bDate) ||
        String(a.created_at || '').localeCompare(String(b.created_at || ''));
    });
    const matches = [];

    // 이미 올바른 회차에 연결된 행은 그대로 보존한다.
    for (let targetIndex = targets.length - 1; targetIndex >= 0; targetIndex -= 1) {
      const target = targets[targetIndex];
      const rowIndex = remainingRows.findIndex(row =>
        String(row.schedule_id || '') === String(target.id)
      );
      if (rowIndex < 0) continue;
      matches.push({ row: remainingRows.splice(rowIndex, 1)[0], target });
      targets.splice(targetIndex, 1);
    }

    // 나머지 발표 콘텐츠와 자동 회차를 시간순으로 1:1 매칭한다.
    while (remainingRows.length && targets.length) {
      matches.push({
        row: remainingRows.shift(),
        target: targets.shift(),
      });
    }

    for (const { row, target } of matches) {
      const payload = {
        schedule_id: target.id,
        presented_at: target.event_date,
      };
      if (
        String(row.schedule_id || '') !== String(target.id) ||
        row.presented_at !== target.event_date
      ) {
        patches.push({ id: row.id, payload });
      }
    }

    // 회식·기타 일정은 다음 발표 일정이 생길 때까지 carry anchor로 보존한다.
    // 발표 일정에 남은 overflow는 과거 날짜에 잘못 완료되지 않도록 연결을
    // 해제하고, 실제 쓰기 전에 carryover ID로 별도 보존한다. presented_at은
    // 운영 DB의 필수 컬럼이므로 기존 값을 유지한다.
    for (const row of remainingRows) {
      const linkedSchedule = scheduleById.get(String(row.schedule_id || ''));
      if (linkedSchedule && !isPresentationSchedule(linkedSchedule)) continue;
      if (row.schedule_id) {
        patches.push({
          id: row.id,
          payload: { schedule_id: null },
        });
      }
    }
  }
  return patches;
}

async function syncPlannedPresentationsToSchedulePlan(
  client,
  allSchedules,
  allPresentations,
  orderedMembers,
  opts = {}
) {
  if (
    !Array.isArray(allSchedules) ||
    !allSchedules.length ||
    !Array.isArray(allPresentations) ||
    !Array.isArray(orderedMembers) ||
    !orderedMembers.length
  ) {
    return {
      plan: buildPresentationSchedulePlan(
        allSchedules || [],
        allPresentations || [],
        orderedMembers || [],
        opts
      ),
      patches: [],
      skipped: 'incomplete-data',
    };
  }
  const plan = buildPresentationSchedulePlan(
    allSchedules,
    allPresentations,
    orderedMembers,
    opts
  );
  const patches = buildPresentationAssignmentPatches(
    allSchedules,
    allPresentations,
    plan,
    opts
  );
  const carryoverIds = patches
    .filter(patch => patch.payload?.schedule_id === null)
    .map(patch => patch.id);
  if (carryoverIds.length) {
    await registerPresentationDraftCarryoverIds(carryoverIds);
  }
  const originals = new Map(
    (allPresentations || []).map(presentation => [
      String(presentation.id),
      {
        schedule_id: presentation.schedule_id || null,
        presented_at: presentation.presented_at || null,
      },
    ])
  );
  const applied = [];
  try {
    for (const patch of patches) {
      const { error } = await studyRepo.assign(client, patch);
      if (error) throw error;
      applied.push(patch);
    }
  } catch (error) {
    const rollbackErrors = [];
    for (const patch of applied.reverse()) {
      const original = originals.get(String(patch.id));
      if (!original) continue;
      try {
        const { error: rollbackError } = await studyRepo.rollback(client, original, patch);
        if (rollbackError) rollbackErrors.push(rollbackError);
      } catch (rollbackError) {
        rollbackErrors.push(rollbackError);
      }
    }
    if (rollbackErrors.length) {
      const recoveryError = new Error(
        '발표 일정 자동 조정과 원상 복구에 실패했습니다. 연결 상태를 다시 확인해 주세요.'
      );
      recoveryError.cause = error;
      recoveryError.rollbackErrors = rollbackErrors;
      throw recoveryError;
    }
    throw error;
  }
  return { plan, patches };
}

// 일정이 있는 회차는 종목 입력 유무가 아니라 경과한 발표 슬롯으로 계산한다.
// 회차 시작 후 가입한 멤버는 다음 회차부터 참여한다.
function getScheduledPresentationTurnState(allSchedules, orderedMembers, opts = {}) {
  const today = opts.untilDate || toDateStr(new Date());
  const ordered = (orderedMembers || []).filter(m => m?.id);
  const past = sortPresentationSchedules(allSchedules).filter(s => s.event_date < today);
  if (!past.length || !ordered.length) return null;
  const last = past[past.length - 1];
  let start = past.length - 1;
  while (start > 0 && past[start - 1].category === last.category) start -= 1;
  const run = [...new Map(past.slice(start).map(s => [s.event_date, s])).values()];
  const firstDate = run[0].event_date;
  const participants = ordered.filter(m => !m.joined_at || String(m.joined_at).slice(0, 10) <= firstDate);
  if (!participants.length) return null;
  const groupSize = Math.max(1, Number(opts.groupSize) || PRESENTATION_GROUP_SIZE);
  const consumed = Math.min(participants.length, run.length * groupSize);
  const complete = consumed >= participants.length;
  const category = complete ? (last.category === 'stock' ? 'industry' : 'stock') : last.category;
  const pending = complete ? ordered : participants.slice(consumed);
  return {
    category, label: CAT_LABEL[category], completedCount: complete ? 0 : consumed,
    total: complete ? ordered.length : participants.length,
    pendingMembers: pending, nextMember: pending[0] || null,
    cycleKey: 'scheduled:' + category + ':' + (complete ? last.event_date : firstDate),
    completedPreviousCycle: complete,
    completedThrough: complete ? last.event_date : (past[start - 1]?.event_date || null),
  };
}

function getPresentationTurnState(allPresentations, orderedMembers, opts = {}) {
  const scheduled = getScheduledPresentationTurnState(opts.schedules || [], orderedMembers, opts);
  if (scheduled) return scheduled;
  const ordered = (orderedMembers || []).filter(Boolean);
  const orderedIds = ordered.map(m => m.id);
  const total = orderedIds.length;
  let category = 'industry';
  const doneInCycle = new Set();
  let completedCycleCount = 0;
  let lastCompletedCycleMarker = 'initial';

  const talks = (allPresentations || [])
    .filter(p => {
      if (!p.member_id || !p.presented_at || !['industry', 'stock'].includes(p.category)) return false;
      if (p.status === 'done') return true;
      return !!opts.includePlanned && p.status === 'planned' && !!p.schedule_id;
    })
    .filter(p => !opts.untilDate || p.presented_at <= opts.untilDate)
    .sort((a, b) =>
      String(a.presented_at || '').localeCompare(String(b.presented_at || '')) ||
      String(a.created_at || '').localeCompare(String(b.created_at || ''))
    );

  talks.forEach(p => {
    if (!total || !orderedIds.includes(p.member_id)) return;

    if (p.category !== category) {
      if (doneInCycle.size === 0) category = p.category;
      else return;
    }

    doneInCycle.add(p.member_id);
    if (doneInCycle.size >= total) {
      completedCycleCount += 1;
      lastCompletedCycleMarker = [
        p.presented_at || '',
        p.id || p.created_at || p.member_id,
      ].join(':');
      category = category === 'industry' ? 'stock' : 'industry';
      doneInCycle.clear();
    }
  });

  const pending = ordered.filter(m => !doneInCycle.has(m.id));
  return {
    category,
    label: CAT_LABEL[category] || category,
    completedCount: doneInCycle.size,
    total,
    pendingMembers: pending,
    nextMember: pending[0] || ordered[0] || null,
    cycleKey: [
      category,
      completedCycleCount,
      lastCompletedCycleMarker,
    ].join(':'),
  };
}
