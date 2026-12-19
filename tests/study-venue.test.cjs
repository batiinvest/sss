const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const html=fs.readFileSync(require.resolve('../schedule-calendar.html'),'utf8');
const venue='슈가맨워크 수지성복역점';
function setup(original){
 const input={value:original?.location||'',dataset:{}};
 const fields={'s-location':input,'s-event-type':{value:'cycle'},'s-date':{value:original?.event_date||''},venueHint:{}};
 const ctx={document:{getElementById:id=>fields[id]},editingScheduleId:original?.id,schedules:original?[original]:[],studyClock:()=>({day:'2026-12-18'})};
 vm.createContext(ctx);
 vm.runInContext(fs.readFileSync(require.resolve('../js/schedule-shared.js'),'utf8'),ctx);
 vm.runInContext("schedules=globalThis.schedules;editingScheduleId=globalThis.editingScheduleId",ctx);
 vm.runInContext(html.slice(html.indexOf('function getSelectedScheduleEventType'),html.indexOf('function getSelectedScheduleCategory')),ctx);
 return {ctx,input,fields};
}
test('regular and single studies use a fixed venue and other types retain manual input',()=>{
 const {ctx,input,fields}=setup();
 for(const type of ['cycle','study','dinner','study','other']){
  fields['s-event-type'].value=type;ctx.syncStudyVenue();
  const fixed=['cycle','study'].includes(type);
  assert.equal(input.readOnly,fixed);
  assert.equal(input.value,fixed?venue:type==='dinner'?'':'수지 식당');
  if(!fixed)input.value='수지 식당';
 }
});
test('past meeting locations survive edits; upcoming studies get the fixed venue',()=>{
 const {ctx,input,fields}=setup({id:2,category:'stock',location:'기존 장소',event_date:'2026-12-14'});
 ctx.syncStudyVenue();assert.equal(input.value,'기존 장소');
 fields['s-date'].value='2026-12-28';ctx.syncStudyVenue();assert.equal(input.value,venue);
 fields['s-date'].value='2026-12-14';ctx.syncStudyVenue();assert.equal(input.value,'기존 장소');
 const upcoming=setup({id:3,category:'industry',event_date:'2026-12-28'});
 upcoming.ctx.syncStudyVenue();assert.equal(upcoming.input.value,venue);
});
test('location is included in every new cycle session',()=>{
 const {ctx,input}=setup();ctx.syncStudyVenue();
 const plan=ctx.planBiweeklyPresentationSchedules([],{category:'stock',event_date:'2026-12-28',location:input.value},{count:3});
 assert.equal(plan.rowsToCreate.length,3);assert.ok(plan.rowsToCreate.every(row=>row.location===venue));
});