'use strict';
function filterAuditEvents(events,source,action){
  return events.filter(row=>(!source||row.source_table===source)&&(!action||row.operation===action));
}

function setupOperations(historyOnly){
  if(!currentUserIsAdmin)return;
  const box=document.getElementById('ops');
  const sourceFilter=document.getElementById('auditSource');
  const actionFilter=document.getElementById('auditAction');
  const sources={members:'참여자',trades:'매매',settlements:'결산',annual_settlements:'연말 결산',study_fees:'회비',study_expenses:'지출',schedules:'일정',presentations:'발표',picks:'탑픽',trade_accounts:'거래 계정'};
  const actions={INSERT:'등록',UPDATE:'수정',DELETE:'삭제'};
  let events=null, stale=false;
  function render(){
    const audit=document.getElementById('opsAudit'),list=document.getElementById('opsEvents');
    list.replaceChildren();
    if(!events){audit.textContent='변경 이력을 조회하지 못했습니다. 다시 확인하세요.';return}
    const matches=filterAuditEvents(events,sourceFilter.value,actionFilter.value);
    audit.textContent=matches.length?'최근 변경 '+events.length+'건 중 '+matches.length+'건 표시':
      events.length?'선택한 조건의 변경 이력이 없습니다.':'최근 변경 이력이 없습니다.';
    if(stale)audit.textContent='조회 실패 · 이전 이력 · '+audit.textContent;
    for(const event of matches){
      const li=document.createElement('li');
      const source=sources[event.source_table]||event.source_table;
      const action=actions[event.operation]||event.operation;
      li.textContent=[source,action,new Date(event.changed_at).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'})].join(' · ');
      const detail=document.createElement('details');
      const summary=document.createElement('summary');summary.textContent='기록 상세';
      detail.append(summary,'대상 '+(event.row_id||'—')+' · 작업자 '+(event.actor||'시스템'));
      li.append(detail);
      list.append(li);
    }
  }
  async function refresh(){
    const button=document.getElementById('opsRefresh');
    if(button.disabled||!currentUserIsAdmin)return;
    const status=document.getElementById('opsStatus'),audit=document.getElementById('opsAudit');
    const list=document.getElementById('opsEvents');
    sourceFilter.disabled=actionFilter.disabled=true;
    button.disabled=true;SssView.pending(status,'운영 상태와 변경 이력 조회 중…');
    try{
      const [ledger,account,history]=await Promise.allSettled([
        fetchAllTrades(),sb.rpc('sss_toss_money'),sb.rpc('sss_recent_changes')
      ]);
      if(!currentUserIsAdmin){box.hidden=true;return}
      const money=account.value?.data;
      const checked=Date.parse(money?.checked);
      status.textContent=[
        navigator.onLine?'온라인':'오프라인',
        ledger.status==='fulfilled'?'거래 '+ledger.value.length+'건':'거래 조회 실패',
        account.status==='rejected'||account.value?.error?'토스 조회 실패':Number.isFinite(checked)?
          '토스 기준 '+new Date(checked).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'}):'토스 자료 없음',
        typeof Notification==='undefined'?'알림 미지원':({granted:'알림 허용',denied:'알림 차단',default:'알림 미설정'})[Notification.permission]
      ].join(' · ');
      if(history.value?.error||!Array.isArray(history.value?.data)){
        stale=true;
        SssView.failure(audit,events?'조회 실패 · 이전 이력입니다.':'변경 이력을 조회하지 못했습니다.',refresh);
        return false;
      }
      stale=false;
      events=history.value.data;
      const selected=sourceFilter.value;
      sourceFilter.replaceChildren(new Option('전체',''));
      for(const table of new Set((events||[]).map(event=>event.source_table))){
        sourceFilter.add(new Option(sources[table]||table,table,false,table===selected));
      }
      render();
      return ledger.status==='fulfilled' && account.status==='fulfilled' && !account.value?.error;
    }catch{
      SssView.failure(status,'운영 상태를 조회하지 못했습니다.',refresh);
      return false;
    }finally{
      button.disabled=false;
      sourceFilter.disabled=actionFilter.disabled=!events?.length;
    }
  }
  sourceFilter.onchange=actionFilter.onchange=render;
  document.getElementById('opsRefresh').onclick=refresh;
  box.hidden=false;
  // Opening the history page queues a toggle even when the first read is already done.
  let opening=historyOnly && !box.open;
  box.ontoggle=()=>{
    if(opening){opening=false;return}
    if(box.open)refresh();
  };
  if(historyOnly){
    box.open=true;
    return refresh();
  }
}
