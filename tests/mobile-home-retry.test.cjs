const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const source = require('node:fs').readFileSync('index.html','utf8');

test('Home retries preserve loaded cards and settle pending cards on repeated errors', async () => {
  const cards = ['next-study','next-presentation','monthly-idea'].map(homeAction => ({
    dataset:{homeAction}, classList:{add(){},remove(){}}
  }));
  const elements = {};
  const context = {
    document:{
      querySelectorAll:()=>cards,
      querySelector:selector=>cards.find(c=>selector.includes(c.dataset.homeAction)),
      getElementById:id=>elements[id]??={}
    },
    console:{error(){}}, window:{},
    SssView:{state:(_,kind,message,retry)=>{context.retry=retry}},
    refreshHomeData:async()=>{throw Error('offline')}
  };
  vm.runInNewContext(
    source.slice(source.indexOf('async function reloadHomeDashboard'),source.indexOf('async function refreshHomeData'))+
    source.slice(source.indexOf('function setHomePriorityCard'),source.indexOf('function formatHomeScheduleDate')),context);
  context.setHomePriorityCard('next-study',{state:'오늘',title:'기업 분석'});
  await context.reloadHomeDashboard();
  for(let attempt=0;attempt<2;attempt++){
    assert.deepEqual(cards.map(c=>c.dataset.loadState),['ready','error','error']);
    assert.equal(elements.homeNextStudyTitle.textContent,'기업 분석');
    assert.equal(elements.homeNextPresentationState.textContent,'조회 실패');
    if(attempt===1)context.refreshHomeData=async()=>{
      await Promise.resolve();
      for(const card of cards.slice(1))context.setHomePriorityCard(card.dataset.homeAction,{state:'등록 필요'});
    };
    const request=context.retry();
    assert.equal(elements.homeMonthlyIdeaState.textContent,'확인 중');
    await request;
  }
  assert.equal(elements.homeError.hidden,true);
  assert.equal(elements.homeMonthlyIdeaState.textContent,'등록 필요');
});
