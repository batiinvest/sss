const StudyTools=(()=>{
 let owner='';
 function init(uid){owner=uid||''}
 function key(){return 'sss:saved:'+owner}
 function saved(){
  try{const list=JSON.parse(localStorage.getItem(key())||'[]');return owner&&Array.isArray(list)?list.filter(x=>x&&typeof x.route==='string'&&/^(top-picks|presentations)\?/.test(x.route)&&typeof x.label==='string'):[]}
  catch{return []}
 }
 function toggle(route,label){
  if(!owner)return false;
  const rows=saved(),active=rows.some(x=>x.route===route);
  const next=rows.filter(x=>x.route!==route);
  if(!active)next.unshift({route,label});
  try{localStorage.setItem(key(),JSON.stringify(next));return !active}
  catch{toast('즐겨찾기를 저장하지 못했습니다.');return active}
 }
 function star(button,route,label){
  const paint=on=>{
   button.setAttribute('aria-pressed',String(on));
   button.setAttribute('aria-label',label+(on?' 즐겨찾기 해제':' 즐겨찾기 추가'));
   button.textContent=button.classList.contains('uxStar')?(on?'★':'☆'):(on?'★ 저장됨':'☆ 즐겨찾기');
  };
  paint(saved().some(x=>x.route===route));
  button.onclick=()=>paint(toggle(route,label));
 }
 function routeURL(route){return new URL('app.html#'+route,location.href).href}
 async function share(title,text,route){
  const url=routeURL(route);
  if(navigator.share)try{await navigator.share({title,text,url});return}catch(e){if(e.name==='AbortError')return}
  const value=text+'\n'+url;
  try{await navigator.clipboard.writeText(value);toast('공유할 내용을 복사했습니다.')}
  catch{window.prompt('복사해서 공유하세요.',value)}
 }
 function ical(s,title){
  const clean=x=>String(x||'').replace(/\\/g,'\\\\').replace(/\r\n?|\n/g,'\\n').replace(/[,;]/g,c=>'\\'+c);
  const utc=d=>d.toISOString().replace(/[-:]/g,'').replace(/\.\d{3}/,'');
  const date=s.event_date.replaceAll('-','');
  const start=s.event_time?'DTSTART:'+utc(new Date(s.event_date+'T'+s.event_time+'+09:00')):'DTSTART;VALUE=DATE:'+date;
  const lines=['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//SSS//Study//KO','BEGIN:VEVENT',
   'UID:'+clean(s.id)+'@batiinvest.github.io','DTSTAMP:'+utc(new Date()),start,
   'SUMMARY:'+clean(title),'LOCATION:'+clean(s.location),'URL:'+routeURL('schedule-calendar?schedule='+encodeURIComponent(s.id)),'END:VEVENT','END:VCALENDAR'];
  return lines.map(line=>{
   let n=0,out='';
   for(const ch of line){const len=new TextEncoder().encode(ch).length;if(n+len>75){out+='\r\n ';n=1}out+=ch;n+=len}
   return out;
  }).join('\r\n')+'\r\n';
 }
 function calendar(s,title){
  const file=new Blob([ical(s,title)],{type:'text/calendar;charset=utf-8'});
  const a=document.createElement('a');a.href=URL.createObjectURL(file);a.download='SSS-'+s.event_date+'.ics';
  document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(a.href),60000);
  toast('캘린더 파일을 열어 일정을 추가하세요.');
 }
 function hasPin(id){try{return localStorage.getItem(key()+':pin:'+id)==='1'}catch{return false}}
 function pin(id){
  if(!owner)return;
  try{const k=key()+':pin:'+id;if(hasPin(id))localStorage.removeItem(k);else localStorage.setItem(k,'1')}
  catch{toast('고정을 저장할 수 없습니다.')}
 }
 return {init,saved,toggle,star,share,ical,calendar,pin,hasPin};
})();
