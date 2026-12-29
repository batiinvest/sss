import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { existsSync, writeFileSync, readFileSync } from 'node:fs';
import { resolve, sep } from 'node:path';

const root = process.cwd();
const origin = 'https://sss.test';
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const mock = `
  const user = { get email() { return (/trade|settle|admin|corporate-actions/.test(location.pathname) || location.search === '?admin') ? ADMIN_EMAILS[0] : 'member@example.test'; } };
  window.writes = [];
  const settings = new Map();
  function query(table) {
    const result = { data: [], error: null, count: 0 };
    if (location.search === '?admin' && table === 'members') {
      result.data = [{id:'m1', name:'Test', is_active:true, joined_at:'2026-01-01'}];
      result.count = 1;
    }
    const chain = new Proxy({}, {get(_, key) {
      if (table === 'app_config') {
        if (key === 'eq') return (column, value) => {
          if (column === 'key') result.data = settings.has(value) ? [{value:settings.get(value)}] : [];
          return chain;
        };
        if (key === 'maybeSingle') return () => ({data:result.data[0] || null,error:null});
        if (key === 'upsert') return (rows, opts) => {
          for (const row of [].concat(rows))
            if (!opts?.ignoreDuplicates || !settings.has(row.key)) settings.set(row.key,row.value);
          return chain;
        };
      }
      if (key === 'then') return (resolve,reject) => Promise.resolve(result).then(resolve,reject);
      if (key === 'maybeSingle' || key === 'single') return () => ({data: null, error:null});
      if (key === 'insert' && location.search === '?admin')
        return payload => { window.writes.push({table,payload}); return {error:null}; };
      if (['insert','delete','update','upsert'].includes(key)) return () => {throw Error('Unexpected write')};
      return () => chain;
    }});
    return chain;
  }
  window.supabase = { createClient: () => ({
    auth: {onAuthStateChange() {}, getSession: async () => ({data:{session:{user:{email:user.email,id:'u1'}}}})},
    from: query, rpc: name => {
      if (name === 'sss_corporate_actions_version') return Promise.resolve({data:1});
      if (name === 'sss_trade_desk') return Promise.resolve({data:{items:[],admin:false}});
      return query(name);
    }
  }) };
`;
async function check(name, width, before, admin = false) {
  const page = await browser.newPage({ viewport: { width, height: 850 }, reducedMotion:'reduce', serviceWorkers: 'block' });
  page.setDefaultTimeout(15000);
  const errors = [];
  await page.clock.setFixedTime(new Date('2026-12-29T02:03:00Z'));
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) {
      if (url.hostname === 'cdn.jsdelivr.net' && url.pathname.includes('supabase'))
        return route.fulfill({contentType:'text/javascript', body:mock});
      return route.abort();
    }
    const path = url.pathname.slice(1);
    const original = resolve(root, 'reports/modules-before', path);
    const file = before && existsSync(original) ? original : resolve(root, path);
    if (!file.startsWith(root + sep) || !existsSync(file)) {
      errors.push(path);
      return route.abort();
    }
    // The legacy calendar evaluated this reference before calendar-views.js loaded.
    if (before && name === 'schedule-calendar' && path === 'js/calendar-data.js') {
      return route.fulfill({contentType:'text/javascript', body:readFileSync(file,'utf8')
        .replace('setInterval(refreshStudyTime, 15000)', 'setInterval(() => refreshStudyTime(), 15000)')});
    }
    return route.fulfill({path:file});
  });
  if (before) assert(existsSync(resolve(root,'reports/modules-before',name+'.html')), 'Missing comparison file');
  page.on('console', msg => { if (msg.type()==='error' && !msg.text().includes('net::')) console.error(name,msg.text().slice(0,150)); });
  await page.goto(origin + '/' + name + '.html' + (admin ? '?admin' : name === 'index' ? '?standalone' : ''));
  assert.deepEqual(errors, [], name + (before ? ' before' : ' after'));
  if (name === 'app') {
    await page.waitForFunction(() => typeof window.loadPage === 'function');
    await page.waitForFunction(() => document.querySelector('#page-frame')?.contentDocument?.sssInitialLoad);
    await page.evaluate(async () => { await document.querySelector('#page-frame').contentDocument.sssInitialLoad; });
  } else if (name === 'more') {
    await page.waitForFunction(() => document.querySelector('#page-frame')?.contentDocument?.querySelector('[data-action]')?.onclick);
  } else {
    assert(await page.evaluate(() => !!document.sssInitialLoad), name + ' missing load');
    assert.notEqual(await page.evaluate(async () => (await document.sssInitialLoad) === false), true, name);
  }
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(() => Promise.all([...document.images].filter(img => img.currentSrc && img.offsetWidth)
    .map(img => img.decode())));

  if (name === 'index') await page.waitForFunction(() => document.querySelector('#assetChecked')?.textContent);
  await page.evaluate(() => new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))));
  if (name === 'index' && await page.locator('#studyGraph').isVisible()) {
    await page.locator('#studyGraph').scrollIntoViewIfNeeded();
    await page.locator('#studyGraph .view-loading').waitFor({state:'hidden'});
    await page.evaluate(() => window.scrollTo({top:0,behavior:'instant'}));
  }
  if (name === 'app' || name === 'more') {
    await page.waitForFunction(() => !document.querySelector('#page-frame.switching'));
  }
  const capture = () => page.screenshot({animations:'disabled',fullPage:true});
  let image = await capture();
  if (process.argv.includes('--compare')) {
    // Wait for lazy layout and iframe transitions to settle before comparing pixels.
    for (let i = 0; i < 6; i++) {
      await page.waitForTimeout(200);
      const next = await capture();
      if (image.equals(next)) break;
      image = next;
    }
  }
  if (!before && name === 'app') {
    // Verify the public bridge used by child documents, including iframe navigation.
    await page.evaluate(() => window.loadPage('more'));
    await page.waitForFunction(() => document.querySelector('#page-frame')?.contentDocument?.querySelector('[data-action]')?.onclick);
    await page.evaluate(() => window.loadPage('schedule-calendar'));
    await page.waitForFunction(() => {
      const child = document.querySelector('#page-frame')?.contentWindow;
      return child?.location.pathname.endsWith('schedule-calendar.html') && !!child.document.sssInitialLoad;
    });
    assert.notEqual(await page.evaluate(async () => (await document.querySelector('#page-frame').contentDocument.sssInitialLoad) === false), true);
  }
  if (name === 'fees') {
    assert.equal(await page.locator('#adminBtns').isVisible(), admin);
    assert(await page.locator('#nextMonthBtn').isDisabled());
    await page.locator('[aria-label="이전 달"]').click();
    await page.locator('#monthTodayBtn').click();
    assert(await page.locator('#nextMonthBtn').isDisabled());
  }
  assert.deepEqual(errors, [], name + (before ? ' before' : ' after'));

  if (admin) {
    await page.locator('[data-fee-action="openFeeModal"]').click();
    await page.locator('#fee-amount').fill('5000');
    const month = await page.locator('#fee-month').inputValue();
    await page.locator('[data-fee-action="saveFee"]').click();
    await page.locator('#feeModal').waitFor({state:'hidden'});
    await page.locator('[data-fee-action="openExpenseModal"]').click();
    await page.locator('#exp-amount').fill('2000');
    const spent_at = await page.locator('#exp-date').inputValue();
    await page.locator('[data-fee-action="saveExpense"]').click();
    await page.locator('#expenseModal').waitFor({state:'hidden'});
    assert.deepEqual(await page.evaluate(() => window.writes), [
      {table:'study_fees',payload:{member_id:'m1',month,amount:5000,fee_type:'extra',note:null}},
      {table:'study_expenses',payload:{category:'room',amount:2000,spent_at,note:null,created_by:null}},
    ]);
    assert.deepEqual(errors, []);
  }
  await page.close();
  return image;
}
try {
  if (!process.env.PAGES) await check('fees',390,false,true);
  if (!process.env.PAGES) console.log('PASS admin fee and expense forms');
  const failures=[];
  for (const name of (process.env.PAGES || 'fees,picks,trade,settle,admin,mypage,top-picks,corporate-actions,index,members,presentations,schedule-calendar,schedule-order,more,app').split(',')) {
    for (const width of [390,1280]) {
      try {
        const image = await check(name,width,false);
        if (process.argv.includes('--compare')) {
          const before = await check(name,width,true);
          if (!image.equals(before)) {
            writeFileSync('reports/'+name+'-before.png',before);
            writeFileSync('reports/'+name+'-after.png',image);
          }
          assert(image.equals(before), name + ' visual difference at ' + width);
        }
        console.log('PASS',name,width);
      } catch (e) { console.error(name,width,e.stack.slice(0,450)); failures.push(name); break; }
    }
  }
  assert.deepEqual(failures, []);
} finally {
  await browser.close();
}
