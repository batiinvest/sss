let allData  = [];
let members  = [];
let priceMap = {};
let presentationSearchTerm = '';
let presentationHistoryCycles = [];
let presentationDetailId = null;
let presentationDetailReturnFocus = null;

function todayStr() {
  const d = new Date();
  return d.getFullYear() + '-' +
    String(d.getMonth() + 1).padStart(2, '0') + '-' +
    String(d.getDate()).padStart(2, '0');
}

async function init() {
  const session = await requireAuth();
  if (!session) return;
  StudyTools.init(session.user.id);
  checkDBConnection();

  const tbody = document.getElementById('histTbody');
  function failed(message){
    tbody.replaceChildren();
    const error=document.getElementById('historyLoadError');
    error.hidden=false;
    SssView.failure(error,message,()=>location.reload());
    return false;
  }
  try {
    const pageData = await loadPresentationPageData();
    if (pageData.presentations === undefined) {
      return failed('발표 기록을 사용할 수 없습니다. 관리자에게 문의해 주세요.');
    }

    // 목록 조회는 상태를 변경하지 않는다. 완료 처리는 일정/관리 흐름에서만 수행한다.
    allData = pageData.presentations || [];
    members = pageData.members || [];
    globalThis.StudyOverview?.periods(allData);
    populateMemberFilter(members);
    populateMobileMemberFilter(members);
    const owner = await getCurrentMember().catch(() => null);
    if (owner) {
      historyOwner = String(owner.id);
      document.querySelector('[data-history="mine"]').disabled = false;
      if (new URLSearchParams(location.search).get('mine') === '1')
        for (const id of ['filterMember','mobileFilterMember']) document.getElementById(id).value = historyOwner;
    }
    await loadPresentationHistoryCycles();

    if (!allData.length) {
      renderAll([]);
      return;
    }

    await loadPresentationPriceContext();
  } catch(e) {
    console.error('발표 히스토리 초기화 오류:', e.message);
    return failed('발표 기록을 불러오지 못했습니다.');
  }

  const params = new URLSearchParams(location.search);
  const search = params.get('search');
  if (search) {
    presentationSearchTerm = search.trim().toLowerCase();
    document.getElementById('presentationSearch').value = search;
    document.getElementById('presentationDesktopSearch').value = search;
  }
  renderAll(getFilteredData());

  const detailId = params.get('id');
  if (detailId) await openPresentationDetail(detailId);
}

async function loadPresentationPageData() {
  const [presentations,memberData]=await Promise.all([
    fetchPresentations(),fetchMembers({strict:true}),loadKrxCalendar()
  ]);
  return { presentations, members: memberData || [] };
}

function populateMemberFilter(memberRows) {
  const sel = document.getElementById('filterMember');
  if (!sel) return;
  sel.innerHTML = '<option value="">전체 멤버</option>';
  memberRows.forEach(m => sel.innerHTML += `<option value="${escapeHtml(m.id)}">${escapeHtml(m.name)}</option>`);
}

function populateMobileMemberFilter(memberRows) {
  const select = document.getElementById('mobileFilterMember');
  if (!select) return;
  select.innerHTML = '<option value="">전체 발표자</option>' + memberRows.map(member =>
    `<option value="${escapeHtml(member.id)}">${escapeHtml(member.name)}</option>`
  ).join('');
}

async function loadPresentationHistoryCycles() {
  try {
    const registry = await getConfigStrict('presentation_cycles_v1');
    const { data: scheduleRows, error } = await sb.from('schedules').select('id,event_date');
    if (error) throw error;
    const configEntries = await Promise.all((registry?.cycles || []).map(async cycle =>
      [cycle.topicKey, await getConfigStrict(cycle.topicKey)]));
    presentationHistoryCycles = buildPresentationHistoryCycles(registry, scheduleRows, Object.fromEntries(configEntries), allData);
    const options = '<option value="">전체 사이클</option>' + presentationHistoryCycles.map(cycle =>
      '<option value="' + escapeHtml(cycle.id) + '">' + escapeHtml(cycle.label) + '</option>').join('') +
      '<option value="__unassigned__">사이클 미연결 기록</option>';
    for (const id of ['filterCycle', 'mobileFilterCycle']) document.getElementById(id).innerHTML = options;
  } catch (error) {
    console.warn('발표 사이클 필터 불러오기 실패:', error);
    for (const id of ['filterCycle', 'mobileFilterCycle']) document.getElementById(id).disabled = true;
    const status = document.getElementById('presentationCycleStatus');
    status.hidden = false;
    status.textContent = '사이클 목록을 불러오지 못했습니다. 다른 필터는 사용할 수 있습니다. 새로고침해 다시 시도하세요.';
  }
}

function togglePresentationFilters() {
  const panel = document.getElementById('presentationMobileFilters');
  const button = document.querySelector('.mobile-filter-toggle');
  const willOpen = panel.hidden;
  panel.hidden = !willOpen;
  button.setAttribute('aria-expanded', String(willOpen));
}

function applyMobilePresentationFilters() {
  document.getElementById('filterMember').value = document.getElementById('mobileFilterMember').value;
  document.getElementById('filterCategory').value = document.getElementById('mobileFilterCategory').value;
  document.getElementById('filterFormat').value = document.getElementById('mobileFilterFormat').value;
  document.getElementById('filterCycle').value = document.getElementById('mobileFilterCycle').value;
  renderAll(getFilteredData());
}

let historyOwner = '';
const historyRoute=id=>'presentations?view=history&id='+encodeURIComponent(id);
const isPinned=id=>StudyTools.hasPin(id);
const historyChoice=id=>document.getElementById(id)?.getAttribute('aria-pressed')==='true';
for(const id of ['showSaved','latestPeriod','stockOnly']){
 const b=document.getElementById(id);
 b.onclick=()=>{
  const on=!historyChoice(id);
  b.setAttribute('aria-pressed',String(on));
  if(id==='stockOnly')document.getElementById('filterFormat').value=on?'stock':'';
  applyFilter();
 };
}
document.getElementById('chooseSpeaker').onclick=()=>{
 const mobile=matchMedia('(max-width:768px)').matches;
 if(mobile&&document.getElementById('presentationMobileFilters').hidden)togglePresentationFilters();
 const select=document.getElementById(mobile?'mobileFilterMember':'filterMember');
 select.focus();try{select.showPicker?.()}catch{}
};
function quickHistory(key) {
  const mine = key === 'mine';
  const field = document.getElementById(mine ? 'filterMember' : 'filterCategory');
  const value = mine ? historyOwner : key;
  field.value = field.value === value ? '' : value;
  applyFilter();
}

function resetPresentationFilters() {
  document.querySelectorAll?.('#historyShortcuts [aria-pressed]').forEach(el=>el.setAttribute('aria-pressed','false'));
  presentationSearchTerm = '';
  document.getElementById('presentationSearch').value = '';
  document.getElementById('presentationDesktopSearch').value = '';
  document.getElementById('mobileFilterMember').value = '';
  document.getElementById('mobileFilterCategory').value = '';
  document.getElementById('mobileFilterFormat').value = '';
  document.getElementById('mobileFilterCycle').value = '';
  for(const id of ['studyYear','studyMonth'])document.getElementById(id).value='';
  applyMobilePresentationFilters();
}
