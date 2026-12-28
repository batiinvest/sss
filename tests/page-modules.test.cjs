const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const read=file=>fs.readFileSync(require.resolve('../'+file),'utf8');

for(const [page,prefix,entry] of [
  ['index','home','loadDashboardData'],
  ['schedule-calendar','calendar','saveSchedule'],
  ['schedule-order','order','renderMemberPresPanel']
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
    for(const [,src,body] of html.matchAll(/<script(?: src="([^"]+)")?>([\s\S]*?)<\/script>/g)){
      if(!src){
        if(body.includes('document.sssInitialLoad')){
          assert.equal(typeof context[entry],'function');
          vm.runInContext(body,context);
        }
        continue;
      }
      if(!src.startsWith('js/'+prefix+'-')&&!/^js\/(utils\/presentation|schedule-shared)\.js/.test(src))continue;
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
