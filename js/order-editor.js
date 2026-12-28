// ← 공통 변수는 js/schedule-shared.js 참조
let presOrder   = [];   // 발표자 순서 (DB app_config 'pres_order'에 저장)
let presentationCurrentMember = null;
let adminUser   = false; // 관리자 여부
let orderEditing = false;
const requestedScheduleId = new URLSearchParams(location.search).get('schedule');
let currentIndustryConfigKey = null;
let currentIndustryName = '';
let industryLoadToken = 0;
let industrySaveToken = 0;
let industrySaveQueue = Promise.resolve(true);
let industrySavePending = 0;
let presentationSetupReady = false;
let presentationOrderSaving = false;

function lockPresentationSetup(message) {
  presentationSetupReady = false;
  presentationDraftEpoch = null;
  presentationDraftCycleKey = null;
  presentationDraftCycleMarker = null;
  presentationDraftCarryoverIds = new Set();
  const category = document.getElementById('thisTurnCategory');
  const industry = document.getElementById('thisTurnIndustry');
  const saveIndustry = document.getElementById('saveIndustryNameBtn');
  if (category) category.disabled = true;
  if (industry) industry.disabled = true;
  if (saveIndustry) saveIndustry.disabled = true;
  document.getElementById('turnGuide').textContent =
    message || '발표 데이터를 불러오지 못했습니다. 새로고침해 주세요.';
  document.getElementById('memberPresPanel').innerHTML =
    '<div class="empty-state">이전 발표 종목과 섞이지 않도록 입력을 잠시 중단했습니다.</div>';
  document.getElementById('roundReadiness').textContent = '준비 현황을 확인하지 못했습니다. 새로고침해 주세요.';
}

async function reloadPresentationSetupData() {
  try {
    return await reloadPresentations({ strict: true });
  } catch (error) {
    console.error('발표 데이터 다시 불러오기 오류:', error);
    lockPresentationSetup();
    toast('저장 후 화면을 갱신하지 못했습니다. 새로고침해 주세요.');
    throw error;
  }
}


// ════════════════════════════════════════
// 종목 상세 편집 모달
// ════════════════════════════════════════
let _editDraft = null;
let _presEditReturnFocus = null;
let _presEditInitial = '';
let _presEditSaving = false;
let _editStoragePayload = null;
let _editBaseline = null;
let _editLocalKey = null;
let _editMember = null;
let _editConflictLatest = null;
let _editInsertRequest = null;
let presentationEditorAccountId = null;

function getPresEditValues() {
  return ['edit-format', 'edit-topic', 'edit-cur-cap', 'edit-tgt-cap', 'edit-reason', 'edit-risk']
    .map(id => document.getElementById(id).value);
}

function openPresEditModal(member, draft, storagePayload = null) {
  _editBaseline = { ...(presentations.find(row => row.id && row.id === draft.id) || draft) };
  _editDraft = { ...draft };
  _editStoragePayload = storagePayload ? { ...storagePayload } : null;
  _editMember = member;
  _editConflictLatest = null;
  _editInsertRequest = null;
  _editLocalKey = presentationLocalDraftKey(presentationEditorAccountId, draft, typeof presentationDraftEpoch === 'undefined' ? null : presentationDraftEpoch);
  document.getElementById('edit-conflict').hidden = true;
  document.getElementById('edit-draft-status').textContent = '';
  document.getElementById('deletePresDraftBtn').hidden = !draft.id;
  _presEditReturnFocus = document.activeElement;

  const topicName = parsePresentationStockName(draft);
  document.getElementById('presEditModalTitle').textContent = member.name + ' — ' + topicName;
  document.getElementById('edit-format').value = isFreePresentation(draft) ? 'free' : 'stock';
  document.getElementById('edit-topic').value = topicName;
  document.getElementById('edit-cur-cap').value  = draft.market_cap_at || '';
  document.getElementById('edit-tgt-cap').value  = draft.target_cap    || '';
  document.getElementById('edit-reason').value   = draft.reason        || '';
  document.getElementById('edit-risk').value     = draft.risk          || '';
  _presEditInitial = JSON.stringify(getPresEditValues());

  // 상승여력 미리보기
  const calcEditPreview = () => {
    const c = parseInt(document.getElementById('edit-cur-cap').value);
    const t = parseInt(document.getElementById('edit-tgt-cap').value);
    const prev = document.getElementById('edit-cap-preview');
    if (c > 0 && t > 0) {
      prev.style.display = 'block';
      prev.textContent = c.toLocaleString() + '억 → ' + t.toLocaleString() + '억 (+' + ((t-c)/c*100).toFixed(1) + '%)';
    } else { prev.style.display = 'none'; }
  };
  document.getElementById('edit-cur-cap').oninput = calcEditPreview;
  document.getElementById('edit-tgt-cap').oninput = calcEditPreview;
  calcEditPreview();
  updatePresEditFormat();

  let recovered = null;
  try {
    recovered = readPresentationLocalDraft(localStorage, _editLocalKey);
    // A committed INSERT may have become visible after reload, while its local
    // draft is still stored under the pre-insert (no presentation ID) key.
    if (!recovered && draft.id) {
      const pendingKey = presentationLocalDraftKey(presentationEditorAccountId, { ...draft, id: null }, typeof presentationDraftEpoch === 'undefined' ? null : presentationDraftEpoch);
      const pending = readPresentationLocalDraft(localStorage, pendingKey);
      if (pending?.insertRequest?.payload.id === draft.id) {
        _editLocalKey = pendingKey;
        recovered = pending;
      }
    }
  } catch (_) {}
  if (recovered) {
    if (recovered.insertRequest || confirm('이 기기에 저장하지 않은 발표 내용이 있습니다. 복구할까요? 취소하면 해당 임시저장 내용을 지웁니다.')) {
      _editBaseline = recovered.baseline;
      _editDraft = recovered.draft;
      _editStoragePayload = recovered.storagePayload;
      _editInsertRequest = recovered.insertRequest || null;
      ['edit-format', 'edit-topic', 'edit-cur-cap', 'edit-tgt-cap', 'edit-reason', 'edit-risk']
        .forEach((id, index) => { document.getElementById(id).value = recovered.values[index]; });
      updatePresEditFormat();
      document.getElementById('deletePresDraftBtn').hidden = !_editDraft.id;
      document.getElementById('edit-draft-status').textContent = _editInsertRequest
        ? '결과가 확인되지 않은 저장 요청을 복구했습니다. 저장을 눌러 결과를 확인하세요.'
        : '임시저장 내용을 복구했습니다. 서버에 반영하려면 저장하세요.';
    } else clearPresentationLocalDraft();
  }

  document.getElementById('presEditModal').style.display = 'flex';
  document.getElementById(isFreePresentation(draft) ? 'edit-topic' : 'edit-cur-cap').focus();
}

function clearPresentationLocalDraft() {
  try { if (_editLocalKey) localStorage.removeItem(_editLocalKey); } catch (_) {}
}

function persistPresentationLocalDraft() {
  if (!_editDraft || !_editLocalKey || _presEditSaving) return;
  try {
    const savedAt = new Date().toISOString();
    localStorage.setItem(_editLocalKey, JSON.stringify({ version: 1, savedAt,
      draft: _editDraft, baseline: _editBaseline, storagePayload: _editStoragePayload,
      insertRequest: _editInsertRequest,
      values: getPresEditValues(),
    }));
    document.getElementById('edit-draft-status').textContent = '이 기기에 임시저장됨 · ' + new Date(savedAt).toLocaleTimeString('ko-KR') + ' · 서버 저장 전';
    return true;
  } catch (_) {
    document.getElementById('edit-draft-status').textContent = '이 기기에 임시저장할 수 없습니다. 이동하기 전에 저장하세요.';
    return false;
  }
}

async function showPresentationEditConflict() {
  document.getElementById('edit-conflict').hidden = false;
  document.getElementById('edit-conflict-reload').disabled = true;
  const output = document.getElementById('edit-conflict-latest');
  output.textContent = '최신 내용을 확인하는 중...';
  try {
    const { data, error } = await sb.from('presentations').select('*').eq('id', _editBaseline.id || _editInsertRequest?.payload.id).maybeSingle();
    if (error) throw error;
    _editConflictLatest = data;
    output.textContent = data ? ['최신 주제: ' + formatPresentationTopicLabel(data),
      '발표일: ' + (data.presented_at || '미정'),
      '현재 시총: ' + (data.market_cap_at ?? '미입력') + ' / 목표 시총: ' + (data.target_cap ?? '미입력'),
      '내용: ' + (data.reason || '미입력'), '리스크 / 질문: ' + (data.risk || '미입력')].join('\n\n')
      : '발표가 삭제되었거나 접근할 수 없습니다. 현재 입력을 복사해 보관한 뒤 목록을 새로고침해 주세요.';
    document.getElementById('edit-conflict-reload').disabled = !data;
  } catch (_) { output.textContent = '최신 내용을 불러오지 못했습니다. 입력은 유지됩니다. 연결을 확인한 뒤 다시 저장해 주세요.'; }
}

function reloadConflictedPresentation() {
  if (!_editConflictLatest || _presEditSaving || !confirm('현재 입력을 최신 서버 내용으로 바꿀까요? 필요한 입력은 먼저 복사해 주세요.')) return;
  const latest = _editConflictLatest;
  clearPresentationLocalDraft();
  const index = presentations.findIndex(row => row.id === latest.id);
  if (index >= 0) presentations[index] = latest;
  openPresEditModal(_editMember, latest);
}

function updatePresEditFormat() {
  const free = document.getElementById('edit-format').value === 'free';
  document.getElementById('edit-topic-label').textContent = free ? '발표 주제 / 산업명' : '종목명';
  document.getElementById('edit-topic').readOnly = !free && !isFreePresentation(_editDraft);
  document.getElementById('edit-topic').placeholder = free ? '예: 클라우드 산업의 2027년 전망' : '종목명 입력';
  document.getElementById('edit-stock-fields').style.display = free ? 'none' : 'grid';
  document.getElementById('edit-reason-label').textContent = free ? '핵심 전망 / 발표 내용' : '투자 사유';
  document.getElementById('edit-reason').placeholder = free ? '예: 2027년 수요 전망, 성장 동력, 주요 변화와 근거' : '매수 근거, 투자 thesis 등';
  document.getElementById('edit-risk-label').textContent = free ? '주요 변수 / 토론할 질문 (선택)' : '투자 리스크';
  document.getElementById('edit-risk').placeholder = free ? '전망의 전제 조건, 불확실성, 함께 논의할 질문' : '주요 리스크 요인';
  if (free) document.getElementById('edit-cap-preview').style.display = 'none';
  else document.getElementById('edit-cur-cap').oninput?.();
  document.getElementById('deletePresDraftBtn').textContent = free ? '발표 삭제' : '종목 삭제';
}

function closePresEditModal(force = false) {
  if (_presEditSaving && !force) return;
  if (!force && (_editDraft && !_editDraft.id || JSON.stringify(getPresEditValues()) !== _presEditInitial) &&
      !confirm('작성 중인 내용을 저장하지 않고 닫을까요?')) return;
  document.getElementById('presEditModal').style.display = 'none';
  // Keep an uncertain INSERT's identity even if the editor is closed.
  if (force || !_editInsertRequest) clearPresentationLocalDraft();
  _editLocalKey = null;
  _editBaseline = null;
  _editDraft = null;
  _editStoragePayload = null;
  _presEditReturnFocus?.focus?.();
  _presEditReturnFocus = null;
}

async function savePresEditModal() {
  if (!_editDraft || _presEditSaving) return;
  const values = {
    format: document.getElementById('edit-format').value,
    title: document.getElementById('edit-topic').value,
    market_cap_at: parseInt(document.getElementById('edit-cur-cap').value) || null,
    target_cap: parseInt(document.getElementById('edit-tgt-cap').value) || null,
    reason: document.getElementById('edit-reason').value.trim() || null,
    risk: document.getElementById('edit-risk').value.trim() || null,
  };
  try {
    if (!_editBaseline.id && !_editInsertRequest) _editInsertRequest = createPresentationInsertRequest(_editDraft, values, _editStoragePayload);
  } catch (error) { toast(error.message); return; }
  if (persistPresentationLocalDraft() === false && !_editBaseline.id) {
    toast('신규 발표의 저장 정보를 보관하지 못했습니다. 기기의 저장 공간과 브라우저 저장 허용 설정을 확인해 주세요.');
    return;
  }
  _presEditSaving = true;
  for (const id of ['edit-format', 'edit-topic', 'edit-cur-cap', 'edit-tgt-cap', 'edit-reason', 'edit-risk']) document.getElementById(id).disabled = true;
  const btn = document.getElementById('edit-save-btn');
  btn.textContent = '저장 중...'; btn.disabled = true;
  try {
    const data = await savePresentationEdit(sb, _editBaseline, _editDraft, values, _editStoragePayload, _editInsertRequest);
    _editDraft = data;
    _editBaseline = { ...data };
    _editInsertRequest = null;
    clearPresentationLocalDraft();
    _editStoragePayload = null;
    _presEditInitial = JSON.stringify(getPresEditValues());
    const plan = getAutomaticPresentationPlan();
    const item = getMemberPresentationPlanItem(plan, data.member_id, schedules, presentations);
    await registerDraftForFutureCycleIfNeeded(data, item);
    await reloadPresentationSetupData();
    toast('✅ 저장 완료');
    closePresEditModal(true);
    refreshPresentationScheduleViews();
  } catch(e) {
    toast('저장 오류: ' + e.message);
    if (e.code === 'PRESENTATION_CONFLICT') await showPresentationEditConflict();
  } finally {
    _presEditSaving = false;
    for (const id of ['edit-format', 'edit-topic', 'edit-cur-cap', 'edit-tgt-cap', 'edit-reason', 'edit-risk']) document.getElementById(id).disabled = false;
    btn.textContent = '저장'; btn.disabled = false;
  }
}

async function clearPresEditStock() {
  if (_presEditSaving) return;
  if (_editDraft && !_editDraft.id) {
    closePresEditModal();
    return;
  }
  if (!_editDraft || !confirm('이 발표 내용을 삭제하고 다시 입력하시겠습니까?')) return;
  const { error } = await sb.from('presentations').delete().eq('id', _editDraft.id);
  if (error) { toast('발표 삭제 실패: ' + error.message); return; }
  await reloadPresentationSetupData();
  closePresEditModal(true);
  refreshPresentationScheduleViews();
}

document.getElementById('presEditModal').addEventListener('click', e => {
  if (e.target === document.getElementById('presEditModal')) closePresEditModal();
});
document.getElementById('presEditModal').addEventListener('input', persistPresentationLocalDraft);
document.getElementById('presEditModal').addEventListener('change', persistPresentationLocalDraft);
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && document.getElementById('presEditModal').style.display === 'flex') {
    closePresEditModal();
  }
});

// ── 다음 발표 종류
