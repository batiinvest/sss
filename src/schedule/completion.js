function classifyPastScheduledPresentationRows(
  allSchedules = [],
  allPresentations = [],
  opts = {}
) {
  const today = opts.today || toDateStr(new Date());
  // Historical assignments are authoritative. Today's rotation, group size,
  // and membership must never detach a presenter from a past schedule.
  const pastScheduleIds = new Set(sortPresentationSchedules(allSchedules)
    .filter(schedule => schedule.event_date && schedule.event_date < today)
    .map(schedule => String(schedule.id)));
  const completionPatches = (allPresentations || [])
    .filter(presentation =>
      presentation.id && presentation.member_id &&
      presentation.status === 'planned' &&
      presentation.schedule_id &&
      pastScheduleIds.has(String(presentation.schedule_id))
    )
    .map(presentation => ({
      id: presentation.id,
      payload: { status: 'done' },
    }));
  return { completionPatches, carryoverPatches: [] };
}

function buildPastPresentationCompletionPatches(
  allSchedules = [],
  allPresentations = [],
  opts = {}
) {
  return classifyPastScheduledPresentationRows(
    allSchedules,
    allPresentations,
    opts
  ).completionPatches;
}

async function syncPastScheduledPresentationsDone(
  client,
  allSchedules = [],
  allPresentations = [],
  opts = {}
) {
  const classified = classifyPastScheduledPresentationRows(
    allSchedules,
    allPresentations,
    opts
  );
  const patches = classified.completionPatches;
  if (patches.length) {
    const { error } = await studyRepo.complete(client, patches);
    if (error) throw error;
  }
  return { patches, carryoverPatches: classified.carryoverPatches };
}
