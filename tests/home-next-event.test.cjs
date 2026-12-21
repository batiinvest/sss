const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const src = require('node:fs').readFileSync('index.html','utf8');
const ctx = {toDateStr:()=> '2026-12-13', formatHomeScheduleDate:d=>d,
  isPresentationSchedule:s=>['stock','industry'].includes(s.category),
  document:{getElementById:()=>ctx.link},link:{},
  navigateToAppRoute:path=>ctx.path=path,setHomePriorityCard:(_,card)=>ctx.card=card};
vm.runInNewContext(src.slice(src.indexOf('function nextHomeEvent'),src.indexOf('function renderHomePriorities')),ctx);
const dinner = {id:'d',category:'dinner',event_date:'2026-12-13',event_time:'18:30:00',location:'강남'};
const study = {id:'s',category:'stock',event_date:'2026-12-15'};
const plan = {nextSchedule:study,nextMembers:[{name:'발표자A'}]};
test('Home includes dinner today without borrowing presenters from the next study',()=>{
  ctx.renderNextHomeEvent([study,dinner,{...study,event_date:'2026-12-12'}],plan);
  assert.equal(ctx.card.title,'2026-12-13 · 회식');
  assert.equal(ctx.card.meta,'18:30 · 강남');
  ctx.link.onclick();
  assert.equal(ctx.path,'schedule-calendar?schedule=d');
});
test('Home respects event times and keeps other events, study speakers and empty state distinct',()=>{
  const other={...dinner,id:'o',category:'other',event_time:'12:00',title:'모임'};
  assert.equal(ctx.nextHomeEvent([{...dinner,event_time:null},dinner,other],'2026-12-13'),other);
  ctx.renderNextHomeEvent([study],plan);
  assert.match(ctx.card.meta,/발표자A/);
  ctx.renderNextHomeEvent([],plan);
  assert.equal(ctx.card.state,'일정 없음');
});

test('Schedule failure clears the previous detail link and only a valid empty result means no event',async()=>{
  ctx.fetchSchedules=async()=>[study];
  await ctx.loadHomeSchedules();
  ctx.link.onclick();
  assert.match(ctx.path,/schedule=s/);
  for(const result of [null,undefined,{error:'offline'}]){
    ctx.fetchSchedules=async()=>result;
    await assert.rejects(ctx.loadHomeSchedules());
    assert.equal(ctx.card.loadState,'error');
    ctx.link.onclick();
    assert.equal(ctx.path,'schedule-calendar');
  }
  ctx.fetchSchedules=async()=>[];
  await ctx.loadHomeSchedules();
  assert.equal(ctx.card.state,'일정 없음');
  assert.match(ctx.card.meta,/조회 완료/);
});

test('An older schedule response cannot overwrite a failed retry',async()=>{
  let finish;
  ctx.fetchSchedules=()=>new Promise(resolve=>{finish=resolve});
  const pending=ctx.loadHomeSchedules();
  ctx.fetchSchedules=async()=>{throw Error('offline')};
  await assert.rejects(ctx.loadHomeSchedules());
  finish([]);
  await pending;
  assert.equal(ctx.card.state,'조회 실패');
});
