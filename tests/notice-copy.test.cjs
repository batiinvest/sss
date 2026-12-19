const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const ui=vm.runInNewContext(fs.readFileSync('js/notice-copy.js','utf8')+'\nNoticeCopy');
const base={study:true,eventTitle:'정기 모임',eventDate:'2027-01-31',eventTime:'12:00:00',place:'수지',kind:'study_change',request_id:'1'};
const now=Date.parse('2027-01-30T13:00:00+09:00');
test('changes show old and new, Korean weekdays and noon, no invented history',()=>{
 const a=ui.copy({...base,detail:{previous:{time:'11:30',place:'서울'}}},now);
 assert.equal(a.lines[0][0],'2027년 1월 31일(일) 낮 12시');
 assert.equal(a.lines[1][0],'시간  오전 11시 30분 → 낮 12시');
 assert.equal(a.lines[2][0],'장소  서울 → 수지');
 assert.equal(a.map,'수지');assert.equal(ui.copy(base,now).lines.length,2);
 assert.equal(ui.copy({...base,kind:'study_cancel'},now).map,undefined);
});
test('personal action, postponed notice and unknown time',()=>{
 const x={...base,kind:'study_week',speakerId:'9'};
 assert.match(ui.copy(x,now).title,/내일/);assert.match(ui.copy(x,now).route,/prepare/);
 assert.match(ui.copy({...x,eventTime:null},now).lines[0][0],/시간 미정/);
 assert.match(ui.copy({...x,kind:'study_soon'},now+22*3600000).title,/60분/);
});
test('rejection reasons and settlement amounts stay separate',()=>{
 const trade={side:'sell',stock:'종목',qty:5,kind:'rejected',reason:'수량 오류'};
 assert.match(ui.copy(trade).lines[1][0],/수량 오류/);
 assert.match(ui.copy({...trade,kind:'closed',delivery:'declined'}).title,/거절/);
 const c=ui.copy({...trade,kind:'filled',detail:{body:'회원 · 종목\n100원 × 5주\n매도금액 500원\n실현손익 -50원'}});
 assert.equal(c.lines[3][1],'loss');assert.equal(c.lines[2][0],'매도금액 500원');
});
test('long announcements expand without truncating the stored body',()=>{
 const x={kind:'broadcast',id:'a',news:true,detail:{title:'공지',body:'내용'.repeat(110)}};
 assert.equal(ui.copy(x).lines[0][0].length,101);ui.toggle('a');
 assert.equal(ui.copy(x).lines[0][0],x.detail.body);ui.clear();
});
