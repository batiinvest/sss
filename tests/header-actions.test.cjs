const test=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const html=require('fs').readFileSync(require.resolve('../app.html'),'utf8');
const routes=['presentations?view=prepare&focus=mine','top-picks?action=new','schedule-calendar?action=new','members?desk=1&side=buy','members?desk=1&side=sell'];
function launch(options={}){
  const calls=[];
  const ctx={currentUserIsAdmin:false,currentRoute:'index',edited:0,confirm:()=>false,
    closeQuickAdd:()=>calls.push('close'),loadPage:(url,opts)=>calls.push([url,opts.force,opts.historyMode]),...options};
  vm.runInNewContext(html.slice(html.indexOf('function runQuickRoute('),html.indexOf('function recentSearches(')),ctx);
  return url=>{ctx.runQuickRoute(url);return calls};
}
test('quick actions have stable mobile and desktop triggers and one admin-only route',()=>{
  assert.equal((html.match(/aria-controls="quickAddSheet"/g)||[]).length,2);
  assert.doesNotMatch(html,/quickAdd\.hidden=/);
  assert.deepEqual([...html.matchAll(/onclick="runQuickRoute\('([^']+)'\)"/g)].map(m=>m[1]),routes);
  assert.match(html,/data-admin-only hidden onclick="runQuickRoute\('schedule-calendar/);
  assert.deepEqual(launch()(routes[2]),[]);
});
test('all five actions only navigate and can reopen the same form without adding history',()=>{
  for(const url of routes){
    assert.deepEqual(launch({currentUserIsAdmin:true})(url),['close',[url,undefined,undefined]]);
    assert.deepEqual(launch({currentUserIsAdmin:true,currentRoute:url})(url),['close',[url,true,'replace']]);
  }
});
test('canceling navigation retains edits and leaves the menu open',()=>{
  assert.deepEqual(launch({edited:1})(routes[1]),[]);
  assert.deepEqual(launch({edited:1,confirm:()=>true})(routes[1]),['close',[routes[1],undefined,undefined]]);
});
