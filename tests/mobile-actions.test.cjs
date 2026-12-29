const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('./helpers/page-vm.cjs');
const read=name=>fs.readFileSync(require.resolve('../'+name),'utf8');
function fixture(){
 const items=new Map();
 const context={location:{href:'https://example.org/a/schedule-calendar.html'},URL,TextEncoder,localStorage:{
  setItem:(k,v)=>items.set(k,v),getItem:k=>items.get(k),removeItem:k=>items.delete(k)}};
 return vm.runInNewContext(read('js/study-tools.js')+'\nStudyTools',context);
}
test('calendar export uses Korea time and does not insert extra calendar properties',()=>{
 const tools=fixture(),base={event_date:'2026-12-28',id:'123',location:'수지성복역점'};
 const result=tools.ical({...base,event_time:'20:00:00'},'산업 분석\nATTENDEE:invalid');
 assert.match(result,/DTSTART:20261228T110000Z/);
 assert.doesNotMatch(result,/\nATTENDEE:/);
 assert.match(result,/URL:https:\/\/example.org\/a\/app.html#schedule-calendar\?schedule=123/);
 const day=tools.ical(base,'삼성'.repeat(100));
 assert.match(day,/DTSTART;VALUE=DATE:20261228/);
 for(const line of day.split('\r\n'))assert.ok(Buffer.byteLength(line)<=75);
});
test('saved stocks, presentations and pins are isolated by user',()=>{
 const tools=fixture();tools.init('a');
 tools.toggle('top-picks?search=x','x');tools.toggle('presentations?view=history&id=2','y');tools.pin('2');
 assert.equal(tools.saved().length,2);assert.ok(tools.hasPin('2'));
 tools.init('b');assert.equal(tools.saved().length,0);assert.equal(tools.hasPin('2'),false);
 tools.init('a');tools.toggle('top-picks?search=x','x');assert.equal(tools.saved().length,1);
});
test('new scripts parse and each notification element is present',()=>{
 const html=require('./page-source.cjs')('app.html'),js=read('js/mobile-actions.js');
 for(const name of ['js/mobile-actions.js','js/modal-pick.js'])new vm.Script(read(name));
 for(const [,id] of js.matchAll(/noticeEl\('([^']+)'\)/g)) assert.equal(html.split('id="notice'+id+'"').length,2,id);
 for(const name of ['schedule-calendar.html','presentations.html'])for(const [,script] of read(name).matchAll(/<script(?: [^>]*)?>([\s\S]*?)<\/script>/g))new vm.Script(script);
});
