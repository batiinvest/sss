import { adminRepo } from '../repositories/admin.js?v=9da3d409bb84';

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
        fetchAllTrades(),adminRepo.money(sb),adminRepo.changes(sb)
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
      adminRepo.snapshot(sb, snapshot)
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
  adminRepo.watchSession(sb, event=>{ if (event==='SIGNED_OUT') {
    clear(); el('review').replaceChildren(); el('live').textContent='';
    el('panel').hidden=true; el('toggle').hidden=true;
  } });
}

// 현재 수정 중인 멤버 ID를 전역 변수로 관리 (hidden input 대신)
let editingMemberId = null;
let members = [];
let allPicks = [];
let settlements = [];

let currentUserIsAdmin = false;
let editingMemberBase = null;

function setupNoticeDesk(){
 const get=id=>document.getElementById(id),form=get('announceForm'),status=get('announceStatus');
 const names={pending:'주문 승인 요청',approved:'주문 처리 시작',filled:'체결 확인',closed:'신청 종료',rejected:'반려',
  study_day:'일정 전날',study_soon:'시작 2시간 전',study_test:'수신 테스트'};
 let historyRows=null;
 const problems=get('dispatchProblems');
 problems.onchange=()=>{if(historyRows)render(historyRows)};
 function render(rows){
   historyRows=rows;
   const issues=rows.filter(r=>r.failed>0||r.retried>0||r.devices>r.sent);
   get('dispatchSummary').textContent='최근 '+rows.length+'건 중 대기·미발송·재시도 '+issues.length+'건';
   if(problems.checked)rows=issues;
   const log=get('dispatchLog');
   log.replaceChildren();
   if(!rows.length)log.textContent=problems.checked?'해당 내역이 없습니다.':'최근 발송 내역이 없습니다.';
   for(const r of rows){
     const li=document.createElement('li');
     const date=new Date(r.stamp).toLocaleString('ko-KR',{timeZone:'Asia/Seoul',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'});
     li.textContent=date+' · '+(names[r.kind]||r.label)+' · '+r.recipients+'명\n'+
      (r.devices?'기기 '+r.devices+' · 접수 '+r.sent+' · 대기 '+(r.devices-r.sent-r.failed)+' · 미발송 '+r.failed+' · 재시도 '+r.retried:'기기 발송 기록 없음');
     log.append(li);
   }
 }
 async function refresh(){
   const button=get('dispatchRefresh');
   if(button.disabled)return;
   button.disabled=true;
   problems.disabled=true;
   SssView.pending(get('dispatchSummary'),'알림 발송 내역 조회 중…');
   try{
     const {data,error}=await adminRepo.noticeStatus(sb);
     if(error||!Array.isArray(data?.history))throw Error();
     render(data.history);
   }catch{
     SssView.failure(get('dispatchSummary'),historyRows?'조회 실패 · 이전 내역입니다.':'발송 기록을 불러올 수 없습니다.',refresh);
     return false;
   }finally{button.disabled=false;problems.disabled=false}
 }
 get('noticeDesk').hidden=false;
 get('dispatchRefresh').onclick=async()=>{if(await refresh()!==false)toast('내역 새로고침 완료')};
 form.onsubmit=async e=>{
   e.preventDefault();
   const title=get('announceTitle').value.trim(),body=get('announceBody').value.trim(),button=form.querySelector('button');
   if(!title||!body){status.textContent='제목과 내용을 입력하세요.';return}
   if(button.disabled||!confirm('공지 수신 회원 전체에게 발송할까요?\n\n'+title+'\n'+body))return;
   button.disabled=true;
   try{
    const {data,error}=await adminRepo.sendNotice(sb, title, body, crypto.randomUUID());
    if(error)throw error;
    render(data.history);status.textContent=data.total+'명의 알림함에 등록했습니다.';form.reset();
   }catch(err){status.textContent=err.message?.includes('Wait one minute')?'1분 후 다시 시도하세요.':'발송 여부를 내역에서 먼저 확인해 주세요.'}
   finally{button.disabled=false}
 };
 return refresh();
}
async function init() {
  await requireAuth();
  checkDBConnection();
  currentUserIsAdmin = await isAdmin();
  if (currentUserIsAdmin) {
    const historyOnly=new URLSearchParams(location.search).get('view')==='history';
    if(historyOnly){
      document.querySelector('main').replaceChildren(document.getElementById('ops'));
      const results=await Promise.all([setupNoticeDesk(),setupOperations(true)]);
      return !results.includes(false);
    }
    setupTossAdmin();
    setupOperations(false);
  }
  applyAdminUI();
  await loadData();
}

function applyAdminUI() {
  // 비관리자면 추가 버튼 숨김 + 안내 배너 표시
  const addBtn = document.getElementById('addMemberBtn');
  const banner = document.getElementById('adminBanner');
  if (!currentUserIsAdmin) {
    if (addBtn) addBtn.style.display = 'none';
    if (banner) {
      banner.style.display = 'flex';
      banner.textContent = '👁 읽기 전용 모드 — 관리자만 참여자를 추가·수정·탈퇴할 수 있습니다.';
    }
  } else {
    if (banner) banner.style.display = 'none';
  }
}

async function loadData() {
  [members, allPicks, settlements] = await Promise.all([
    fetchMemberStats(),
    fetchTradePositions(),
    fetchSettlements()
  ]);
  renderMembers();
}

function renderMembers() {
  document.getElementById('memberCountLabel').textContent = `총 ${members.length}명 활성`;
  const tbody = document.getElementById('membersTbody');
  if (!members.length) {
    tbody.innerHTML = '<tr><td colspan="7" class="empty-cell">참여자가 없습니다</td></tr>';
    return;
  }
  tbody.innerHTML = members.map((m, i) => {
    const pickCount = allPicks.filter(p => p.member_id === m.id).length;
    return `<tr>
      <td>
        <div class="flex">
          <div class="avatar ${avCls[i%6]}" style="width:30px;height:30px;font-size:11px;">${escapeHtml(m.name.slice(0,2))}</div>
          <div style="font-weight:500;">${escapeHtml(m.name)}</div>
        </div>
      </td>
      <td class="muted">${escapeHtml(m.email?m.email.replace(/^(.).*@/,'$1•••@'):'-')}</td>
      <td class="muted">${m.joined_at}</td>
      <td style="font-weight:500;">${(m.base_amount/10000).toFixed(1)}만원</td>
      <td>${pickCount}건</td>
      <td class="muted" style="font-size:12px;">${escapeHtml(m.note || '-')}</td>
      <td>
        <div style="display:flex;gap:6px;">
          ${currentUserIsAdmin ? `<button class="btn" style="font-size:11px;padding:3px 10px;" onclick="editMember('${m.id}')">수정</button>` : ''}
        </div>
      </td>
    </tr>`;
  }).join('');
}

let originalMember;
function openForm(prefill = {}) {
  if (!currentUserIsAdmin) { toast('관리자만 추가/수정할 수 있습니다.'); return; }
  // 수정 시 비밀번호 필드 숨김, 추가 시 표시
  const pwGroup = document.getElementById('f-pw-group');
  if (pwGroup) pwGroup.style.display = prefill.id ? 'none' : 'block';
  const pwInput = document.getElementById('f-pw');
  if (pwInput) pwInput.value = '';
  editingMemberId = prefill.id || null;  // 전역 변수에 저장
  editingMemberBase = prefill.base_amount ?? null;
  originalMember={...prefill};
  const remove=document.getElementById('removeMember');
  remove.hidden=!editingMemberId||!currentUserIsAdmin;
  remove.onclick=()=>confirmDeactivate(prefill.id,prefill.name);
  document.getElementById('formTitle').textContent = editingMemberId ? '참여자 수정' : '참여자 추가';
  document.getElementById('f-name').value   = prefill.name        || '';
  document.getElementById('f-email').value  = prefill.email       || '';
  document.getElementById('f-email').readOnly = Boolean(prefill.id);
  document.getElementById('f-email').title = prefill.id ? '로그인 연결에 사용하는 이메일입니다. 계정 이메일 변경은 별도 계정 관리가 필요합니다.' : '';
  document.getElementById('f-base').value   = prefill.base_amount ?? (typeof BASE_AMOUNT !== "undefined" ? BASE_AMOUNT : 500000);
  document.getElementById('f-joined').value = prefill.joined_at   || new Date().toLocaleDateString('sv-SE');
  document.getElementById('f-note').value   = prefill.note        || '';
  document.getElementById('memberForm').style.display = 'block';
  document.getElementById('f-name').focus();
  // 폼 상단으로 스크롤
  document.getElementById('memberForm').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function closeForm() {
  editingMemberId = null;
  document.getElementById('memberForm').style.display = 'none';
}

function editMember(id) {
  const m = members.find(m => m.id === id);
  if (m) openForm(m);
}

async function saveMember() {
  if(document.getElementById('saveBtn').disabled)return;
  if (!currentUserIsAdmin) { toast('관리자만 저장할 수 있습니다.'); return; }
  const name   = document.getElementById('f-name').value.trim();
  const email  = document.getElementById('f-email').value.trim() || null;
  const baseInput = document.getElementById('f-base').value.trim();
  const base = baseInput === '' ? (typeof BASE_AMOUNT !== 'undefined' ? BASE_AMOUNT : 500000) : Number(baseInput);
  const joined = document.getElementById('f-joined').value;
  const note   = document.getElementById('f-note').value.trim() || null;

  if(!joined || !Number.isFinite(Date.parse(joined))){toast('가입일을 확인하세요.');return}
  if(email && !editingMemberId && !document.getElementById('f-email').checkValidity()){toast('이메일을 확인하세요.');return}
  if (!name) { toast('이름을 입력하세요.'); return; }
  if (!Number.isSafeInteger(base) || base < 0 || base > 2147483647) { toast('기준금액은 0 이상의 유효한 원 단위 정수로 입력하세요.'); return; }

  document.getElementById('saveBtn').textContent = '저장 중...';
  document.getElementById('saveBtn').disabled = true;

  try {
    if (editingMemberId) {
      const patch = { name, joined_at: joined, note };
      const originalBase = editingMemberBase ?? (typeof BASE_AMOUNT !== 'undefined' ? BASE_AMOUNT : 500000);
      const changingBase = base !== Number(originalBase);
      if (changingBase) patch.base_amount = base;
      const { data, error } = await adminRepo.editMember(sb, patch, editingMemberId, originalMember, changingBase, editingMemberBase);
      if (error) throw error;
      if (!data) throw new Error('회원 또는 기준금액이 변경됐습니다. 최신 정보를 다시 불러온 뒤 수정하세요.');
      toast(`${name}님 정보가 수정되었습니다.`);
    } else {
      // 추가
      const pw = document.getElementById('f-pw')?.value?.trim();

      // members 테이블에 추가
      const { error } = await adminRepo.addMember(sb, name, email, base, joined, note);
      if (error) throw error;

      // 이메일 + 비밀번호 입력 시 Supabase Auth 계정도 생성
      if (email && pw && pw.length >= 6) {
        try {
          // 로그인 세션을 저장하지 않는 별도 클라이언트로 운영자 세션을 보존한다.
          const { data, error: authErr } = await adminRepo.createLogin(email, pw);
          if (authErr) throw authErr;
          if (!data?.user || data.user.identities?.length === 0) {
            throw new Error('계정 생성 여부를 확인하지 못했습니다. 기존 계정을 확인해 주세요.');
          }
          toast(data.session
            ? `${name}님 추가 + 로그인 계정 생성 완료!`
            : `${name}님 추가 완료. 로그인하려면 이메일 인증이 필요합니다.`);
        } catch (authError) {
          toast(`${name}님 정보는 저장됐지만 로그인 계정 생성은 완료하지 못했습니다: ${authError.message}`);
        }
      } else {
        toast(`${name}님이 추가되었습니다. 로그인 계정은 Supabase에서 별도 생성하세요.`);
      }
    }
    closeForm();
    await loadData();
  } catch(e) {
    toast('오류: ' + (e.message || '저장 실패'));
  } finally {
    document.getElementById('saveBtn').textContent = '저장';
    document.getElementById('saveBtn').disabled = false;
  }
}

function confirmDeactivate(id, name) {
  document.getElementById('confirmMsg').textContent =
    `${name}님을 탈퇴 처리합니다. 탈퇴 후에는 대시보드에 표시되지 않습니다. (데이터는 보존됩니다)`;
  document.getElementById('confirmBtn').onclick = () => doDeactivate(id, name);
  document.getElementById('confirmModal').style.display = 'flex';
}

async function doDeactivate(id, name) {
  if (!currentUserIsAdmin) { toast('관리자만 탈퇴 처리할 수 있습니다.'); return; }
  try {
    await deactivateMember(id);
  closeForm();
    toast(`${name}님 탈퇴 처리 완료`);
    closeModal();
    await loadData();
  } catch(e) { toast('오류: ' + e.message); }
}

function closeModal() {
  document.getElementById('confirmModal').style.display = 'none';
}

document.sssInitialLoad = init().catch(()=>{
  const banner=document.getElementById('adminBanner');
  if(!banner){
    document.getElementById('opsStatus').textContent='운영 정보를 불러오지 못했습니다. 새로고침해 주세요.';
    return false;
  }
  banner.style.display='block';
  banner.textContent='회원 자료 조회 실패 · 새로고침 후 다시 확인하세요.';
  document.getElementById('addMemberBtn').disabled=true;
  return false;
});

// HTML event handlers and calls from other frames.
Object.assign(window, {
  openForm,
  closeForm,
  editMember,
  saveMember,
  confirmDeactivate,
  doDeactivate,
  closeModal
});
