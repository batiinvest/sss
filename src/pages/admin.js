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
