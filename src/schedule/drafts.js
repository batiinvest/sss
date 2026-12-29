function normalizePresentationDraftEpoch(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null;
}

function normalizePresentationDraftCycleState(value) {
  let parsed = value;
  if (typeof parsed === 'string') {
    try {
      parsed = JSON.parse(parsed);
    } catch {
      return null;
    }
  }
  if (!parsed || typeof parsed !== 'object') return null;
  const cycleKey = String(parsed.cycle_key || parsed.cycleKey || '').trim();
  const startedAt = normalizePresentationDraftEpoch(
    parsed.started_at || parsed.startedAt
  );
  const cycleMarker = String(
    parsed.cycle_marker ||
    parsed.cycleMarker ||
    (cycleKey.startsWith('rotation:') ? cycleKey.slice('rotation:'.length) : '')
  ).trim();
  return cycleKey && startedAt
    ? { cycleKey, startedAt, cycleMarker: cycleMarker || 'initial' }
    : null;
}

function normalizePresentationDraftIds(value) {
  if (value instanceof Set) {
    return new Set([...value].filter(Boolean).map(String));
  }
  if (!Array.isArray(value)) return new Set();
  return new Set(value.filter(Boolean).map(String));
}

function presentationDraftCyclePayload(state) {
  return {
    cycle_key: state.cycleKey,
    cycle_marker: state.cycleMarker,
    started_at: state.startedAt,
  };
}

async function persistPresentationDraftCycleMonotonic(state) {
  const payload = presentationDraftCyclePayload(state);
  const cycleMarker = String(payload.cycle_marker || '').trim();
  if (
    cycleMarker !== 'initial' &&
    !/^\d{4}-\d{2}-\d{2}$/.test(cycleMarker)
  ) {
    throw new Error('발표 사이클 기준일이 올바르지 않습니다.');
  }

  // 먼저 "없을 때만 삽입"한다. 동시에 여러 탭이 열려도 기존 행은
  // 덮어쓰지 않으며, 아래 조건부 UPDATE가 더 최신 marker만 허용한다.
  const { error: insertError } = await studyRepo.seedDraft(sb, PRESENTATION_DRAFT_CYCLE_CONFIG_KEY, payload);
  if (insertError) throw insertError;

  if (cycleMarker !== 'initial') {
    const markerFilter = [
      'value->>cycle_marker.is.null',
      'value->>cycle_marker.eq.initial',
      'value->>cycle_marker.lt.' + cycleMarker,
    ].join(',');
    const { error: updateError } = await studyRepo.advanceDraft(sb, payload, PRESENTATION_DRAFT_CYCLE_CONFIG_KEY, markerFilter);
    if (updateError) throw updateError;
  }

  const authoritative = normalizePresentationDraftCycleState(
    await getConfigStrict(PRESENTATION_DRAFT_CYCLE_CONFIG_KEY)
  );
  if (!authoritative) {
    throw new Error('저장된 발표 사이클을 확인하지 못했습니다.');
  }
  return authoritative;
}

function resolvePresentationDraftCycleState(savedState, cycleKey, opts = {}) {
  const normalizedCycleKey = String(cycleKey || '').trim();
  if (!normalizedCycleKey) return null;
  const cycleMarker = String(
    opts.cycleMarker ||
    (normalizedCycleKey.startsWith('rotation:')
      ? normalizedCycleKey.slice('rotation:'.length)
      : 'initial')
  ).trim() || 'initial';
  const normalizedSaved = normalizePresentationDraftCycleState(savedState);
  if (normalizedSaved?.cycleKey === normalizedCycleKey) {
    return { ...normalizedSaved, changed: false };
  }
  if (normalizedSaved) {
    const savedMarker = normalizedSaved.cycleMarker === 'initial'
      ? ''
      : normalizedSaved.cycleMarker;
    const incomingMarker = cycleMarker === 'initial' ? '' : cycleMarker;
    if (savedMarker >= incomingMarker) {
      return { ...normalizedSaved, changed: false, ignoredStale: true };
    }
  }
  const startedAt = normalizedSaved
    ? normalizePresentationDraftEpoch(opts.now) || new Date().toISOString()
    : normalizePresentationDraftEpoch(opts.initialEpoch) ||
      PRESENTATION_DRAFT_MIGRATION_EPOCH;
  return {
    cycleKey: normalizedCycleKey,
    cycleMarker,
    startedAt,
    changed: true,
  };
}

async function fetchPresentationDraftCarryoverIds() {
  const { data, error } = await studyRepo.carryovers(sb, PRESENTATION_DRAFT_CARRYOVER_CONFIG_PREFIX);
  if (error) throw error;
  return new Set((data || [])
    .filter(row => row.value !== false && row.value !== null)
    .map(row => String(row.key || '').slice(
      PRESENTATION_DRAFT_CARRYOVER_CONFIG_PREFIX.length
    ))
    .filter(Boolean));
}

async function ensurePresentationDraftCycle(cycleKey, opts = {}) {
  const [savedState, savedCarryoverIds] = await Promise.all([
    getConfigStrict(PRESENTATION_DRAFT_CYCLE_CONFIG_KEY),
    fetchPresentationDraftCarryoverIds(),
  ]);
  const resolved = resolvePresentationDraftCycleState(
    savedState,
    cycleKey,
    opts
  );
  if (!resolved) throw new Error('발표 사이클을 확인하지 못했습니다.');
  // An unchanged cycle needs no write. Even a no-op POST evicts cached tabs.
  const authoritative = resolved.changed
    ? await persistPresentationDraftCycleMonotonic(resolved)
    : resolved;
  presentationDraftCycleKey = authoritative.cycleKey;
  presentationDraftCycleMarker = authoritative.cycleMarker;
  presentationDraftEpoch = authoritative.startedAt;
  presentationDraftCarryoverIds = savedCarryoverIds;
  return {
    cycleKey: presentationDraftCycleKey,
    cycleMarker: authoritative.cycleMarker,
    startedAt: presentationDraftEpoch,
    carryoverIds: [...presentationDraftCarryoverIds],
  };
}

async function registerPresentationDraftCarryoverIds(ids = []) {
  const requested = normalizePresentationDraftIds(ids);
  if (!requested.size) return [...presentationDraftCarryoverIds];
  const { error } = await studyRepo.addCarryovers(sb, requested, PRESENTATION_DRAFT_CARRYOVER_CONFIG_PREFIX);
  if (error) throw error;
  requested.forEach(id => presentationDraftCarryoverIds.add(id));
  return [...presentationDraftCarryoverIds];
}

function presentationDraftActivityTime(presentation) {
  const timestamps = [
    presentation?.created_at,
    presentation?.updated_at,
  ]
    .map(value => Date.parse(value || ''))
    .filter(Number.isFinite);
  return timestamps.length ? Math.max(...timestamps) : NaN;
}

function presentationCycleBoundaryTime(
  allSchedules = [],
  cycleMarker,
  defaultEventTime = PRESENTATION_DEFAULT_EVENT_TIME
) {
  const marker = String(cycleMarker || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(marker)) return NaN;
  const markerSchedule = [...(allSchedules || [])]
    .filter(schedule => schedule?.event_date === marker)
    .sort((a, b) =>
      String(a.event_time || '').localeCompare(String(b.event_time || ''))
    )[0];
  const rawTime = String(
    markerSchedule?.event_time || defaultEventTime
  ).trim();
  const match = /^(\d{1,2}):(\d{2})(?::(\d{2}))?/.exec(rawTime);
  const hour = Number(match?.[1]);
  const minute = Number(match?.[2]);
  const second = Number(match?.[3] || 0);
  const validTime = (
    Number.isInteger(hour) && hour >= 0 && hour <= 23 &&
    Number.isInteger(minute) && minute >= 0 && minute <= 59 &&
    Number.isInteger(second) && second >= 0 && second <= 59
  )
    ? [
        String(hour).padStart(2, '0'),
        String(minute).padStart(2, '0'),
        String(second).padStart(2, '0'),
      ].join(':')
    : PRESENTATION_DEFAULT_EVENT_TIME;
  return Date.parse(marker + 'T' + validTime + '+09:00');
}

function isInitialPresentationDraftRecoveryContext(
  allSchedules = [],
  plan,
  cycleState,
  opts = {}
) {
  const migrationEpoch = normalizePresentationDraftEpoch(
    opts.migrationEpoch || PRESENTATION_DRAFT_MIGRATION_EPOCH
  );
  const draftEpoch = normalizePresentationDraftEpoch(
    opts.draftEpoch || presentationDraftEpoch
  );
  const cycleMarker = String(
    cycleState?.cycleMarker ||
    (String(cycleState?.cycleKey || '').startsWith('rotation:')
      ? String(cycleState.cycleKey).slice('rotation:'.length)
      : '')
  ).trim();
  const rosterIds = [...new Set(
    (plan?.nextMemberIds || []).filter(Boolean).map(String)
  )];
  const boundaryTime = presentationCycleBoundaryTime(
    allSchedules,
    cycleMarker,
    opts.defaultEventTime
  );
  return {
    eligible: (
      Boolean(migrationEpoch) &&
      draftEpoch === migrationEpoch &&
      /^\d{4}-\d{2}-\d{2}$/.test(cycleMarker) &&
      rosterIds.length > 0 &&
      Number.isFinite(boundaryTime)
    ),
    migrationEpoch,
    cycleMarker,
    rosterIds,
    boundaryTime,
  };
}

function selectInitialPresentationDraftRecoveryIds(
  allSchedules = [],
  allPresentations = [],
  plan,
  cycleState,
  opts = {}
) {
  const context = isInitialPresentationDraftRecoveryContext(
    allSchedules,
    plan,
    cycleState,
    opts
  );
  if (!context.eligible) return [];

  const epochTime = Date.parse(context.migrationEpoch);
  const carryoverIds = normalizePresentationDraftIds(
    opts.carryoverIds || presentationDraftCarryoverIds
  );
  const rowsByMember = new Map();
  for (const presentation of allPresentations || []) {
    const memberId = String(presentation?.member_id || '');
    if (!context.rosterIds.includes(memberId)) continue;
    if (!rowsByMember.has(memberId)) rowsByMember.set(memberId, []);
    rowsByMember.get(memberId).push(presentation);
  }

  const selectedIds = [];
  for (const memberId of context.rosterIds) {
    const plannedRows = (rowsByMember.get(memberId) || []).filter(
      presentation => presentation?.status === 'planned'
    );
    if (plannedRows.some(presentation => presentation.schedule_id)) continue;

    // A post-migration orphan without a presentation date is already a visible
    // current draft. Never replace it with an older hidden row.
    const hasCurrentDraft = plannedRows.some(presentation => {
      if (
        presentation.schedule_id ||
        presentation.presented_at ||
        carryoverIds.has(String(presentation.id || ''))
      ) {
        return false;
      }
      const createdAt = Date.parse(presentation.created_at || '');
      return Number.isFinite(createdAt) && createdAt >= epochTime;
    });
    if (hasCurrentDraft) continue;

    const candidates = plannedRows
      .filter(presentation =>
        presentation.id &&
        !presentation.schedule_id &&
        String(presentation.topic || '').trim() &&
        presentationDraftActivityTime(presentation) > context.boundaryTime
      )
      .sort((a, b) =>
        presentationDraftActivityTime(b) - presentationDraftActivityTime(a) ||
        String(b.updated_at || '').localeCompare(String(a.updated_at || '')) ||
        String(b.created_at || '').localeCompare(String(a.created_at || '')) ||
        String(b.id || '').localeCompare(String(a.id || ''))
      );
    const registeredCandidates = candidates.filter(presentation =>
      carryoverIds.has(String(presentation.id))
    );
    const selected = registeredCandidates[0] || candidates[0];
    if (selected?.id) selectedIds.push(String(selected.id));
  }
  return selectedIds;
}

async function recoverInitialPresentationDrafts(
  client,
  allSchedules = [],
  allPresentations = [],
  orderedMembers = [],
  opts = {}
) {
  const readRecoveryState = opts.readRecoveryState ||
    (() => getConfigStrict(PRESENTATION_DRAFT_RECOVERY_CONFIG_KEY));
  const writeRecoveryState = opts.writeRecoveryState ||
    (value => setConfig(PRESENTATION_DRAFT_RECOVERY_CONFIG_KEY, value));
  const registerCarryoverIds = opts.registerCarryoverIds ||
    registerPresentationDraftCarryoverIds;
  const savedRecovery = Object.prototype.hasOwnProperty.call(
    opts,
    'recoveryState'
  )
    ? opts.recoveryState
    : await readRecoveryState();
  if (savedRecovery) {
    return { recoveredIds: [], skipped: 'completed' };
  }

  const fromDate = opts.fromDate || toDateStr(new Date());
  const cycleState = opts.cycleState || getPresentationDraftCycleState(
    allSchedules,
    allPresentations,
    orderedMembers,
    { fromDate }
  );
  const plan = opts.plan || buildPresentationSchedulePlan(
    allSchedules,
    allPresentations,
    orderedMembers,
    { fromDate }
  );
  const context = isInitialPresentationDraftRecoveryContext(
    allSchedules,
    plan,
    cycleState,
    opts
  );
  if (!context.eligible) {
    return { recoveredIds: [], skipped: 'not-initial-migration' };
  }

  const recoveredIds = selectInitialPresentationDraftRecoveryIds(
    allSchedules,
    allPresentations,
    plan,
    cycleState,
    opts
  );
  if (recoveredIds.length) {
    await registerCarryoverIds(recoveredIds);
  }

  const completedAt = normalizePresentationDraftEpoch(opts.now) ||
    new Date().toISOString();
  await writeRecoveryState({
    cycle_key: cycleState.cycleKey,
    cycle_marker: context.cycleMarker,
    roster_member_ids: context.rosterIds,
    recovered_ids: recoveredIds,
    completed_at: completedAt,
  });
  return { recoveredIds, skipped: null };
}

function isCurrentUnassignedPresentationDraft(
  presentation,
  draftEpoch = presentationDraftEpoch,
  carryoverIds = presentationDraftCarryoverIds
) {
  if (
    !presentation ||
    presentation.status !== 'planned' ||
    presentation.schedule_id
  ) {
    return false;
  }
  const normalizedCarryoverIds = normalizePresentationDraftIds(carryoverIds);
  if (presentation.id && normalizedCarryoverIds.has(String(presentation.id))) {
    return true;
  }
  const normalizedEpoch = normalizePresentationDraftEpoch(draftEpoch);
  if (!normalizedEpoch) return false;
  const createdAt = Date.parse(presentation.created_at || '');
  return Number.isFinite(createdAt) && createdAt >= Date.parse(normalizedEpoch);
}

function findCurrentPresentationDraft(
  allPresentations = [],
  memberId,
  opts = {}
) {
  const memberKey = String(memberId || '');
  const plannedRows = (allPresentations || [])
    .filter(presentation =>
      String(presentation.member_id || '') === memberKey &&
      presentation.status === 'planned' &&
      (!opts.category || presentation.category === opts.category) &&
      (!opts.afterDate || String(presentation.presented_at || presentation.created_at || '').slice(0, 10) > opts.afterDate)
    )
    .sort((a, b) =>
      String(b.created_at || '').localeCompare(String(a.created_at || ''))
    );
  const scheduleId = opts.scheduleId ? String(opts.scheduleId) : '';
  if (scheduleId) {
    const assigned = plannedRows.find(presentation =>
      String(presentation.schedule_id || '') === scheduleId
    );
    if (assigned) return assigned;
  }
  return plannedRows.find(presentation =>
    isCurrentUnassignedPresentationDraft(
      presentation,
      opts.draftEpoch,
      opts.carryoverIds
    )
  ) || null;
}
