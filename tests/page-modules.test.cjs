const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('./helpers/page-vm.cjs');
const read=file=>fs.readFileSync(require.resolve('../'+file),'utf8');

for(const [page,entry] of [
  ['index','loadDashboardData'],
  ['schedule-calendar','saveSchedule'],
  ['schedule-order','renderMemberPresPanel']
]){
  test(page+' loads versioned modules before starting one initial request',()=>{
    const html=read(page+'.html');
    const element={addEventListener(){}};
    let starts=0;
    const context=vm.createContext({
      document:{...element,getElementById:()=>element,querySelector:()=>element},
      window:{...element,matchMedia:()=>({matches:false})},
      location:{search:''},URLSearchParams,setTimeout(){},
      requireAuth(){starts++;return new Promise(()=>{})}
    });
    const seen=new Set();
    for(const [,src,body] of html.matchAll(/<script(?: type="module")?(?: src="([^"]+)")?>([\s\S]*?)<\/script>/g)){
      if(!src){
        if(body.includes('document.sssInitialLoad')){
          assert.equal(typeof context[entry],'function');
          vm.runInContext(body,context);
        }
        continue;
      }
      if(src.startsWith('js/pages/')){
        assert.match(src,/\?v=[a-f0-9]{12}$/);
        const file=src.split('?')[0];
        assert.equal(file,'js/pages/'+page+'.js');
        const source=read(file).replace(/^import .+ from .+;$/gm,'');
        context.window=context;
        context.addEventListener=()=>{};
        context.matchMedia=()=>({matches:false});
        vm.runInContext(source,context,{filename:file});
        assert.equal(typeof context[entry],'function');
        continue;
      }
      if(!/^js\/(utils\/presentation|schedule-shared)\.js/.test(src))continue;
      assert.match(src,/\?v=[a-f0-9]{12}$/);
      const file=src.split('?')[0];
      assert.ok(!seen.has(file));
      seen.add(file);
      vm.runInContext(read(file),context,{filename:file});
    }
    assert.equal(starts,1);
    assert.equal(typeof context.document.sssInitialLoad.then,'function');
    assert.equal(typeof context.getPresentationReadiness,'function');
    const css='css/'+(page==='index'?'home':page)+'.css';
    assert.ok(html.includes('href="'+css+'?v='));
    assert.ok(read(css).length);
    // Guard the size of the HTML that must be revalidated on navigation.
    assert.ok(Buffer.byteLength(html)<25*1024);
  });
}

test('schedule loading reads members once and keeps inactive members only for historical cycles',async()=>{
  const ctx=vm.createContext({});
  vm.runInContext(read('js/schedule-shared.js'),ctx);
  const all=[{id:'b',is_active:true},{id:'a',is_active:false},{id:'c',is_active:true}];
  const calls=[];
  let resolveMembers;
  const pending=new Promise(resolve=>resolveMembers=resolve);
  Object.assign(ctx,{
    fetchMembers(options){
      assert.equal(options.includeInactive,true);
      assert.equal(options.strict,true);
      calls.push('members');return pending;
    },
    fetchSchedules(){calls.push('schedules');return []},
    fetchSchedulePresentations(){calls.push('presentations');return []},
    loadPresentationManualRosters(){calls.push('rosters')},
    ensurePresentationCycleRegistry(_,rows){assert.equal(rows,all);calls.push('registry')}
  });
  const loading=ctx.loadSharedData();
  assert.deepEqual(calls.sort(),['members','presentations','rosters','schedules']);
  resolveMembers(all);
  await loading;
  assert.equal(calls.at(-1),'registry');
  assert.deepEqual(Array.from(vm.runInContext('members',ctx),m=>m.id),['b','c']);
});

test('each interactive document has one module and never runs a bundled fragment twice', async () => {
  const {bundles} = await import('../scripts/web-bundles.mjs');
  const pages = fs.readdirSync(require('node:path').join(__dirname,'..'))
    .filter(file => file.endsWith('.html') && file !== 'offline.html');
  const fragments = new Set(Object.values(bundles).flat());
  for (const page of pages) {
    const html = read(page);
    const entries = [...html.matchAll(/<script type="module" src="([^?"]+)\?v=[a-f0-9]{12}"><\/script>/g)];
    assert.equal(entries.length, 1, page);
    const entry = entries[0][1];
    assert.equal(entry, page === 'corporate-actions.html'
      ? 'js/corporate-actions-page.js' : 'js/pages/'+page.replace('.html','.js'));
    for (const [,file] of html.matchAll(/<script[^>]* src="([^"?]+)/g)) {
      assert.ok(!fragments.has(file), page+' also includes '+file);
    }
    const code = read(entry);
    assert.doesNotMatch(code, /\b(?:sb|client)\s*\.\s*(?:from|rpc|auth|functions)\b/, page);
    if (html.includes('js/config.js')) {
      assert.match(html, /js\/repositories\/session\.js\?v=[a-f0-9]{12}[\s\S]+js\/config\.js/);
    }
    if (/js\/(?:utils\/presentation|schedule-shared|modal-pres)\.js/.test(html)) {
      assert.match(html, /js\/repositories\/study\.js\?v=[a-f0-9]{12}/);
    }
    if (/(?:invest|asset-history|modal-pick)\.js/.test(html)) {
      assert.match(html, /js\/repositories\/investment\.js\?v=[a-f0-9]{12}/);
    }
  }
});
