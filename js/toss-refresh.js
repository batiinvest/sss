'use strict';
function setupTossRefresh() {
  const bar=document.getElementById('tossRefreshBar');
  const button=document.getElementById('tossRefreshButton');
  const status=document.getElementById('tossRefreshStatus');
  if (!bar || !button || !status || button.onclick) return;
  const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  async function read(request) {
    const {data,error}=await sb.rpc('sss_toss_refresh',{p_request:request});
    if (error || !data?.checked_at) throw Error('unavailable');
    return data;
  }
  let stampSeen;
  async function update(request) {
    if(button.disabled)return;
    button.disabled=true;
    bar.hidden=false;
    SssView.pending(status,'조회 상태 확인 중…');
    try {
      let data=await read(request);
      const queued=data.pending;
      for(let i=0; data.pending && i<18; i++) {
        SssView.pending(status,'토스 매매내역 조회 대기 중…');
        await wait(5000);
        data=await read(false);
      }
      if (data.pending) {
        status.textContent='요청 대기 중 · 서버 연결 후 처리됩니다.';
        return;
      }
      if (request || queued || (stampSeen && stampSeen!==data.checked_at)) {
        const ok=await reloadHomeDashboard();
        if(ok===false)throw Error('refresh failed');
        if(request)globalThis.toast?.('매매내역 갱신 완료');
      }
      stampSeen=data.checked_at;
      const stamp=new Date(data.checked_at).toLocaleString('ko-KR',{
        timeZone:'Asia/Seoul',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'
      });
      document.getElementById('tradeSyncDetail').textContent='마지막 매매 조회 '+stamp+' · 앱 주문은 접수 후 자동 확인 · 전체 대조는 매일 20:30 예약';
      status.textContent=globalThis.SssPerformance?.freshness(data.checked_at,'toss')?'매매내역 갱신 지연':'';
    } catch {
      SssView.failure(status,'조회 상태를 확인할 수 없습니다.',()=>update(false));
    } finally {button.disabled=false;}
  }
  button.onclick=()=>update(true);
  async function checkLedger(){
    if(document.hidden||window.frameElement?.style.display==='none'||button.disabled)return;
    try{
      const latest=await read(false);
      if(!button.disabled&&latest.checked_at!==stampSeen)await update(false);
    }catch{}
  }
  setInterval(checkLedger,30000);
  document.addEventListener('visibilitychange',checkLedger);
  return update(false);
}
