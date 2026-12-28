const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');

function read(file) {
  return fs.readFileSync(path.join(root, file), 'utf8');
}

function loadHelpers(overrides = {}) {
  const context = { console, Date, Map, Set, ...overrides };
  vm.createContext(context);
  vm.runInContext(read('js/schedule-shared.js'), context);
  return context;
}

function plain(value) {
  return JSON.parse(JSON.stringify(value));
}

const members = ['A', 'B', 'C', 'D', 'E', 'F', 'G'].map(id => ({
  id,
  name: id,
  is_active: true,
}));

function schedule(id, eventDate, category = 'stock', eventTime = '20:00:00') {
  return { id, event_date: eventDate, event_time: eventTime, category, title: id };
}

function presentation(id, scheduleId, memberId, date, status = 'planned') {
  return {
    id,
    schedule_id: scheduleId,
    member_id: memberId,
    presented_at: date,
    category: 'stock',
    topic: memberId,
    status,
    created_at: `${date}T00:00:00`,
  };
}

function orphanDraft(id, memberId, createdAt, overrides = {}) {
  return {
    id,
    schedule_id: null,
    member_id: memberId,
    presented_at: null,
    category: 'stock',
    topic: `${memberId} topic`,
    status: 'planned',
    created_at: createdAt,
    ...overrides,
  };
}

test('schedule types derive presentation categories and automatic titles', () => {
  const {
    getScheduleEventType,
    getScheduleCategoryForEventType,
    getAutomaticScheduleTitle,
    getAutomaticPresentationScheduleTitle,
    getScheduleDisplayTitle,
    resolveScheduleTitle,
  } = loadHelpers();

  assert.equal(getScheduleEventType('industry'), 'study');
  assert.equal(getScheduleEventType('stock'), 'study');
  assert.equal(getScheduleEventType('dinner'), 'dinner');
  assert.equal(getScheduleEventType('other'), 'other');
  assert.equal(getScheduleCategoryForEventType('study', 'stock'), 'stock');
  assert.equal(getScheduleCategoryForEventType('dinner', 'industry'), 'dinner');
  assert.equal(getScheduleCategoryForEventType('other', 'stock'), 'other');
  assert.equal(getAutomaticScheduleTitle('study', 'industry'), '산업 분석');
  assert.equal(getAutomaticScheduleTitle('study', 'stock'), '기업 분석');
  assert.equal(getAutomaticScheduleTitle('study'), '스터디');
  assert.equal(getAutomaticScheduleTitle('dinner'), '회식');
  assert.equal(getAutomaticScheduleTitle('other'), '기타 일정');

  assert.equal(resolveScheduleTitle({
    eventType: 'study',
    category: 'industry',
    editing: true,
    originalEventType: 'study',
    originalCategory: 'industry',
    originalTitle: '스마트글래스',
  }), '스마트글래스');
  assert.equal(resolveScheduleTitle({
    eventType: 'study',
    category: 'stock',
    editing: true,
    originalEventType: 'study',
    originalCategory: 'industry',
    originalTitle: '스마트글래스',
  }), '스마트글래스');
  assert.equal(resolveScheduleTitle({
    eventType: 'study',
    category: 'stock',
    editing: true,
    originalEventType: 'study',
    originalCategory: 'industry',
    originalTitle: '산업 분석',
  }), '기업 분석');
  assert.equal(resolveScheduleTitle({
    eventType: 'study',
    category: 'stock',
    editing: true,
    originalEventType: 'study',
    originalCategory: 'industry',
    originalTitle: '산업 분석 — HVAC',
  }), '기업 분석');
  assert.equal(resolveScheduleTitle({
    eventType: 'study',
    category: 'industry',
    editing: true,
    originalEventType: 'study',
    originalCategory: 'industry',
    originalTitle: '스터디',
  }), '산업 분석');
  assert.equal(resolveScheduleTitle({
    eventType: 'dinner',
    editing: true,
    originalEventType: 'study',
    originalTitle: '스마트글래스',
  }), '회식');
  assert.equal(resolveScheduleTitle({
    eventType: 'other',
    otherTitle: '정기총회',
  }), '정기총회');
  assert.equal(resolveScheduleTitle({
    eventType: 'other',
    otherTitle: '',
  }), '기타 일정');

  const stockRows = [
    { category: 'stock', topic: 'Qualcomm' },
    { category: 'stock', topic: 'LS' },
    { category: 'stock', topic: 'Qualcomm' },
    { category: 'stock', topic: null },
  ];
  assert.equal(
    getAutomaticPresentationScheduleTitle('stock', stockRows),
    '기업 분석',
  );
  assert.equal(
    getScheduleDisplayTitle(
      { category: 'stock', title: '기업 분석' },
      stockRows,
    ),
    '기업 분석',
  );

  const industryRows = [
    { category: 'industry', topic: '2차전지 > 대주전자재료' },
    { category: 'industry', topic: '2차전지>이수스페셜티케미컬' },
  ];
  assert.equal(
    getAutomaticPresentationScheduleTitle('industry', industryRows),
    '산업 분석 — 2차전지',
  );
  assert.equal(
    getAutomaticPresentationScheduleTitle('industry', [], {
      industryName: '반도체전공정',
    }),
    '산업 분석 — 반도체전공정',
  );
  assert.equal(
    getScheduleDisplayTitle(
      { category: 'industry', title: '산업 분석' },
      [],
      { industryName: '반도체전공정' },
    ),
    '산업 분석 — 반도체전공정',
  );
  assert.equal(
    getAutomaticPresentationScheduleTitle('industry', [
      { category: 'industry', topic: '2차전지 > A' },
      { category: 'industry', topic: 'HVAC > B' },
    ]),
    '산업 분석',
  );
  assert.equal(
    getScheduleDisplayTitle(
      { category: 'industry', title: '산업 분석' },
      industryRows,
    ),
    '산업 분석 — 2차전지',
  );
  assert.equal(
    getScheduleDisplayTitle(
      { category: 'industry', title: '스마트글래스' },
      industryRows,
    ),
    '스마트글래스',
  );
  assert.equal(
    getScheduleDisplayTitle(
      { category: 'stock', title: '기업 분석 & 산업 분석 — 스마트글래스' },
      stockRows,
    ),
    '기업 분석 & 산업 분석 — 스마트글래스',
  );
  assert.equal(
    getScheduleDisplayTitle(
      { category: 'industry', title: '산업 분석 — HVAC' },
      industryRows,
    ),
    '산업 분석 — HVAC',
  );
});

test('presentation theme creates three matching schedules at two-week intervals', () => {
  const { planBiweeklyPresentationSchedules } = loadHelpers();
  const base = {
    title: '반도체 산업 분석',
    category: 'industry',
    event_date: '2026-08-03',
    event_time: '20:00',
    location: '강남',
    created_by: 'A',
    description: '정규 스터디',
  };
  const plan = planBiweeklyPresentationSchedules([], base);

  assert.deepEqual(
    plain(plan.candidates.map(item => item.event_date)),
    ['2026-08-03', '2026-08-17', '2026-08-31'],
  );
  assert.equal(plan.rowsToCreate.length, 3);
  assert.ok(plan.rowsToCreate.every(item =>
    item.title === base.title &&
    item.category === base.category &&
    item.event_time === base.event_time &&
    item.location === base.location &&
    item.created_by === base.created_by &&
    item.description === base.description
  ));
});

test('biweekly schedule planning crosses year boundaries with local dates', () => {
  const { planBiweeklyPresentationSchedules } = loadHelpers();
  const plan = planBiweeklyPresentationSchedules([], {
    title: '연말 스터디',
    category: 'stock',
    event_date: '2026-12-21',
    event_time: '20:00',
  });

  assert.deepEqual(
    plain(plan.candidates.map(item => item.event_date)),
    ['2026-12-21', '2027-01-04', '2027-01-18'],
  );
});

test('biweekly schedule planning reuses exact rows and blocks conflicting dates', () => {
  const { planBiweeklyPresentationSchedules } = loadHelpers();
  const base = {
    title: '종목 분석',
    category: 'stock',
    event_date: '2026-08-03',
    event_time: '20:00',
    location: null,
    created_by: null,
    description: null,
  };
  const existing = [
    { id: 'same', ...base, event_time: '20:00:00' },
    schedule('dinner', '2026-08-17', 'dinner'),
  ];
  const plan = planBiweeklyPresentationSchedules(existing, base);

  assert.deepEqual(plain(plan.reused.map(item => item.id)), ['same']);
  assert.deepEqual(
    plain(plan.conflicts.map(item => item.event_date)),
    ['2026-08-17'],
  );
  assert.deepEqual(
    plain(plan.rowsToCreate.map(item => item.event_date)),
    ['2026-08-31'],
  );

  const exactAndOther = planBiweeklyPresentationSchedules([
    ...existing,
    schedule('same-day-dinner', '2026-08-03', 'dinner'),
  ], base);
  assert.deepEqual(plain(exactAndOther.reused), []);
  assert.deepEqual(
    plain(exactAndOther.conflicts.map(item => item.event_date)),
    ['2026-08-03', '2026-08-17'],
  );

  const duplicateExact = planBiweeklyPresentationSchedules([
    { id: 'same-1', ...base, event_time: '20:00:00' },
    { id: 'same-2', ...base, event_time: '20:00:00' },
  ], base);
  assert.deepEqual(plain(duplicateExact.reused), []);
  assert.deepEqual(
    plain(duplicateExact.conflicts.map(item => item.event_date)),
    ['2026-08-03'],
  );
});

test('non-presentation schedules remain single and an existing series is idempotent', () => {
  const { planBiweeklyPresentationSchedules } = loadHelpers();
  const dinner = planBiweeklyPresentationSchedules([], {
    title: '회식',
    category: 'dinner',
    event_date: '2026-08-03',
    event_time: '20:00',
  });
  assert.equal(dinner.candidates.length, 1);
  assert.equal(dinner.rowsToCreate.length, 1);

  const base = {
    title: '산업 분석',
    category: 'industry',
    event_date: '2026-08-03',
    event_time: '20:00',
  };
  const initial = planBiweeklyPresentationSchedules([], base);
  const existing = initial.candidates.map((item, index) => ({
    ...item,
    id: `saved-${index + 1}`,
    event_time: '20:00:00',
  }));
  const retry = planBiweeklyPresentationSchedules(existing, base);

  assert.equal(retry.rowsToCreate.length, 0);
  assert.equal(retry.reused.length, 3);
  assert.equal(retry.conflicts.length, 0);
});

test('three generated schedules feed the existing 3, 3, 1 rotation', () => {
  const {
    planBiweeklyPresentationSchedules,
    buildPresentationSchedulePlan,
  } = loadHelpers();
  const series = planBiweeklyPresentationSchedules([], {
    title: '산업 분석',
    category: 'industry',
    event_date: '2026-08-03',
    event_time: '20:00',
  });
  const generatedSchedules = series.candidates.map((item, index) => ({
    ...item,
    id: `series-${index + 1}`,
  }));
  const rotation = buildPresentationSchedulePlan(
    generatedSchedules,
    [],
    members,
    { fromDate: '2026-08-01' },
  );

  assert.deepEqual(
    plain(rotation.items.map(item => item.memberIds)),
    [['A', 'B', 'C'], ['D', 'E', 'F'], ['G']],
  );
});

test('seven members rotate by 3, 3, 1 and restart on the next study date', () => {
  const { buildPresentationSchedulePlan } = loadHelpers();
  const schedules = [
    schedule('s1', '2026-08-03'),
    schedule('s2', '2026-08-17'),
    schedule('s3', '2026-08-31'),
    schedule('s4', '2026-09-14'),
  ];
  const plan = buildPresentationSchedulePlan(
    schedules,
    [],
    members,
    { fromDate: '2026-08-01' }
  );

  assert.deepEqual(
    plain(plan.items.map(item => item.memberIds)),
    [['A', 'B', 'C'], ['D', 'E', 'F'], ['G'], ['A', 'B', 'C']]
  );
  assert.deepEqual(plain(plan.items.map(item => item.cycleEnds)), [false, false, true, false]);
});

test('dinner and other events do not consume presentation turns', () => {
  const { buildPresentationSchedulePlan } = loadHelpers();
  const schedules = [
    schedule('s1', '2026-08-03'),
    schedule('d1', '2026-08-17', 'dinner'),
    schedule('o1', '2026-08-31', 'other'),
    schedule('s2', '2026-09-14', 'industry'),
    schedule('s3', '2026-09-28'),
    schedule('s4', '2026-10-12'),
  ];
  const plan = buildPresentationSchedulePlan(
    schedules,
    [],
    members,
    { fromDate: '2026-08-01' }
  );

  assert.deepEqual(
    plain(plan.items.map(item => [item.schedule.id, item.memberIds])),
    [
      ['s1', ['A', 'B', 'C']],
      ['s2', ['D', 'E', 'F']],
      ['s3', ['G']],
      ['s4', ['A', 'B', 'C']],
    ]
  );
});

test('changing a middle study to dinner cascades every later group', () => {
  const { buildPresentationSchedulePlan } = loadHelpers();
  const base = [
    schedule('s1', '2026-08-03'),
    schedule('s2', '2026-08-17'),
    schedule('s3', '2026-08-31'),
    schedule('s4', '2026-09-14'),
  ];
  const before = buildPresentationSchedulePlan(base, [], members, { fromDate: '2026-08-01' });
  const after = buildPresentationSchedulePlan(
    base.map(item => item.id === 's2' ? { ...item, category: 'dinner' } : item),
    [],
    members,
    { fromDate: '2026-08-01' }
  );

  assert.deepEqual(
    plain(before.items.map(item => [item.schedule.id, item.memberIds])),
    [
      ['s1', ['A', 'B', 'C']],
      ['s2', ['D', 'E', 'F']],
      ['s3', ['G']],
      ['s4', ['A', 'B', 'C']],
    ]
  );
  assert.deepEqual(
    plain(after.items.map(item => [item.schedule.id, item.memberIds])),
    [
      ['s1', ['A', 'B', 'C']],
      ['s3', ['D', 'E', 'F']],
      ['s4', ['G']],
    ]
  );
});

test('the latest completed last member anchors the next cycle at the first three', () => {
  const { buildPresentationSchedulePlan } = loadHelpers();
  const schedules = [
    schedule('past', '2026-06-15'),
    schedule('dinner1', '2026-06-29', 'dinner'),
    schedule('dinner2', '2026-07-13', 'dinner'),
    schedule('next', '2026-07-27'),
  ];
  const rows = [presentation('pG', 'past', 'G', '2026-06-15', 'done')];
  const plan = buildPresentationSchedulePlan(
    schedules,
    rows,
    members,
    { fromDate: '2026-07-23' }
  );

  assert.deepEqual(plain(plan.items[0].memberIds), ['A', 'B', 'C']);
});

test('the authoritative cycle marker survives moving the former last member to the front', () => {
  const context = loadHelpers();
  vm.runInContext(
    "presentationDraftCycleMarker = '2026-06-15';",
    context
  );
  const reorderedMembers = ['G', 'A', 'B', 'C', 'D', 'E', 'F']
    .map(id => members.find(member => member.id === id));
  const schedules = [
    schedule('cycle-end', '2026-06-15'),
    schedule('next', '2026-07-27'),
  ];
  const rows = [
    presentation('pG', 'cycle-end', 'G', '2026-06-15', 'done'),
  ];
  const plan = context.buildPresentationSchedulePlan(
    schedules,
    rows,
    reorderedMembers,
    { fromDate: '2026-07-23' }
  );

  assert.equal(plan.nextSchedule.id, 'next');
  assert.deepEqual(plain(plan.nextMemberIds), ['G', 'A', 'B']);
});

test('cold loading anchors cycle inference to the saved marker before using the new order', async () => {
  const savedState = {
    cycle_key: 'rotation:2026-06-01',
    cycle_marker: '2026-06-01',
    started_at: '2026-06-02T00:00:00.000Z',
  };
  const context = loadHelpers({
    async getConfigStrict(key) {
      assert.equal(key, 'presentation_draft_cycle_v1');
      return savedState;
    },
  });
  const reorderedMembers = ['G', 'A', 'B', 'C', 'D', 'E', 'F']
    .map(id => members.find(member => member.id === id));
  const schedules = [
    schedule('cycle-end', '2026-06-01'),
    schedule('first', '2026-06-15'),
    schedule('second', '2026-06-29'),
    schedule('next', '2026-07-13'),
  ];
  const rows = [
    ...['A', 'B', 'C'].map(memberId =>
      presentation(`${memberId}-first`, 'first', memberId, '2026-06-15', 'done')
    ),
    ...['D', 'E', 'F'].map(memberId =>
      presentation(`${memberId}-second`, 'second', memberId, '2026-06-29', 'done')
    ),
  ];

  const state = await context.getPresentationDraftCycleStateFromSavedMarker(
    schedules,
    rows,
    reorderedMembers,
    { fromDate: '2026-07-01' }
  );

  assert.equal(state.cycleMarker, '2026-06-01');
  assert.equal(state.cursor, 6);
});

test('a past study consumes its automatic group even when topics were never entered', () => {
  const { buildPresentationSchedulePlan } = loadHelpers();
  const schedules = [
    schedule('anchor', '2026-06-15'),
    schedule('empty-study', '2026-06-29'),
    schedule('next', '2026-07-27'),
  ];
  const rows = [presentation('pG', 'anchor', 'G', '2026-06-15', 'done')];
  const plan = buildPresentationSchedulePlan(
    schedules,
    rows,
    members,
    { fromDate: '2026-07-23' }
  );

  assert.deepEqual(plain(plan.items[0].memberIds), ['D', 'E', 'F']);
});

test('the latest first group anchors the next schedule at members four to six', () => {
  const { buildPresentationSchedulePlan } = loadHelpers();
  const schedules = [
    schedule('past', '2026-07-01'),
    schedule('next', '2026-07-15'),
  ];
  const rows = ['C', 'A', 'B'].map((memberId, index) =>
    presentation(`p${index}`, 'past', memberId, '2026-07-01', 'done')
  );
  const plan = buildPresentationSchedulePlan(
    schedules,
    rows,
    members,
    { fromDate: '2026-07-02' }
  );

  assert.deepEqual(plain(plan.items[0].memberIds), ['D', 'E', 'F']);
});

test('partial topic entry still consumes the full automatic group for that date', () => {
  const { buildPresentationSchedulePlan } = loadHelpers();
  const schedules = [
    schedule('past', '2026-07-01'),
    schedule('next', '2026-07-15'),
  ];
  const rows = [presentation('pA', 'past', 'A', '2026-07-01', 'done')];
  const plan = buildPresentationSchedulePlan(
    schedules,
    rows,
    members,
    { fromDate: '2026-07-02' }
  );

  assert.deepEqual(plain(plan.items[0].memberIds), ['D', 'E', 'F']);
});

test('completed history still anchors the cycle after its schedule becomes dinner', () => {
  const { buildPresentationSchedulePlan } = loadHelpers();
  const schedules = [
    schedule('last-cycle', '2026-06-15', 'dinner'),
    schedule('next', '2026-07-27'),
  ];
  const rows = [presentation('pG', 'last-cycle', 'G', '2026-06-15', 'done')];
  const plan = buildPresentationSchedulePlan(
    schedules,
    rows,
    members,
    { fromDate: '2026-07-23' }
  );

  assert.deepEqual(plain(plan.items[0].memberIds), ['A', 'B', 'C']);
});

test('moving a completed schedule date consumes its group only once', () => {
  const { buildPresentationSchedulePlan } = loadHelpers();
  const schedules = [
    schedule('moved', '2026-07-15'),
    schedule('next', '2026-07-29'),
  ];
  const rows = ['A', 'B', 'C'].map(memberId =>
    presentation(`p${memberId}`, 'moved', memberId, '2026-07-01', 'done')
  );
  const plan = buildPresentationSchedulePlan(
    schedules,
    rows,
    members,
    { fromDate: '2026-07-23' }
  );

  assert.deepEqual(plain(plan.nextMemberIds), ['D', 'E', 'F']);
});

test('a fully completed group today advances to the next study', () => {
  const { buildPresentationSchedulePlan } = loadHelpers();
  const schedules = [
    schedule('today', '2026-07-23'),
    schedule('next', '2026-08-06'),
  ];
  const rows = ['A', 'B', 'C'].map(memberId =>
    presentation(`p${memberId}`, 'today', memberId, '2026-07-23', 'done')
  );
  const plan = buildPresentationSchedulePlan(
    schedules,
    rows,
    members,
    { fromDate: '2026-07-23' }
  );

  assert.equal(plan.fromDate, '2026-07-24');
  assert.equal(plan.nextSchedule.id, 'next');
  assert.deepEqual(plain(plan.nextMemberIds), ['D', 'E', 'F']);
});

test('a partially completed group today remains the current study', () => {
  const { buildPresentationSchedulePlan } = loadHelpers();
  const schedules = [
    schedule('today', '2026-07-23'),
    schedule('next', '2026-08-06'),
  ];
  const rows = [presentation('pA', 'today', 'A', '2026-07-23', 'done')];
  const plan = buildPresentationSchedulePlan(
    schedules,
    rows,
    members,
    { fromDate: '2026-07-23' }
  );

  assert.equal(plan.fromDate, '2026-07-23');
  assert.equal(plan.nextSchedule.id, 'today');
  assert.deepEqual(plain(plan.nextMemberIds), ['A', 'B', 'C']);
});

test('completed topics remain visible until the active rotation cycle finishes', () => {
  const { getCurrentCycleCompletedPresentations } = loadHelpers();
  const schedules = [
    schedule('previous-end', '2026-06-15', 'stock'),
    schedule('first', '2026-07-27', 'industry'),
    schedule('second', '2026-08-10', 'industry'),
    schedule('last', '2026-08-24', 'industry'),
  ];
  const oldRow = {
    ...presentation('old-A', 'previous-end', 'A', '2026-06-15', 'done'),
    category: 'industry',
    topic: '이전 사이클 종목',
  };
  const firstGroup = ['A', 'B', 'C'].map(memberId => ({
    ...presentation(`current-${memberId}`, 'first', memberId, '2026-07-27', 'done'),
    category: 'industry',
    topic: `반도체 > ${memberId} 종목`,
  }));
  const pendingRows = [
    ...['D', 'E', 'F'].map(memberId => ({
      ...presentation(`pending-${memberId}`, 'second', memberId, '2026-08-10'),
      category: 'industry',
    })),
    {
      ...presentation('pending-G', 'last', 'G', '2026-08-24'),
      category: 'industry',
    },
  ];
  const rows = [oldRow, ...firstGroup, ...pendingRows];

  assert.deepEqual(
    plain(getCurrentCycleCompletedPresentations(
      schedules,
      rows,
      members,
      {
        fromDate: '2026-08-10',
        cycleMarker: '2026-06-15',
        category: 'industry',
      }
    ).map(row => [row.member_id, row.topic])),
    [
      ['A', '반도체 > A 종목'],
      ['B', '반도체 > B 종목'],
      ['C', '반도체 > C 종목'],
    ]
  );

  const finishedRows = rows.map(row =>
    row.id.startsWith('pending-') ? { ...row, status: 'done' } : row
  );
  assert.deepEqual(
    plain(getCurrentCycleCompletedPresentations(
      schedules,
      finishedRows,
      members,
      {
        fromDate: '2026-08-25',
        cycleMarker: '2026-06-15',
        category: 'industry',
      }
    )),
    []
  );
});

test('current-cycle display uses a linked study date and falls back after a dinner change', () => {
  const { getCurrentCycleCompletedPresentations } = loadHelpers();
  const row = {
    ...presentation('moved-A', 'moved', 'A', '2026-06-20', 'done'),
    category: 'industry',
    topic: '반도체 > A 종목',
  };
  const opts = {
    fromDate: '2026-07-20',
    category: 'industry',
    cycleState: { cycleMarker: '2026-07-01' },
  };

  assert.deepEqual(
    plain(getCurrentCycleCompletedPresentations(
      [schedule('moved', '2026-07-15', 'industry')],
      [row],
      members,
      opts
    ).map(item => item.id)),
    ['moved-A']
  );
  assert.deepEqual(
    plain(getCurrentCycleCompletedPresentations(
      [schedule('moved', '2026-07-15', 'dinner')],
      [row],
      members,
      opts
    )),
    []
  );
});

test('a completed group today still advances after its schedule becomes dinner', () => {
  const { buildPresentationSchedulePlan } = loadHelpers();
  const schedules = [
    schedule('today', '2026-07-23', 'dinner'),
    schedule('next', '2026-08-06'),
  ];
  const rows = ['A', 'B', 'C'].map(memberId =>
    presentation(`p${memberId}`, 'today', memberId, '2026-07-23', 'done')
  );
  const plan = buildPresentationSchedulePlan(
    schedules,
    rows,
    members,
    { fromDate: '2026-07-23' }
  );

  assert.equal(plan.fromDate, '2026-07-24');
  assert.equal(plan.nextSchedule.id, 'next');
  assert.deepEqual(plain(plan.nextMemberIds), ['D', 'E', 'F']);
});

test('order normalization removes stale, duplicate and inactive members', () => {
  const { normalizePresentationOrder } = loadHelpers();
  const allMembers = [
    { id: 'A', name: 'A', is_active: true },
    { id: 'B', name: 'B', is_active: false },
    { id: 'C', name: 'C', is_active: true },
  ];
  const normalized = normalizePresentationOrder(allMembers, ['C', 'B', 'C', 'missing']);

  assert.deepEqual(plain(normalized.map(member => member.id)), ['C', 'A']);
});

test('moving a presenter across groups updates assignments and schedule rosters', () => {
  const {
    buildPresentationSchedulePlan,
    buildPresentationAssignmentPatches,
    getEffectiveScheduleRoster,
  } = loadHelpers();
  const reorderedMembers = ['A', 'B', 'D', 'C', 'E', 'F', 'G']
    .map(id => members.find(member => member.id === id));
  const schedules = [
    schedule('s1', '2026-08-03'),
    schedule('s2', '2026-08-17'),
    schedule('s3', '2026-08-31'),
  ];
  const rows = [
    ...['A', 'B', 'C'].map(memberId =>
      presentation(`p${memberId}`, 's1', memberId, '2026-08-03')
    ),
    ...['D', 'E', 'F'].map(memberId =>
      presentation(`p${memberId}`, 's2', memberId, '2026-08-17')
    ),
    presentation('pG', 's3', 'G', '2026-08-31'),
  ];
  const plan = buildPresentationSchedulePlan(
    schedules,
    rows,
    reorderedMembers,
    { fromDate: '2026-08-01' }
  );
  const patches = buildPresentationAssignmentPatches(
    schedules,
    rows,
    plan,
    { fromDate: '2026-08-01' }
  );
  const patchById = new Map(
    patches.map(patch => [patch.id, plain(patch.payload)])
  );

  assert.deepEqual(patchById.get('pC'), {
    schedule_id: 's2',
    presented_at: '2026-08-17',
  });
  assert.deepEqual(patchById.get('pD'), {
    schedule_id: 's1',
    presented_at: '2026-08-03',
  });
  assert.equal(patches.length, 2);

  const patchedRows = rows.map(row => {
    const patch = patches.find(item => item.id === row.id);
    return patch ? { ...row, ...patch.payload } : row;
  });
  assert.deepEqual(
    plain(schedules.map(item =>
      getEffectiveScheduleRoster(
        item,
        schedules,
        patchedRows,
        reorderedMembers,
        plan
      ).map(row => row.member_id)
    )),
    [
      ['A', 'B', 'D'],
      ['C', 'E', 'F'],
      ['G'],
    ]
  );
});

test('moving presenters within one group refreshes roster order without assignment patches', () => {
  const {
    buildPresentationSchedulePlan,
    buildPresentationAssignmentPatches,
    getEffectiveScheduleRoster,
  } = loadHelpers();
  const reorderedMembers = ['B', 'A', 'C', 'D', 'E', 'F', 'G']
    .map(id => members.find(member => member.id === id));
  const schedules = [schedule('s1', '2026-08-03')];
  const rows = ['A', 'B', 'C'].map(memberId =>
    presentation(`p${memberId}`, 's1', memberId, '2026-08-03')
  );
  const plan = buildPresentationSchedulePlan(
    schedules,
    rows,
    reorderedMembers,
    { fromDate: '2026-08-01' }
  );

  assert.deepEqual(
    plain(buildPresentationAssignmentPatches(
      schedules,
      rows,
      plan,
      { fromDate: '2026-08-01' }
    )),
    []
  );
  assert.deepEqual(
    plain(getEffectiveScheduleRoster(
      schedules[0],
      schedules,
      rows,
      reorderedMembers,
      plan
    ).map(row => row.member_id)),
    ['B', 'A', 'C']
  );
});

test('automatic roster shows members even before they enter a topic', () => {
  const {
    buildPresentationSchedulePlan,
    getEffectiveScheduleRoster,
  } = loadHelpers();
  const schedules = [schedule('s1', '2026-08-03')];
  const rows = [presentation('pA', 's1', 'A', '2026-08-03')];
  const plan = buildPresentationSchedulePlan(
    schedules,
    rows,
    members,
    { fromDate: '2026-08-01' }
  );
  const roster = getEffectiveScheduleRoster(schedules[0], schedules, rows, members, plan);

  assert.deepEqual(plain(roster.map(row => row.member_id)), ['A', 'B', 'C']);
  assert.equal(roster[0]._isAutoSlot, undefined);
  assert.equal(roster[1]._isAutoSlot, true);
  assert.equal(roster[1].topic, null);
});

test('completed members today use their next cycle occurrence for new input', () => {
  const {
    buildPresentationSchedulePlan,
    getNextPresentationInputPlanItem,
  } = loadHelpers();
  const schedules = [
    schedule('today', '2026-07-23'),
    schedule('second', '2026-08-06'),
    schedule('last', '2026-08-20'),
    schedule('restart', '2026-09-03'),
  ];
  const rows = [presentation('pA-done', 'today', 'A', '2026-07-23', 'done')];
  const plan = buildPresentationSchedulePlan(
    schedules,
    rows,
    members,
    { fromDate: '2026-07-23' }
  );
  const target = getNextPresentationInputPlanItem(
    plan,
    'A',
    schedules,
    rows
  );

  assert.equal(target.schedule.id, 'restart');
});

test('planned presentation content moves to its earliest automatic slot without inserts', () => {
  const {
    buildPresentationSchedulePlan,
    buildPresentationAssignmentPatches,
  } = loadHelpers();
  const schedules = [
    schedule('dinner', '2026-08-03', 'dinner'),
    schedule('s1', '2026-08-17'),
    schedule('s2', '2026-08-31'),
    schedule('s3', '2026-09-14'),
  ];
  const rows = [
    presentation('pA', 'dinner', 'A', '2026-08-03'),
    { ...presentation('pB', null, 'B', null), schedule_id: null, presented_at: null },
    presentation('pD', 's1', 'D', '2026-08-17'),
  ];
  const plan = buildPresentationSchedulePlan(
    schedules,
    rows,
    members,
    { fromDate: '2026-08-01' }
  );
  const patches = buildPresentationAssignmentPatches(
    schedules,
    rows,
    plan,
    { fromDate: '2026-08-01' }
  );

  assert.deepEqual(plain(patches), [
    {
      id: 'pA',
      payload: { schedule_id: 's1', presented_at: '2026-08-17' },
    },
    {
      id: 'pB',
      payload: { schedule_id: 's1', presented_at: '2026-08-17' },
    },
    {
      id: 'pD',
      payload: { schedule_id: 's2', presented_at: '2026-08-31' },
    },
  ]);

  const patchedRows = rows.map(row => {
    const patch = patches.find(item => item.id === row.id);
    return patch ? { ...row, ...patch.payload } : row;
  });
  const nextPlan = buildPresentationSchedulePlan(
    schedules,
    patchedRows,
    members,
    { fromDate: '2026-08-01' }
  );
  assert.deepEqual(
    plain(buildPresentationAssignmentPatches(
      schedules,
      patchedRows,
      nextPlan,
      { fromDate: '2026-08-01' }
    )),
    []
  );
});

test('planned content on a past dinner remains eligible for the next study', () => {
  const {
    buildPresentationSchedulePlan,
    buildPresentationAssignmentPatches,
  } = loadHelpers();
  const schedules = [
    schedule('past-dinner', '2026-07-13', 'dinner'),
    schedule('next', '2026-07-27'),
  ];
  const rows = [presentation('pA', 'past-dinner', 'A', '2026-07-13')];
  const plan = buildPresentationSchedulePlan(
    schedules,
    rows,
    members,
    { fromDate: '2026-07-23' }
  );

  assert.deepEqual(
    plain(buildPresentationAssignmentPatches(
      schedules,
      rows,
      plan,
      { fromDate: '2026-07-23' }
    )),
    [{
      id: 'pA',
      payload: { schedule_id: 'next', presented_at: '2026-07-27' },
    }]
  );
});

test('multiple future cycles preserve one planned row per matching member occurrence', () => {
  const {
    buildPresentationSchedulePlan,
    buildPresentationAssignmentPatches,
  } = loadHelpers();
  const schedules = [
    schedule('s1', '2026-08-03'),
    schedule('s2', '2026-08-17'),
    schedule('s3', '2026-08-31'),
    schedule('s4', '2026-09-14'),
  ];
  const rows = [
    presentation('a-cycle-1', 's1', 'A', '2026-08-03'),
    presentation('a-cycle-2', 's4', 'A', '2026-09-14'),
  ];
  const plan = buildPresentationSchedulePlan(
    schedules,
    rows,
    members,
    { fromDate: '2026-08-01' }
  );

  assert.deepEqual(
    plain(buildPresentationAssignmentPatches(
      schedules,
      rows,
      plan,
      { fromDate: '2026-08-01' }
    )),
    []
  );
});

test('only past drafts linked to real presentation schedules are completed', () => {
  const { buildPastPresentationCompletionPatches } = loadHelpers();
  const schedules = [
    schedule('past-talk', '2026-07-01', 'industry'),
    schedule('future-talk', '2026-08-01', 'stock'),
    schedule('past-dinner', '2026-07-01', 'dinner'),
  ];
  const rows = [
    presentation('complete-me', 'past-talk', 'A', '2026-07-01'),
    presentation('keep-future', 'future-talk', 'B', '2026-08-01'),
    presentation('keep-dinner', 'past-dinner', 'C', '2026-07-01'),
    presentation('keep-orphan', null, 'D', null),
    presentation('already-done', 'past-talk', 'E', '2026-07-01', 'done'),
  ];

  assert.deepEqual(
    plain(buildPastPresentationCompletionPatches(
      schedules,
      rows,
      { today: '2026-07-25', orderedMembers: members }
    )),
    [{ id: 'complete-me', payload: { status: 'done' } }]
  );
});

test('past schedule assignments survive current order and group size changes', () => {
  const { classifyPastScheduledPresentationRows } = loadHelpers();
  const schedules = [schedule('past-talk', '2026-07-01', 'industry')];
  const rows = [
    ...['A', 'B', 'C', 'D'].map(memberId => ({
      ...presentation(`p${memberId}`, 'past-talk', memberId, '2026-07-01'),
      category: 'industry',
    })),
  ];

  assert.deepEqual(
    plain(classifyPastScheduledPresentationRows(
      schedules,
      rows,
      { today: '2026-07-25', orderedMembers: members }
    )),
    {
      completionPatches: ['A', 'B', 'C', 'D'].map(memberId => ({
        id: `p${memberId}`,
        payload: { status: 'done' },
      })),
      carryoverPatches: [],
    }
  );
});

test('past sync only completes stored assignments and never registers carryovers', async () => {
  const registered = [];
  const { syncPastScheduledPresentationsDone } = loadHelpers({
    sb: {
      from(table) {
        assert.equal(table, 'app_config');
        return {
          async upsert(rows) {
            registered.push(...plain(rows));
            return { error: null };
          },
        };
      },
    },
  });
  const schedules = [schedule('past-talk', '2026-07-01', 'industry')];
  const rows = ['A', 'B', 'C', 'D'].map(memberId => ({
    ...presentation(`p${memberId}`, 'past-talk', memberId, '2026-07-01'),
    category: 'industry',
  }));
  const updates = [];
  const client = {
    from(table) {
      assert.equal(table, 'presentations');
      return {
        update(payload) {
          assert.notEqual(payload.presented_at, null);
          return {
            async in(column, ids) {
              assert.equal(column, 'id');
              updates.push({ payload: plain(payload), ids: plain(ids) });
              return { error: null };
            },
          };
        },
      };
    },
  };

  const result = await syncPastScheduledPresentationsDone(
    client,
    schedules,
    rows,
    { today: '2026-07-25', orderedMembers: members }
  );

  assert.deepEqual(registered, []);
  assert.deepEqual(updates, [
    { payload: { status: 'done' }, ids: ['pA', 'pB', 'pC', 'pD'] },
  ]);
  assert.deepEqual(plain(result.carryoverPatches), []);
});

test('the new draft epoch separates legacy orphan topics from the current cycle', () => {
  const {
    findCurrentPresentationDraft,
    isCurrentUnassignedPresentationDraft,
  } = loadHelpers();
  const epoch = '2026-07-25T00:00:00.000Z';
  const legacy = {
    ...presentation('legacy', null, 'A', null),
    schedule_id: null,
    presented_at: null,
    created_at: '2026-07-01T00:00:00.000Z',
  };
  const current = {
    ...presentation('current', null, 'A', null),
    schedule_id: null,
    presented_at: null,
    created_at: '2026-07-26T00:00:00.000Z',
  };
  const assigned = {
    ...presentation('assigned', 'future', 'A', '2026-08-03'),
    created_at: '2026-07-01T00:00:00.000Z',
  };

  assert.equal(isCurrentUnassignedPresentationDraft(legacy, epoch), false);
  assert.equal(isCurrentUnassignedPresentationDraft(current, epoch), true);
  assert.equal(
    findCurrentPresentationDraft(
      [legacy, current, assigned],
      'A',
      { draftEpoch: epoch }
    ).id,
    'current'
  );
  assert.equal(
    findCurrentPresentationDraft(
      [legacy, current, assigned],
      'A',
      { scheduleId: 'future', draftEpoch: epoch }
    ).id,
    'assigned'
  );
});

test('an unassigned new draft keeps a required storage date and moves to the next schedule', () => {
  const {
    buildPresentationDraftStoragePayload,
    isCurrentUnassignedPresentationDraft,
    buildPresentationAssignmentPatches,
  } = loadHelpers();
  const payload = buildPresentationDraftStoragePayload(
    {
      member_id: 'A',
      status: 'planned',
      topic: 'new topic',
      category: 'stock',
      schedule_id: null,
      presented_at: null,
    },
    { today: '2026-07-26' }
  );
  const draft = {
    id: 'new-draft',
    ...payload,
    created_at: '2026-07-26T01:00:00.000Z',
  };
  const epoch = '2026-07-25T00:00:00.000Z';
  const targetSchedule = schedule('next-talk', '2026-08-03');
  const plan = {
    fromDate: '2026-07-26',
    items: [{
      schedule: targetSchedule,
      memberIds: ['A'],
    }],
  };

  assert.equal(payload.presented_at, '2026-07-26');
  assert.equal(
    isCurrentUnassignedPresentationDraft(draft, epoch),
    true
  );
  assert.deepEqual(
    plain(buildPresentationAssignmentPatches(
      [targetSchedule],
      [draft],
      plan,
      { fromDate: '2026-07-26', draftEpoch: epoch }
    )),
    [{
      id: 'new-draft',
      payload: {
        schedule_id: 'next-talk',
        presented_at: '2026-08-03',
      },
    }]
  );
  assert.equal(
    buildPresentationDraftStoragePayload(
      { topic: 'edited topic' },
      { existingDate: '2026-07-20', today: '2026-07-26' }
    ).presented_at,
    '2026-07-20'
  );
});

test('initial migration recovers only the latest post-cycle draft for each next-roster member', () => {
  const { selectInitialPresentationDraftRecoveryIds } = loadHelpers();
  const schedules = [
    schedule('cycle-end', '2026-06-15', 'stock', '20:00:00'),
    schedule('next-talk', '2026-07-27', 'industry', '20:00:00'),
  ];
  const plan = {
    nextMemberIds: ['A', 'B', 'C'],
    items: [{
      schedule: schedules[1],
      memberIds: ['A', 'B', 'C'],
    }],
  };
  const cycleState = {
    cycleKey: 'rotation:2026-06-15',
    cycleMarker: '2026-06-15',
    startedAt: '2026-07-25T02:37:00.000Z',
  };
  const rows = [
    // 6/15 20:00 KST(11:00Z) 이전 값과 경계 시각 값은 이전 사이클이다.
    orphanDraft('A-before', 'A', '2026-06-15T10:59:59.999Z'),
    orphanDraft('A-boundary', 'A', '2026-06-15T11:00:00.000Z'),
    orphanDraft('A-current-old', 'A', '2026-06-20T01:00:00.000Z'),
    orphanDraft('A-current-latest', 'A', '2026-07-20T01:00:00.000Z'),
    // activityAt은 created_at과 updated_at 중 최신 시각이다.
    orphanDraft('B-edited', 'B', '2026-06-01T01:00:00.000Z', {
      updated_at: '2026-07-10T01:00:00.000Z',
      // 예전 입력 흐름이 남긴 날짜는 schedule_id가 없으면 복구를 막지 않는다.
      presented_at: '2026-06-15',
    }),
    // 현재 roster 밖의 행은 같은 기간에 입력했어도 복구하지 않는다.
    orphanDraft('D-outside-roster', 'D', '2026-07-12T01:00:00.000Z'),
    orphanDraft('C-boundary', 'C', '2026-06-15T11:00:00.000Z'),
    // 빈 종목은 복구 후보가 아니다.
    orphanDraft('C-empty', 'C', '2026-07-15T01:00:00.000Z', { topic: '  ' }),
  ];

  assert.deepEqual(
    [...selectInitialPresentationDraftRecoveryIds(
      schedules,
      rows,
      plan,
      cycleState,
      { draftEpoch: cycleState.startedAt }
    )].sort(),
    ['A-current-latest', 'B-edited']
  );
});

test('initial migration never replaces a current or already assigned roster draft', () => {
  const { selectInitialPresentationDraftRecoveryIds } = loadHelpers();
  const schedules = [
    schedule('cycle-end', '2026-06-15', 'stock', '20:00:00'),
    schedule('next-talk', '2026-07-27', 'industry', '20:00:00'),
  ];
  const plan = {
    nextMemberIds: ['A', 'B', 'C'],
    items: [{
      schedule: schedules[1],
      memberIds: ['A', 'B', 'C'],
    }],
  };
  const cycleState = {
    cycleKey: 'rotation:2026-06-15',
    cycleMarker: '2026-06-15',
    startedAt: '2026-07-25T02:37:00.000Z',
  };
  const rows = [
    orphanDraft('A-recover', 'A', '2026-07-01T01:00:00.000Z'),
    orphanDraft('B-legacy', 'B', '2026-07-02T01:00:00.000Z'),
    orphanDraft('B-current', 'B', '2026-07-25T03:00:00.000Z'),
    orphanDraft('C-legacy', 'C', '2026-07-03T01:00:00.000Z'),
    {
      ...orphanDraft('C-assigned', 'C', '2026-07-24T01:00:00.000Z'),
      schedule_id: 'next-talk',
      presented_at: '2026-07-27',
    },
  ];

  assert.deepEqual(
    plain(selectInitialPresentationDraftRecoveryIds(
      schedules,
      rows,
      plan,
      cycleState,
      { draftEpoch: cycleState.startedAt }
    )),
    ['A-recover']
  );
});

test('legacy draft recovery is disabled outside the one initial migration cycle', () => {
  const { selectInitialPresentationDraftRecoveryIds } = loadHelpers();
  const schedules = [
    schedule('cycle-end', '2026-06-15', 'stock', '20:00:00'),
    schedule('next-talk', '2026-07-27', 'industry', '20:00:00'),
  ];
  const plan = {
    nextMemberIds: ['A', 'B', 'C'],
    items: [{
      schedule: schedules[1],
      memberIds: ['A', 'B', 'C'],
    }],
  };
  const draft = orphanDraft(
    'A-legacy',
    'A',
    '2026-07-01T01:00:00.000Z'
  );

  assert.deepEqual(
    plain(selectInitialPresentationDraftRecoveryIds(
      schedules,
      [draft],
      plan,
      {
        cycleKey: 'rotation:2026-07-27',
        cycleMarker: '2026-07-27',
        startedAt: '2026-07-28T00:00:00.000Z',
      },
      { draftEpoch: '2026-07-28T00:00:00.000Z' }
    )),
    []
  );
  assert.deepEqual(
    plain(selectInitialPresentationDraftRecoveryIds(
      schedules,
      [draft],
      plan,
      {
        cycleKey: 'rotation:initial',
        cycleMarker: 'initial',
        startedAt: '2026-07-25T02:37:00.000Z',
      },
      { draftEpoch: '2026-07-25T02:37:00.000Z' }
    )),
    []
  );
});

test('initial recovery preserves required presentation dates while registering carryover before completion', async () => {
  const { recoverInitialPresentationDrafts } = loadHelpers();
  const schedules = [
    schedule('cycle-end', '2026-06-15', 'stock', '20:00:00'),
    schedule('next-talk', '2026-07-27', 'industry', '20:00:00'),
  ];
  const plan = {
    nextMemberIds: ['A', 'B', 'C'],
    items: [{
      schedule: schedules[1],
      memberIds: ['A', 'B', 'C'],
    }],
  };
  const cycleState = {
    cycleKey: 'rotation:2026-06-15',
    cycleMarker: '2026-06-15',
  };
  const rows = [
    orphanDraft('A-recover', 'A', '2026-07-01T01:00:00.000Z', {
      presented_at: '2026-06-15',
    }),
    orphanDraft('D-old', 'D', '2026-07-02T01:00:00.000Z', {
      presented_at: '2026-06-15',
    }),
  ];
  const events = [];
  const client = {
    from() {
      throw new Error('recovery must not clear required presentation dates');
    },
  };

  const result = await recoverInitialPresentationDrafts(
    client,
    schedules,
    rows,
    members,
    {
      plan,
      cycleState,
      draftEpoch: '2026-07-25T02:37:00.000Z',
      recoveryState: null,
      now: '2026-07-25T04:00:00.000Z',
      async registerCarryoverIds(ids) {
        events.push({ type: 'carryover', ids: [...ids] });
      },
      async writeRecoveryState(value) {
        events.push({ type: 'complete', value: plain(value) });
      },
    }
  );

  assert.deepEqual(plain(result), {
    recoveredIds: ['A-recover'],
    skipped: null,
  });
  assert.deepEqual(events.map(event => event.type), [
    'carryover',
    'complete',
  ]);
  assert.deepEqual(events[0].ids, ['A-recover']);
  assert.deepEqual(events[1].value, {
    cycle_key: 'rotation:2026-06-15',
    cycle_marker: '2026-06-15',
    roster_member_ids: ['A', 'B', 'C'],
    recovered_ids: ['A-recover'],
    completed_at: '2026-07-25T04:00:00.000Z',
  });
  assert.equal(rows[0].presented_at, '2026-06-15');
  assert.equal(rows[1].presented_at, '2026-06-15');
});

test('carryover registration failure leaves legacy drafts and recovery state untouched', async () => {
  const { recoverInitialPresentationDrafts } = loadHelpers();
  const schedules = [
    schedule('cycle-end', '2026-06-15', 'stock', '20:00:00'),
    schedule('next-talk', '2026-07-27', 'industry', '20:00:00'),
  ];
  const plan = {
    nextMemberIds: ['A', 'B', 'C'],
    items: [{
      schedule: schedules[1],
      memberIds: ['A', 'B', 'C'],
    }],
  };
  const cycleState = {
    cycleKey: 'rotation:2026-06-15',
    cycleMarker: '2026-06-15',
  };
  const draft = orphanDraft(
    'A-recover',
    'A',
    '2026-07-01T01:00:00.000Z',
    { presented_at: '2026-06-15' }
  );
  let dataWriteCalls = 0;
  let completionCalls = 0;
  const client = {
    from() {
      dataWriteCalls += 1;
      throw new Error('must not write presentation rows');
    },
  };

  await assert.rejects(
    () => recoverInitialPresentationDrafts(
      client,
      schedules,
      [draft],
      members,
      {
        plan,
        cycleState,
        draftEpoch: '2026-07-25T02:37:00.000Z',
        recoveryState: null,
        async registerCarryoverIds() {
          throw new Error('carryover unavailable');
        },
        async writeRecoveryState() {
          completionCalls += 1;
        },
      }
    ),
    /carryover unavailable/
  );
  assert.equal(dataWriteCalls, 0);
  assert.equal(completionCalls, 0);
  assert.equal(draft.presented_at, '2026-06-15');
});

test('completed initial recovery is idempotent and performs no further writes', async () => {
  const { recoverInitialPresentationDrafts } = loadHelpers();
  const schedules = [
    schedule('cycle-end', '2026-06-15', 'stock', '20:00:00'),
    schedule('next-talk', '2026-07-27', 'industry', '20:00:00'),
  ];
  const draft = orphanDraft(
    'A-recover',
    'A',
    '2026-07-01T01:00:00.000Z',
    { presented_at: '2026-06-15' }
  );
  let writes = 0;
  const result = await recoverInitialPresentationDrafts(
    {
      from() {
        writes += 1;
        throw new Error('must not write');
      },
    },
    schedules,
    [draft],
    members,
    {
      recoveryState: {
        cycle_key: 'rotation:2026-06-15',
        completed_at: '2026-07-25T04:00:00.000Z',
      },
      async registerCarryoverIds() {
        writes += 1;
      },
      async writeRecoveryState() {
        writes += 1;
      },
    }
  );

  assert.deepEqual(plain(result), {
    recoveredIds: [],
    skipped: 'completed',
  });
  assert.equal(writes, 0);
  assert.equal(draft.presented_at, '2026-06-15');
});

test('a recovered draft with a required stale date moves to the next automatic schedule', () => {
  const {
    buildPresentationSchedulePlan,
    buildPresentationAssignmentPatches,
  } = loadHelpers();
  const schedules = [
    schedule('cycle-end', '2026-06-15'),
    schedule('next-talk', '2026-07-27', 'industry'),
  ];
  const rows = [
    presentation('A-recovered', null, 'A', '2026-06-15'),
    presentation('G-done', 'cycle-end', 'G', '2026-06-15', 'done'),
  ];
  const plan = buildPresentationSchedulePlan(
    schedules,
    rows,
    members,
    { fromDate: '2026-07-25' }
  );

  assert.deepEqual(
    plain(buildPresentationAssignmentPatches(
      schedules,
      rows,
      plan,
      {
        fromDate: '2026-07-25',
        draftEpoch: '2026-07-25T02:37:00.000Z',
        draftCarryoverIds: ['A-recovered'],
      }
    )),
    [{
      id: 'A-recovered',
      payload: {
        schedule_id: 'next-talk',
        presented_at: '2026-07-27',
      },
    }]
  );
});

test('an unavailable cycle fails closed for unassigned drafts', () => {
  const { isCurrentUnassignedPresentationDraft } = loadHelpers();
  const draft = {
    id: 'draft',
    status: 'planned',
    schedule_id: null,
    presented_at: null,
    created_at: '2026-07-26T00:00:00.000Z',
  };

  assert.equal(isCurrentUnassignedPresentationDraft(draft, null, []), false);
  assert.equal(
    isCurrentUnassignedPresentationDraft(draft, null, ['draft']),
    true
  );
});

test('draft cycle state keeps one epoch per cycle and resets for the next cycle', () => {
  const { resolvePresentationDraftCycleState } = loadHelpers();
  const initial = plain(resolvePresentationDraftCycleState(
    null,
    'rotation:initial',
    {
      cycleMarker: 'initial',
      initialEpoch: '2026-07-25T00:00:00Z',
    }
  ));
  assert.deepEqual(initial, {
    cycleKey: 'rotation:initial',
    cycleMarker: 'initial',
    startedAt: '2026-07-25T00:00:00.000Z',
    changed: true,
  });

  assert.deepEqual(
    plain(resolvePresentationDraftCycleState(
      {
        cycle_key: initial.cycleKey,
        cycle_marker: initial.cycleMarker,
        started_at: initial.startedAt,
      },
      initial.cycleKey,
      {
        cycleMarker: initial.cycleMarker,
        now: '2026-08-01T00:00:00Z',
      }
    )),
    {
      cycleKey: initial.cycleKey,
      cycleMarker: initial.cycleMarker,
      startedAt: initial.startedAt,
      changed: false,
    }
  );

  assert.deepEqual(
    plain(resolvePresentationDraftCycleState(
      {
        cycle_key: initial.cycleKey,
        cycle_marker: initial.cycleMarker,
        started_at: initial.startedAt,
      },
      'rotation:2026-08-03',
      {
        cycleMarker: '2026-08-03',
        now: '2026-08-04T09:00:00Z',
      }
    )),
    {
      cycleKey: 'rotation:2026-08-03',
      cycleMarker: '2026-08-03',
      startedAt: '2026-08-04T09:00:00.000Z',
      changed: true,
    }
  );

  assert.deepEqual(
    plain(resolvePresentationDraftCycleState(
      {
        cycle_key: 'rotation:2026-08-03',
        cycle_marker: '2026-08-03',
        started_at: '2026-08-04T09:00:00.000Z',
      },
      'rotation:initial',
      {
        cycleMarker: 'initial',
        now: '2026-08-05T00:00:00Z',
      }
    )),
    {
      cycleKey: 'rotation:2026-08-03',
      cycleMarker: '2026-08-03',
      startedAt: '2026-08-04T09:00:00.000Z',
      changed: false,
      ignoredStale: true,
    }
  );
});

test('cycle persistence cannot overwrite a newer marker from another tab', async () => {
  let stored = {
    cycle_key: 'rotation:2026-08-31',
    cycle_marker: '2026-08-31',
    started_at: '2026-09-01T00:00:00.000Z',
  };
  const writes = [];
  const sb = {
    from(table) {
      assert.equal(table, 'app_config');
      return {
        async upsert(row, options) {
          assert.equal(options.ignoreDuplicates, true);
          if (!stored) stored = row.value;
          return { error: null };
        },
        update({ value }) {
          return {
            eq(column, key) {
              assert.equal(column, 'key');
              assert.equal(key, 'presentation_draft_cycle_v1');
              return {
                async or(filter) {
                  writes.push({ value, filter });
                  if (
                    stored.cycle_marker === 'initial' ||
                    stored.cycle_marker < value.cycle_marker
                  ) {
                    stored = value;
                  }
                  return { error: null };
                },
              };
            },
          };
        },
        select() {
          return {
            eq() {
              return {
                async maybeSingle() {
                  return { data: { value: stored }, error: null };
                },
              };
            },
          };
        },
      };
    },
  };
  const { persistPresentationDraftCycleMonotonic } = loadHelpers({
    sb,
    async getConfigStrict(key) {
      assert.equal(key, 'presentation_draft_cycle_v1');
      return stored;
    },
  });

  const staleResult = await persistPresentationDraftCycleMonotonic({
    cycleKey: 'rotation:2026-08-17',
    cycleMarker: '2026-08-17',
    startedAt: '2026-08-18T00:00:00.000Z',
  });
  assert.equal(staleResult.cycleMarker, '2026-08-31');
  assert.equal(stored.cycle_marker, '2026-08-31');

  const currentResult = await persistPresentationDraftCycleMonotonic({
    cycleKey: 'rotation:2026-09-14',
    cycleMarker: '2026-09-14',
    startedAt: '2026-09-15T00:00:00.000Z',
  });
  assert.equal(currentResult.cycleMarker, '2026-09-14');
  assert.equal(stored.cycle_marker, '2026-09-14');
  assert.match(writes[0].filter, /cycle_marker\.lt\.2026-08-17/);
});

test('cycle keys ignore future planned rows until those presentations are done', () => {
  const { getPresentationTurnState } = loadHelpers();
  const ordered = members.slice(0, 3);
  const rows = [
    ...['A', 'B', 'C'].map(memberId => ({
      ...presentation(`p${memberId}-done`, 'past', memberId, '2026-07-01', 'done'),
      category: 'industry',
    })),
    ...['A', 'B', 'C'].map(memberId => ({
      ...presentation(`p${memberId}-planned`, 'future', memberId, '2026-08-01'),
      category: 'stock',
    })),
  ];

  assert.equal(
    getPresentationTurnState(rows, ordered).cycleKey,
    'stock:1:2026-07-01:pC-done'
  );
  assert.equal(
    getPresentationTurnState(
      rows,
      ordered,
      { includePlanned: true }
    ).cycleKey,
    'industry:2:2026-08-01:pC-planned'
  );
});

test('draft cycle advances from the 3-3-1 study schedule even with missing topics', () => {
  const {
    buildPresentationSchedulePlan,
    getPresentationDraftCycleState,
  } = loadHelpers();
  const schedules = [
    schedule('s1', '2026-07-01', 'industry'),
    schedule('s2', '2026-07-15', 'industry'),
    schedule('s3', '2026-07-29', 'industry'),
    schedule('s4', '2026-08-12', 'stock'),
  ];
  const rows = [
    ...['A', 'B', 'C'].map(memberId => ({
      ...presentation(`p${memberId}`, 's1', memberId, '2026-07-01', 'done'),
      category: 'industry',
    })),
    ...['D', 'E'].map(memberId => ({
      ...presentation(`p${memberId}`, 's2', memberId, '2026-07-15', 'done'),
      category: 'industry',
    })),
  ];
  const plan = buildPresentationSchedulePlan(
    schedules,
    rows,
    members,
    { fromDate: '2026-08-01' }
  );
  const draftCycle = getPresentationDraftCycleState(
    schedules,
    rows,
    members,
    { fromDate: '2026-08-01' }
  );

  assert.deepEqual(plain(plan.nextMemberIds), ['A', 'B', 'C']);
  assert.deepEqual(plain(draftCycle), {
    cursor: 0,
    cycleMarker: '2026-07-29',
    cycleKey: 'rotation:2026-07-29',
  });
});

test('members whose turn passed can prepare a carryover draft for the next cycle', () => {
  const { shouldCarryPresentationDraftToNextCycle } = loadHelpers();
  const onePastStudy = [schedule('s1', '2026-07-01', 'industry')];

  assert.equal(
    shouldCarryPresentationDraftToNextCycle(
      'A',
      onePastStudy,
      [],
      members,
      { fromDate: '2026-07-02' }
    ),
    true
  );
  assert.equal(
    shouldCarryPresentationDraftToNextCycle(
      'D',
      onePastStudy,
      [],
      members,
      { fromDate: '2026-07-02' }
    ),
    false
  );
  assert.equal(
    shouldCarryPresentationDraftToNextCycle(
      'A',
      [
        ...onePastStudy,
        schedule('s2', '2026-07-15', 'industry'),
        schedule('s3', '2026-07-29', 'industry'),
      ],
      [],
      members,
      { fromDate: '2026-08-01' }
    ),
    false
  );
});

test('legacy orphan topics are not assigned into a new cycle', () => {
  const { buildPresentationAssignmentPatches } = loadHelpers();
  const targetSchedule = schedule('next', '2026-08-03');
  const plan = {
    fromDate: '2026-07-25',
    items: [{ schedule: targetSchedule, memberIds: ['A'] }],
  };
  const legacy = {
    ...presentation('legacy', null, 'A', null),
    schedule_id: null,
    presented_at: null,
    created_at: '2026-07-01T00:00:00.000Z',
  };
  const current = {
    ...presentation('current', null, 'A', null),
    schedule_id: null,
    presented_at: null,
    created_at: '2026-07-26T00:00:00.000Z',
  };
  const opts = {
    fromDate: '2026-07-25',
    draftEpoch: '2026-07-25T00:00:00.000Z',
  };

  assert.deepEqual(
    plain(buildPresentationAssignmentPatches(
      [targetSchedule],
      [legacy],
      plan,
      opts
    )),
    []
  );
  assert.deepEqual(
    plain(buildPresentationAssignmentPatches(
      [targetSchedule],
      [legacy, current],
      plan,
      opts
    )),
    [{
      id: 'current',
      payload: { schedule_id: 'next', presented_at: '2026-08-03' },
    }]
  );
});

test('a prior-cycle orphan is not reused after the cycle epoch advances', () => {
  const {
    buildPresentationAssignmentPatches,
    findCurrentPresentationDraft,
  } = loadHelpers();
  const targetSchedule = schedule('cycle-b-talk', '2026-09-14');
  const plan = {
    fromDate: '2026-09-01',
    items: [{ schedule: targetSchedule, memberIds: ['A'] }],
  };
  const cycleA = {
    ...presentation('cycle-a', null, 'A', null),
    schedule_id: null,
    presented_at: null,
    created_at: '2026-08-01T00:00:00.000Z',
  };
  const cycleB = {
    ...presentation('cycle-b', null, 'A', null),
    schedule_id: null,
    presented_at: null,
    created_at: '2026-09-02T00:00:00.000Z',
  };
  const opts = {
    fromDate: '2026-09-01',
    draftEpoch: '2026-09-01T00:00:00.000Z',
    draftCarryoverIds: [],
  };

  assert.equal(
    findCurrentPresentationDraft(
      [cycleA],
      'A',
      {
        draftEpoch: opts.draftEpoch,
        carryoverIds: opts.draftCarryoverIds,
      }
    ),
    null
  );
  assert.equal(
    findCurrentPresentationDraft(
      [cycleA, cycleB],
      'A',
      {
        draftEpoch: opts.draftEpoch,
        carryoverIds: opts.draftCarryoverIds,
      }
    ).id,
    'cycle-b'
  );
  assert.deepEqual(
    plain(buildPresentationAssignmentPatches(
      [targetSchedule],
      [cycleA, cycleB],
      plan,
      opts
    )),
    [{
      id: 'cycle-b',
      payload: {
        schedule_id: 'cycle-b-talk',
        presented_at: '2026-09-14',
      },
    }]
  );
});

test('a detached legacy draft is eligible only when registered as carryover', () => {
  const {
    buildPresentationAssignmentPatches,
    isCurrentUnassignedPresentationDraft,
  } = loadHelpers();
  const targetSchedule = schedule('next-talk', '2026-09-14');
  const detached = {
    ...presentation('deleted-A', null, 'A', null),
    schedule_id: null,
    presented_at: null,
    created_at: '2026-07-01T00:00:00.000Z',
  };
  const plan = {
    fromDate: '2026-09-01',
    items: [{ schedule: targetSchedule, memberIds: ['A'] }],
  };
  const epoch = '2026-09-01T00:00:00.000Z';

  assert.equal(
    isCurrentUnassignedPresentationDraft(detached, epoch, []),
    false
  );
  assert.deepEqual(
    plain(buildPresentationAssignmentPatches(
      [targetSchedule],
      [detached],
      plan,
      {
        fromDate: '2026-09-01',
        draftEpoch: epoch,
        draftCarryoverIds: [],
      }
    )),
    []
  );

  assert.equal(
    isCurrentUnassignedPresentationDraft(detached, epoch, ['deleted-A']),
    true
  );
  assert.deepEqual(
    plain(buildPresentationAssignmentPatches(
      [targetSchedule],
      [detached],
      plan,
      {
        fromDate: '2026-09-01',
        draftEpoch: epoch,
        draftCarryoverIds: ['deleted-A'],
      }
    )),
    [{
      id: 'deleted-A',
      payload: {
        schedule_id: 'next-talk',
        presented_at: '2026-09-14',
      },
    }]
  );
});

test('a dinner carry anchor waits when no target exists and moves when one appears', () => {
  const { buildPresentationAssignmentPatches } = loadHelpers();
  const dinner = schedule('dinner-old', '2026-08-17', 'dinner');
  const futureTalk = schedule('future-talk', '2026-08-31', 'stock');
  const anchored = {
    ...presentation('pD', 'dinner-old', 'D', '2026-08-17'),
    created_at: '2026-07-01T00:00:00.000Z',
  };
  const waitingPlan = {
    fromDate: '2026-08-01',
    items: [{ schedule: futureTalk, memberIds: ['A'] }],
  };
  assert.deepEqual(
    plain(buildPresentationAssignmentPatches(
      [dinner, futureTalk],
      [anchored],
      waitingPlan,
      {
        fromDate: '2026-08-01',
        draftEpoch: '2026-07-25T00:00:00.000Z',
      }
    )),
    []
  );

  const movingPlan = {
    fromDate: '2026-08-01',
    items: [{ schedule: futureTalk, memberIds: ['D'] }],
  };
  assert.deepEqual(
    plain(buildPresentationAssignmentPatches(
      [dinner, futureTalk],
      [anchored],
      movingPlan,
      {
        fromDate: '2026-08-01',
        draftEpoch: '2026-07-25T00:00:00.000Z',
      }
    )),
    [{
      id: 'pD',
      payload: {
        schedule_id: 'future-talk',
        presented_at: '2026-08-31',
      },
    }]
  );
});

test('a just-detached earlier cycle stays ahead of an already scheduled later cycle', () => {
  const {
    buildPresentationSchedulePlan,
    buildPresentationAssignmentPatches,
  } = loadHelpers();
  const schedules = [
    schedule('s3', '2026-08-31'),
    schedule('s5', '2026-09-14', 'dinner'),
    schedule('s6', '2026-09-28'),
  ];
  const rows = [
    {
      ...presentation('d-first', null, 'A', null),
      schedule_id: null,
      presented_at: null,
      created_at: '2026-07-01T00:00:00',
    },
    {
      ...presentation('d-second', 's5', 'A', '2026-09-14'),
      created_at: '2026-07-15T00:00:00',
    },
  ];
  const repeatedMemberPlan = {
    fromDate: '2026-08-01',
    items: [
      { schedule: schedules[0], memberIds: ['A'] },
      { schedule: schedules[2], memberIds: ['A'] },
    ],
  };
  const patches = buildPresentationAssignmentPatches(
    schedules,
    rows,
    repeatedMemberPlan,
    { fromDate: '2026-08-01' }
  );

  assert.deepEqual(plain(patches), [
    {
      id: 'd-first',
      payload: { schedule_id: 's3', presented_at: '2026-08-31' },
    },
    {
      id: 'd-second',
      payload: { schedule_id: 's6', presented_at: '2026-09-28' },
    },
  ]);
});

test('a dinner change shifts later rows and safely unassigns overflow content', () => {
  const {
    buildPresentationSchedulePlan,
    buildPresentationAssignmentPatches,
  } = loadHelpers();
  const schedules = [
    schedule('s1', '2026-08-03'),
    schedule('s2', '2026-08-17', 'dinner'),
    schedule('s3', '2026-08-31'),
    schedule('s4', '2026-09-14'),
  ];
  const rows = [
    ...['A', 'B', 'C'].map(memberId =>
      presentation(`${memberId}1`, 's1', memberId, '2026-08-03')
    ),
    ...['D', 'E', 'F'].map(memberId =>
      presentation(`${memberId}1`, 's2', memberId, '2026-08-17')
    ),
    presentation('G1', 's3', 'G', '2026-08-31'),
    ...['A', 'B', 'C'].map(memberId =>
      presentation(`${memberId}2`, 's4', memberId, '2026-09-14')
    ),
  ];
  const plan = buildPresentationSchedulePlan(
    schedules,
    rows,
    members,
    { fromDate: '2026-08-01' }
  );
  const patches = buildPresentationAssignmentPatches(
    schedules,
    rows,
    plan,
    { fromDate: '2026-08-01' }
  );
  const patchById = new Map(patches.map(patch => [patch.id, plain(patch.payload)]));

  for (const memberId of ['D', 'E', 'F']) {
    assert.deepEqual(patchById.get(`${memberId}1`), {
      schedule_id: 's3',
      presented_at: '2026-08-31',
    });
  }
  assert.deepEqual(patchById.get('G1'), {
    schedule_id: 's4',
    presented_at: '2026-09-14',
  });
  for (const memberId of ['A', 'B', 'C']) {
    assert.deepEqual(patchById.get(`${memberId}2`), {
      schedule_id: null,
    });
  }
});

test('an empty or unavailable future plan never detaches existing assignments', () => {
  const {
    buildPresentationSchedulePlan,
    buildPresentationAssignmentPatches,
  } = loadHelpers();
  const rows = [presentation('pA', 'missing-schedule', 'A', '2026-08-03')];
  const plan = buildPresentationSchedulePlan(
    [],
    rows,
    members,
    { fromDate: '2026-08-01' }
  );

  assert.deepEqual(
    plain(buildPresentationAssignmentPatches(
      [],
      rows,
      plan,
      { fromDate: '2026-08-01' }
    )),
    []
  );
});

test('carryover registration failure prevents overflow rows from being detached', async () => {
  let updateCalls = 0;
  const { syncPlannedPresentationsToSchedulePlan } = loadHelpers({
    sb: {
      from(table) {
        assert.equal(table, 'app_config');
        return {
          async upsert() {
            return { error: new Error('config unavailable') };
          },
        };
      },
    },
  });
  const schedules = [
    schedule('s1', '2026-08-03'),
    schedule('s2', '2026-08-17'),
  ];
  const rows = [
    presentation('A1', 's1', 'A', '2026-08-03'),
    presentation('A2', 's2', 'A', '2026-08-17'),
  ];
  const client = {
    from() {
      return {
        update() {
          updateCalls += 1;
          return {
            async eq() {
              return { error: null };
            },
          };
        },
      };
    },
  };

  await assert.rejects(
    syncPlannedPresentationsToSchedulePlan(
      client,
      schedules,
      rows,
      members,
      { fromDate: '2026-08-01' }
    ),
    /config unavailable/
  );
  assert.equal(updateCalls, 0);
});

test('assignment sync rolls back earlier updates when a later update fails', async () => {
  const { syncPlannedPresentationsToSchedulePlan } = loadHelpers();
  const schedules = [
    schedule('s1', '2026-08-03'),
    schedule('s2', '2026-08-17'),
  ];
  const rows = [
    presentation('pA', 's2', 'A', '2026-08-17'),
    presentation('pD', 's1', 'D', '2026-08-03'),
  ];
  const calls = [];
  const client = {
    from(table) {
      assert.equal(table, 'presentations');
      return {
        update(payload) {
          return {
            async eq(column, id) {
              assert.equal(column, 'id');
              calls.push({ id, payload: plain(payload) });
              if (id === 'pD' && payload.schedule_id === 's2') {
                return { error: new Error('boom') };
              }
              return { error: null };
            },
          };
        },
      };
    },
  };

  await assert.rejects(
    () => syncPlannedPresentationsToSchedulePlan(
      client,
      schedules,
      rows,
      members,
      { fromDate: '2026-08-01' }
    ),
    /boom/
  );
  assert.deepEqual(calls, [
    {
      id: 'pA',
      payload: { schedule_id: 's1', presented_at: '2026-08-03' },
    },
    {
      id: 'pD',
      payload: { schedule_id: 's2', presented_at: '2026-08-17' },
    },
    {
      id: 'pA',
      payload: { schedule_id: 's2', presented_at: '2026-08-17' },
    },
  ]);
});

test('only the first presentation schedule on a date receives the daily group', () => {
  const { buildPresentationSchedulePlan } = loadHelpers();
  const schedules = [
    schedule('late', '2026-08-03', 'stock', '21:00:00'),
    schedule('early', '2026-08-03', 'industry', '20:00:00'),
    schedule('next', '2026-08-17'),
  ];
  const plan = buildPresentationSchedulePlan(
    schedules,
    [],
    members,
    { fromDate: '2026-08-01' }
  );

  assert.deepEqual(
    plain(plan.items.map(item => [item.schedule.id, item.memberIds])),
    [
      ['early', ['A', 'B', 'C']],
      ['next', ['D', 'E', 'F']],
    ]
  );
});

test('a secondary presentation schedule on the same future date hides stale planned rows', () => {
  const {
    buildPresentationSchedulePlan,
    getEffectiveScheduleRoster,
  } = loadHelpers();
  const schedules = [
    schedule('early', '2026-08-03', 'stock', '20:00:00'),
    schedule('late', '2026-08-03', 'industry', '21:00:00'),
  ];
  const rows = [presentation('pD', 'late', 'D', '2026-08-03')];
  const plan = buildPresentationSchedulePlan(
    schedules,
    rows,
    members,
    { fromDate: '2026-08-01' }
  );

  assert.deepEqual(
    plain(getEffectiveScheduleRoster(
      schedules[0],
      schedules,
      rows,
      members,
      plan
    ).map(row => row.member_id)),
    ['A', 'B', 'C']
  );
  assert.deepEqual(
    plain(getEffectiveScheduleRoster(
      schedules[1],
      schedules,
      rows,
      members,
      plan
    )),
    []
  );
});

test('all schedule surfaces consume the same automatic plan', () => {
  const shared = read('js/schedule-shared.js');
  const calendar = require('./page-source.cjs')('schedule-calendar.html');
  const order = require('./page-source.cjs')('schedule-order.html');
  const index = require('./page-source.cjs')('index.html');
  const modal = read('js/modal-pres.js');

  assert.match(shared, /PRESENTATION_GROUP_SIZE = 3/);
  assert.match(shared, /buildPresentationSchedulePlan/);
  assert.match(shared, /buildPresentationAssignmentPatches/);
  assert.doesNotMatch(shared, /\.insert\(/);
  assert.match(calendar, /getEffectiveScheduleRoster/);
  assert.match(calendar, /reconcileAutomaticPresentationAssignments/);
  assert.match(order, /getAutomaticPresentationPlan/);
  assert.match(index, /turnData\?\.schedules/);
  assert.match(modal, /getConfigStrict\('pres_order'\)/);
  assert.doesNotMatch(modal, /from\('app_settings'\).*pres_order/);
  assert.match(modal, /topic, category: cat/);
  assert.doesNotMatch(modal, /topic, category:\s*_autoAssignment/);
  assert.match(modal, /getNextPresentationInputPlanItem/);
  assert.doesNotMatch(modal, /limit\(1\)/);
  assert.doesNotMatch(order, /assignDateModal|dataTransfer|doAssign/);
});

test('manual postponement preserves other dates and empty slots after reload', () => {
  const { buildPresentationSchedulePlan, movePresentationInPlan } = loadHelpers();
  const dates = [schedule('s1', '2026-09-10'), schedule('s2', '2026-09-24'), schedule('s3', '2026-10-08')];
  const opts = { fromDate: '2026-09-01' };
  const original = buildPresentationSchedulePlan(dates, [], members, opts);
  const manualRosters = movePresentationInPlan(original, 's1', 's3', 'A');
  const plan = buildPresentationSchedulePlan(dates, [], members, { ...opts, manualRosters: JSON.parse(JSON.stringify(manualRosters)) });
  assert.deepEqual(plain(plan.items.map(item => item.memberIds)), [['B', 'C'], ['D', 'E', 'F'], ['G', 'A']]);
  let empty = movePresentationInPlan(plan, 's1', 's3', 'B');
  const next = buildPresentationSchedulePlan(dates, [], members, { ...opts, manualRosters: empty });
  empty = movePresentationInPlan(next, 's1', 's3', 'C');
  const final = buildPresentationSchedulePlan(dates, [], members, { ...opts, manualRosters: empty });
  assert.deepEqual(plain(final.items[0].memberIds), []);
  assert.deepEqual(plain(final.items[1].memberIds), ['D', 'E', 'F']);
});

test('manual postponement moves existing content without moving the next presenter', () => {
  const helpers = loadHelpers();
  const dates = [schedule('s1', '2026-09-10'), schedule('s2', '2026-09-24'), schedule('s3', '2026-10-08')];
  const rows = [presentation('pA', 's1', 'A', '2026-09-10'), presentation('pD', 's2', 'D', '2026-09-24')];
  const opts = { fromDate: '2026-09-01' };
  const original = helpers.buildPresentationSchedulePlan(dates, rows, members, opts);
  const manualRosters = helpers.movePresentationInPlan(original, 's1', 's3', 'A');
  const plan = helpers.buildPresentationSchedulePlan(dates, rows, members, { ...opts, manualRosters });
  const patches = helpers.buildPresentationAssignmentPatches(dates, rows, plan, opts);
  assert.deepEqual(plain(patches), [{ id: 'pA', payload: { schedule_id: 's3', presented_at: '2026-10-08' } }]);
});

test('planned presentation display follows its schedule without rewriting completed history', () => {
  const { getPresentationDisplayInfo } = loadHelpers();
  const schedules = [{id:'s', category:'stock', event_date:'2026-09-21'}];
  const original = {status:'planned', schedule_id:'s', category:'industry', topic:'옛 산업 > 종목명', presented_at:'2026-09-07'};
  assert.deepEqual(plain(getPresentationDisplayInfo(original, schedules)), {category:'stock',date:'2026-09-21',topic:'종목명'});
  assert.equal(getPresentationDisplayInfo({...original,status:'done'}, schedules).category, 'industry');
  assert.equal(getPresentationDisplayInfo(original, []).category, 'industry');
  assert.equal(original.category, 'industry');
});


test('scheduled cycle advances with missing topics and admits newcomers in the next cycle', () => {
  const { getPresentationTurnState } = loadHelpers();
  const roster = [...members.slice(0, 7).map(m => ({ ...m, joined_at: '2025-01-01' })),
    { id: 'new', name: '신입', joined_at: '2026-09-10' }];
  const dates = [schedule('a', '2026-09-07', 'stock'),
    schedule('b', '2026-09-21', 'stock'), schedule('c', '2026-10-05', 'stock')];
  const partial = getPresentationTurnState([], roster, { schedules: dates, untilDate: '2026-09-22' });
  assert.equal(partial.category, 'stock');
  assert.equal(partial.total, 7);
  assert.equal(partial.pendingMembers.some(m => m.id === 'new'), false);
  const next = getPresentationTurnState([], roster, { schedules: dates, untilDate: '2026-10-20' });
  assert.equal(next.category, 'industry');
  assert.equal(next.total, 8);
  assert.equal(next.pendingMembers.some(m => m.id === 'new'), true);
});

test('dinner and future schedules do not complete a presentation cycle', () => {
  const { getPresentationTurnState } = loadHelpers();
  const dates = [schedule('a', '2026-09-07', 'industry'),
    schedule('meal', '2026-09-21', 'dinner'), schedule('future', '2026-10-26', 'industry')];
  const turn = getPresentationTurnState([], members.slice(0, 7), { schedules: dates, untilDate: '2026-10-20' });
  assert.equal(turn.category, 'industry');
  assert.equal(turn.completedCount, 3);
});


test('old carried drafts cannot reappear after a completed schedule cycle', () => {
  const { findCurrentPresentationDraft } = loadHelpers();
  const old = orphanDraft('old', 'A', '2026-09-01T00:00:00Z', { category: 'industry', presented_at: '2026-09-07' });
  const fresh = orphanDraft('new', 'A', '2026-10-25T00:00:00Z', { category: 'industry', presented_at: '2026-10-25' });
  const opts = { category: 'industry', afterDate: '2026-10-05', draftEpoch: '2026-09-01T00:00:00Z', carryoverIds: new Set(['old']) };
  assert.equal(findCurrentPresentationDraft([old], 'A', opts), null);
  assert.equal(findCurrentPresentationDraft([old, fresh], 'A', opts).id, 'new');
  assert.equal(old.status, 'planned');
});


test('historical completion preserves same-day schedules and former members', () => {
  const { classifyPastScheduledPresentationRows } = loadHelpers();
  const schedules = [
    schedule('morning', '2026-10-05', 'stock'),
    schedule('evening', '2026-10-05', 'stock'),
    schedule('today', '2026-10-25', 'industry'),
  ];
  const rows = [
    presentation('kim', 'morning', 'D', '2026-10-05'),
    presentation('lee-qqq', 'morning', 'F', '2026-10-05'),
    presentation('second-talk', 'evening', 'G', '2026-10-05'),
    presentation('keep-today', 'today', 'A', '2026-10-25'),
    presentation('unconfirmed', null, 'B', '2026-10-05'),
  ];
  for (const orderedMembers of [[], [...members].reverse(), [members[0]]]) {
    assert.deepEqual(plain(classifyPastScheduledPresentationRows(schedules, rows, {
      today: '2026-10-25', orderedMembers, groupSize: 1,
    })), {
      completionPatches: ['kim', 'lee-qqq', 'second-talk'].map(id => ({
        id, payload: { status: 'done' },
      })),
      carryoverPatches: [],
    });
  }
});
