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
  async function update(request) {
    button.disabled=true;
    if (request || status.querySelector('.view-error')) SssView.pending(status,'조회 상태 확인 중…');
    try {
      let data=await read(request);
      bar.hidden=false;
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
      if (request || queued) await reloadHomeDashboard();
      const stamp=new Date(data.checked_at).toLocaleString('ko-KR',{
        timeZone:'Asia/Seoul',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'
      });
      document.getElementById('tradeSyncDetail').textContent='마지막 매매 조회 '+stamp+' · 매일 20:30 자동 조회';
      status.textContent=globalThis.SssPerformance?.freshness(data.checked_at,'toss')?'매매내역 갱신 지연':'';
    } catch {
      bar.hidden=false;SssView.failure(status,'조회 상태를 확인할 수 없습니다.',()=>update(false));
    } finally {button.disabled=false;}
  }
  button.onclick=()=>update(true);
  return update(false);
}
