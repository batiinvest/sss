// Render untrusted titles and notice bodies as text only.
const NoticeCopy=(()=>{
 const personal=['study_assigned','study_week','study_three'];
 const expanded=new Set();
 const category=k=>({stock:'기업 분석',industry:'산업 분석',other:'기타 일정',dinner:'회식'})[k]||'일정';
 function date(value){
  const m=String(value).match(/^(\d{4})[.-](\d\d)[.-](\d\d)/);
  if(!m)return value;
  return m[1]+'년 '+Number(m[2])+'월 '+Number(m[3])+'일('+ '일월화수목금토'[new Date(Date.UTC(+m[1],+m[2]-1,+m[3])).getUTCDay()]+')';
 }
 function time(value){
  const m=String(value).match(/^(\d\d):(\d\d)/);
  if(!m)return '시간 미정';
  const h=Number(m[1]);
  if(!h&&m[2]==='00')return '자정';
  return (h===12?'낮 ':h<12?'오전 ':'오후 ')+(h%12||12)+'시'+(m[2]==='00'?'':' '+Number(m[2])+'분');
 }
 function copy(x,now=Date.now()){
  const d=x.detail||{},k=x.kind,lines=(d.body||'').split('\n'),id=encodeURIComponent(x.request_id);
  const row={lines:[],icon:'news',group:'소식',title:d.title,cta:'',route:'',tone:'info'};
  const add=(value,style='')=>{if(value)row.lines.push([value,style])};
  if(k==='partial'){
   row.group='매매';row.icon='partial';row.title=d.title||'부분 체결';
   lines.forEach(l=>add(l,'key'));row.route='members?view=trades';row.cta='체결 내역 보기';
  }else if(x.study){
   const prev=d.previous||{},fields=Object.keys(prev),mine=personal.includes(k),cancel=k==='study_cancel';
   const name=x.eventTitle||(x.eventDate?category(x.category):'')||d.title?.replace(/^.*?일정 (등록|변경|취소) · /,'').replace(/^SSS \| /,'')||x.title||category(x.category);
   const day=x.eventDate||x.when_kst?.slice(0,10),clock=x.eventDate?x.eventTime:lines[0]?.match(/\d\d:\d\d/)?.[0];
   const place=(x.eventDate?x.place:lines[1]?.replace(/^📍\s*/,''))||'장소 미정';
   const delta=day?Math.round((Date.parse(day.replaceAll('.','-')+'T00:00:00Z')-Math.floor((now+32400000)/86400000)*86400000)/86400000):NaN;
   const minutes=clock&&day?(Date.parse(day.replaceAll('.','-')+'T'+clock.slice(0,5)+':00+09:00')-now)/60000:null;
   const countdown=delta>1?delta+'일 전':delta===1?'내일':delta===0?(minutes>0&&minutes<=120?'시작까지 '+Math.ceil(minutes)+'분':'오늘'):'지난 일정';
   const changed=fields.length===1?({place:'장소',time:'시간',date:'날짜',title:'제목',category:'유형'})[fields[0]]:'일정';
   row.group=mine?'내 발표':cancel?'일정 취소':k==='study_change'?'일정 변경':x.test?'테스트':'일정';
   row.icon=mine?'speaker':'calendar';
   row.tone=cancel?'negative':k==='study_change'?'change':'info';
   row.title=x.test?'일정 알림 테스트':name+' · '+({study_change:changed+' 변경',study_cancel:'일정 취소',study_new:'새 일정',study_assigned:'내 발표 배정'}[k]||(mine?'내 발표 ':'')+countdown);
   if(day)add(date(day)+' '+time(clock),'key');
   else add(lines[0],'key');
   const pairs={date:['날짜',date(prev.date),date(day)],time:['시간',time(prev.time),time(clock)],title:['제목',prev.title,x.eventTitle||'제목 없음'],place:['장소',prev.place,place],category:['유형',category(prev.category),category(x.category)]};
   for(const field of fields){
    const p=pairs[field];if(Array.isArray(p))add(p[0]+'  '+p[1]+' → '+p[2],'change');
   }
   if(!prev.place)add('장소 · '+place);
   if(!cancel&&!x.archived&&!x.test&&place!=='장소 미정'&&(minutes===null||minutes>0))row.map=place;
   if(mine&&x.speakerId)row.speaker=true;
   if(!mine&&lines[2]?.startsWith('🎤'))add('발표 · '+lines[2].slice(2).trim());
   row.cta=x.test?'수신 확인':cancel?'전체 일정 보기':mine&&!x.archived?'내 발표 준비하기':k==='study_change'?'변경된 일정 보기':'일정 상세 보기';
   row.route=cancel?'schedule-calendar':mine&&!x.archived?'presentations?view=prepare&schedule='+id:'schedule-calendar?schedule='+id;
  }else if(x.news){
   if(k==='broadcast'){
    row.group='공지';row.title=d.title||'관리자 공지';
    row.long=d.body?.length>100||lines.length>4;
    add(row.long&&!expanded.has(x.id)?lines.slice(0,4).join('\n').slice(0,100).trimEnd()+'…':d.body);
    row.cta=row.long?(expanded.has(x.id)?'접기':'전체 내용 보기'):x.seen?'':'읽음 표시';
   }else{
    row.icon=k==='signup'?'person':'alert';row.group='관리자';
    row.title=({signup:'가입 승인 요청이 있어요',sync_alert:'토스 동기화가 지연되고 있어요',price_alert:'현재가 갱신이 지연되고 있어요'})[k]||d.title;
    add(d.body);
    [row.cta,row.route]=k==='signup'?['가입 요청 확인','admin']:k==='sync_alert'?['토스 연동 확인','members?reconcile=1']:['운영 이력 보기','admin?view=history'];
   }
  }else{
   const buy=x.side==='buy',filled=k==='filled',declined=k==='closed'&&x.delivery==='declined';
   row.icon=filled?'filled':'order';row.group='매매';
   row.title=[x.stock,buy?'매수':'매도',declined?'주문 거절':({pending:'승인 요청',approved:'처리 시작',rejected:'요청 반려',closed:'신청 종료',filled:'체결'})[k]||'주문'].join(' ');
   if(filled&&lines[1]){
    add(x.name||lines[0].split(' · ')[0]);add('체결가 '+lines[1]);
    for(const l of lines.slice(2))add(l,/실현손익 \+/.test(l)?'gain':/실현손익 -/.test(l)?'loss':'key');
   }else{
    add([x.name,x.qty!=null?Number(x.qty).toLocaleString('ko-KR')+'주':''].filter(Boolean).join(' · '));
    if(k==='rejected')add('반려 사유  '+(x.reason||'사유가 등록되지 않았어요.'),'change');
    if(k==='approved')add(x.delivery==='unknown'?'접수 여부 미확인 · 재주문 전 주문 내역을 확인해 주세요.':'주문 처리 시작 당시에는 체결 전이에요. 최신 상태를 확인해 주세요.','key');
    if(k==='closed')add(declined?'증권사가 주문을 거절했어요. 주문 조건을 확인해 주세요.':'앱에서 신청이 종료됐어요. 증권사 주문 상태는 별도로 확인해 주세요.');
   }
   row.cta=filled?'거래 내역 보기':'주문 상태 확인';row.route=filled?'members?view=trades':'members?desk=1&notice='+id;
  }
  return row;
 }
 let plan,shared;
 function loadRosterTools(){
  if(!shared)shared=new Promise((resolve,reject)=>{
   const script=document.createElement('script');
   script.src='js/schedule-shared.js?v=d474d088faf0';
   script.onload=resolve;
   script.onerror=()=>{shared=null;reject(new Error('발표 순서 로드 실패'))};
   document.head.append(script);
  });
  return shared;
 }
 async function speaker(x,slot){
  try{
   await loadRosterTools();
   if(!slot.isConnected)return;
   if(!plan)plan=Promise.all([fetchSchedules({strict:true}),fetchMembers({strict:true}),
    readAllRows(()=>sb.from('presentations').select('id,schedule_id,member_id,status,topic,category,created_at,presented_at,stock_code',{count:'exact'}).order('created_at')),
    getConfigStrict('pres_order'),getConfigStrict(PRESENTATION_CYCLE_REGISTRY_KEY),loadPresentationManualRosters()
   ]).then(([dates,active,records,order,registry])=>{
    const members=normalizePresentationOrder(active,order);
    const schedulePlan=buildPresentationSchedulePlan(dates,records,members,{registry,fromDate:new Date(Date.now()+32400000).toISOString().slice(0,10)});
    return id=>getEffectiveScheduleRoster(dates.find(s=>s.id===id),dates,records,members,schedulePlan);
   });
   const roster=(await plan)(x.request_id),idx=roster.findIndex(p=>p.member_id===x.speakerId);
   if(idx>=0)slot.textContent='발표 순서 '+(idx+1)+'번째 · '+(roster[idx].topic||roster[idx].stock_code||'주제 미등록');
  }catch{plan=null}
 }
 function level(x){
  if(x.archived)return ['past','지난 알림'];
  if(['rejected','sync_alert','price_alert'].includes(x.kind)||x.delivery==='declined'||x.delivery==='unknown')return ['urgent','확인 필요'];
  if(personal.includes(x.kind)||['study_soon','study_day','study_cancel','pending','signup'].includes(x.kind))return ['important','중요'];
  if(x.kind==='filled'||x.kind==='partial')return ['fill',x.kind==='partial'?'부분 체결':'체결 완료'];
  if(x.kind==='broadcast')return ['news','공지'];
  return ['normal',''];
 }
 function matches(x,query){
  if(!query)return true;
  const c=copy(x);
  const fields=x.study?[x.place,x.eventTitle,x.speaker,x.speakerName,x.when_kst,x.eventDate]:
   x.news?[]:[x.stock,x.name,x.reason];
  const text=[c.title,c.group,level(x)[1],...c.lines.map(line=>line[0]),x.detail?.body,x.detail?.title,
   ...fields].join(' ').normalize('NFC').toLowerCase();
  return query.normalize('NFC').toLowerCase().split(/\s+/).every(term=>text.includes(term));
 }
 const paths={
  news:'M3 9h4l13-5v16L7 15H3z M7 9v6l2 6h4l-2-5',
  calendar:'M4 5h16v16H4z M8 3v5m8-5v5M4 11h16M8 15h2m4 0h2',
  speaker:'M9 6a3 3 0 0 1 6 0v5a3 3 0 0 1-6 0z M5 10a7 7 0 0 0 14 0M12 17v4m-4 0h8',
  person:'M8 7a4 4 0 1 0 8 0a4 4 0 1 0-8 0M4 21v-2a8 6 0 0 1 16 0v2',
  order:'M4 8h16l-4-4M20 16H4l4 4',
  alert:'M12 3 2 20h20zM12 9v4m0 3v.4',
  filled:'M12 3a9 9 0 1 1 0 18 9 9 0 1 1 0-18 M8 12l3 3 5-6',
  partial:'M12 3a9 9 0 1 1-9 9M12 3v9h9M4 8l.3-.5M7 4.6l.6-.3',
  clock:'M12 3a9 9 0 1 1 0 18 9 9 0 1 1 0-18M12 7v5l4 2',
  pin:'M9 3h6l-1 7 4 4H6l4-4zM12 14v7'
 };
 function icon(name){
  const ns='http://www.w3.org/2000/svg';
  const svg=document.createElementNS(ns,'svg'),path=document.createElementNS(ns,'path');
  for(const [key,value] of Object.entries({viewBox:'0 0 24 24',fill:'none',stroke:'currentColor',
    'stroke-width':'1.8','stroke-linecap':'round','stroke-linejoin':'round','aria-hidden':'true'}))svg.setAttribute(key,value);
  path.setAttribute('d',paths[name]||paths.news);
  svg.append(path);
  return svg;
 }
 function render(x,card,b){
  const c=copy(x);
  card.dataset.tone=c.tone;
  const [priority,label]=level(x);
  card.dataset.level=priority;
  const category=label&&label!==c.group?label+' · '+c.group:c.group;
  const line=(tag,value,cls)=>{
   const el=document.createElement(tag);el.className=cls;el.textContent=value;b.append(el);return el;
  };
  const meta=line('small',(x.unread?'안 읽음 · ':'')+category+' · '+NoticePolicy.elapsed(x.time),'noticeMeta');
  meta.prepend(icon(x.archived?'clock':priority==='urgent'?'alert':c.icon));
  meta.title='수신 '+new Date(x.time).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'});
  line('strong',c.title,'noticeHeading');
  if(c.speaker)speaker(x,line('span','내 발표 순서와 주제를 확인해 주세요.','noticeLine key'));
  for(const [value,style] of c.lines)line('span',value,'noticeLine '+style);
  if(c.cta&&!selecting)line('span',c.cta+(c.long&&expanded.has(x.id)?' ∧':' ›'),'noticeCTA');
  if(c.long)b.setAttribute('aria-expanded',String(expanded.has(x.id)));
  return c;
 }
 function mapLink(place,card){
  if(!place||selecting)return;
  const a=document.createElement('a');
  a.href='https://www.google.com/maps/dir/?api=1&destination='+encodeURIComponent(place);
  a.target='_blank';a.rel='noopener noreferrer';a.className='noticeMap';a.textContent='길찾기 ↗';
  a.setAttribute('aria-label',place+' 길찾기');card.append(a);
 }
 return {copy,render,icon,level,matches,mapLink,clear(){plan=null;expanded.clear()},toggle(id){if(expanded.has(id))expanded.delete(id);else expanded.add(id)}};
})();
