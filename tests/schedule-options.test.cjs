const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const html=fs.readFileSync(require.resolve('../app.html'),'utf8');
test('installed and mobile web share the three Safari instructions',()=>{
 assert.match(html,/by\('Setup'\).hidden=false/);
 const steps=html.match(/<ol id="pwaApple"[^>]*>(.*?)<\/ol>/)[1];
 assert.deepEqual([...steps.matchAll(/<li>(.*?)<\/li>/g)].map(m=>m[1].replace(/<\/?b>/g,'')),[
 'Safari에서 이 페이지를 여세요.','공유 → 홈 화면에 추가를 선택하세요.',
 '이름이 수지주식스터디인지 확인하세요. ‘웹 앱으로 열기’가 보이면 켜고 추가를 누르세요.']);
});
test('schedule preference controls match server allowlist',()=>{
 const sql=fs.readFileSync(require.resolve('../sql/20261219-schedule-options.sql'),'utf8');
 for(const name of ['study_new','study_change','study_cancel','study_group_week','study_day','study_soon']){
  assert.ok(html.includes(name+':['));
  assert.ok(sql.split("'"+name+"'").length>=3);
 }
});
