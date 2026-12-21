'use strict';
function setupTossAdmin() {
  const el = id => document.getElementById('toss-'+id);
  const fmt = v => v == null ? '—' : Number(v).toLocaleString('ko-KR',{maximumFractionDigits:6});
  const status = text => { el('status').textContent = text; };
  let handle, file, plan, busy=false, modified=0;
  function table(target, headers, rows) {
    const table = el(target);
    table.replaceChildren();
    const head = table.createTHead().insertRow();
    for (const h of headers) {
      const th=document.createElement('th');
      th.textContent=h;
      head.append(th);
    }
    const body=table.createTBody();
    for (const cells of rows) {
      const tr=body.insertRow();
      for (const value of cells) {
        const cell=tr.insertCell();
        if (value instanceof HTMLButtonElement) cell.append(value);
        else cell.textContent=value;
      }
    }
  }
  function lock(value) {
    busy=value;
    el('open').disabled=value;
    for (const button of el('pairs').querySelectorAll('button')) button.disabled=value;
    el('save').disabled=value || !plan?.rows.some(r=>!r.reason);
  }
  function clear() {
    plan=file=handle=null;
    modified=0;
    el('result').hidden=true;
    for (const t of ['assets','orders','summary','pairs']) el(t).replaceChildren();
    status('PC 조회 창에서 저장한 sss-toss.json을 선택하세요.');
  }
  async function compare(snapshot) {
    if (!await isAdmin() || !await corporateBackendAvailable()) throw Error('관리자 로그인과 DB 연결을 확인하세요.');
    const [positions,ideas,people,history]=await Promise.all([
      fetchTradePositions(),fetchAllPicks({}, {strict:true}),fetchMembers({strict:true}),
      sb.from('trades').select('id,member_id,pick_id,trade_type,traded_at,note,price,quantity',{count:'exact'})
        .gte('traded_at',new Date(Date.parse(snapshot.asOf)-32*86400000).toISOString())
    ]);
    if (history.error || history.count!==history.data.length || positions.length>=1000 || ideas.length>=1000) throw Error('전체 기록을 확인할 수 없어 등록을 중지했습니다.');
    return TossSync.reconcile(snapshot,positions,ideas,history.data,people);
  }
  function render() {
    const {assets,rows}=plan;
    const count=rows.filter(r=>!r.reason).length;
    el('summary').textContent = new Date(file.asOf).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'})+' 기준 · 원화 매수 가능 금액 '+fmt(file.buyingPower)+'원 · 수량 불일치 '+assets.filter(a=>a.currency!=='USD' && a.local!==a.broker).length+'종목';
    table('assets',['종목','토스 수량','SSS 수량','차이','토스 평단','SSS 평단','현재가'],assets.map(a=>{
      const kr=a.currency!=='USD';
      return [a.name+' ('+a.symbol+')',fmt(a.broker),kr?fmt(a.local):'—',kr?fmt(a.broker-a.local):'해외',fmt(a.average),kr&&a.local?fmt(a.cost/a.local):'—',fmt(a.last)];
    }));
    el('switches').hidden=!plan.switches.length;
    table('pairs',['담당 회원','전량 매도','신규 매수','처리'],plan.switches.map(pair=>{
      const button=document.createElement('button');
      button.className='btn btn-primary';
      button.textContent=pair.sell.existingSale?'매수만 등록':'교체 등록';
      button.onclick=()=>run(()=>registerSwitch(pair));
      return [pair.sell.owner,(pair.sell.existingSale?'[등록됨] ':'')+describe(pair.sell),describe(pair.buy),pair.reason || button];
    }));
    table('orders',['체결일','종목','구분','수량','단가','수수료','세금','담당자','처리'],rows.map(({o,a,reason,owner})=>[
      Number.isFinite(Date.parse(o.at))?TossSync.day(o.at):'—',a.name,o.side==='BUY'?'매수':o.side==='SELL'?'매도':'—',fmt(o.quantity),fmt(o.price),fmt(o.commission),fmt(o.tax),owner||'—',reason||'등록 가능'
    ]));
    el('save').textContent = '일반 매매 '+count+'건 등록';
    el('result').hidden=false;
    status('최근 30일 종료 주문 중 체결 '+rows.length+'건 · 검토 필요 '+rows.filter(r=>r.reason && r.reason!=='등록 완료').length+'건'+(handle?' · 파일 변경 자동 확인 중':''));
  }
  async function read(f) {
    if (f.size>5000000) throw Error('조회 파일이 너무 큽니다.');
    let snapshot;
    try { snapshot=JSON.parse(await f.text()); } catch { throw Error('JSON 조회 파일을 확인하세요.'); }
    if (snapshot?.format!=='sss-toss-1' || !Number.isFinite(Date.parse(snapshot.asOf))) throw Error('SSS 토스 조회 파일을 선택하세요.');
    SssView.pending(el('status'),'장부와 계좌 내역 대조 중…');
    plan=await compare(snapshot);
    file=snapshot;
    modified=f.lastModified;
    render();
  }
  async function run(action) {
    if (busy) return;
    lock(true);
    try { await action(); }
    catch(e) { clear(); status(e.name==='AbortError'?'선택을 취소했습니다.':'처리 중단 · '+e.message); }
    finally { lock(false); }
  }
  el('toggle').hidden=false;
  let checking=false;
  async function refreshWorker(background=false) {
    if (checking || el('panel').hidden || document.hidden) return;
    checking=true;
    if(!background)SssView.pending(el('live'),'토스 동기화 상태 조회 중…');
    try {
      const data=await corporateRpc('sss_toss_status');
      if (el('panel').hidden) return;
      if (!data?.checked_at) {el('queue').hidden=true;el('review').replaceChildren();el('live').textContent='서버 자동 동기화 대기 중 · 아직 수신 내역이 없습니다.';return;}
      const last=new Date(data.checked_at);
      const state=Date.now()-last.getTime()>25*3600000?'일일 동기화 지연 · 연결 확인 필요':'매일 20:30 자동 조회';
      el('live').textContent=state+' · 마지막 확인 '+last.toLocaleString('ko-KR',{timeZone:'Asia/Seoul'})+
        ' · 최근 확인 시 등록 '+data.applied+'건 · 검토 '+data.review.length+'건';
      if (data.review.length) {
        table('review',['종목코드','거래일','유형','수량','검토 사유','교체 후보'],data.review.map(r=>[
          r.symbol,r.at&&Number.isFinite(Date.parse(r.at))?TossSync.day(r.at):'—',
          r.side==='BUY'?'매수':r.side==='SELL'?'매도':'잔고',fmt(r.qty),r.reason,
          r.suggested?r.previous+' · '+r.suggested:'—'
        ]));
        el('queue').hidden=false;
      }else{
        el('queue').hidden=true;
        el('review').replaceChildren();
      }
    } catch(e) {
      if(!el('panel').hidden)SssView.failure(el('live'),e.code==='PGRST202'?'서버 동기화 설치 전 · 파일 대조 가능':
        '서버 동기화 상태 확인 실패'+(el('queue').hidden?'':' · 이전 자료입니다.'),refreshWorker);
    }finally{checking=false}
  }
  setInterval(()=>refreshWorker(true),60000);
  el('toggle').onclick=()=>{
    if (busy) return;
    el('panel').hidden=!el('panel').hidden;
    if (el('panel').hidden) clear();
    else refreshWorker();
  };
  el('open').onclick=()=>run(async()=>{
    clear();
    if (!window.showOpenFilePicker) { el('file').click(); return; }
    try {
      [handle]=await window.showOpenFilePicker({types:[{description:'SSS 토스',accept:{'application/json':['.json']}}]});
    } catch(e) { if (e.name==='AbortError') throw e; el('file').click(); return; }
    await read(await handle.getFile());
  });
  el('file').onchange=event=>{
    const f=event.target.files[0];
    event.target.value='';
    if (f) run(()=>read(f));
  };
  const describe=r=>TossSync.day(r.o.at)+' '+r.a.name+' ('+r.o.symbol+') '+fmt(r.o.quantity)+'주 × '+fmt(r.o.price)+'원';
  const request=r=>({p_request_id:r.o.id,p_trade:r.payload});
  const candidates=p=>p.rows.filter(r=>!r.reason).map(request);
  const switchArgs=p=>({p_sell:p.sell.existingSale || request(p.sell),p_buy:request(p.buy)});
  async function registerSwitch(pair) {
    if (pair.reason || !plan.switches.includes(pair)) return;
    if (!confirm([pair.sell.owner+' 회원의 종목 교체를 SSS에 등록할까요?',
      '매도 '+describe(pair.sell),'매수 '+describe(pair.buy),pair.sell.existingSale?'기존 매도와 정산을 유지하고 매수만 등록합니다.':'기존 매매 정산에 반영됩니다. 증권사 주문은 없습니다.'].join('\n'))) return;
    if (handle && (await handle.getFile()).lastModified!==modified) { await read(await handle.getFile()); return; }
    const fresh=await compare(file);
    const args=switchArgs(pair);
    if (!fresh.switches.some(p=>!p.reason && JSON.stringify(switchArgs(p))===JSON.stringify(args))) {
      plan=fresh; render(); status('파일 유효 시간 또는 보유 내역이 변경되었습니다. 다시 확인하세요.'); return;
    }
    try {
      if (pair.sell.existingSale) await corporateRpc('sss_submit_trade',args.p_buy);
      else await corporateRpc('sss_toss_switch',args);
    } catch(e) {
      if (['PGRST202','42883'].includes(e.code)) {
        status('교체 등록 전에 운영 DB에 20261212-toss-switch.sql 적용이 필요합니다.'); return;
      }
      throw Error('파일을 다시 열어 두 거래의 등록 결과를 확인하세요. '+e.message);
    }
    try { await loadData(); plan=await compare(file); render(); }
    catch { throw Error('교체 저장 성공. 새로고침 후 잔고를 확인하세요.'); }
    status(pair.sell.existingSale?'기존 매도 유지 · 신규 매수 1건을 반영했습니다.':'종목 교체 완료 · 매도와 매수 각 1건을 반영했습니다.');
  }
  el('save').onclick=()=>run(async()=>{
    const batch=candidates(plan);
    if (!batch.length || !confirm('등록 가능 '+batch.length+'건을 SSS 매매 기록과 정산에 반영합니다. 담당자와 수량을 확인하셨나요?')) return;
    if (handle && (await handle.getFile()).lastModified!==modified) { await read(await handle.getFile()); return; }
    const fresh=await compare(file);
    if (JSON.stringify(candidates(fresh))!==JSON.stringify(batch)) { plan=fresh; render(); status('기록이 변경되었습니다. 다시 확인하세요.'); return; }
    let n=0;
    try {
      for (const args of batch) {
        if (!await isAdmin()) throw Error('관리자 로그인 필요');
        await corporateRpc('sss_submit_trade',args);
        n++;
      }
      await loadData();
      plan=await compare(file);
      render();
      status(n+'건 등록 완료 · SSS 보유 수량을 다시 대조했습니다.');
    } catch(e) { throw Error(n+'건 저장 확인 후 중단. 파일을 다시 열어 등록 내역을 확인하세요. '+e.message); }
  });
  setInterval(()=>{
    if (!handle || busy || document.hidden) return;
    run(async()=>{
      const f=await handle.getFile();
      if (f.lastModified!==modified || (Date.now()-Date.parse(file.asOf)>900000 && (candidates(plan).length || plan.switches.some(p=>!p.reason)))) await read(f);
    });
  },30000);
  window.addEventListener('pagehide',clear);
  sb.auth.onAuthStateChange(event=>{ if (event==='SIGNED_OUT') {
    clear(); el('review').replaceChildren(); el('live').textContent='';
    el('panel').hidden=true; el('toggle').hidden=true;
  } });
}
