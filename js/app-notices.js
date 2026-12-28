const noticePanel=document.getElementById('noticePanel');
const noticeEl=id=>document.getElementById('notice'+id);
let noticeKey='',noticeReg,noticeSub,noticeUid,noticeSeq=0,noticeReady=false;
function syncNoticeBadge(count){
  try{
    const worker=navigator.serviceWorker?.controller;
    if(worker) worker.postMessage({type:'sss-unread',count});
    if(!worker || count===0){
      const task=count?navigator.setAppBadge?.(count):navigator.clearAppBadge?.();
      task?.catch(()=>{});
    }
  }catch{}
}
let openedNotice=new URL(location.href).searchParams.get('openedNotice');
const noticeKinds={pending:'승인 요청',approved:'주문 처리 중 · 체결 확인 전',rejected:'반려',filled:'체결 확인',closed:'신청 종료'};
let inboxData,noticeView='all',noticeState={},noticeSettingsOpen=false,noticeDeviceBusy=false;
const noticeStore=()=> 'sss-inbox-v1:'+noticeUid;
const choiceKey=()=> 'sss-push-choice:'+noticeUid;
const note=(text)=>noticeEl('Status').textContent=text;
function saveNoticeState(){
 try{localStorage.setItem(noticeStore(),JSON.stringify(noticeState));return true}
 catch{note('이 기기에 정리 상태를 저장하지 못했습니다.');return false}
}
function loadNoticeState(){
 try{noticeState=JSON.parse(localStorage.getItem(noticeStore())||'{}')||{}}catch{noticeState={}}
}
// Opening a list is not a read receipt.
function recordNoticeState(items){
 let changed=false;
 for(const x of items){
   const state=noticeState[x.id]||{};
   const firstRead=x.seen&&!state.read;
   if(!firstRead)continue;
   const created=Date.parse(x.created);
   state.read=inboxData?.items.some(old=>old.id===x.id&&!old.seen)?Date.now():created;
   noticeState[x.id]={...state,created};
   changed=true;
 }
 for(const [id,s] of Object.entries(noticeState))if(s.created<Date.now()-90*86400000){delete noticeState[id];changed=true}
 if(changed)saveNoticeState();
}
const channelLabels={
 study:['일정','전체 켜기·끄기 · 개별 선택은 유지됩니다.'],
 study_new:['일정 등록','등록 즉시'],
 study_change:['일정 변경','변경 즉시'],
 study_cancel:['일정 취소','취소 즉시'],
 study_group_week:['스터디 7일 전','오후 8시 · 회식과 기타 일정 제외'],
 study_day:['전날','오후 8시'],
 study_soon:['시작 2시간 전','시작 시간이 있는 일정'],
 speaker:['내 발표','배정 시, 7일 전과 3일 전 20시'],
 orders:['내 매매 신청','주문 처리 시작, 반려, 종료'],
 fills:['매매 체결','회원들의 매수·매도 체결 확인'],
 news:['관리자 공지','전체 회원에게 보내는 공지'],
 admin:['관리자 업무','주문·가입 승인 요청, 토스·현재가 지연']
};
function updateChannels(data){
 const box=noticeEl('Channels');
 box.hidden=!data.preferences;
 const schedule=noticeEl('Schedule');
 schedule.hidden=!data.scheduleOptions;
 if(box.hidden)return;
 for(const [key,[title,hint]] of Object.entries(channelLabels)){
   const sub=key.startsWith('study_');
   if(sub&&!data.scheduleOptions)continue;
   let input=box.querySelector('input[name="'+key+'"]');
   if(key==='admin'&&!data.noticeAdmin){input?.closest('label').remove();continue}
   if(!input){
     const row=document.createElement('label'),caption=document.createElement('span'),help=document.createElement('small');
     if(sub)row.className='scheduleOption';
     input=document.createElement('input');input.type='checkbox';input.name=key;
     input.setAttribute('aria-label',title);caption.textContent=title;help.textContent=hint;
     caption.append(help);row.append(caption,input);
     if(sub)schedule.append(row);else if(key==='study')schedule.before(row);else box.append(row);
     input.onchange=async()=>{
       const enabled=input.checked;input.dataset.saving='1';input.disabled=true;
       if(key==='study')for(const child of box.querySelectorAll('.scheduleOption input'))child.disabled=true;
       try{
         const saved=await noticeFetch({action:'preference',channel:key,enabled});
         if(saved?.preferences?.[key]!==enabled)throw Error();
         note(title+' 알림 '+(enabled?'켜짐':'꺼짐')+' · 저장 완료');
       }catch{input.checked=!enabled;note('설정 저장 실패 · 다시 시도하세요.')}
       finally{delete input.dataset.saving;updateChannels(inboxData)}
     };
   }
   if(!input.dataset.saving){
     input.checked=data.preferences[key]!==false;
     input.disabled=sub&&(data.preferences.study===false||!!box.querySelector('input[name="study"][data-saving]'));
   }
 }
}
function noticeQuery(){return (noticeEl('Search').value||'').trim()}
function matchingNotices(rows){
 const query=noticeQuery();
 return query?rows.filter(x=>!x.test&&!x.hidden&&NoticeCopy.matches(x,query)):rows;
}
function visibleNotices(rows){
 return NoticePolicy.filter(matchingNotices(rows),noticeView);
}
function noticeRank(x){return pinned(x)?0:x.unread?1:2}
function toggleNoticeSearch(open){
 const input=noticeEl('Search');
 input.hidden=!open;
 noticeEl('Find').setAttribute('aria-expanded',String(open));
 if(!open)input.value='';
}
noticeEl('Find').onclick=()=>{
 const input=noticeEl('Search');
 toggleNoticeSearch(input.hidden);
 refreshNoticeList();
 if(!input.hidden)input.focus();
};
noticeEl('Clear').onclick=()=>{
 noticeEl('Search').value='';
 refreshNoticeList();
 noticeEl('Search').focus();
};
noticeEl('Body').addEventListener('scroll',()=>{
 noticePanel.dataset.compact=noticeEl('Body').scrollTop>24?'yes':'no';
},{passive:true});
function refreshNoticeList(){
 resetSelection();
 noticeEl('More').open=false;
 noticeEl('Body').scrollTop=0;
 if(inboxData)updateNotices(inboxData);
}
noticeEl('Search').oninput=refreshNoticeList;
noticeEl('Got').onclick=()=>{
 noticeEl('Tip').hidden=true;
 try{localStorage.setItem(choiceKey()+':gestures','1')}catch{}
};
noticePanel.addEventListener('click',e=>{
 if(!noticeEl('More').contains(e.target))noticeEl('More').open=false;
});
noticePanel.addEventListener('close',()=>{
 toggleNoticeSearch(false);
 noticeEl('More').open=false;
});
function updateNotices(data){
 if(noticeEl('Load')?.querySelector('.view-error'))noticeEl('Load').replaceChildren();
 updateChannels(data);
 recordNoticeState(data.items);
 inboxData=data;
 const rows=NoticePolicy.group(data.items,noticeState);
 const unread=rows.filter(r=>r.unread);
 noticeEl('Count').textContent=unread.length?'안 읽음 '+unread.length:'';
 // Listing an event clears its device badge without changing its server read receipt.
 const fresh=unread.filter(r=>!noticeState[r.id]?.listed);
 if(fresh.length&&noticePanel.open&&!noticeSettingsOpen&&!document.hidden){
   const visible=visibleNotices(fresh);
   for(const x of visible)noticeState[x.id]={...noticeState[x.id],created:x.time,listed:true};
   if(visible.length)saveNoticeState();
 }
 const count=fresh.filter(r=>!noticeState[r.id]?.listed).length;
 if(noticeReady)syncNoticeBadge(count);
 document.querySelectorAll('.noticeBell').forEach(b=>{
   b.setAttribute('aria-label','알림'+(count?' · 새 알림 '+count+'건':''));
   const badge=b.querySelector('b');badge.hidden=!count;badge.textContent=count||'';
 });
 if(!noticePanel.open)return;
 const list=noticeEl('Items'),past=noticeView==='past';
 const searching=!!noticeQuery();
 const matches=matchingNotices(rows);
 const shown=NoticePolicy.filter(matches,noticeView).sort((a,b)=>noticeRank(a)-noticeRank(b));
 const unreadTotal=shown.filter(x=>x.unread&&!pinned(x)).length;
 noticeEl('Clear').hidden=!searching||!!shown.length;
 selectionBar(shown);
 const focus=document.activeElement?.dataset?.noticeFocus;
 list.replaceChildren();
 for(const b of noticeEl('Tabs').children){
   const kind=b.dataset.filter;
   b.setAttribute('aria-pressed',String(kind===noticeView));
   const bucket=NoticePolicy.filter(matches,kind);
   const total=searching?bucket.length:bucket.filter(x=>x.unread).length;
   b.dataset.label ||= b.textContent;
   b.textContent=b.dataset.label+(searching||total&&kind!=='all'?' '+total:'');
 }
 const filtered=searching||noticeView!=='all';
 noticeEl('Read').hidden=past||(filtered?(!data.actionsEnabled||!shown.some(x=>x.unread)):(!count&&Number(data.unread)<=rows.filter(x=>!x.seen).length));
 noticeEl('Read').textContent=filtered?'목록 읽음':'모두 읽음';
 noticeEl('More').hidden=!shown.some(x=>!x.live);
 noticeEl('Clean').textContent='이 기기에서 삭제 · '+shown.filter(x=>!x.live).length+'건';
 noticeEl('Total').textContent=(past?(searching?'지난 검색 ':'지난 알림 '):searching?'검색 ':'알림 ')+shown.length+'건';
 let learned=false;
 try{learned=localStorage.getItem(choiceKey()+':gestures')==='1'}catch{}
 noticeEl('Tip').hidden=learned||!shown.length||searching||past||noticeView!=='all';
 noticeEl('TipText').textContent='← 삭제'+(data.actionsEnabled?' · 읽음 →':'')+' · 길게 눌러 선택';
 noticeEl('Past').textContent=past?'최근 알림으로 돌아가기'+(searching?' '+NoticePolicy.filter(matches,'all').length+'건':''):
  (searching?'지난 알림 검색 결과 ':'지난 알림 보기  ')+NoticePolicy.filter(matches,'past').length+'건  ›';
 const extra=Math.max(0,Number(data.unread)-rows.filter(x=>!x.seen).length);
 noticeEl('Limit').textContent='최근 90일 · 최신 50건 기준'+(extra?' · 목록 밖 미확인 '+extra+'건':'');
 let day='';
 for(const x of shown){
   const section=pinned(x)?'상단 고정':x.unread?'안 읽은 알림 '+unreadTotal+'건':x.section;
   if(day!==section){
     day=section;
     const h=document.createElement('h3');h.className='noticeGroup';h.textContent=day;list.append(h);
   }
   list.append(noticeCard(x));
 }
 if(!shown.length){
   const empty=document.createElement('div');empty.className='noticeEmpty';
   empty.textContent=searching?'현재 분류에 검색 결과가 없습니다.':past?'지난 알림이 없습니다.':noticeView==='unread'?'모든 알림을 확인했습니다.':noticeView==='all'?'확인할 새 알림이 없습니다.':'해당 알림이 없습니다.';
   list.append(empty);
 }
 const tests=noticeEl('Tests');tests.replaceChildren();
 for(const x of rows.filter(x=>x.test&&!x.hidden&&!x.seen&&!x.archived))tests.append(noticeCard(x));
 if(focus)Array.from(noticePanel.querySelectorAll('[data-notice-focus]')).find(b=>b.dataset.noticeFocus===focus)?.focus({preventScroll:true});
}
let closeSwipedNotice=null;
noticePanel.addEventListener('pointerdown',e=>{
 if(!e.target.closest('.noticeSlide.revealed'))closeSwipedNotice?.();
},true);
noticePanel.addEventListener('close',()=>{closeSwipedNotice?.();NoticeCopy.clear()});
function swipeNotice(card,remove,x){
 const wrap=document.createElement('div'),action=document.createElement('button');
 wrap.className='noticeSlide';
 action.type='button';action.className='noticeSwipeDelete';action.textContent='삭제';
 action.disabled=true;action.tabIndex=-1;
 action.onclick=()=>remove.click();
 wrap.append(card,action);
 let start=null,opened=false,swiped=false;
 const reveal=76;
 function settle(open){
   opened=open;
   wrap.classList.remove('reading');
   action.disabled=!open;
   action.tabIndex=open?0:-1;
   wrap.classList.remove('dragging');
   wrap.classList.toggle('revealed',open);
   action.classList.remove('ready');
   action.textContent='삭제';
   wrap.style.setProperty('--shift',open?-reveal+'px':'0px');
   if(open)closeSwipedNotice=close;
   else if(closeSwipedNotice===close)closeSwipedNotice=null;
 }
 function close(){start=null;settle(false)}
 card.addEventListener('pointerdown',e=>{
   if(!e.isPrimary||e.button!==0||e.target.closest('.noticeRemove')||e.target.closest('.noticeMore')||(x&&selecting))return;
   swiped=false;
   start={id:e.pointerId,x:e.clientX,y:e.clientY,width:card.offsetWidth,offset:opened?reveal:0};
 });
 card.addEventListener('pointermove',e=>{
   if(!start||start.id!==e.pointerId)return;
   const dx=start.x-e.clientX,dy=Math.abs(start.y-e.clientY);
   if(!swiped){
     if(Math.max(Math.abs(dx),dy)<9)return;
     start.right=!opened&&dx<0;
     if(Math.abs(dx)<dy*1.35||(start.right&&(!x||x.test||!inboxData.actionsEnabled))){start=null;return}
     swiped=true;
     card.setPointerCapture(e.pointerId);
     wrap.classList.add('dragging');
   }
   if(start.right){
     start.distance=Math.min(114,Math.max(0,-dx));
     wrap.classList.add('reading');
     wrap.dataset.action=x.seen?'안 읽음':'읽음';
     wrap.style.setProperty('--shift',start.distance+'px');
     return;
   }
   const distance=Math.max(0,Math.min(start.width,start.offset+dx));
   start.distance=distance;
   wrap.style.setProperty('--shift',-distance+'px');
   const ready=distance>=start.width*.48;
   action.classList.toggle('ready',ready);
   const label=ready?'놓으면 삭제':'삭제';
   if(action.textContent!==label)action.textContent=label;
 });
 function finish(e){
   if(!start||start.id!==e.pointerId)return;
   const gesture=start;start=null;
   if(e.type!=='pointerup'){settle(opened);return}
   if(!swiped)return;
   if(gesture.right){settle(false);if(gesture.distance>=72)markItems([x.id],!x.seen);return}
   if(gesture.distance>=gesture.width*.48){settle(false);remove.click()}
   else settle(gesture.distance>=reveal/2);
 }
 for(const event of ['pointerup','pointercancel','lostpointercapture'])card.addEventListener(event,finish);
 card.addEventListener('click',e=>{
   if(!e.detail||e.target.closest('.noticeRemove'))return;
   if(swiped||opened){e.preventDefault();e.stopImmediatePropagation();if(!swiped)close();swiped=false}
 },true);
 return wrap;
}
let undoTimer,undoOwner;
const deletedNotices=new Map();
function clearNoticeUndo(){
 clearTimeout(undoTimer);
 deletedNotices.clear();
 noticeEl('Undo').hidden=true;
}
function rememberDismissal(rows,stamp){
 if(undoOwner!==noticeUid)clearNoticeUndo();
 undoOwner=noticeUid;
 for(const x of rows)deletedNotices.set(x.id,stamp);
 noticeEl('Undo').hidden=false;
 noticeEl('Deleted').textContent='알림 '+deletedNotices.size+'건을 삭제했습니다.';
 clearTimeout(undoTimer);
 undoTimer=setTimeout(clearNoticeUndo,7000);
}
noticeEl('Restore').onclick=()=>{
 if(undoOwner!==noticeUid||!inboxData){clearNoticeUndo();return}
 loadNoticeState();
 for(const [id,stamp] of deletedNotices){
   const state=noticeState[id];
   if(state?.removedAt===stamp){delete state.removed;delete state.removedAt}
 }
 if(!saveNoticeState()){loadNoticeState();return}
 clearNoticeUndo();updateNotices(inboxData);
};
function noticeCard(x){
 const card=document.createElement('article');
 card.className='noticeCard'+(x.unread?' fresh':'');
 const b=document.createElement('button');b.type='button';b.className='noticeOpen';b.dataset.noticeFocus=x.id;
 const content=NoticeCopy.render(x,card,b),title=content.title;
 b.onclick=async()=>{
   if(x.test){try{await noticeFetch({action:'read',id:x.id});note('테스트 알림을 확인했습니다.')}catch{note('확인 실패 · 다시 시도하세요.')}return}
   if(x.kind==='broadcast'){
     if(content.long){NoticeCopy.toggle(x.id);updateNotices(inboxData)}
     if(!x.seen)try{await noticeFetch({action:'read',id:x.id})}catch{note('읽음 처리 실패')}
     return;
   }
   noticePanel.close();
   if(!x.seen)noticeFetch({action:'read',id:x.id}).catch(()=>toast('읽음 처리 실패 · 연결 후 다시 확인하세요.'));
   loadPage(content.route,{force:true});
 };
 const remove=document.createElement('button');remove.className='noticeRemove';remove.textContent='×';remove.dataset.noticeFocus='remove-'+x.id;
 remove.setAttribute('aria-label',title+' 알림 삭제');
 remove.onclick=()=>dismissNotices([x],false);
 card.append(b,remove);
 noticeExtras(card,x,remove);
 NoticeCopy.mapLink(content.map,card);
 return swipeNotice(card,remove,x);
}
function dismissNotices(rows,confirmFirst=true){
 if(!rows.length||(confirmFirst&&!confirm('이 기기에서 알림 '+rows.length+'건을 삭제할까요? 거래와 일정 기록은 유지됩니다.')))return;
 loadNoticeState();
 const stamp=Date.now();
 for(const x of rows)noticeState[x.id]={...noticeState[x.id],removed:true,removedAt:stamp,created:x.time};
 if(!saveNoticeState()){loadNoticeState();return}
 rememberDismissal(rows,stamp);
 updateNotices(inboxData);
}
function showNoticeView(view){
 noticeView=view;refreshNoticeList();
}
noticeEl('Tabs').onclick=e=>{if(e.target.dataset.filter)showNoticeView(e.target.dataset.filter)};
noticeEl('Past').onclick=()=>showNoticeView(noticeView==='past'?'all':'past');
noticeEl('Clean').onclick=()=>{
 if(!inboxData)return;
 noticeEl('More').open=false;
 const rows=visibleNotices(NoticePolicy.group(inboxData.items,noticeState));
 dismissNotices(rows.filter(x=>!x.live));
 if(rows.some(x=>x.live))note('진행 중인 주문 알림은 목록 삭제에서 제외됩니다.');
};
// This schedule belongs to the browser installation, like the push permission.
async function quietTarget(){
 const store=await caches.open('sss-notice-preferences');
 return {store,key:new URL('quiet-hours',location.href).href};
}
let quietSaved=null,quietQueue=Promise.resolve();
const quietFields=['Mute','From','Until','Except'];
function lockQuietHours(locked){
 for(const name of quietFields)noticeEl(name).disabled=locked;
}
function renderQuietHours(){
 const pref=quietSaved;
 noticeEl('Mute').checked=pref.enabled;
 noticeEl('Hours').hidden=!pref.enabled;
 noticeEl('From').value=pref.from;
 noticeEl('Until').value=pref.until;
 noticeEl('Except').checked=pref.except;
 noticeEl('Applied').textContent=pref.enabled?'적용 중 · '+pref.from+' ~ '+pref.until+' (기기 시간)':'방해금지 꺼짐';
}
function loadQuietHours(){
 lockQuietHours(true);
 noticeEl('Applied').textContent='설정 확인 중…';
 quietQueue=quietQueue.then(async()=>{
   try{
     const {store,key}=await quietTarget();
     const response=await store.match(key);
     const pref=response?await response.json():{};
     quietSaved={enabled:pref.enabled===true,from:pref.from||'22:00',until:pref.until||'08:00',except:pref.except!==false};
     renderQuietHours();
     lockQuietHours(false);
   }catch{
     quietSaved=null;
     noticeEl('Applied').textContent='기기 저장소를 사용할 수 없습니다. 설정을 다시 열어 주세요.';
   }
 });
 return quietQueue;
}
function saveQuietHours(){
 if(!quietSaved)return;
 const next={enabled:noticeEl('Mute').checked,from:noticeEl('From').value,
  until:noticeEl('Until').value,except:noticeEl('Except').checked};
 if(!next.from||!next.until||next.from===next.until){
   renderQuietHours();
   note('시작과 종료를 서로 다른 시간으로 선택해 주세요. 기존 설정을 유지합니다.');
   return;
 }
 lockQuietHours(true);
 note('방해금지 설정 저장 중…');
 quietQueue=quietQueue.then(async()=>{
   try{
     const {store,key}=await quietTarget();
     await store.put(key,new Response(JSON.stringify(next)));
     quietSaved=next;
     note('방해금지 설정 · 이 기기에 저장 완료');
   }catch{
     note('저장 실패 · 기존 방해금지 설정으로 복원했습니다.');
   }finally{
     renderQuietHours();
     lockQuietHours(false);
   }
 });
 return quietQueue;
}
for(const name of quietFields)noticeEl(name).onchange=saveQuietHours;
function showNoticeSettings(show){
 if(show){void loadQuietHours();void readTestPush()}
 else if(noticeSettingsOpen)note('');
 resetSelection();noticeSettingsOpen=show;
 if(!show&&inboxData){
   loadNoticeState();
   updateNotices(inboxData);
 }
 noticeEl('Find').hidden=show;
 noticeEl('Home').hidden=show;noticeEl('Prefs').hidden=show;noticeEl('Settings').hidden=!show;
 noticeEl('Body').scrollTop=0;
 noticeEl('Enable').hidden=show||noticeEl('Toggle').disabled||!!noticeSub||localStorage.getItem(choiceKey())==='off';
 if(show)noticeEl('Back').focus();else noticeEl('Prefs').focus();
}
noticeEl('Prefs').onclick=()=>showNoticeSettings(true);
noticeEl('Back').onclick=()=>showNoticeSettings(false);
noticeEl('Enable').onclick=()=>{showNoticeSettings(true);noticeEl('Toggle').click()};

let noticeRequests=0,noticeRetry=0,noticeFailures=0,noticeQueue=Promise.resolve();
function noticeFetch(p={}){
 noticeRequests++;
 const task=noticeQueue.then(()=>requestInbox(p));
 noticeQueue=task.catch(()=>{});
 return task.finally(()=>noticeRequests--);
}
async function requestInbox(p){
 const seq=++noticeSeq;
 let {data,error}=await sb.rpc('sss_inbox',{p});
 if(error?.code==='PGRST202' && p.action!=='test') ({data,error}=await sb.rpc('sss_notices',{p}));
 if(error||!data)throw Error('알림 조회 실패');
 if(seq!==noticeSeq)return;
 const firstKey=!noticeKey&&data.key;
 noticeKey=data.key;
 if(firstKey&&noticeReady&&!noticeDeviceBusy)void inspectPush(true).catch(()=>{});
 if(openedNotice && noticeReady){
   const match=data.items.find(x=>x.kind+'.'+x.request_id===openedNotice);
   if(match&&!match.seen){
     if(p.action==='read'&&p.id===match.id)throw Error('알림 읽음 처리 실패');
     return requestInbox({action:'read',id:match.id});
   }
   openedNotice=null;
   const clean=new URL(location.href);clean.searchParams.delete('openedNotice');
   history.replaceState(history.state,'',clean);
 }
 if(noticeReady){
   loadNoticeState();
   updateNotices(data);
   if(p.action==='read')try{localStorage.setItem('sss-inbox-sync:'+noticeUid,String(Date.now()))}catch{}
 }
 return data;
}
function noticePoll(){
 if(!noticeReady||document.hidden||noticeRequests||navigator.onLine===false)return;
 clearTimeout(noticeRetry);
 noticeFetch().then(()=>{if(noticeFailures&&noticePanel.open&&noticeEl('Status').textContent.startsWith('알림 조회 실패'))note('');noticeFailures=0}).catch(()=>{
   if(++noticeFailures<=3)noticeRetry=setTimeout(noticePoll,2500*2**(noticeFailures-1));
   if(noticePanel.open)noticeEl('Status').textContent='알림 조회 실패 · 연결 후 다시 확인합니다.';
 });
}
function pushNeedsInstall(){
 return (/iPhone|iPad|iPod/.test(navigator.userAgent)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1))&&!installedSSS();
}
function pushAllowed(){
 return !pushNeedsInstall()&&'Notification' in window&&'PushManager' in window&&'serviceWorker' in navigator;
}
let pushVerified=false,pushPaused=false;
const offerKey=()=>choiceKey()+':hideOffer';
function bindOfferSetting(doc){
 const button=doc?.getElementById('offerSetting');
 if(!button||!noticeUid)return;
 const key=offerKey();
 try{
   button.setAttribute('aria-checked',String(localStorage.getItem(key)!=='1'));
   button.disabled=false;
 }catch{button.disabled=true;return}
 button.onclick=()=>{
   if(key!==offerKey())return;
   const enable=button.getAttribute('aria-checked')!=='true';
   try{
     if(enable){
       localStorage.removeItem(choiceKey()+':later');
       localStorage.removeItem(key);
       pushPaused=false;
     }else localStorage.setItem(key,'1');
     button.setAttribute('aria-checked',String(enable));
   }catch{toast('안내 표시 설정을 저장하지 못했습니다.')}
 };
}
function showPushOffer(doc=refreshFrame.contentDocument){
 const anchor=doc?.getElementById('homeError');
 if(!anchor)return;
 let box=doc.getElementById('sssPushOffer');
 if(box)box.hidden=true;
 if(!noticeReady||!noticeKey||pushPaused||noticeDeviceBusy)return;
 const install=pushNeedsInstall();
 if(!install&&!pushAllowed())return;
 const permission=install?'install':Notification.permission;
 if(permission==='granted'&&pushVerified)return;
 try{
   if(localStorage.getItem(offerKey())==='1'||localStorage.getItem(choiceKey())==='off'||Number(localStorage.getItem(choiceKey()+':later'))>Date.now())return;
 }catch{return}
 if(!box){
   box=doc.createElement('aside');
   box.id='sssPushOffer';
   box.setAttribute('aria-label','기기 알림 설정');
   box.innerHTML='<div><strong>체결·일정 알림</strong><p></p></div><div class="offer-buttons"><button type="button" class="btn btn-primary"></button><button type="button" class="btn">7일 후 다시</button></div>';
   anchor.before(box);
 }
 const [accept,later]=box.querySelectorAll('button');
 const blocked=permission==='denied',retry=permission==='granted';
 box.querySelector('p').textContent=install?'홈 화면에 앱을 추가한 뒤 알림을 켜세요.':
   blocked?'브라우저나 기기 설정에서 알림을 허용하세요.':
   retry?'이 기기의 알림 연결을 확인해 주세요.':'바로 받아보세요';
 accept.textContent=install?'설치 방법':blocked||retry?'알림 설정':'알림 허용';
 accept.disabled=false;
 accept.onclick=async()=>{
   if(install)return openInstallGuide();
   if(blocked||retry||Notification.permission!=='default'||noticeEl('Toggle').disabled)return openNotices(true);
   accept.disabled=true;
   await noticeEl('Toggle').onclick();
   showPushOffer(doc);
 };
 later.onclick=()=>{
   pushPaused=true;box.hidden=true;
   try{localStorage.setItem(choiceKey()+':later',String(Date.now()+7*86400000))}catch{}
 };
 box.hidden=false;
}
async function connectPush(){
 const bytes=Uint8Array.from(atob(noticeKey.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
 const sub=await noticeReg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:bytes});
 try{
   if(!noticeReady)throw Error();
   await noticeFetch({action:'subscribe',subscription:sub.toJSON(),key:noticeKey});
   if(!noticeReady)throw Error();
   localStorage.setItem('sss-notice-owner',noticeUid);
   localStorage.setItem(choiceKey(),'on');
   noticeSub=sub;
 }catch(error){
   await sub.unsubscribe().catch(()=>{});noticeSub=null;throw error;
 }
}
let deviceCheck=null;
function inspectPush(auto=false){
 if(deviceCheck)return deviceCheck;
 deviceCheck=checkPush(auto).finally(()=>{deviceCheck=null;showPushOffer()});
 return deviceCheck;
}
async function checkPush(auto){
 const toggle=noticeEl('Toggle'),enable=noticeEl('Enable'),diagnosis=noticeEl('Diagnosis');
 toggle.disabled=true;enable.hidden=true;noticeEl('Privacy').hidden=true;
 diagnosis.textContent='앱 내 알림 켜짐 · 기기 연결 확인 중';
 noticeEl('Help').textContent='아래에서 받을 일정 알림을 선택하세요. 내 발표 알림은 별도입니다. 7일 전 두 알림을 모두 켜면 발표자는 발표 안내 한 건만 받습니다.';
 if(!pushAllowed()){
   diagnosis.textContent=pushNeedsInstall()?'앱 내 알림 켜짐 · 홈 화면에 추가한 앱에서 푸시를 켜세요.':'앱 내 알림 켜짐 · 이 환경은 푸시를 지원하지 않습니다.';return;
 }
 if(!noticeKey){diagnosis.textContent='앱 내 알림 켜짐 · 푸시 서버 준비 중';return}
 if(Notification.permission==='denied'){diagnosis.textContent='앱 내 알림 켜짐 · 푸시 차단됨. 기기 설정에서 알림 권한을 허용하세요.';return}
 try{
   noticeReg=await navigator.serviceWorker.getRegistration();
   if(!noticeReg?.active)noticeReg=await Promise.race([navigator.serviceWorker.ready,new Promise(resolve=>setTimeout(()=>resolve(null),5000))]);
   if(!noticeReg?.active)throw Error();
   noticeSub=await noticeReg.pushManager.getSubscription();
   const owner=localStorage.getItem('sss-notice-owner'),choice=localStorage.getItem(choiceKey());
   if(auto&&NoticePolicy.automatic(Notification.permission,choice,owner,noticeUid)&&noticeReady){
     const uid=noticeUid;
     try{
       if(!noticeSub)await connectPush();
       else{
         // Re-register only a missing endpoint. Upserting a healthy one resets its privacy preference.
         const sub=noticeSub;
         const {data,error}=await sb.rpc('sss_device_detail',{ep:sub.endpoint,enabled:null});
         if(!noticeReady||uid!==noticeUid||sub!==noticeSub||localStorage.getItem(choiceKey())==='off')return;
         if(error?.message==='Device not registered'&&owner===uid){
           await noticeFetch({action:'subscribe',subscription:sub.toJSON(),key:noticeKey});
         }else if(error||typeof data!=='boolean')throw Error();
         localStorage.setItem('sss-notice-owner',uid);
       }
     }catch{
       pushVerified=false;
       diagnosis.textContent='자동 연결 실패 · 알림 설정에서 다시 연결하세요.';
       toggle.textContent='다시 연결';
       toggle.disabled=false;enable.hidden=noticeSettingsOpen;return;
     }
   }
   const on=!!noticeSub&&localStorage.getItem(choiceKey())!=='off'&&localStorage.getItem('sss-notice-owner')===noticeUid&&Notification.permission==='granted';
   pushVerified=on;
   toggle.textContent=on?'이 기기 알림 끄기':'이 기기 알림 켜기';
   toggle.disabled=false;
   enable.hidden=noticeSettingsOpen||on||choice==='off';
   diagnosis.textContent='앱 내 알림 켜짐 · '+(on?'기기 푸시 연결됨':Notification.permission==='default'?'푸시 권한 허용 필요':'기기 푸시 꺼짐');
   if(on&&noticePanel.open)await detailPreference();
 }catch{diagnosis.textContent='앱 내 알림 켜짐 · 기기 연결 확인 실패. 다시 열어 주세요.'}
}
let noticeLoadId=0;
async function openNotices(settings=false){
 const id=++noticeLoadId,load=noticeEl('Load');
 noticeEl('Toggle').disabled=true;noticeEl('Enable').hidden=true;
 if(!noticePanel.open)noticePanel.showModal();
 showNoticeSettings(settings===true);showNoticeView('all');
 note('');
 SssView.pending(load,'알림 확인 중…');
 try{
   await noticeFetch();
   if(id!==noticeLoadId)return;
   load.replaceChildren();
   await inspectPush(true);
 }catch{
   if(id!==noticeLoadId)return;
   SssView.failure(load,'알림 조회 실패 · 연결을 확인하세요.',()=>openNotices(noticeSettingsOpen));
   noticeEl('Diagnosis').textContent='서버 연결 확인 필요';
 }
}

async function detailPreference(enabled=null){
 const box=noticeEl('Detail'),sub=noticeSub;
 if(!sub||localStorage.getItem('sss-notice-owner')!==noticeUid)return;
 box.disabled=true;noticeEl('Toggle').disabled=true;
 try{
   const {data,error}=await sb.rpc('sss_device_detail',{ep:sub.endpoint,enabled});
   if(error||typeof data!=='boolean')throw Error();
   if(sub!==noticeSub)return;
   box.checked=data;noticeEl('Privacy').hidden=false;noticeEl('Diagnosis').textContent='앱 내 알림 켜짐 · 푸시 구독 확인 완료';
   if(enabled!==null)noticeEl('Status').textContent=data?'상세 알림을 켰습니다.':'기본 문구로 알립니다.';
 }catch{
   noticeEl('Diagnosis').textContent='푸시 서버 등록 확인 실패 · 네트워크와 구독을 확인하세요.';
   if(enabled!==null)box.checked=!enabled;
   noticeEl('Status').textContent='상세 알림 설정을 확인하지 못했습니다. 알림함을 다시 열어 확인하세요.';
 }finally{box.disabled=false;noticeEl('Toggle').disabled=false}
}
noticeEl('Detail').onchange=event=>detailPreference(event.target.checked);
async function removeNoticeDevice(){
 noticeEl('Privacy').hidden=true;
 if(!('serviceWorker' in navigator))return;
 const reg=await navigator.serviceWorker.getRegistration();
 const sub=await reg?.pushManager?.getSubscription();
 if(sub){
   try{await noticeFetch({action:'remove',endpoint:sub.endpoint})}finally{await sub.unsubscribe()}
 }
 localStorage.removeItem('sss-notice-owner');noticeSub=null;
}
noticeEl('Toggle').onclick=async()=>{
 if(noticeDeviceBusy)return;
 noticeDeviceBusy=true;
 const toggle=noticeEl('Toggle');toggle.disabled=true;
 try{
   if(pushVerified&&noticeSub&&localStorage.getItem('sss-notice-owner')===noticeUid&&Notification.permission==='granted'){
     localStorage.setItem(choiceKey(),'off');
     await removeNoticeDevice();note('이 기기 알림을 껐습니다.');
   }else{
     if(Notification.permission!=='granted'&&await Notification.requestPermission()!=='granted'){note('기기 알림 권한이 필요합니다.');return}
     if(noticeSub&&localStorage.getItem('sss-notice-owner')===noticeUid){
       localStorage.setItem(choiceKey(),'on');
       await inspectPush(true);
       if(!pushVerified)throw Error();
     }else{
       if(noticeSub){await noticeSub.unsubscribe();noticeSub=null}
       await connectPush();
     }
     note('이 기기에서 일정·매매 알림을 받습니다.');
   }
 }catch{note('알림 설정을 저장하지 못했습니다. 권한과 연결을 확인하세요.')}
 finally{noticeDeviceBusy=false;await inspectPush(true);updateDeviceLabel()}
};

let lastTestPush=0;
function displayTestPush(at){
 if(Number.isSafeInteger(at)&&at>lastTestPush&&at<=Date.now())lastTestPush=at;
 const receipt=noticeEl('Receipt');
 if(!receipt)return;
 receipt.textContent=lastTestPush?'이 기기에서 마지막 테스트 푸시 수신 · '+new Date(lastTestPush).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'})+' (한국 시간)':'이 기기의 테스트 푸시 수신 기록이 없습니다.';
}
async function readTestPush(){
 try{
   const cache=await caches.open('sss-notice-preferences');
   const key=new URL('last-test-push',location.href).href;
   const entry=await cache.match(key);
   displayTestPush(Number(await entry?.text()));
 }catch{displayTestPush(0)}
}
noticeEl('Test').onclick=async()=>{
 const button=noticeEl('Test');button.disabled=true;
 try{
   const result=await noticeFetch({action:'test'});
   noticeEl('Status').textContent=({queued:'발송 요청 완료 · 기기 수신 시각과 실제 알림 표시를 확인하세요.',inbox:'알림함에만 도착했습니다. 기기 알림을 켜 주세요.',empty:'테스트할 예정 일정이 없습니다.',wait:'1분 후 다시 시도하세요.'})[result?.test]||'알림함을 확인하세요.';
 }catch{noticeEl('Status').textContent='테스트를 요청하지 못했습니다.'}
 finally{button.disabled=false}
};
noticeEl('Read').onclick=async()=>{
 if(!inboxData)return;
 if(noticeQuery()||noticeView!=='all'){
   const ids=visibleNotices(NoticePolicy.group(inboxData.items,noticeState)).filter(x=>x.unread).map(x=>x.id);
   if(ids.length&&inboxData.actionsEnabled)await markItems(ids,true);
   return;
 }
 if(inboxData.unread>inboxData.items.filter(x=>!x.seen).length&&!confirm('목록에 보이지 않는 알림까지 모두 읽음 처리할까요?'))return;
 try{await noticeFetch({action:'read',id:'all'});note('모든 알림을 읽음 처리했습니다.')}catch{note('읽음 처리 실패 · 다시 시도하세요.')}
};
async function updateDeviceLabel(){
 bindOfferSetting(refreshFrame.contentDocument);
 const label=refreshFrame.contentDocument?.getElementById('deviceLabel');
 if(!label)return;
 try{
   if(!('Notification' in window && 'PushManager' in window && 'serviceWorker' in navigator)){
     label.dataset.state='unsupported';label.textContent='앱 내 알림만';return;
   }
   const reg=await navigator.serviceWorker.getRegistration();
   const sub=await reg?.pushManager?.getSubscription();
   const enabled=Notification.permission==='granted'&&sub&&localStorage.getItem(choiceKey())!=='off'&&localStorage.getItem('sss-notice-owner')===noticeUid;
   label.dataset.state=enabled?'on':Notification.permission==='denied'?'blocked':'off';
   label.textContent=enabled?'켜짐':Notification.permission==='denied'?'권한 차단':'꺼짐';
 }catch{label.textContent='상태 확인 필요'}
}
function startNotices(uid){
 StudyTools.init(uid);
 noticeUid=uid;noticeReady=true;loadNoticeState();
 async function bootPush(){
   try{
     if(localStorage.getItem('sss-notice-owner')&&localStorage.getItem('sss-notice-owner')!==uid)await removeNoticeDevice();
     const showNews=openedNotice?.startsWith('broadcast.');
     await noticeFetch();
     if(showNews){await openNotices();showNoticeView('news')}
     if(deviceCheck)await deviceCheck;
     updateDeviceLabel();
   }catch{noticePoll()}
 }
 bootPush();setInterval(noticePoll,60000);
 window.addEventListener('storage',e=>{
   if(e.key===noticeStore()&&inboxData){loadNoticeState();updateNotices(inboxData)}
   if(e.key==='sss-inbox-sync:'+uid)noticePoll();
   if(e.key===offerKey()){
     if(e.newValue===null)pushPaused=false;
     bindOfferSetting(refreshFrame.contentDocument);
     showPushOffer();
   }
 });
 window.addEventListener('pageshow',noticePoll);
 window.addEventListener('online',()=>{noticeFailures=0;noticePoll();if(!noticeDeviceBusy&&noticeReady&&pushAllowed()&&Notification.permission==='granted')inspectPush(true);updateDeviceLabel()});
 document.addEventListener('load',event=>{
   if(event.target?.tagName==='IFRAME'&&event.target===refreshFrame&&!deviceCheck)showPushOffer();
 },true);
 document.addEventListener('visibilitychange',()=>{
   if(document.hidden||!noticeReady||noticeDeviceBusy)return;
   if(noticeSettingsOpen)void readTestPush();
   if(pushAllowed()&&Notification.permission==='granted'&&!pushVerified)inspectPush(true);
   else showPushOffer();
   updateDeviceLabel();
 });
 navigator.serviceWorker?.addEventListener('controllerchange',noticePoll);
 document.addEventListener('visibilitychange',noticePoll);
 navigator.serviceWorker?.addEventListener('message',e=>{if(e.data==='sss-notices')noticePoll();else if(e.data?.type==='sss-test-push')displayTestPush(e.data.at)});
 window.addEventListener('message',e=>{if(e.origin===location.origin&&e.source===refreshFrame.contentWindow&&e.data==='sss-notices')noticePoll()});
}
