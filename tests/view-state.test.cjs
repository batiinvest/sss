const test=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');

test('status updates replace stale content, expose an alert and prevent duplicate retries',async()=>{
  const ctx={document:{createElement:()=>({
    setAttribute(k,v){this[k]=v},append(button){this.button=button}
  })}};
  vm.runInNewContext(fs.readFileSync(require.resolve('../js/view-state.js'),'utf8'),ctx);
  const box={replaceChildren(panel){this.panel=panel}};
  const {state}=ctx.SssView;
  let attempts=0,finish;
  state(box,'loading','조회 중');
  assert.equal(box.panel.role,'status');
  state(box,'error','<error>',()=>new Promise(resolve=>{attempts++;finish=resolve}));
  assert.equal(box.panel.role,'alert');
  assert.equal(box.panel.textContent,'<error>');
  const button=box.panel.button;
  const pending=button.onclick();
  await button.onclick();
  assert.equal(attempts,1);
  finish();
  await pending;
  assert.equal(button.disabled,false);
  state(box,'empty','기록 없음');
  assert.equal(box.panel.button,undefined);
  assert.equal(box.panel.className,'view-state view-empty');
});
