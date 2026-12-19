// The server sends at most 50 events. Keep event payloads in memory only.
const NoticePolicy=(()=>{
 const day=86400000;
 const date=t=>new Date(t+32400000).toISOString().slice(0,10);
 function group(items,state,now=Date.now()){
   const today=date(now),done=new Set(),rows=[];
   for(const x of items){
     const test=x.kind==='study_test',study=x.kind.startsWith('study_'),time=Date.parse(x.created);
     const news=['broadcast','signup','sync_alert','price_alert'].includes(x.kind);
     const oldStep=!study&&['pending','approved'].includes(x.kind)&&done.has(x.request_id);
     if(!study&&['approved','closed','filled','rejected'].includes(x.kind))done.add(x.request_id);
     const scheduled=(x.when_kst||'').slice(0,10).replaceAll('.','-');
     const ended=study&&/^\d{4}-\d{2}-\d{2}$/.test(scheduled)&&scheduled<today;
     const firstRead=state[x.id]?.read||time;
     const expired=x.seen&&now-firstRead>=(x.kind==='rejected'?7:3)*day;
     const live=['pending','approved'].includes(x.kind)&&!oldStep;
     const archived=ended||oldStep||(!live&&(expired||now-time>=30*day));
     const hidden=!!state[x.id]?.removed;
     const stamp=date(time);
     rows.push({...x,test,study,news,time,live,archived,hidden,unread:!hidden&&!archived&&!test&&!x.seen,
       section:stamp===today?'오늘':stamp===date(now-day)?'어제':'이전'});
   }
   return rows;
 }
 function elapsed(time,now=Date.now()){
   const mins=Math.floor((now-time)/60000);
   return mins<1?'방금 전':mins<60?mins+'분 전':mins<1440?Math.floor(mins/60)+'시간 전':Math.floor(mins/1440)+'일 전';
 }
 function filter(rows,tab){
   return rows.filter(x=>!x.hidden&&!x.test&&(tab==='past'?x.archived:!x.archived&&
     (tab==='all'||(tab==='unread'&&x.unread)||(tab==='study'&&x.study)||(tab==='trade'&&!x.study&&!x.news)||(tab==='news'&&x.news))));
 }
 function automatic(permission,choice,owner,uid){
   return permission==='granted'&&choice!=='off'&&!!uid&&(!owner||owner===uid);
 }
 return {group,filter,elapsed,automatic};
})();
