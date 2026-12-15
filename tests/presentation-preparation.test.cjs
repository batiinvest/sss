const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '..', 'schedule-order.html'), 'utf8');
function section(start, end) {
  return source.slice(source.indexOf(start), source.indexOf(end, source.indexOf(start)));
}
function modal() {
  const elements = new Map();
  const writes = [];
  let failure = false;
  let savedRow = null;
  const context = {
    crypto: require('node:crypto').webcrypto,
    console, confirm: () => true, toast() {},
    document: {
      activeElement: { focus() {} },
      getElementById(id) {
        if (!elements.has(id)) elements.set(id, { value: '', style: {}, focus() {} });
        return elements.get(id);
      },
    },
    sb: { from() {
      const request = (kind, payload) => {
        writes.push({ kind, payload });
        return { eq() { return this; }, select() { return this; },
          async single() {
            if (failure) return { error: new Error('offline') };
            savedRow = { ...payload, id: 'saved', member_id: 'm', edit_revision: kind === 'insert' ? 0 : 1 };
            return { data: savedRow };
          }, async maybeSingle() { return this.single(); } };
      };
      return { insert: p => request('insert', p), update: p => request('update', p),
        select() { return { eq() { return this; }, maybeSingle: async () => ({ data: savedRow }) }; } };
    } },
    getAutomaticPresentationPlan: () => ({}), getMemberPresentationPlanItem: () => null,
    registerDraftForFutureCycleIfNeeded: async () => {}, reloadPresentationSetupData: async () => {},
    refreshPresentationScheduleViews() {}, schedules: [], presentations: [],
  };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../js/utils/presentation.js'), 'utf8'), context);
  vm.runInContext(section('let _editDraft = null;', "document.getElementById('presEditModal').addEventListener"), context);
  return { context, elements, writes, fail: value => { failure = value; } };
}
test('selecting and cancelling a new presentation never writes to storage', () => {
  const { context, writes, elements } = modal();
  const payload = { topic: '삼성전자', member_id: 'm', status: 'planned' };
  context.openPresEditModal({ name: '회원' }, payload, payload);
  assert.equal(writes.length, 0);
  context.closePresEditModal();
  assert.equal(writes.length, 0);
  assert.equal(elements.get('presEditModal').style.display, 'none');
});
test('dirty existing presentation stays open when discard is declined', () => {
  const { context, elements } = modal();
  context.openPresEditModal({ name: '회원' }, { id: 'old', topic: '삼성전자', reason: '원래 의견' });
  elements.get('edit-reason').value = '수정 의견';
  context.confirm = () => false;
  context.closePresEditModal();
  assert.equal(elements.get('presEditModal').style.display, 'flex');
});
test('failed save keeps input and permits retry with topic and details together', async () => {
  const { context, elements, writes, fail } = modal();
  const payload = { topic: '삼성전자', member_id: 'm', status: 'planned', schedule_id: 'round1' };
  context.openPresEditModal({ name: '회원' }, payload, payload);
  elements.get('edit-reason').value = '투자 근거';
  elements.get('edit-risk').value = '경쟁 심화';
  fail(true);
  await context.savePresEditModal();
  assert.equal(elements.get('presEditModal').style.display, 'flex');
  assert.equal(elements.get('edit-reason').value, '투자 근거');
  fail(false);
  await context.savePresEditModal();
  assert.equal(elements.get('presEditModal').style.display, 'none');
  assert.equal(writes[1].payload.topic, '삼성전자');
  assert.equal(writes[1].payload.reason, '투자 근거');
  assert.equal(writes[1].payload.schedule_id, 'round1');
});
test('successful insert followed by refresh failure retries without a duplicate insert', async () => {
  const { context, writes, elements } = modal();
  const payload = { topic: '삼성전자', member_id: 'm', status: 'planned' };
  context.openPresEditModal({ name: '회원' }, payload, payload);
  context.reloadPresentationSetupData = async () => { throw new Error('refresh failed'); };
  await context.savePresEditModal();
  context.reloadPresentationSetupData = async () => {};
  await context.savePresEditModal();
  assert.deepEqual(writes.map(w => w.kind), ['insert']);
  assert.equal(elements.get('presEditModal').style.display, 'none');
});
test('impact names changed members and readiness requires substantive topic, reason and risk', () => {
  const context = { members: [{ id: 'a', name: '가' }, { id: 'b', name: '나' }] };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../js/utils/presentation.js'), 'utf8'), context);
  vm.runInContext(section('function describePresentationPlanChanges', 'function renderRoundReadiness'), context);
  const plan = ids => ({ items: ids.map((id, i) => ({ memberIds: [id], schedule: { event_date: `2026-10-${10 + i}` } })) });
  const message = context.describePresentationPlanChanges(plan(['a', 'b']), plan(['b', 'a']));
  assert.match(message, /가: 2026-10-10 → 2026-10-11/);
  assert.match(message, /나: 2026-10-11 → 2026-10-10/);
  assert.equal(context.getPresentationReadiness({ topic: ' ' }), '미등록');
  assert.equal(context.getPresentationReadiness({ topic: '삼성전자', reason: '분석', risk: ' ' }), '주제 등록');
  assert.equal(context.getPresentationReadiness({ topic: '삼성전자', reason: '분석', risk: '경쟁' }), '준비 완료');
});

test('unassigned draft appears only in its next round, not every future round', () => {
  const element = () => ({ children: [], appendChild(child) { this.children.push(child); } });
  const container = element();
  const items = ['first', 'second'].map(id => ({ memberIds: ['a'], schedule: { id, event_date: id, category: 'stock' } }));
  const context = {
    document: { getElementById: () => container, createElement: element },
    members: [{ id: 'a', name: '회원' }], presentations: [], schedules: [], presentationDraftEpoch: null,
    CAT_LABEL: { stock: '기업 분석' }, escapeHtml: value => value,
    findCurrentPresentationDraft: () => ({ topic: '삼성전자', reason: '의견', risk: '경쟁' }),
    getPlanItemDoneMemberIds: () => new Set(),
    getNextPresentationInputPlanItem: () => items[0],
  };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../js/utils/presentation.js'), 'utf8'), context);
  vm.runInContext(section('function getPresentationReadiness', 'function renderMyPresentationCard'), context);
  context.renderRoundReadiness({ items });
  assert.match(container.children[0].children[0].innerHTML, /삼성전자.*data-state="준비 완료"/);
  assert.match(container.children[1].children[0].innerHTML, /주제 미정.*data-state="미등록"/);
});

test('an industry stock switches to free topic atomically and reopens with its contents', async () => {
  const { context, elements, writes } = modal();
  const original = { id: 'old', edit_revision: 0, category: 'industry', topic: '2027년 전망 > 삼성전자',
    stock_code: '005930', price_at: 70000, market_cap_at: 100, target_cap: 200 };
  context.openPresEditModal({ name: '회원' }, original);
  assert.equal(elements.get('edit-format').value, 'stock');
  elements.get('edit-format').value = 'free';
  context.updatePresEditFormat();
  assert.equal(elements.get('edit-stock-fields').style.display, 'none');
  elements.get('edit-topic').value = '클라우드';
  elements.get('edit-reason').value = '2027년 수요 전망\n성장 근거';
  await context.savePresEditModal();
  const saved = { ...original, ...writes[0].payload };
  assert.equal(saved.topic, '2027년 전망 > [자유 주제] 클라우드');
  assert.equal(saved.category, 'industry');
  for (const field of ['stock_code', 'price_at', 'market_cap_at', 'target_cap']) assert.equal(saved[field], null);
  context.openPresEditModal({ name: '회원' }, saved);
  assert.equal(elements.get('edit-format').value, 'free');
  assert.equal(elements.get('edit-topic').value, '클라우드');
  assert.equal(elements.get('edit-reason').value, '2027년 수요 전망\n성장 근거');
});

test('changing format without saving leaves the original stock unchanged', () => {
  const { context, elements, writes } = modal();
  const original = { id: 'old', topic: '반도체 > 삼성전자', category: 'industry', stock_code: '005930' };
  context.openPresEditModal({ name: '회원' }, original);
  elements.get('edit-format').value = 'free';
  context.updatePresEditFormat();
  context.confirm = () => false;
  context.closePresEditModal();
  assert.equal(elements.get('presEditModal').style.display, 'flex');
  assert.equal(writes.length, 0);
  assert.equal(original.stock_code, '005930');
  assert.equal(original.topic, '반도체 > 삼성전자');
});

test('new free topic requires a title and retains its selected industry round', async () => {
  const { context, elements, writes } = modal();
  const payload = { member_id: 'm', status: 'planned', category: 'industry', schedule_id: 'round',
    presented_at: '2026-11-16', topic: '2027년 전망 > [자유 주제] ' };
  context.openPresEditModal({ name: '회원' }, payload, payload);
  await context.savePresEditModal();
  assert.equal(writes.length, 0);
  elements.get('edit-topic').value = '반도체';
  elements.get('edit-reason').value = '업황 전망';
  await context.savePresEditModal();
  assert.equal(writes.length, 1);
  assert.equal(writes[0].payload.schedule_id, 'round');
  assert.equal(writes[0].payload.category, 'industry');
  assert.equal(writes[0].payload.presented_at, '2026-11-16');
});

test('industry free topic can switch back to a manually entered stock', async () => {
  const { context, elements, writes } = modal();
  context.openPresEditModal({ name: '회원' }, { id: 'free', edit_revision: 0, topic: '2027년 전망 > [자유 주제] 클라우드', category: 'industry' });
  elements.get('edit-format').value = 'stock';
  context.updatePresEditFormat();
  assert.equal(elements.get('edit-stock-fields').style.display, 'grid');
  assert.equal(elements.get('edit-topic').readOnly, false);
  elements.get('edit-topic').value = 'Microsoft';
  elements.get('edit-tgt-cap').value = '5000';
  await context.savePresEditModal();
  assert.equal(writes[0].payload.topic, '2027년 전망 > Microsoft');
  assert.equal(writes[0].payload.target_cap, 5000);
});

test('free readiness needs core contents but optional questions do not block completion', () => {
  const { context } = modal();
  vm.runInContext(section('function getPresentationReadiness', 'function renderRoundReadiness'), context);
  const free = { category: 'industry', topic: '2027년 전망 > [자유 주제] 반도체' };
  assert.equal(context.getPresentationReadiness(free), '주제 등록');
  assert.equal(context.getPresentationReadiness({ ...free, reason: '수요 전망' }), '준비 완료');
  assert.equal(context.getPresentationReadiness({ ...free, topic: '반도체', reason: '투자 의견' }), '주제 등록');
});
