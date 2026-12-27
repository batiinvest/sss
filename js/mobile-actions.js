// Notification controls use event IDs only; contents stay in memory.
const chosen=new Set();
let selecting=false;
const localFlag=(type,id)=>'sss:'+noticeUid+':'+type+':'+id;
function pinned(x){try{return localStorage.getItem(localFlag('pin',x.id))==='1'}catch{return false}}
function resetSelection(){chosen.clear();selecting=false}
function selectionBar(rows){
 for(const id of chosen)if(!rows.some(x=>x.id===id))chosen.delete(id);
 const bar=noticeEl('Batch');
 bar.hidden=!selecting;
 noticeEl('Read').closest('.noticeTools').hidden=selecting;
 noticeEl('Pick').hidden=!rows.length||selecting;
 noticeEl('BatchCount').textContent=chosen.size+'건 선택';
 noticeEl('BatchRead').disabled=!chosen.size||!inboxData.actionsEnabled;
 noticeEl('BatchDelete').disabled=!chosen.size;
 noticeEl('BatchCancel').onclick=()=>{resetSelection();updateNotices(inboxData)};
 noticeEl('Pick').onclick=()=>{selecting=true;updateNotices(inboxData)};
 noticeEl('BatchRead').onclick=()=>markItems([...chosen],true);
 noticeEl('BatchDelete').onclick=()=>{
  const targets=rows.filter(x=>chosen.has(x.id));
  if(targets.length&&confirm('선택한 알림 '+targets.length+'건을 이 기기에서 삭제할까요?')){
   resetSelection();dismissNotices(targets,false)
  }
 };
}
function chooseItem(x){
 selecting=true;
 if(chosen.has(x.id))chosen.delete(x.id);else chosen.add(x.id);
 updateNotices(inboxData);
}
async function markItems(ids,seen){
 if(!ids.length)return;
 try{
  const data=await noticeFetch({action:'mark',ids,seen});
  if(!data?.actionsEnabled)throw Error();
  if(!seen){
   loadNoticeState();
   for(const id of ids)if(noticeState[id])delete noticeState[id].read;
   saveNoticeState();
  }
  resetSelection();updateNotices(data);
  note(ids.length+'건을 '+(seen?'읽음':'안 읽음')+'으로 표시했습니다.');
  localStorage.setItem('sss-inbox-sync:'+noticeUid,String(Date.now()));
 }catch{note('처리 실패 · 연결을 확인하세요.')}
}
function noticeExtras(card,x,remove){
 if(x.test)return;
 const open=card.querySelector('.noticeOpen');
 if(selecting){
  open.setAttribute('aria-pressed',String(chosen.has(x.id)));
  open.onclick=()=>chooseItem(x);
  card.classList.add('choosing');
  remove.hidden=true;return;
 }
 let timer,origin;
 function stop(){clearTimeout(timer);origin=null}
 open.addEventListener('pointerdown',e=>{
  if(!e.isPrimary||e.button!==0)return;
  origin=[e.clientX,e.clientY];
  timer=setTimeout(()=>{if(open.isConnected&&noticePanel.open){stop();chooseItem(x)}},520);
 });
 open.addEventListener('pointermove',e=>{if(origin&&Math.hypot(e.clientX-origin[0],e.clientY-origin[1])>8)stop()});
 for(const event of ['pointerup','pointercancel','lostpointercapture','pointerleave'])open.addEventListener(event,stop);
 open.oncontextmenu=e=>e.preventDefault();
 const menu=document.createElement('details');
 menu.className='noticeMore';
 const summary=document.createElement('summary');summary.textContent='•••';summary.setAttribute('aria-label','알림 더보기');
 menu.append(summary);
 const action=(name,fn)=>{
  const button=document.createElement('button');button.type='button';button.textContent=name;
  button.onclick=()=>{menu.open=false;fn()};menu.append(button)
 };
 const due=inboxData.later?.[x.id];
 if(due){
  const badge=document.createElement('small');
  badge.className='noticeDue';badge.textContent='다시 알림 예약 · '+new Date(due).toLocaleString('ko-KR',{month:'long',day:'numeric',weekday:'short',hour:'numeric',minute:'2-digit'});
  badge.prepend(NoticeCopy.icon('clock'));open.append(badge);
 }
 if(pinned(x))open.querySelector('small').prepend(NoticeCopy.icon('pin'),'고정 · ');
 action(pinned(x)?'고정 해제':'상단 고정',()=>{
  try{const key=localFlag('pin',x.id);if(pinned(x))localStorage.removeItem(key);else localStorage.setItem(key,'1');updateNotices(inboxData)}
  catch{note('고정을 저장하지 못했습니다.')}
 });
 if(inboxData.actionsEnabled){
  action(x.seen?'안 읽음 표시':'읽음 표시',()=>markItems([x.id],!x.seen));
  if(!x.archived&&x.kind!=='study_cancel')action('다시 알림',()=>showLater(x));
  if(due)action('예약 취소',()=>setLater(x));
 }
 action('선택',()=>chooseItem(x));
 action('삭제',()=>remove.click());
 remove.hidden=true;
 card.append(menu);
}
async function setLater(x,due){
 try{
  if(due&&(!Number.isFinite(+due)||+due<Date.now()+45000||+due>Date.now()+30*86400000)){
   noticeEl('LaterError').textContent='1분 이후부터 30일 이내로 선택하세요.';return;
  }
  const saved=await noticeFetch({action:due?'later':'cancelLater',id:x.id,due:due?.toISOString()});
  if(!saved?.actionsEnabled)throw Error();
  noticeEl('Later').close();note(due?'다시 알림을 예약했습니다.':'다시 알림을 취소했습니다.');
 }catch{if(noticeEl('Later').open)noticeEl('LaterError').textContent='예약 실패 · 일정 시작 전인지 확인하세요.';else note('처리하지 못했습니다.')}
}
function showLater(x){
 const dialog=noticeEl('Later'),field=noticeEl('When');
 noticeEl('LaterError').textContent='';
 field.value='';
 noticeEl('Hour').onclick=()=>setLater(x,new Date(Date.now()+3600000));
 noticeEl('Tomorrow').onclick=()=>{const d=new Date();d.setDate(d.getDate()+1);d.setHours(9,0,0,0);setLater(x,d)};
 noticeEl('Reserve').onclick=()=>setLater(x,new Date(field.value));
 dialog.showModal();
}
noticePanel.addEventListener('close',resetSelection);
function bindMobileGestures(doc){
 if(doc.documentElement.dataset.sssGestures)return;
 doc.documentElement.dataset.sssGestures='1';
 const mobile=()=>matchMedia('(max-width:768px)').matches;
 const heads='.app-sheet-handle,.app-sheet-head,.detail-head,#presEditModalTitle,#pick-modal-title,#noticePanel header,#pwaGuide header';
 const style=doc.createElement('style');
 style.textContent='@media(max-width:768px){:is('+heads+'){touch-action:none;user-select:none;-webkit-user-select:none}}';
 doc.head.append(style);
 let start;
 const tabs=['schedule-calendar','presentations?view=prepare','presentations?view=history'];
 function begin(target,x,y){
  start=null;
  if(!mobile()||target.closest('button,input,select,textarea,a,summary,[contenteditable],canvas,video,svg,[role=slider]'))return;
  const head=target.closest(heads);
  if(head){
   const root=head.closest('.app-sheet,dialog,.detail-overlay,#presEditModal,#pickModal');
   if(!root)return;
   const panel=root.querySelector('.app-sheet-panel,.detail-panel,.modal-box')||root;
   start={x,y,root,panel};return;
  }
  if(doc===document||!['schedule-calendar','presentations'].includes(currentPage)||x<26||x>doc.documentElement.clientWidth-26)return;
  if(target.closest('dialog,[role=dialog],.detail-overlay,.app-sheet,table,.chart')||
    [...doc.querySelectorAll('dialog[open],[role=dialog],.detail-overlay')].some(el=>el.getClientRects().length&&doc.defaultView.getComputedStyle(el).visibility!=='hidden'))return;
  for(let p=target;p&&p!==doc.body;p=p.parentElement)
   if(p.scrollWidth>p.clientWidth+4&&/auto|scroll/.test(doc.defaultView.getComputedStyle(p).overflowX))return;
  start={x,y,route:currentRoute};
 }
 function reset(){
  if(start?.panel)start.panel.style.removeProperty('translate');
  start=null;
 }
 function move(x,y){
  if(!start)return;
  const dx=x-start.x,dy=y-start.y;
  if(start.panel){
   if(Math.abs(dx)>24&&Math.abs(dx)>Math.abs(dy))return reset();
   start.panel.style.translate='0 '+Math.max(0,Math.min(180,dy))+'px';
  }else if(Math.abs(dy)>14&&Math.abs(dy)>Math.abs(dx)*.65)reset();
 }
 function finish(x,y){
  if(!start)return;
  const {root,route}=start,dx=x-start.x,dy=y-start.y;
  reset();
  if(root){
   if(dy<76||dy<Math.abs(dx)*1.4)return;
   if(root.tagName==='DIALOG')root.close();
   else root.querySelector('.app-sheet-close,.detail-close,button[onclick*="closePresEditModal"],button[onclick*="ModalPick.close"],.app-sheet-backdrop')?.click();
  }else if(Math.abs(dx)>74&&Math.abs(dx)>Math.abs(dy)*1.7&&route===currentRoute){
   const index=currentPage==='schedule-calendar'?0:normalizeRoute(route).params.get('view')==='prepare'?1:2;
   const next=tabs[index+(dx<0?1:-1)];
   if(next)loadPage(next);
  }
 }
 doc.addEventListener('touchstart',e=>{reset();if(e.touches.length===1)begin(e.target,e.touches[0].clientX,e.touches[0].clientY)},{passive:true});
 doc.addEventListener('touchmove',e=>{if(e.touches.length===1)move(e.touches[0].clientX,e.touches[0].clientY);else reset()},{passive:true});
 doc.addEventListener('touchend',e=>{if(e.changedTouches.length)finish(e.changedTouches[0].clientX,e.changedTouches[0].clientY)},{passive:true});
 doc.addEventListener('touchcancel',reset);
 doc.addEventListener('pointerdown',e=>{if(e.pointerType==='mouse'&&e.button===0)begin(e.target,e.clientX,e.clientY)});
 doc.addEventListener('pointermove',e=>{if(e.pointerType==='mouse'&&e.buttons===1)move(e.clientX,e.clientY)});
 doc.addEventListener('pointerup',e=>{if(e.pointerType==='mouse')finish(e.clientX,e.clientY)});
 doc.addEventListener('pointercancel',e=>{if(e.pointerType==='mouse')reset()});
}
bindMobileGestures(document);
document.querySelector('.mobile-bottom-nav')?.addEventListener('click',e=>{
 const tab=e.target.closest('button.active');
 if(!tab)return;
 const doc=document.getElementById('page-frame')?.contentDocument;
 if(!doc||!doc.scrollingElement)return;
 const scrollers=[...new Set([doc.scrollingElement,doc.body,doc.documentElement,...doc.querySelectorAll('main,.main,.layout')])].filter(el=>el?.scrollTop>0);
 if(!scrollers.length&&tab.getAttribute('aria-current')==='location')return;
 if(!scrollers.length&&tab.dataset.page!==currentPage&&currentPage!=='presentations')return;
 e.preventDefault();e.stopImmediatePropagation();
 for(const area of scrollers)area.scrollTo({top:0,behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});
},true);

function decorateResults(){
 const box=document.getElementById('globalSearchResults');
 for(const row of box.querySelectorAll('button[data-route]')){
  const wrap=document.createElement('div');wrap.className='uxSavedRow';
  const star=document.createElement('button');star.type='button';star.className='uxStar';
  row.replaceWith(wrap);wrap.append(row,star);
  StudyTools.star(star,row.dataset.route,row.dataset.label);
  star.addEventListener('click',()=>{if(document.getElementById('globalSearchInput').value.trim().length<2)renderRecentSearches()});
 }
 const chips=document.getElementById('searchChips');
 chips.replaceChildren();
 const groups=[...box.querySelectorAll('.search-section-title')];
 if(groups.length<2)return;
 for(const group of [null,...groups]){
  const button=document.createElement('button');button.type='button';button.textContent=group?.textContent||'전체';
  button.setAttribute('aria-pressed',String(!group));
  button.onclick=()=>{
   for(const chip of chips.children)chip.setAttribute('aria-pressed',String(button===chip));
   let heading;
   for(const el of box.children){
    if(el.classList.contains('search-section-title'))heading=el;
    el.hidden=!!group&&group!==heading;
   }
   box.scrollTop=0;
  };
  chips.append(button);
 }
}
function savedRows(){
 const box=document.getElementById('globalSearchResults'),saved=StudyTools.saved();
 if(!saved.length)return;
 box.querySelector('.search-empty')?.remove();
 const fragment=document.createDocumentFragment(),title=document.createElement('div');
 title.className='search-section-title';title.textContent='즐겨찾기';fragment.append(title);
 for(const item of saved){
  const row=document.createElement('button');row.type='button';row.className='search-result-row';
  row.dataset.label=item.label;row.dataset.route=item.route;
  const icon=document.createElement('span');icon.textContent=item.route.startsWith('presentations')?'▤':'◇';
  const label=document.createElement('strong');label.textContent=item.label;row.append(icon,label);fragment.append(row);
 }
 box.prepend(fragment);
}
