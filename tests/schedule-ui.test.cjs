const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('./helpers/page-vm.cjs');

const root = path.resolve(__dirname, '..');

function read(file) {
  if(['index.html','schedule-calendar.html','schedule-order.html'].includes(file))return require('./page-source.cjs')(file);
  return fs.readFileSync(path.join(root, file), 'utf8');
}

function inlineScripts(html) {
  return html.split('<script>').slice(1).map(block => block.split('</script>')[0]);
}

function sourceSection(source, startMarker, endMarker) {
  const start = source.indexOf(startMarker);
  const end = source.indexOf(endMarker, start + startMarker.length);
  assert.notEqual(start, -1, `missing start marker: ${startMarker}`);
  assert.notEqual(end, -1, `missing end marker: ${endMarker}`);
  return source.slice(start, end);
}

function loadDbHelpers(overrides = {}) {
  const context = { console, Date, Map, Set, ...overrides };
  vm.createContext(context);
  vm.runInContext(read('js/db.js'), context);
  return context;
}

test('changed app pages keep valid inline JavaScript', () => {
  for (const file of ['app.html', 'index.html', 'schedule-calendar.html', 'schedule-order.html', 'presentations.html']) {
    inlineScripts(read(file)).forEach((code, index) => {
      assert.doesNotThrow(() => new vm.Script(code, { filename: `${file}#${index}` }));
    });
  }
});

test('schedule copy writes a complete paste-ready notice to the clipboard', async () => {
  const source = sourceSection(
    read('schedule-calendar.html'),
    'function buildScheduleClipboardText',
    'async function init',
  );
  const schedule = {
    id: 'schedule-1',
    event_date: '2026-08-30',
    event_time: '20:00:00',
    location: '강남 스터디룸',
    category: 'stock',
    description: '자료를 준비해 주세요.',
  };
  const clipboardWrites = [];
  const toastMessages = [];
  const prompts = [];
  let propagationStopped = false;
  const context = {
    console,
    schedules: [schedule],
    CAT_LABEL: { stock: '기업 분석' },
    getRenderedScheduleTitle: () => '기업 분석 · AI 반도체',
    getSchedulePresentations: () => [
      { members: { name: '김정훈' }, topic: '반도체 > 삼성전자' },
      { members: { name: '박지수' }, topic: '' },
    ],
    getPresentationTopicLabel: presentation => (
      presentation.topic ? presentation.topic.split('>').pop().trim() : '종목 미입력'
    ),
    extractScheduleMemo: description => description,
    navigator: {
      clipboard: {
        async writeText(text) {
          clipboardWrites.push(text);
        },
      },
    },
    document: {},
    toast(message) {
      toastMessages.push(message);
    },
    window: {
      prompt(...args) {
        prompts.push(args);
      },
    },
  };
  vm.createContext(context);
  vm.runInContext(source, context);

  const copied = await context.copyScheduleToClipboard('schedule-1', {
    stopPropagation() {
      propagationStopped = true;
    },
  });

  assert.equal(copied, true);
  assert.equal(propagationStopped, true);
  assert.deepEqual(clipboardWrites, [
    [
      '[SSS 스터디 일정]',
      '기업 분석 · AI 반도체',
      '일시: 2026-08-30 20:00',
      '장소: 강남 스터디룸',
      '',
      '발표 순서',
      '1. 김정훈 - 삼성전자',
      '2. 박지수 - 종목 미입력',
      '',
      '메모',
      '자료를 준비해 주세요.',
    ].join('\n'),
  ]);
  assert.deepEqual(toastMessages, ['일정 내용을 복사했습니다. 오픈채팅방에 붙여넣어 주세요.']);
  assert.deepEqual(prompts, []);
});

test('schedule copy falls back to a hidden selection when clipboard permission is unavailable', async () => {
  const source = sourceSection(
    read('schedule-calendar.html'),
    'function buildScheduleClipboardText',
    'async function init',
  );
  const calls = [];
  const textarea = {
    style: {},
    setAttribute(name, value) {
      calls.push(['attribute', name, value]);
    },
    select() {
      calls.push(['select']);
    },
    setSelectionRange(start, end) {
      calls.push(['range', start, end]);
    },
    remove() {
      calls.push(['remove']);
    },
  };
  const context = {
    console: { warn() {} },
    navigator: {
      clipboard: {
        async writeText() {
          throw new Error('permission denied');
        },
      },
    },
    document: {
      activeElement: { focus() { calls.push(['focus']); } },
      body: { appendChild() { calls.push(['append']); } },
      createElement(tag) {
        assert.equal(tag, 'textarea');
        return textarea;
      },
      execCommand(command) {
        calls.push(['command', command]);
        return true;
      },
    },
  };
  vm.createContext(context);
  vm.runInContext(source, context);

  assert.equal(await context.writeScheduleClipboardText('복사할 일정'), true);
  assert.equal(textarea.value, '복사할 일정');
  assert.deepEqual(calls, [
    ['attribute', 'readonly', ''],
    ['append'],
    ['select'],
    ['range', 0, 6],
    ['command', 'copy'],
    ['remove'],
    ['focus'],
  ]);
});

test('schedule copy UI has no Kakao SDK dependency or Kakao-only naming', () => {
  const calendar = read('schedule-calendar.html');
  assert.doesNotMatch(calendar, /Kakao|kakao|shareScheduleToKakao|detailKakaoShareBtn|schedule-kakao-button|카톡 공유/);
  assert.doesNotMatch(read('js/config.js'), /KAKAO_JS_KEY/);
  assert.doesNotMatch(read('css/style.css'), /schedule-kakao-button/);
  assert.match(calendar, /function buildScheduleClipboardText/);
  assert.match(calendar, /async function copyScheduleToClipboard/);
  assert.match(calendar, /id="detailScheduleCopyBtn"/);
  assert.equal((calendar.match(/>안내문 복사<\/button>/g) || []).length, 4);
  assert.match(require('./page-source.cjs')('app.html'), /id="page-frame"[^>]*allow="clipboard-write"/);
});

test('schedule creation uses the 20:00 default and local calendar dates', () => {
  const source = read('schedule-calendar.html');
  assert.match(source, /editingScheduleId \? '' : '20:00'/);
  assert.doesNotMatch(source, /toISOString\(\)\.slice\(0,\s*10\)/);
  assert.match(source, /const today = toDateStr\(new Date\(\)\)/);
});

test('schedule form previews and saves a full study cycle', () => {
  const source = read('schedule-calendar.html');
  const seriesToggle = sourceSection(
    source,
    'function isScheduleSeriesEnabled',
    'function getScheduleFormState',
  );
  const saveSchedule = sourceSection(
    source,
    'async function saveSchedule',
    'async function confirmDelete',
  );

  assert.match(source, /value="study">추가 스터디 · 1회/);
  assert.match(source, /value="cycle" selected>정기 스터디/);
  assert.match(source, /eventSelect.value = !editingScheduleId && eventType === 'study' \? 'cycle' : eventType/);
  assert.doesNotMatch(source, /value="repeat"|planBiweeklyPresentationSchedules|반복 스터디/);
  assert.match(source, /2주 간격 · 회당 최대/);
  assert.match(source, /id="scheduleSeriesPreview"[\s\S]*aria-live="polite"/);
  assert.match(source, /선택한 일정 한 건만 수정/);
  assert.match(source, /회식은 선택한 날짜에 한 번 등록/);
  assert.match(source, /기타 일정은 선택한 날짜에 한 번만 등록/);
  assert.match(source, /id="s-event-type"[\s\S]*value="study"[\s\S]*value="dinner"[\s\S]*value="other"/);
  assert.match(source, /id="s-theme-group"/);
  assert.match(source, /id="s-other-title-group" hidden/);
  assert.match(source, /id="s-category" required onchange="handleScheduleThemeChange\(\)"/);
  assert.match(source, /id="s-event-type" required onchange="handleScheduleTypeChange\(\)"/);
  assert.match(source, /aria-describedby="scheduleFormGuide"/);
  assert.match(source, /id="s-date" required onchange="updateScheduleSeriesPreview\(\)"/);
  assert.match(seriesToggle, /!editingScheduleId/);
  assert.match(seriesToggle, /isPresentationSchedule\(\{ category \}\)/);
  assert.match(seriesToggle, /planStudyCycle\(schedules/);
  assert.match(source, /field\.disabled[\s\S]*field\.type === 'checkbox'/);
  assert.match(source, /function getSelectedScheduleCategory\(\)[\s\S]*getScheduleCategoryForEventType/);
  assert.match(source, /themeSelect\.disabled = !isStudy/);
  assert.match(source, /otherTitleInput\.disabled = !isOther/);
  assert.match(source, /발표 준비에서 입력한 종목·산업명이 일정 제목에 자동 표시됩니다/);
  assert.match(source, /<option value="stock">기업 분석<\/option>/);
  assert.match(source, /기타 일정 이름 \(선택\)/);
  assert.doesNotMatch(source, /id="s-title-preview"|updateScheduleTitlePreview/);
  assert.match(source, /setTimeout\(\(\) => document\.getElementById\('s-event-type'\)\.focus\(\), 0\)/);
  assert.match(saveSchedule, /else if \(saveAsSeries\)/);
  assert.match(saveSchedule, /const category = getSelectedScheduleCategory\(\)/);
  assert.match(saveSchedule, /const title\s+= getResolvedScheduleTitle\(\)/);
  assert.doesNotMatch(saveSchedule, /일정 제목을 입력하세요/);
  assert.match(saveSchedule, /planStudyCycle\(latestSchedules, payload, ordered/);
  assert.match(saveSchedule, /seriesPlan\.conflicts\.length/);
  assert.match(saveSchedule, /await submitSchedules\(seriesPlan\.rowsToCreate\)/);
  assert.match(saveSchedule, /isPresentationSchedule\(payload\)[\s\S]*existingTalk[\s\S]*발표 일정이 이미 있습니다/);
  assert.match(saveSchedule, /savedSchedule = await submitSchedule\(payload\)/);
  assert.ok(
    saveSchedule.indexOf('await submitSchedules(seriesPlan.rowsToCreate)') <
    saveSchedule.indexOf('await reconcileAutomaticPresentationAssignments(today)'),
  );
  assert.match(saveSchedule, /중복 등록하지 말고 새로고침/);
  assert.match(saveSchedule, /seriesWriteAttempted && e\?\.code[\s\S]*스터디 일정은 저장되지 않았습니다/);
  assert.match(saveSchedule, /keepFormLocked[\s\S]*btn\.textContent = '새로고침 후 확인'/);
});

test('schedule type controls switch fields and keep stored edit titles', () => {
  const source = read('schedule-calendar.html');
  const helperSource = sourceSection(
    source,
    'function getSelectedScheduleEventType',
    'function isScheduleSeriesEnabled',
  );
  const elements = {
    's-event-type': { value: 'study' },
    's-category': { value: 'industry', disabled: false },
    's-title': { value: '', disabled: false, required: false },
    's-theme-group': { hidden: false },
    's-other-title-group': { hidden: true },
  };
  const previewCalls = [];
  const context = {
    console,
    Date,
    Map,
    Set,
    document: {
      getElementById(id) {
        return elements[id];
      },
    },
    formOriginalScheduleType: null,
    formOriginalScheduleCategory: null,
    formOriginalScheduleTitle: '',
    updateScheduleSeriesPreview(reset) {
      previewCalls.push(reset);
    },
  };
  vm.createContext(context);
  vm.runInContext(read('js/schedule-shared.js'), context);
  vm.runInContext(helperSource, context);

  context.updateScheduleTypeFields(true);
  assert.equal(elements['s-theme-group'].hidden, false);
  assert.equal(elements['s-category'].disabled, false);
  assert.equal(elements['s-other-title-group'].hidden, true);
  assert.equal(elements['s-title'].disabled, true);
  assert.equal(context.getResolvedScheduleTitle(), '산업 분석');
  assert.equal(context.getSelectedScheduleCategory(), 'industry');

  elements['s-category'].value = 'stock';
  context.handleScheduleThemeChange();
  assert.equal(context.getResolvedScheduleTitle(), '기업 분석');
  assert.equal(context.getSelectedScheduleCategory(), 'stock');

  elements['s-event-type'].value = 'dinner';
  context.handleScheduleTypeChange();
  assert.equal(elements['s-theme-group'].hidden, true);
  assert.equal(elements['s-category'].disabled, true);
  assert.equal(context.getResolvedScheduleTitle(), '회식');
  assert.equal(context.getSelectedScheduleCategory(), 'dinner');

  elements['s-event-type'].value = 'other';
  elements['s-title'].value = '';
  context.handleScheduleTypeChange();
  assert.equal(elements['s-other-title-group'].hidden, false);
  assert.equal(elements['s-title'].disabled, false);
  assert.equal(elements['s-title'].value, '기타 일정');
  assert.equal(context.getResolvedScheduleTitle(), '기타 일정');

  vm.runInContext("editingScheduleId = 'stored-schedule'", context);
  context.formOriginalScheduleType = 'study';
  context.formOriginalScheduleCategory = 'industry';
  context.formOriginalScheduleTitle = '스마트글래스';
  elements['s-event-type'].value = 'study';
  elements['s-category'].value = 'industry';
  context.updateScheduleTypeFields(true);
  assert.equal(context.getResolvedScheduleTitle(), '스마트글래스');
  context.handleScheduleThemeChange();
  assert.equal(previewCalls.at(-1), undefined);
});

test('three schedules are inserted with one database request and preserve errors', async () => {
  const inserted = [];
  let insertCalls = 0;
  const rows = [
    { event_date: '2026-08-03' },
    { event_date: '2026-08-17' },
    { event_date: '2026-08-31' },
  ];
  const success = loadDbHelpers({
    sb: {
      from(table) {
        assert.equal(table, 'schedules');
        return {
          insert(payloads) {
            insertCalls += 1;
            inserted.push(...payloads);
            return {
              async select(columns) {
                assert.equal(columns, 'id,event_date');
                return { data: payloads, error: null };
              },
            };
          },
        };
      },
    },
  });

  const result = await success.submitSchedules(rows);
  assert.equal(insertCalls, 1);
  assert.deepEqual(inserted, rows);
  assert.equal(result.length, 3);

  const dbError = { message: 'bulk insert failed', code: '23505' };
  const failure = loadDbHelpers({
    sb: {
      from() {
        return {
          insert() {
            return {
              async select() {
                return { data: null, error: dbError };
              },
            };
          },
        };
      },
    },
  });
  await assert.rejects(
    failure.submitSchedules(rows),
    error => error === dbError,
  );
});

test('schedule refresh never calls the order-page-only renderer', () => {
  const source = read('schedule-calendar.html');
  assert.doesNotMatch(source, /renderPresOrderCalendar\s*\(/);
  assert.match(source, /function refreshSchedulePageViews\(\)/);
});

test('schedule and presentation preparation pages have separate responsibilities', () => {
  const calendar = read('schedule-calendar.html');
  const order = read('schedule-order.html');
  const shared = read('js/schedule-shared.js');
  const detailLoader = sourceSection(
    calendar,
    'async function loadPlannedItems',
    'function closeDetail',
  );
  const memberPanel = sourceSection(
    order,
    'function renderMemberPresPanel',
    '// 외부 클릭 시 드롭다운 닫기',
  );

  assert.match(calendar, /id="calGrid"/);
  assert.match(calendar, /id="plannedSection"/);
  assert.match(calendar, /순서·종목 관리/);
  assert.doesNotMatch(calendar, /id="presentationSection"|id="presentationList"/);
  assert.doesNotMatch(calendar, /function (?:addPresenter|addPlannedRow|savePlannedItems|presStockSearch)\b/);
  assert.doesNotMatch(detailLoader, /\.insert\(|\.update\(|\.delete\(/);

  assert.match(order, /id="turnGuide"/);
  assert.match(order, /id="memberPresPanel"/);
  assert.match(order, /getAutomaticPresentationPlan/);
  assert.match(order, /getNextPresentationInputPlanItem/);
  assert.doesNotMatch(memberPanel, /\.insert\(payload\)/);
  assert.match(order, /savePresentationEdit\(sb,/);
  assert.match(memberPanel, /schedule_id: autoItem\?\.schedule\.id \|\| null/);
  assert.doesNotMatch(order, /from\(['"]schedules['"]\)/);
  assert.doesNotMatch(order, /id="(?:calTitle2|calGrid2|filterCat2|scheduleListTbody2)"/);
  assert.doesNotMatch(order, /function (?:renderPresOrderCalendar|renderPresScheduleList|getOrderScheduleRoster|autoAssignNextCycle|resetPresOrder)\b/);
  assert.doesNotMatch(shared, /renderPresOrderCalendar|renderPresScheduleList/);
});

test('generated presentation blocks are removed from editable memo text', () => {
  const script = inlineScripts(read('schedule-calendar.html')).at(-1)
    .replace(/\ndocument\.sssInitialLoad = init\(\);/, '\n');
  const context = {
    console,
    document: { addEventListener() {} },
    window: { addEventListener() {} },
    location: { search: '', origin: 'http://localhost', pathname: '/schedule-calendar.html', protocol: 'http:' },
    URLSearchParams,
    PRESENTATION_ORDER_SYNC_EVENT: 'sss:presentation-order-changed',
    PRESENTATION_ORDER_SYNC_STORAGE_KEY: 'sss:presentation-order-sync',
    setTimeout() {},
    requestAnimationFrame() {},
  };
  vm.createContext(context);
  vm.runInContext(script, context);

  assert.equal(
    context.extractScheduleMemo('《AI 반도체》\n1. 삼성전자 — 홍길동\n2. SK하이닉스 — 김철수\n\n준비 자료 확인'),
    '준비 자료 확인',
  );
  const legacy = context.splitScheduleDescription(
    '《AI 반도체》\n1. 삼성전자 — 홍길동\n\n준비 자료 확인',
  );
  assert.equal(legacy.presentationPrefix, '《AI 반도체》\n1. 삼성전자 — 홍길동');
  assert.equal(legacy.memo, '준비 자료 확인');
  assert.equal(context.extractScheduleMemo('순수 메모'), '순수 메모');
  assert.match(
    read('schedule-calendar.html'),
    /\[formLegacyPresentationPrefix, memo\]\.filter\(Boolean\)\.join\('\\n\\n'\)/,
  );
});

test('one study tab covers calendar, preparation and history', () => {
  const source = require('./page-source.cjs')('app.html');
  assert.match(source, /data-page="schedule-calendar" onclick="loadPage\('schedule-calendar'\)"/);
  assert.match(source, /schedule-calendar\?action=new/);
  assert.match(source, /'schedule-calendar': '스터디'/);
  assert.match(source, /presentations: '스터디'/);
  assert.doesNotMatch(source, /data-page="presentations"/);
  assert.match(source, /page === 'presentations' \? 'schedule-calendar'/);
  const mobile = source.split('<nav class="mobile-bottom-nav"')[1].split('</nav>')[0];
  assert.equal((mobile.match(/<button /g) || []).length, 5);
  for (const page of ['schedule-calendar.html','schedule-order.html','presentations.html']) {
    const tabs = read(page).split('<nav class="schedule-view-tabs"')[1].split('</nav>')[0];
    assert.match(tabs, />일정<.*>발표 준비<.*>발표 기록</s);
    assert.equal((tabs.match(/aria-current="page"/g) || []).length,1);
  }
  assert.match(source, /runQuickRoute\('presentations\?view=prepare&focus=mine'\)/);
  assert.doesNotMatch(source, /data-page="schedule-order"/);
  assert.match(source, /if \(page === 'schedule-order'\)[\s\S]*params\.set\('view', 'prepare'\)/);
  assert.match(source, /framePage = parsed\.page === 'presentations' && parsed\.params\.get\('view'\) === 'prepare'/);
  assert.match(source, /if \(!APP_PAGES\.has\(page\) && page !== 'schedule-order'\) return/);
  assert.match(read('schedule-calendar.html'), /presentations\?view=prepare&schedule=/);
  assert.match(read('schedule-order.html'), /requestedScheduleId/);
  assert.match(read('js/schedule-shared.js'), /page \+ '\.html' \+ \(query \? '\?' \+ query : ''\)/);
});

test('study summary follows the next unfinished assignment and carries its id to preparation', () => {
  const calendar = read('schedule-calendar.html');
  const order = read('schedule-order.html');
  assert.match(read('js/utils/presentation.js'),/function getPresentationReadiness/);
  for(const page of [calendar,order]){
    assert.match(page,/src="js\/utils\/presentation\.js\?v=/);
    assert.match(page,/getPresentationReadiness\(draft\)/);
    assert.doesNotMatch(page,/function getPresentationReadiness/);
  }
  const button = {};
  const card = { classList: {toggle(key,value){card[key]=value}}, querySelector: () => button };
  let route;
  const ctx = {
    document: {getElementById:()=>card}, schedules:[], presentations:[], presentationDraftEpoch:null,
    scheduleDataReady:true, studyMember:{id:'m'}, CAT_LABEL:{stock:'기업 분석'},
    getNextPresentationInputPlanItem: plan => plan.next,
    findCurrentPresentationDraft:()=>null, getPresentationDisplayInfo:()=>({topic:''}),
    getPresentationReadiness:()=> '미등록', escapeHtml:String, formatScheduleDate:String,
    goToSchedulePage: target=>{route=target}
  };
  vm.runInNewContext(sourceSection(calendar,'function renderStudyTurn','function toggleStudyCalendar'),ctx);
  ctx.renderStudyTurn({},'2026-12-13');
  assert.match(card.innerHTML,/배정 대기/);
  assert.equal(card.waiting,true);
  button.onclick();
  assert.equal(route,'presentations?view=prepare&focus=order');
  ctx.renderStudyTurn({next:{schedule:{id:'round-3',event_date:'2026-12-16',category:'stock'}}},'2026-12-13');
  assert.equal(card.waiting,false);
  assert.match(card.innerHTML,/D-3/);
  button.onclick();
  assert.equal(route,'presentations?view=prepare&schedule=round-3&focus=mine');
});

test('legacy presentation routes normalize to the integrated canonical views', () => {
  const source = require('./page-source.cjs')('app.html');
  const assetVersion = source.match(/href="css\/style\.css\?v=([^"]+)"/)[1];
  const helperSource = sourceSection(source, 'const APP_PAGES', 'function updateActiveNavigation');
  const context = { URLSearchParams };
  vm.createContext(context);
  vm.runInContext(helperSource, context);

  assert.equal(
    context.normalizeRoute('schedule-order?schedule=abc').route,
    'presentations?view=prepare&schedule=abc',
  );
  assert.equal(
    context.normalizeRoute('presentations?id=xyz').route,
    'presentations?view=history&id=xyz',
  );
  assert.equal(
    context.routeFrameSrc('presentations?view=prepare&schedule=abc'),
    `schedule-order.html?view=prepare&schedule=abc&v=${assetVersion}`,
  );
  assert.equal(new URLSearchParams(context.routeFrameSrc('schedule-calendar').split('?')[1]).get('v'),assetVersion);
  assert.equal(
    context.routeFrameSrc('presentations?view=history&id=xyz'),
    `presentations.html?view=history&id=xyz&v=${assetVersion}`,
  );
});

test('presentation management uses prepare and history views without a duplicate planned list', () => {
  const prepare = read('schedule-order.html');
  const history = require('./page-source.cjs')('presentations.html');
  const dashboard = read('index.html');

  assert.match(prepare, /<h1 class="page-title">스터디<\/h1>/);
  assert.match(prepare, /class="active" aria-current="page">발표 준비<\/button>/);
  assert.match(prepare, /presentations\?view=history/);
  assert.doesNotMatch(prepare, /id="calGrid"/);

  assert.match(history, /<h1 class="page-title">스터디<\/h1>/);
  assert.match(history, /presentations\?view=prepare/);
  assert.match(history, /class="active" aria-current="page">발표 기록<\/button>/);
  assert.doesNotMatch(history, /tabPlanned|tabDone|mobilePresentationStatus|switchTab/);
  assert.match(history, /matchesPresentationHistoryFilters/);
  assert.match(history, /if \(item\.status === 'planned'\)[\s\S]*presentations\?view=prepare/);

  assert.match(dashboard, /presentations\?view=prepare/);
  assert.match(dashboard, /presentations\?view=history&id=/);
  assert.match(dashboard, /item\.status === 'planned'[\s\S]*presentations\?view=prepare/);
  assert.match(require('./page-source.cjs')('app.html'), /item\.status === 'planned'[\s\S]*presentations\?view=prepare/);
});

test('schedule details reuse the complete in-memory presentation list', () => {
  const source = read('schedule-calendar.html');
  assert.match(source, /const filteredItems = getSchedulePresentations\(scheduleId, s\.event_date\)/);
  assert.match(source, /getEffectiveScheduleRoster\(/);
  assert.doesNotMatch(source, /\.or\('schedule_id\.eq\.' \+ scheduleId/);
});

test('changing a talk to dinner keeps a carry anchor and reconciles later rows', () => {
  const source = read('schedule-calendar.html');
  const saveSchedule = sourceSection(
    source,
    'async function saveSchedule',
    'async function confirmDelete',
  );
  assert.doesNotMatch(saveSchedule, /update\(\{ schedule_id: null, presented_at: null \}\)/);
  assert.match(saveSchedule, /reconcileAutomaticPresentationAssignments\(today\)/);
  assert.match(saveSchedule, /일정과 발표 순서가 자동으로 조정되었습니다/);
  assert.match(read("js/repositories/calendar.js"), /select\('id'\)[\s\S]*?eq\('schedule_id', editingScheduleId\)[\s\S]*?eq\('status', 'done'\)/);
  assert.match(saveSchedule, /registerPresentationDraftCarryoverIds\(reopenedDoneIds\)/);
  assert.match(saveSchedule, /calendarRepo\.reopen\(sb, reopenedDoneIds\)[\s\S]*?updateSchedule/);
  assert.match(saveSchedule, /calendarRepo\.restoreCompleted\(sb, reopenedDoneIds\)[\s\S]*?rollbackError/);
  assert.match(saveSchedule, /catch\(e\)[\s\S]*?lockScheduleData\(\)/);
  assert.match(saveSchedule, /previousCategory !== category[\s\S]*?calendarRepo\.updateTopic\(sb, category, topic, presentation\)/);
  assert.doesNotMatch(saveSchedule, /querySelectorAll\('\.pres-card'\)|presentationPayloads|retainedPresentationIds/);
});

test('schedule deletion preserves presentation history and recovers failed deletes', () => {
  const source = read('schedule-calendar.html');
  const confirmDelete = sourceSection(
    source,
    'async function confirmDelete',
    'async function showDetail',
  );
  assert.match(read('js/repositories/calendar.js'), /select\('id,status,presented_at'\)[\s\S]*eq\('schedule_id', id\)/);
  assert.match(source, /연결된 발표를 확인하지 못해 일정을 삭제하지 않았습니다/);
  assert.match(source, /filter\(p => p\.status !== 'planned'\)/);
  assert.ok(
    confirmDelete.indexOf('await registerPresentationDraftCarryoverIds(plannedIds)') <
    confirmDelete.indexOf('calendarRepo.detachPlanned'),
  );
  assert.match(confirmDelete, /calendarRepo\.detachPlanned/);
  assert.match(read('js/repositories/calendar.js'), /update\(\{ schedule_id: null \}\)/);
  assert.doesNotMatch(confirmDelete, /update\(\{[^}]*presented_at:\s*null[^}]*\}\)/);
  assert.match(source, /let scheduleDeleted = false/);
  assert.match(source, /let rollbackFailed = false/);
  assert.match(source, /if \(!scheduleDeleted && \(plannedDetached \|\| historyDetached\)\)/);
  assert.match(source, /Promise\.allSettled\(rollbackTasks\)/);
  assert.match(read("js/repositories/calendar.js"), /presented_at: row\.presented_at/);
  assert.match(source, /기존 발표 연결을 복구했습니다/);
});

test('presentation order controls save, reconcile, then notify through one move flow', () => {
  const order = read('schedule-order.html');
  const db = read('js/db.js');
  const memberPanel = sourceSection(
    order,
    'function renderMemberPresPanel',
    '// 외부 클릭 시 드롭다운 닫기',
  );
  const moveFlowStart = order.indexOf('async function movePresentationOrder');
  const moveFlowEnd = order.indexOf('async function changeMemberPresentationSchedule', moveFlowStart);
  assert.notEqual(moveFlowStart, -1, 'missing movePresentationOrder');
  assert.ok(moveFlowEnd > moveFlowStart, 'movePresentationOrder must be a complete flow');
  const moveFlow = order.slice(moveFlowStart, moveFlowEnd);

  assert.match(db, /setConfig[\s\S]*if \(error\)[\s\S]*throw error/);
  assert.match(
    memberPanel,
    /upBtn\.onclick\s*=\s*\(\)\s*=>\s*movePresentationOrder\(m\.id,\s*-1\)/,
  );
  assert.match(
    memberPanel,
    /dnBtn\.onclick\s*=\s*\(\)\s*=>\s*movePresentationOrder\(m\.id,\s*1\)/,
  );
  assert.equal((moveFlow.match(/await setConfig\('pres_order', presOrder\)/g) || []).length, 1);
  assert.equal((moveFlow.match(/await reconcileAutomaticPresentationPlan\(\)/g) || []).length, 1);
  assert.equal((moveFlow.match(/notifyPresentationOrderChanged\(/g) || []).length, 1);

  const saveAt = moveFlow.indexOf("await setConfig('pres_order', presOrder)");
  const reconcileAt = moveFlow.indexOf('await reconcileAutomaticPresentationPlan()');
  const notifyAt = moveFlow.indexOf('notifyPresentationOrderChanged(');
  assert.ok(
    saveAt >= 0 && saveAt < reconcileAt && reconcileAt < notifyAt,
    'order changes must be persisted and reconciled before other schedule pages are notified',
  );
  assert.match(moveFlow, /presOrder = previousOrder/);
});

test('schedule calendar reloads order and shared data on storage and focus synchronization', () => {
  const calendar = read('schedule-calendar.html');
  const shared = read('js/schedule-shared.js');

  assert.match(
    shared,
    /function notifyPresentationOrderChanged\([^)]*\)[\s\S]*?localStorage\.setItem\(/,
  );
  assert.match(
    calendar,
    /async function syncSchedulePresentationOrder\([^)]*\)[\s\S]*?getConfigStrict\('pres_order'\)[\s\S]*?loadSharedData\(\)[\s\S]*?presOrder\s*=\s*normalizePresentationOrder\([^;]+\.map\(member => member\.id\)[\s\S]*?refreshSchedulePageViews\(\)/,
  );
  assert.match(
    calendar,
    /window\.addEventListener\('storage',[\s\S]*?syncSchedulePresentationOrder\(/,
  );
  assert.match(
    calendar,
    /window\.addEventListener\('focus',[\s\S]*?syncSchedulePresentationOrder\(/,
  );
});

test('presentation preparation preserves pending input and uses each automatic schedule category', () => {
  const order = read('schedule-order.html');
  const modal = read('js/modal-pres.js');
  const memberPanel = sourceSection(
    order,
    'function renderMemberPresPanel',
    '// 외부 클릭 시 드롭다운 닫기',
  );
  const entryBuilder = sourceSection(
    order,
    'function buildPresentationEntry',
    'async function reconcileAutomaticPresentationPlan',
  );

  assert.match(memberPanel, /panel\.querySelectorAll\('input\[data-member-id\]'\)/);
  assert.match(memberPanel, /const savedInput = saved\[String\(m\.id\)\]/);
  assert.match(memberPanel, /input\.value = savedInput\.v/);
  assert.match(memberPanel, /getCurrentCycleCompletedPresentations\(/);
  assert.match(memberPanel, /const displayRow = draft \|\| completed/);
  assert.match(memberPanel, /chip\.onclick = isCompleted[\s\S]*?presentations\?view=history&id=/);
  assert.doesNotMatch(memberPanel, /clearBtn|\.delete\(/);
  assert.match(order, /id="deletePresDraftBtn".*clearPresEditStock/);
  assert.match(order, /settings.hidden=!adminUser/);
  assert.match(memberPanel, /group.className='finished-group'/);
  assert.match(memberPanel, /: \(\) => openPresEditModal\(m, draft\)/);
  assert.match(entryBuilder, /const category = autoItem\?\.schedule\.category \|\| fallbackCategory/);
  assert.match(entryBuilder, /matchesVisibleContext/);
  assert.match(memberPanel, /topic: entry\.topic/);
  assert.match(memberPanel, /category: entry\.category/);
  assert.equal(
    (memberPanel.match(/buildPresentationDraftStoragePayload\(/g) || []).length,
    3,
  );
  assert.doesNotMatch(memberPanel, /presented_at:\s*autoItem\?\.schedule\.event_date\s*\|\|\s*null/);
  assert.match(modal, /const storagePayload = buildPresentationDraftStoragePayload\(/);
  assert.match(modal, /studyRepo\.createDraft/);
  assert.match(read("js/repositories/study.js"), /insert\(\{ member_id: _me\.id, \.\.\.storagePayload \}\)/);
  assert.match(read('index.html'), /item\.status === 'planned' && !item\.schedule_id[\s\S]*?'날짜 미정'/);
  assert.match(read('index.html'), /p\.schedule_id \? \(display\.date \|\| '일정 미정'\) : '일정 미정'/);
  assert.match(read('js/repositories/profile.js'), /\.eq\('status', 'done'\)/);
  assert.match(
    sourceSection(require('./page-source.cjs')('mypage.html'), 'async function renderMyPresentations', '// ── 결산 내역'),
    /profileRepo\.completed\(sb, myMember\)/,
  );
});

test('industry names persist independently and legacy topics stay outside the new cycle', () => {
  const order = read('schedule-order.html');
  const modal = read('js/modal-pres.js');
  const shared = read('js/schedule-shared.js');

  assert.match(order, /id="saveIndustryNameBtn"[\s\S]*saveTurnIndustryName\(\)/);
  assert.match(order, /id="industryNameSaveStatus"[\s\S]*aria-live="polite"/);
  assert.match(order, /await setConfig\(key, name\)/);
  assert.match(order, /orderRepo\.setTopic/);
  assert.match(read('js/repositories/order.js'), /update\(\{ topic \}\)\.eq\('id', presentation\.id\)/);
  assert.match(order, /findCurrentPresentationDraft\(/);
  assert.match(order, /id="legacyDraftNotice"/);
  assert.match(shared, /PRESENTATION_DRAFT_CYCLE_CONFIG_KEY/);
  assert.match(shared, /PRESENTATION_DRAFT_CARRYOVER_CONFIG_PREFIX/);
  assert.match(shared, /ensurePresentationDraftCycle/);
  assert.match(shared, /registerPresentationDraftCarryoverIds/);
  assert.match(shared, /recoverInitialPresentationDrafts/);
  assert.match(shared, /syncPastScheduledPresentationsDone/);
  assert.match(shared, /isCurrentUnassignedPresentationDraft/);
  assert.match(modal, /findCurrentPresentationDraft\(/);
  for (const source of [order, read('schedule-calendar.html'), read('index.html'), modal]) {
    assert.match(source, /recoverInitialPresentationDrafts\(/);
  }
  assert.match(modal, /getPresentationIndustryConfigKey\(/);
  assert.match(modal, /return getPresentationTurnState\(allPresentations, orderedMembers, \{ schedules: _scheduleRows \}\)/);
  assert.doesNotMatch(
    sourceSection(modal, 'function getModalTurnState', '// ── 팝업 HTML 마운트'),
    /includePlanned|p\.status === 'planned'/,
  );
  assert.match(order, /industrySaveQueue/);
  assert.match(order, /input\.dataset\.persisted/);
  assert.match(modal, /if \(industryInput\) industryInput\.value = ''/);
  assert.match(modal, /configKey: _industryConfigKey/);
  assert.match(modal, /await _closePromise/);
  assert.match(modal, /const openToken = \+\+_openToken/);
  assert.match(modal, /setModalContextControlsDisabled\(true\)/);
  assert.match(modal, /setModalContextControlsDisabled\(false\)[\s\S]*?renderPanel\(\)/);
  assert.match(modal, /Promise\.allSettled\(\[\s*flushDraftSave\(\),\s*_industrySaveQueue/);
  assert.doesNotMatch(modal, /_draftEpoch = PRESENTATION_DRAFT_MIGRATION_EPOCH/);
  assert.match(order, /function lockPresentationSetup\(/);
  assert.match(order, /reloadPresentations\(\{ strict: true \}\)/);
  assert.match(order, /catch\(e\)[\s\S]*?lockPresentationSetup\(\);\s*return false;/);
  assert.match(order, /getConfigStrict\(key\)/);
  assert.match(read("js/repositories/study.js"), /ignoreDuplicates: true/);
  assert.match(shared, /value->>cycle_marker\.lt\./);
  assert.match(shared, /if \(!normalizedEpoch\) return false/);
  assert.doesNotMatch(shared, /payload:\s*\{\s*schedule_id:\s*null,\s*presented_at:\s*null\s*\}/);
  assert.doesNotMatch(read('index.html'), /created_at,\s*updated_at/);
  assert.doesNotMatch(modal, /created_at,updated_at/);
  assert.match(read('index.html'), /formatDataLoadError\(error\), error/);
  assert.doesNotMatch(
    sourceSection(read('index.html'), 'async function activatePresentationDraftCycle', 'function mobilePresentationName'),
    /PRESENTATION_DRAFT_MIGRATION_EPOCH|catch \(/,
  );
});

test('schedule UI cache versions stay aligned', () => {
  const app = require('./page-source.cjs')('app.html');
  const canonical = app.match(/href="css\/style\.css\?v=([^"]+)"/)?.[1];
  assert.ok(canonical, 'app.html must declare the canonical CSS cache key');
  assert.match(app, new RegExp(`js/pwa\\.js\\?v=${canonical.replaceAll('.', '\\.')}`));
  assert.match(app, new RegExp(`params\\.set\\('v', '${canonical.replaceAll('.', '\\.')}'\\)`));
  assert.match(app, new RegExp(`sss-sw-refresh-${canonical.replaceAll('.', '\\.')}`));
  assert.match(require('./page-source.cjs')('app.html'), /controllerchange[\s\S]*location\.reload\(\)/);
  const htmlFiles = fs.readdirSync(root).filter(file => file.endsWith('.html'));
  for (const file of htmlFiles) {
    const matches = [...read(file).matchAll(/href="css\/style\.css\?v=([^"]+)"/g)];
    assert.equal(matches.length, 1, `${file}: stylesheet link`);
    assert.equal(matches[0][1], canonical, `${file}: CSS cache key`);
  }
  const scheduleVersion = require('node:crypto').createHash('sha256')
    .update(read('js/schedule-shared.js').replaceAll('\r\n','\n')).digest('hex').slice(0,12);
  for (const file of ['index.html', 'schedule-calendar.html', 'schedule-order.html']) {
    assert.equal(read(file).match(/js\/schedule-shared\.js\?v=([^"]+)"/)?.[1], scheduleVersion);
  }
  assert.doesNotMatch(read('app.html'), /js\/schedule-shared\.js/);
  const serviceWorker = read('sw.js');
  assert.match(serviceWorker, new RegExp(`APP_VERSION = '${canonical.replaceAll('.', '\\.')}'`));
  assert.match(serviceWorker, /CACHE_NAME = `sss-pwa-v\$\{APP_VERSION\}`/);
  assert.match(serviceWorker, /STYLE_URL = `\.\/css\/style\.css\?v=\$\{APP_VERSION\}`/);
  assert.match(serviceWorker, /APP_SHELL = \[[\s\S]*STYLE_URL/);
  assert.doesNotMatch(serviceWorker, /ignoreSearch\s*:\s*true/);
  assert.equal(
    (serviceWorker.match(/caches\.match\(request\)/g) || []).length,
    2,
  );
});

test('mobile calendar compaction stays scoped to the schedule calendar', () => {
  const source = read('css/style.css');
  assert.match(source, /\.schedule-calendar-card \.cal-day \.cal-event/);
  assert.doesNotMatch(source, /\n\s*\.cal-day \.cal-event,\n/);
});

test('schedule form protects unsaved input and selected mobile dates are revealed', () => {
  const source = read('schedule-calendar.html');
  assert.match(source, /function isScheduleFormDirty\(\)/);
  assert.match(source, /작성 중인 내용이 있습니다/);
  assert.doesNotMatch(source, /id="scheduleForm"[^>]+onclick=/);
  assert.match(source, /panel\.scrollIntoView\(\{/);
});

test('generated presentation text is not repeated as memo or shown on non-talk cards', () => {
  const source = read('schedule-calendar.html');
  assert.match(source, /const memo = extractScheduleMemo\(s\.description\)/);
  assert.match(source, /if \(!\['industry', 'stock'\]\.includes\(schedule\.category\)\) return \[\]/);
});

test('schedule table shows escaped presentation topics from the effective roster', () => {
  const source = read('schedule-calendar.html');
  const tableRenderer = sourceSection(
    source,
    'function renderScheduleList',
    '// ── 폼',
  );
  const topicHelper = sourceSection(
    source,
    'function getPresentationTopicLabel',
    'async function reconcileAutomaticPresentationAssignments',
  );
  const context = {};
  vm.createContext(context);
  vm.runInContext(read('js/utils/presentation.js'), context);
  vm.runInContext(topicHelper, context);

  assert.match(source, /<th>발표자·종목<\/th>/);
  assert.equal((source.match(/colspan="8"/g) || []).length, 2);
  assert.match(tableRenderer, /getSchedulePresentations\(schedule\.id, schedule\.event_date\)/);
  assert.match(tableRenderer, /class="schedule-table-presentations"/);
  assert.match(tableRenderer, /escapeHtml\(p\.members\?\.name \|\| '발표자 미정'\)/);
  assert.match(tableRenderer, /escapeHtml\(getPresentationTopicLabel\(p\)\)/);
  assert.match(tableRenderer, /escapeHtml\(getRenderedScheduleTitle\(s, pres\)\)/);
  assert.match(tableRenderer, /if \(!\['industry', 'stock'\]\.includes\(schedule\.category\)\) return \[\]/);
  assert.match(source, /function getRenderedScheduleTitle\(schedule, linkedPresentations\)[\s\S]*getScheduleDisplayTitle\(schedule, rows, \{/);
  assert.doesNotMatch(source, /escapeHtml\(s\.title\)|escapeHtml\(schedule\.title\)/);
  assert.equal(context.getPresentationTopicLabel({ topic: '반도체 > 삼성전자' }), '삼성전자');
  assert.equal(context.getPresentationTopicLabel({ topic: null }), '종목 미입력');
});

test('study clock keeps timed events through the end of the Seoul day',()=>{
  const ctx={};
  vm.runInNewContext(sourceSection(read('schedule-calendar.html'),'function studyClock','let lastStudyClock'),ctx);
  const clock=ctx.studyClock(Date.parse('2026-12-14T11:00:00Z'));
  const check=(event_time,event_date='2026-12-14')=>ctx.isUpcomingEvent({event_time,event_date},clock);
  assert.equal(check('20:00:00'),true);
  assert.equal(check('09:30'),true);
  assert.equal(check('20:01'),true);
  assert.equal(check(null),true);
  assert.equal(check(null,'2026-12-13'),false);
  assert.equal(ctx.studyClock(Date.parse('2026-12-14T15:00:00Z')).day,'2026-12-15');
});
test('my history and topic category toggle independently',()=>{
  const fields={filterMember:{value:''},filterCategory:{value:''}};
  const ctx={document:{getElementById:id=>fields[id]},applyFilter(){},historyOwner:'me'};
  vm.runInNewContext(sourceSection(require('./page-source.cjs')('presentations.html'),'function quickHistory','function resetPresentationFilters'),ctx);
  for(const key of ['mine','stock','industry'])ctx.quickHistory(key);
  assert.equal(fields.filterMember.value,'me');
  assert.equal(fields.filterCategory.value,'industry');
  ctx.quickHistory('mine');
  assert.equal(fields.filterMember.value,'');
  assert.equal(fields.filterCategory.value,'industry');
});
test('only explicit batch types create multiple schedules and edits stay single',()=>{
  const field={value:'study'};
  const ctx={editingScheduleId:null,document:{getElementById:()=>field},getSelectedScheduleCategory:()=> 'stock',isPresentationSchedule:()=>true};
  vm.runInNewContext(sourceSection(read('schedule-calendar.html'),'function registrationMode','function updateScheduleSeriesPreview'),ctx);
  for(const type of ['study','dinner','other','cycle','repeat']){
    field.value=type;
    assert.equal(ctx.isScheduleSeriesEnabled(),type==='cycle');
  }
  field.value='cycle';
  ctx.editingScheduleId='one';
  assert.equal(ctx.isScheduleSeriesEnabled(),false);
});
test('past sessions keep schedule actions behind admin disclosure',()=>{
  const html=read('schedule-calendar.html');
  const archive=sourceSection(html,'function renderRecords','function renderScheduleList');
  assert.match(archive,/showDetail/);
  assert.doesNotMatch(archive,/confirmDelete|editSchedule|copyScheduleToClipboard/);
  assert.match(html,/tools.hidden=!past\|\|!scheduleAdmin/);
  assert.match(html,/getElementById\('upcomingTools'\).hidden=past/);
  assert.match(html,/history.sort/);
});
test('presentation returns need a completed presentation and a matching recent quote',()=>{
  const html=read('schedule-calendar.html'),ctx={};
  vm.runInNewContext(read('js/utils/returns.js')+read('js/utils/presentation.js')+
    sourceSection(html,'function studyClock','let lastStudyClock')+
    sourceSection(html,'function recordChange','async function fillRecordRates'),ctx);
  const p={stock_code:'005930',status:'done',price_at:200,price_adjusted_at:100,price_source:'naver_daily_close_v1',price_date:'2026-10-01',presented_at:'2026-10-01',category:'stock'};
  const q={updatedAt:'2026-10-02T01:00:00Z',price:125};
  assert.equal(ctx.recordChange(p,q),25);
  assert.equal(ctx.recordChange({...p,status:'planned'},q),null);
  assert.equal(ctx.recordChange(p,{...q,updatedAt:'2026-09-29'}),null);
  assert.equal(ctx.recordChange(p,null),null);
  assert.equal(ctx.recordChange({...p,price_date:'2026-09-30'},q),null);
});
