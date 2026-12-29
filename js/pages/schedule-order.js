import { orderRepo } from '../repositories/order.js?v=a30b83c99c99';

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
    const { data, error } = await orderRepo.lookup(sb, _editBaseline, _editInsertRequest);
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
  const { error } = await orderRepo.remove(sb, _editDraft);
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

function onTurnCategoryChange() {
  const cat  = document.getElementById('thisTurnCategory').value;
  const wrap = document.getElementById('industryNameWrap');
  wrap.style.display = cat === 'industry' ? 'flex' : 'none';
  if (cat === 'industry' && members.length) {
    loadIndustryNameForContext(getAutomaticPresentationPlan(), cat);
  }
}

function setIndustryNameSaveStatus(message, isError = false, retry = null) {
  const status = document.getElementById('industryNameSaveStatus');
  if (!status) return;
  if(retry)SssView.failure(status,message,retry);
  else status.textContent = message;
  status.classList.toggle('is-error', isError);
  status.classList.toggle('sss-busy',document.getElementById('thisTurnIndustry')?.dataset.loaded==='loading');
}

function onIndustryNameInput() {
  const input = document.getElementById('thisTurnIndustry');
  if (!input) return;
  industryLoadToken += 1;
  const value = input.value.trim();
  const persisted = input.dataset.persisted === 'true';
  input.dataset.dirty = String(
    !persisted || value !== (input.dataset.savedValue || '')
  );
  setIndustryNameSaveStatus(
    value
      ? (input.dataset.dirty === 'true' ? '저장 필요' : '저장됨')
      : '공통 주제나 산업명을 입력해 주세요.'
  );
}

function getVisiblePresentationPlanItem(plan) {
  return getFocusedPresentationPlanItem(plan) || plan?.items?.[0] || null;
}

function inferIndustryNameForContext(plan) {
  const visibleItem = getVisiblePresentationPlanItem(plan);
  const scheduleId = visibleItem?.schedule?.id || null;
  return [...presentations]
    .filter(presentation => {
      if (
        presentation.status !== 'planned' ||
        presentation.category !== 'industry' ||
        !presentation.topic?.includes('>')
      ) {
        return false;
      }
      if (scheduleId) {
        return String(presentation.schedule_id || '') === String(scheduleId);
      }
      return isCurrentUnassignedPresentationDraft(
        presentation,
        presentationDraftEpoch
      );
    })
    .sort((a, b) =>
      String(b.created_at || '').localeCompare(String(a.created_at || ''))
    )
    .map(parsePresentationIndustry)
    .find(Boolean) || '';
}

async function loadIndustryNameForContext(plan, category) {
  const input = document.getElementById('thisTurnIndustry');
  if (!input || category !== 'industry') return;
  const visibleItem = getVisiblePresentationPlanItem(plan);
  const draftCycle = getPresentationDraftCycleState(
    schedules,
    presentations,
    getOrderedCycleMembers(),
    { fromDate: toDateStr(new Date()) }
  );
  const topicCycle = visibleItem?.schedule
    ? getPresentationIndustryCycle(visibleItem.schedule.id, schedules, getOrderedCycleMembers()) : null;
  const key = topicCycle?.key || getPresentationIndustryConfigKey(null, presentationDraftEpoch, draftCycle.cycleKey);
  if (!key) return;
  if (
    input.dataset.contextKey === key &&
    ['true', 'loading'].includes(input.dataset.loaded)
  ) {
    return;
  }

  const token = ++industryLoadToken;
  const contextChanged = input.dataset.contextKey !== key;
  input.dataset.contextKey = key;
  input.dataset.loaded = 'loading';
  if (contextChanged) {
    input.value = '';
    input.dataset.savedValue = '';
    input.dataset.persisted = 'false';
    input.dataset.dirty = 'false';
  }
  setIndustryNameSaveStatus('불러오는 중...');
  let saved;
  try {
    if (visibleItem?.schedule) {
      const keys = [key, ...(topicCycle.topicScheduleIds || topicCycle.scheduleIds).map(id => getPresentationIndustryConfigKey(id))];
      const values = await Promise.all(keys.map(async configKey => [configKey, await getConfigStrict(configKey)]));
      saved = resolvePresentationIndustryTitle(visibleItem.schedule, schedules, presentations,
        getOrderedCycleMembers(), new Map(values));
    } else {
      saved = await getConfigStrict(key);
    }
  } catch (error) {
    console.error('산업명 불러오기 오류:', error);
    if (token === industryLoadToken && input.dataset.contextKey === key) {
      input.dataset.loaded = 'error';
      input.dataset.persisted = 'false';
      input.dataset.dirty = 'false';
      setIndustryNameSaveStatus('산업명을 불러오지 못했습니다.', true,()=>loadIndustryNameForContext(getAutomaticPresentationPlan(),category));
    }
    return;
  }
  if (token !== industryLoadToken || input.dataset.contextKey !== key) return;

  const savedName = typeof saved === 'string' ? saved.trim() : '';
  const inferredName = savedName ? '' : inferIndustryNameForContext(plan);
  const name = savedName || inferredName;
  const wasDirty = input.dataset.dirty === 'true';
  currentIndustryConfigKey = key;
  currentIndustryName = savedName || inferredName;
  globalThis.updateMyCommonTopic?.(key, name);
  if (!wasDirty) input.value = name;
  input.dataset.savedValue = savedName;
  input.dataset.persisted = String(Boolean(savedName));
  input.dataset.dirty = String(
    wasDirty || (!savedName && Boolean(input.value.trim()))
  );
  input.dataset.loaded = 'true';
  setIndustryNameSaveStatus(
    input.dataset.dirty === 'true'
      ? '저장 필요'
      : (savedName ? '저장됨' : '공통 주제나 산업명을 입력해 주세요.')
  );
}

function saveTurnIndustryName(opts = {}) {
  if (!presentationSetupReady) {
    setIndustryNameSaveStatus('발표 데이터를 먼저 다시 불러와 주세요.', true);
    return Promise.resolve(false);
  }
  const input = document.getElementById('thisTurnIndustry');
  const category = document.getElementById('thisTurnCategory').value;
  if (category !== 'industry') return Promise.resolve(true);
  if (input?.dataset.loaded === 'error') {
    setIndustryNameSaveStatus('기존 산업명을 확인하지 못해 저장하지 않았습니다.', true);
    return Promise.resolve(false);
  }

  const name = input?.value?.trim() || '';
  if (!name) {
    setIndustryNameSaveStatus('공통 주제나 산업명을 입력해 주세요.', true);
    input?.focus();
    return Promise.resolve(false);
  }
  try { validatePresentationSharedTheme(name); }
  catch (error) { setIndustryNameSaveStatus(error.message, true); input?.focus(); return Promise.resolve(false); }

  const plan = getAutomaticPresentationPlan();
  const visibleItem = getVisiblePresentationPlanItem(plan);
  const scheduleId = visibleItem?.schedule?.id || null;
  const draftCycle = getPresentationDraftCycleState(
    schedules,
    presentations,
    getOrderedCycleMembers(),
    { fromDate: toDateStr(new Date()) }
  );
  const topicCycle = scheduleId
    ? getPresentationIndustryCycle(scheduleId, schedules, getOrderedCycleMembers()) : null;
  const key = topicCycle?.key || getPresentationIndustryConfigKey(null, presentationDraftEpoch, draftCycle.cycleKey);
  if (!key) {
    setIndustryNameSaveStatus('저장할 발표 회차를 확인하지 못했습니다.', true);
    return Promise.resolve(false);
  }

  const requestToken = ++industrySaveToken;
  const request = { key, name, scheduleId, scheduleIds: topicCycle?.scheduleIds, requestToken, opts };
  const button = document.getElementById('saveIndustryNameBtn');
  industrySavePending += 1;
  button && (button.disabled = true);
  button && (button.textContent = '저장 중...');
  setIndustryNameSaveStatus('저장 중...');

  const queued = industrySaveQueue.then(
    () => persistTurnIndustryName(request),
    () => persistTurnIndustryName(request)
  );
  industrySaveQueue = queued.catch(() => false);
  return queued.finally(() => {
    industrySavePending = Math.max(0, industrySavePending - 1);
    if (!industrySavePending && button) {
      button.disabled = false;
      button.textContent = '저장';
    }
  });
}

async function persistTurnIndustryName(request) {
  const { key, name, scheduleId, scheduleIds, requestToken, opts } = request;
  const input = document.getElementById('thisTurnIndustry');
  try {
    validatePresentationSharedTheme(name);
    await setConfig(key, name);
    const targets = presentations.filter(presentation => {
      if (
        presentation.status !== 'planned' ||
        presentation.category !== 'industry' ||
        !presentation.topic
      ) {
        return false;
      }
      if (scheduleId) {
        return (scheduleIds || [String(scheduleId)]).includes(String(presentation.schedule_id || ''));
      }
      return isCurrentUnassignedPresentationDraft(
        presentation,
        presentationDraftEpoch
      );
    });
    const updates = targets.map(presentation => {
      const stockName = presentationTopicTail(presentation);
      const topic = name + ' > ' + stockName;
      return {
        presentation,
        topic,
        request: presentation.edit_revision == null
          ? Promise.resolve({ error: new Error('DB 수정 버전 적용이 필요합니다.') })
          : orderRepo.setTopic(sb, topic, presentation),
      };
    });
    const results = await Promise.all(updates.map(update => update.request));
    const failedCount = results.filter(result => result.error || !result.data).length;
    updates.forEach((update, index) => {
      if (!results[index].error && results[index].data) Object.assign(update.presentation, results[index].data);
    });

    currentIndustryConfigKey = key;
    currentIndustryName = name;
    if (
      requestToken === industrySaveToken &&
      input?.dataset.contextKey === key &&
      input.value.trim() === name
    ) {
      globalThis.updateMyCommonTopic?.(key, name);
      input.dataset.savedValue = name;
      input.dataset.persisted = 'true';
      input.dataset.dirty = String(failedCount > 0);
      input.dataset.loaded = 'true';
      setIndustryNameSaveStatus(
        failedCount ? '공통 주제 저장됨 · 일부 발표 반영 대기' : '사이클 전체에 저장됨',
        Boolean(failedCount)
      );
    }
    if (!opts.silent) {
      toast(failedCount
        ? '공통 주제는 저장됐지만 일부 발표가 변경되어 반영하지 못했습니다. 새로고침 후 다시 저장해 주세요.'
        : '같은 사이클 전체에 공통 주제가 저장되었습니다.');
    }
    notifyPresentationOrderChanged(presOrder);
    return failedCount === 0;
  } catch (error) {
    console.error('산업명 저장 오류:', error);
    if (requestToken === industrySaveToken) {
      setIndustryNameSaveStatus('저장 실패 · 다시 시도해 주세요.', true);
    }
    return false;
  }
}

async function ensureIndustryNameSaved() {
  if (document.getElementById('thisTurnCategory').value !== 'industry') return true;
  const input = document.getElementById('thisTurnIndustry');
  if (!input?.value?.trim()) {
    if (!adminUser) { toast('관리자가 공통 주제를 등록한 뒤 입력할 수 있습니다.'); return false; }
    document.getElementById('prepSettings').open=true;
    toast('공통 주제를 먼저 입력해 주세요.');
    input?.focus();
    return false;
  }
  if (
    input.dataset.dirty === 'true' ||
    input.dataset.persisted !== 'true' ||
    currentIndustryConfigKey !== input.dataset.contextKey
  ) {
    return saveTurnIndustryName({ silent: true });
  }
  return true;
}

function renderLegacyDraftNotice() {
  const notice = document.getElementById('legacyDraftNotice');
  if (!notice) return;
  const legacyDrafts = presentations.filter(presentation =>
    presentation.status === 'planned' &&
    !presentation.schedule_id &&
    !presentation.presented_at &&
    !isCurrentUnassignedPresentationDraft(
      presentation,
      presentationDraftEpoch
    )
  );
  notice.hidden = !legacyDrafts.length;
  if (!legacyDrafts.length) {
    notice.textContent = '';
    return;
  }
  notice.innerHTML =
    '<strong>이전 사이클 종목 ' + legacyDrafts.length + '건을 분리했습니다.</strong>' +
    '<span>기존 입력 내용은 삭제하지 않고, 새 사이클 자동 편성에서만 제외했습니다.</span>';
}

// ════════════════════════════════════════
// 멤버 패널
// ════════════════════════════════════════
async function movePresentationOrder(memberId, offset) {
  if (!adminUser || !orderEditing) return;
  if (presentationOrderSaving || !presentationSetupReady) return;
  const currentIndex = presOrder.findIndex(id => String(id) === String(memberId));
  const targetIndex = currentIndex + Number(offset || 0);
  if (
    currentIndex < 0 ||
    targetIndex < 0 ||
    targetIndex >= presOrder.length ||
    targetIndex === currentIndex
  ) {
    return;
  }

  const previousOrder = [...presOrder];
  const beforePlan = getAutomaticPresentationPlan();
  [presOrder[currentIndex], presOrder[targetIndex]] =
    [presOrder[targetIndex], presOrder[currentIndex]];
  const afterPlan = getAutomaticPresentationPlan();
  const impact = describePresentationPlanChanges(beforePlan, afterPlan);
  if (!confirm('전체 기본 발표 순서를 변경합니다.\n' + impact + '\n변경을 적용할까요?')) {
    presOrder = previousOrder;
    return;
  }
  presentationOrderSaving = true;
  renderMemberPresPanel();
  guessNextTurn();

  let orderSaved = false;
  try {
    await setConfig('pres_order', presOrder);
    orderSaved = true;
    let reconciliationSucceeded = true;
    let result = null;
    try {
      result = await reconcileAutomaticPresentationPlan();
    } catch (error) {
      reconciliationSucceeded = false;
      console.error('발표 순서 일정 반영 오류:', error);
      toast('순서는 저장됐지만 기존 발표 연결을 조정하지 못했습니다. 일정 화면에서 다시 확인해 주세요.');
    }
    notifyPresentationOrderChanged(presOrder);
    if (reconciliationSucceeded && !result?.patches?.length) {
      toast('발표 순서를 저장하고 일정에 반영했습니다.');
    }
  } catch (error) {
    if (!orderSaved) presOrder = previousOrder;
    toast('발표 순서를 저장하지 못했습니다. 다시 시도해 주세요.');
  } finally {
    presentationOrderSaving = false;
    renderMemberPresPanel();
    guessNextTurn();
  }
}

async function changeMemberPresentationSchedule(memberId, sourceId, targetId) {
  if (!adminUser || !orderEditing) return;
  if (presentationOrderSaving || !presentationSetupReady || sourceId === targetId) return;
  presentationOrderSaving = true;
  try {
    await loadPresentationManualRosters();
    const plan = getAutomaticPresentationPlan();
    const rosters = movePresentationInPlan(plan, sourceId, targetId, memberId);
    const member = members.find(m => String(m.id) === String(memberId));
    const source = plan.items.find(item => String(item.schedule.id) === String(sourceId));
    const target = plan.items.find(item => String(item.schedule.id) === String(targetId));
    if (!confirm((member?.name || '발표자') + ' 발표일 변경\n' +
      source?.schedule.event_date + ' → ' + target?.schedule.event_date +
      '\n변경 후 인원: 기존 회차 ' + rosters[sourceId].length + '명 / 이동 회차 ' + rosters[targetId].length +
      '명\n다른 멤버의 날짜는 유지됩니다. 적용할까요?')) return;
    const next = { ...presentationManualRosters, ...rosters };
    await setConfig(PRESENTATION_MANUAL_ROSTERS_KEY, next);
    presentationManualRosters = next;
    notifyPresentationOrderChanged(presOrder);
    await reconcileAutomaticPresentationPlan();
    toast('발표 날짜를 변경했습니다. 다른 멤버의 날짜는 유지됩니다.');
  } catch (error) {
    console.error('발표 날짜 변경 오류:', error);
    toast('발표 일정 반영을 완료하지 못했습니다. ' + (error.message || '다시 시도해 주세요.'));
  } finally {
    presentationOrderSaving = false;
    renderMemberPresPanel();
    guessNextTurn();
  }
}

function renderMemberPresPanel() {
  const panel = document.getElementById('memberPresPanel');
  if (!panel) return;

  // 기존 입력값 보존
  const expanded=panel.querySelector('.finished-group')?.open;
  const saved = {};
  panel.querySelectorAll('input[data-member-id]').forEach(inp => {
    if (inp.value) saved[inp.dataset.memberId] = {
      v: inp.value, code: inp.dataset.stockCode,
      price: inp.dataset.priceAt, cap: inp.dataset.capAt
    };
  });

  panel.innerHTML = '';

  // 전역 순서 배열 사용 (init에서 DB로부터 불러옴)
  // 삭제된 멤버 제거, 신규 멤버 추가
  const orderedMembers = normalizePresentationOrder(members, presOrder);
  presOrder = orderedMembers.map(member => member.id);
  const automaticPlan = getAutomaticPresentationPlan();
  const visiblePlanItem = getVisiblePresentationPlanItem(automaticPlan);
  const cycleCategory = visiblePlanItem?.schedule?.category ||
    getPresentationTurnState(presentations, orderedMembers, { schedules }).category;
  const completedByMember = new Map(
    getCurrentCycleCompletedPresentations(
      schedules,
      presentations,
      orderedMembers,
      {
        fromDate: toDateStr(new Date()),
        category: cycleCategory,
      }
    ).map(presentation => [String(presentation.member_id), presentation])
  );
  const entries=[];

  panel.innerHTML = '';
  orderedMembers.forEach((m, idx) => {

    const row  = document.createElement('div');
    row.className = 'pres-member-row';
    row.dataset.memberId = m.id;
    const mine = typeof presentationCurrentMember !== 'undefined' && String(presentationCurrentMember?.id) === String(m.id);
    if (mine) row.className += ' my-turn';

    // ── 순서 변경 버튼 (↑↓)
    const orderBtns = document.createElement('div');
    orderBtns.className = 'order-btns';
    const upBtn = document.createElement('button');
    upBtn.className = 'order-btn'; upBtn.textContent = '▲'; upBtn.title = '위로';
    upBtn.setAttribute('aria-label', m.name + ' 순서를 위로 이동');
    upBtn.disabled = presentationOrderSaving || !presentationSetupReady || idx === 0;
    upBtn.onclick = () => movePresentationOrder(m.id, -1);
    const dnBtn = document.createElement('button');
    dnBtn.className = 'order-btn'; dnBtn.textContent = '▼'; dnBtn.title = '아래로';
    dnBtn.setAttribute('aria-label', m.name + ' 순서를 아래로 이동');
    dnBtn.disabled = presentationOrderSaving ||
      !presentationSetupReady ||
      idx === orderedMembers.length - 1;
    dnBtn.onclick = () => movePresentationOrder(m.id, 1);
    orderBtns.appendChild(upBtn);
    orderBtns.appendChild(dnBtn);

    // ── 아바타
    const av = document.createElement('div');
    av.className = 'roster-number';
    av.style.cssText = 'width:28px;height:28px;font-size:11px;flex-shrink:0;';
    av.textContent = String(idx + 1);

    // ── 이름
    const nameDiv = document.createElement('div');
    nameDiv.style.cssText = 'font-size:13px;font-weight:500;width:48px;flex-shrink:0;';
    nameDiv.className='roster-name';
    nameDiv.textContent = m.name;
    if (mine) { nameDiv.textContent += ' · 나'; nameDiv.style.width = '68px'; }

    // ── 현재 자동 회차와 정확히 일치하는 draft만 편집한다.
    const autoItem = getMemberPresentationPlanItem(
      automaticPlan,
      m.id,
      schedules,
      presentations
    );
    const draft = findCurrentPresentationDraft(
      presentations,
      m.id,
      {
        scheduleId: autoItem?.schedule.id,
        category: autoItem?.schedule.category || cycleCategory,
        afterDate: getPresentationTurnState(presentations, orderedMembers, { schedules }).completedThrough,
        draftEpoch: presentationDraftEpoch,
      }
    );
    // A pending assigned session takes precedence over any previous completion.
    const completed = autoItem ? null : (completedByMember.get(String(m.id)) || null);
    const displayRow = draft || completed;
    const isCompleted = !draft && !!completed;

    const isAssigned   = draft && !!draft.schedule_id;
    const assignedDate = isAssigned
      ? (schedules.find(s => s.id === draft.schedule_id)?.event_date || draft.presented_at)
      : null;
    const displayDate = isCompleted
      ? getPresentationRotationDate(completed, schedules)
      : assignedDate || autoItem?.schedule.event_date;

    // ── 우측 영역: 종목 입력 or 선택 칩
    const rightArea = document.createElement('div');
    rightArea.className = 'presentation-member-fields';
    const status=document.createElement('span');
    status.className='prep-status';
    status.textContent=isCompleted?'발표 완료':draft?.topic?getPresentationReadiness(draft):autoItem?'미등록':'배정 대기';
    status.dataset.state=status.textContent;
    if (displayRow?.topic) {
      // 종목 선택됨 → 칩으로 표시
      const topicName = parsePresentationStockName(displayRow);
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'pres-stock-chip ' + (
        isCompleted ? 'chip-completed' : (isAssigned ? 'chip-assigned' : 'chip-unassigned')
      );
      chip.title = isCompleted ? '발표 기록 보기' : '클릭하여 편집';
      chip.setAttribute(
        'aria-label',
        m.name + (isCompleted ? ' 완료 발표 보기: ' : ' 발표종목 편집: ') + topicName
      );
      chip.onclick = isCompleted
        ? () => goToSchedulePage(
            'presentations?view=history&id=' + encodeURIComponent(completed.id)
          )
        : () => openPresEditModal(m, draft);
      chip.innerHTML = '<span class="chip-name">'+escapeHtml(topicName.replace('[자유 주제]','[기타]'))+'</span>'+
        (displayDate?'<span class="chip-date">'+escapeHtml(prepDate(displayDate))+'</span>':'');
      rightArea.appendChild(chip);

    } else {
      // 이전 회차 완료 기록도 보여 주어 '미입력'으로 오해하지 않게 한다.
      const latestCompleted = presentations
        .filter(p => String(p.member_id) === String(m.id) && p.status === 'done' && p.topic &&
          getPresentationRotationDate(p, schedules) &&
          getPresentationRotationDate(p, schedules) <= toDateStr(new Date()))
        .slice().sort((a, b) =>
          String(getPresentationRotationDate(b, schedules)).localeCompare(
            String(getPresentationRotationDate(a, schedules))) ||
          String(b.created_at || '').localeCompare(String(a.created_at || ''))
        )[0];
      if (latestCompleted) {
        const historyBtn = document.createElement('button');
        historyBtn.type = 'button';
        historyBtn.className = 'pres-stock-chip chip-completed prior-talk';
        historyBtn.style.flexBasis = '100%';
        historyBtn.textContent = '최근 발표 완료 · ' +
          prepDate(getPresentationRotationDate(latestCompleted, schedules)) + ' · ' + latestCompleted.topic.replace('[자유 주제]', '[기타]');
        historyBtn.setAttribute('aria-label', m.name + ' 최근 완료 발표 보기: ' + latestCompleted.topic.replace('[자유 주제]', '[기타]'));
        historyBtn.onclick = () => goToSchedulePage(
          'presentations?view=history&id=' + encodeURIComponent(latestCompleted.id)
        );
        rightArea.appendChild(historyBtn);
      }

      // 종목 미입력 → 검색 입력창 + 직접 입력 버튼
      const wrap = document.createElement('div');
      wrap.className = 'presentation-stock-search';

      const searchWrap = document.createElement('div');
      searchWrap.className = 'presentation-stock-search-field';

      const input = document.createElement('input');
      input.type = 'text'; input.placeholder = latestCompleted ? '다음 발표 종목 검색...' : '종목 검색...';
      input.style.cssText = 'width:100%;font-size:12px;padding:5px 8px;';
      input.setAttribute('aria-label', m.name + ' 발표종목 검색');
      input.dataset.memberId   = m.id;
      input.dataset.memberName = m.name;
      input.dataset.stockCode  = '';
      input.dataset.priceAt    = '';
      input.dataset.capAt      = '';
      const savedInput = saved[String(m.id)];
      if (savedInput) {
        input.value = savedInput.v || '';
        input.dataset.stockCode = savedInput.code || '';
        input.dataset.priceAt = savedInput.price || '';
        input.dataset.capAt = savedInput.cap || '';
      }

      const dd = document.createElement('div');
      dd.className = 'pres-stock-dropdown';
      dd.style.cssText = 'display:none;position:absolute;top:100%;left:0;right:0;z-index:400;' +
        'background:var(--surface);border:0.5px solid var(--border2);border-radius:var(--r-md);' +
        'box-shadow:0 4px 12px rgba(0,0,0,0.1);max-height:160px;overflow-y:auto;margin-top:2px;';

      input.addEventListener('keydown', e => {
        if (e.key === 'Enter' && input.value.trim()) {
          // 드롭다운에 아무것도 없으면 직접 입력으로 처리
          if (dd.style.display === 'none' || !dd.children.length) {
            manualBtn.click();
          }
        }
      });

      // 직접 입력 버튼
      const manualBtn = document.createElement('button');
      manualBtn.className = 'btn';
      manualBtn.style.cssText = 'font-size:11px;padding:3px 7px;flex-shrink:0;white-space:nowrap;color:var(--muted);';
      manualBtn.textContent = '직접 입력';
      manualBtn.title = '검색 안 되는 종목 (해외주식 등) 직접 입력';
      manualBtn.onclick = async () => {
        const stockName = input.value.trim();
        if (!stockName) { toast('종목명을 먼저 입력하세요.'); input.focus(); return; }
        if (!await ensureIndustryNameSaved()) return;
        const entry = buildPresentationEntry(stockName, autoItem, automaticPlan);
        const payload = buildPresentationDraftStoragePayload({
          member_id: m.id, status: 'planned',
          topic: entry.topic,
          category: entry.category,
          stock_code: null, price_at: null, market_cap_at: null,
          schedule_id: autoItem?.schedule.id || null,
          presented_at: autoItem?.schedule.event_date,
        }, { existingDate: draft?.presented_at });
        openPresEditModal(m, { ...draft, ...payload }, payload);
      };

      // 종목 선택은 임시 입력이며 상세 창의 저장 버튼으로 확정한다.
      bindStockSearch(input, dd, async s => {
        if (!await ensureIndustryNameSaved()) return;
        const entry = buildPresentationEntry(s.stock_name, autoItem, automaticPlan);
        const payload = buildPresentationDraftStoragePayload({
          member_id: m.id, status: 'planned',
          topic: entry.topic,
          category: entry.category,
          stock_code:    s.stock_code   || null,
          market_cap_at: s.market_cap   || null,
          schedule_id: autoItem?.schedule.id || null,
          presented_at: autoItem?.schedule.event_date,
        }, { existingDate: draft?.presented_at });
        openPresEditModal(m, { ...draft, ...payload }, payload);
      }, { limit: 8 });

      searchWrap.appendChild(input);
      searchWrap.appendChild(dd);
      wrap.appendChild(searchWrap);
      wrap.appendChild(manualBtn);
      const freeBtn = document.createElement('button');
      freeBtn.type = 'button';
      freeBtn.className = 'btn';
      freeBtn.textContent = '기타';
      freeBtn.setAttribute('aria-label', m.name + ' 기타 발표 입력');
      freeBtn.onclick = async () => {
        if (!await ensureIndustryNameSaved()) return;
        const entry = buildPresentationEntry(FREE_PRESENTATION_PREFIX + input.value.trim(), autoItem, automaticPlan);
        const payload = buildPresentationDraftStoragePayload({
          member_id: m.id, status: 'planned', topic: entry.topic, category: entry.category,
          stock_code: null, price_at: null, market_cap_at: null, target_cap: null,
          schedule_id: autoItem?.schedule.id || null,
          presented_at: autoItem?.schedule.event_date,
        }, { existingDate: draft?.presented_at });
        openPresEditModal(m, { ...draft, ...payload }, payload);
      };
      wrap.appendChild(freeBtn);
      const inputPanel=document.createElement('details');
      inputPanel.className='topic-entry';
      const summary=document.createElement('summary');
      summary.textContent=displayDate?prepDate(displayDate)+' · 주제 등록':'주제 등록';
      inputPanel.open=Boolean(savedInput);
      inputPanel.append(summary,wrap);
      rightArea.appendChild(inputPanel);
    }

    row.appendChild(orderBtns);
    row.appendChild(av);
    row.appendChild(nameDiv);
    if (autoItem && !isCompleted) {
      const dateSelect = document.createElement('select');
      dateSelect.setAttribute('aria-label', m.name + ' 발표 날짜 변경');
      dateSelect.title = '날짜를 변경해도 다른 멤버의 발표일은 유지됩니다.';
      dateSelect.className = 'presentation-date-select';
      dateSelect.disabled = presentationOrderSaving || !presentationSetupReady;
      for (const item of automaticPlan.items) {
        const option = document.createElement('option');
        option.value = String(item.schedule.id);
        option.textContent = item.schedule.event_date + ' · ' + (CAT_LABEL[item.schedule.category] || '발표');
        option.selected = String(item.schedule.id) === String(autoItem.schedule.id);
        dateSelect.appendChild(option);
      }
      dateSelect.onchange = () => changeMemberPresentationSchedule(
        m.id, String(autoItem.schedule.id), dateSelect.value
      );
      const dateLabel = document.createElement('label');
      dateLabel.className = 'presentation-date-field';
      const caption = document.createElement('span');
      caption.textContent = '발표 날짜';
      dateLabel.append(caption, dateSelect);
      rightArea.appendChild(dateLabel);
    }
    row.appendChild(rightArea);
    row.appendChild(status);
    entries.push({row,isCompleted,date:autoItem?.schedule.event_date||assignedDate||'9999',idx});
  });
  if(orderEditing){
    entries.forEach(entry=>panel.appendChild(entry.row));
  }else{
    entries.filter(e=>!e.isCompleted).sort((a,b)=>a.date.localeCompare(b.date)||a.idx-b.idx)
      .forEach(entry=>panel.appendChild(entry.row));
    const finished=entries.filter(e=>e.isCompleted);
    if(finished.length){
      const group=document.createElement('details');
      group.className='finished-group';
      group.open=Boolean(expanded);
      const summary=document.createElement('summary');
      summary.textContent='발표 완료 '+finished.length+'명';
      group.appendChild(summary);
      finished.forEach(entry=>group.appendChild(entry.row));
      panel.appendChild(group);
    }
  }
  renderLegacyDraftNotice();
  renderMyPresentationCard(automaticPlan);
  renderRoundReadiness(automaticPlan);
}

function describePresentationPlanChanges(before, after) {
  const changes = [];
  for (const member of members) {
    const dates = plan => (plan.items || [])
      .filter(item => (item.memberIds || []).map(String).includes(String(member.id)))
      .map(item => item.schedule.event_date).join(', ') || '미배정';
    const oldDates = dates(before);
    const newDates = dates(after);
    if (oldDates !== newDates) changes.push(member.name + ': ' + oldDates + ' → ' + newDates);
  }
  return changes.length ? changes.join('\n') : '현재 등록된 회차의 발표 날짜는 유지됩니다.';
}



function prepDate(value) {
  if(!/^\d{4}-\d{2}-\d{2}$/.test(value))return value;
  const d=new Date(value+'T00:00:00');
  return (d.getMonth()+1)+'월 '+d.getDate()+'일('+ '일월화수목금토'[d.getDay()]+')';
}

function renderRoundReadiness(plan) {
  const focused = globalThis.getFocusedPresentationPlanItem?.(plan);
  const container = document.getElementById('roundReadiness');
  if (!container) return;
  container.innerHTML = '';
  if (!plan.items?.length) {
    container.textContent = '예정된 발표 일정이 없습니다. 스터디 일정에서 날짜를 등록해 주세요.';
    return;
  }
  const selected = focused || plan.items[0];
  for (const item of [selected, ...plan.items.filter(i => i.schedule.id !== selected.schedule.id)]) {
    const current = item === selected;
    const section = document.createElement(current ? 'section' : 'details');
    const done = getPlanItemDoneMemberIds(item,schedules,presentations);
    const entries = (item.memberIds || []).map(id => {
      if (done.has(String(id))) {
        const finished = getLinkedSchedulePresentations(item.schedule,schedules,presentations).find(p=>String(p.member_id)===String(id) && p.status==='done');
        return {member:members.find(m=>String(m.id)===String(id)),draft:finished,state:'발표 완료'};
      }
      const member = members.find(m => String(m.id) === String(id));
      let draft = findCurrentPresentationDraft(presentations, id, {
        scheduleId: item.schedule.id, draftEpoch: presentationDraftEpoch,
      });
      if (draft && !draft.schedule_id) {
        const assigned = getNextPresentationInputPlanItem(plan, id, schedules, presentations);
        if (String(assigned?.schedule.id) !== String(item.schedule.id)) draft = null;
      }
      return { member, draft, state: getPresentationReadiness(draft) };
    });
    const complete = entries.filter(entry => entry.state.endsWith('완료')).length;
    const tag = current ? 'h3' : 'summary';
    section.innerHTML = '<' + tag + '>' + escapeHtml(prepDate(item.schedule.event_date) + ' · ' + (CAT_LABEL[item.schedule.category] || '발표')) + '</' + tag + '>' +
      (globalThis.StudyOverview?.bars(entries)||'<p>준비 완료 '+complete+'/'+entries.length+'명</p>')+
      (entries.length?'<details class="studyGuide"><summary>준비 완료 기준</summary><p>종목 발표는 주제와 투자 근거, 위험 요인을 모두 작성하면 완료됩니다. 기타 발표는 주제와 핵심 내용을 작성하면 됩니다.</p></details>':'');
    for (const entry of entries) {
      const row = document.createElement('p');
      const topic=(entry.draft?.topic || '주제 미정').replace('[자유 주제]', '[기타]');
      row.innerHTML='<strong>'+escapeHtml(entry.member?.name||'발표자')+'</strong><span>'+escapeHtml(topic)+'</span>'+
        '<small class="prep-status" data-state="'+entry.state+'">'+entry.state+'</small>';
      row.className = entry.state === '발표 완료' ? 'person finished' : entry.state === '준비 완료' ? 'person ready' : entry.state === '주제 등록' ? 'person started' : 'person pending';
      if(typeof presentationCurrentMember!=='undefined'&&presentationCurrentMember&&entry.member?.id===presentationCurrentMember.id)row.className+=' studyMe';
      section.appendChild(row);
    }
    if (!current) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'btn';
      button.textContent = '이 회차 선택';
      button.onclick = () => goToSchedulePage('presentations?view=prepare&schedule=' + encodeURIComponent(item.schedule.id));
      section.appendChild(button);
    }
    container.appendChild(section);
  }
}

function showMyStudyOrder(){
  document.getElementById('prepRoster').open=true;
  const target=document.querySelector('.pres-member-row.my-turn')||document.getElementById('prepRoster');
  const finished=target.closest('.finished-group');
  if(finished)finished.open=true;
  target.scrollIntoView({block:'center'});
}
function renderMyPresentationCard(plan) {
  const card = document.getElementById('myPresentationCard');
  if (!card || !presentationCurrentMember) return;
  const member = presentationCurrentMember;
  const position=globalThis.StudyOverview?.orderLabel(presOrder,member.id)||'';
  const item = getMemberPresentationPlanItem(plan, member.id, schedules, presentations);
  const draft = item ? findCurrentPresentationDraft(presentations, member.id, {
    scheduleId: item.schedule.id, draftEpoch: presentationDraftEpoch,
  }) : null;
  card.hidden = false;
  card.classList.toggle('waiting',!item);
  if (!item) {
    card.innerHTML = '<div><span class="presentation-order-eyebrow">내 다음 발표</span><b>'+position+'</b></div><p>배정 대기 · 날짜 미정</p><div class="orderJump"><button class="btn" type="button" onclick="showMyStudyOrder()">내 순서 보기</button></div>';
    return;
  }
  const date = item.schedule.event_date;
  const days = Math.round((Date.parse(date) - Date.parse(toDateStr(new Date()))) / 86400000);
  const countdown = days === 0 ? '오늘' : days > 0 ? 'D-' + days : '';
  const title = getFocusedPresentationPlanItem(plan) === item ? '선택한 회차의 내 발표' : '내 다음 발표';
  card.innerHTML = '<div><span class="presentation-order-eyebrow">' + title + ' · ' + position + '　' + countdown + '</span>' +
    '<h2>' + escapeHtml(prepDate(date) + ' · ' + (CAT_LABEL[item.schedule.category] || '발표')) + '</h2>' +
    '<p id="myCommonTopic" hidden></p><p>내 주제　' + escapeHtml(getPresentationDisplayInfo(draft, schedules).topic || '미등록') +
    '</p><p><b>' + escapeHtml(getPresentationReadiness(draft)) + '</b></p></div>';
  if (item.schedule.category === 'industry') showMyCommonTopic(item.schedule);
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'btn btn-primary';
  button.textContent = draft?.topic ? (getPresentationReadiness(draft)==='준비 완료' ? '내 발표 수정' : '발표 내용 작성') : '발표 주제 등록';
  if(draft?.topic && getPresentationReadiness(draft)==='주제 등록'){
    const todo=document.createElement('p');
    todo.className='prep-todo';
    todo.textContent='작성할 항목 · '+[!draft.reason?.trim() && (isFreePresentation(draft)?'발표 내용':'추천 이유'),!isFreePresentation(draft)&&!draft.risk?.trim()&&'리스크'].filter(Boolean).join(' · ');
    card.firstElementChild.append(todo);
  }
  button.onclick = () => {
    if (draft?.topic) { openPresEditModal(member, draft); return; }
    const row = [...document.querySelectorAll('.pres-member-row')].find(el => String(el.dataset.memberId) === String(member.id));
    const entry=row?.querySelector('.topic-entry');
    const roster=document.getElementById('prepRoster');
    if(roster)roster.open=true;
    if(entry)entry.open=true;
    row?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    row?.querySelector('input')?.focus({ preventScroll: true });
  };
  card.appendChild(button);
}

function updateMyCommonTopic(key, name) {
  const common=document.getElementById('roundTopic');
  if(common && key===currentIndustryConfigKey)common.textContent=name?'공통 주제 · '+name:'';
  const el = document.getElementById('myCommonTopic');
  if (el?.dataset?.key === key) el.textContent = '공통 주제　' + (name || '미정');
}

async function showMyCommonTopic(schedule) {
  const el = document.getElementById('myCommonTopic');
  const ordered = getOrderedCycleMembers();
  const cycle = getPresentationIndustryCycle(schedule.id, schedules, ordered);
  if (!cycle?.key) return;
  el.hidden = false;
  el.dataset.key = cycle.key;
  if (currentIndustryConfigKey === cycle.key) return updateMyCommonTopic(cycle.key, currentIndustryName);
  SssView.pending(el,'공통 주제 확인 중…');
  try {
    const keys = [cycle.key, ...(cycle.topicScheduleIds || cycle.scheduleIds).map(id => getPresentationIndustryConfigKey(id))];
    const values = await Promise.all(keys.map(async key => [key, await getConfigStrict(key)]));
    if (el.isConnected && currentIndustryConfigKey !== cycle.key)
      updateMyCommonTopic(cycle.key, resolvePresentationIndustryTitle(schedule, schedules, presentations, ordered, new Map(values)));
  } catch {
    if (el.isConnected && el.dataset.key===cycle.key && currentIndustryConfigKey !== cycle.key) SssView.failure(el,'공통 주제 조회 실패',()=>showMyCommonTopic(schedule));
  }
}

function toggleOrderEdit() {
  if (!adminUser || !presentationSetupReady || presentationOrderSaving) return;
  orderEditing = !orderEditing;
  if(orderEditing)document.getElementById('prepRoster').open=true;
  document.getElementById('memberPresPanel').classList.toggle('editing', orderEditing);
  const button = document.getElementById('editOrder');
  button.textContent = orderEditing ? '편집 종료' : '순서 편집';
  button.setAttribute('aria-pressed', String(orderEditing));
  renderMemberPresPanel();
  updatePanelGuide();
}

// 외부 클릭 시 드롭다운 닫기
document.addEventListener('click', e => {
  if (!e.target.closest('.pres-stock-input') &&
      !e.target.closest('.pres-stock-dropdown') &&
      !e.target.closest('[data-member-id]')) {
    document.querySelectorAll('.pres-stock-dropdown').forEach(d => d.style.display = 'none');
  }
});

// 발표 일정은 순서와 등록된 스터디 날짜를 기준으로 자동 연결된다.
function updatePanelGuide() {
  const guide = document.getElementById('panelGuide');
  if (guide) guide.textContent = orderEditing ? '화살표로 순서를, 날짜 선택으로 개인 일정을 변경합니다. 변경 즉시 저장됩니다.' : '';
}
window.addEventListener('resize', updatePanelGuide);
document.addEventListener('DOMContentLoaded', updatePanelGuide);
setTimeout(updatePanelGuide, 100);

function getOrderedCycleMembers() {
  return normalizePresentationOrder(members, presOrder);
}

function getAutomaticPresentationPlan(fromDate = toDateStr(new Date())) {
  return buildPresentationSchedulePlan(
    schedules,
    presentations,
    getOrderedCycleMembers(),
    { fromDate }
  );
}

function getFocusedPresentationPlanItem(plan) {
  if (!requestedScheduleId) return null;
  if (plan?.byScheduleId instanceof Map) {
    return plan.byScheduleId.get(String(requestedScheduleId)) || null;
  }
  return (plan?.items || []).find(item =>
    String(item.schedule?.id || '') === String(requestedScheduleId)
  ) || null;
}

function getMemberPresentationPlanItem(
  plan,
  memberId,
  allSchedules = schedules,
  allPresentations = presentations
) {
  const focusedItem = getFocusedPresentationPlanItem(plan);
  const memberKey = String(memberId);
  if (
    focusedItem &&
    (focusedItem.memberIds || []).map(String).includes(memberKey) &&
    !getPlanItemDoneMemberIds(
      focusedItem,
      allSchedules,
      allPresentations
    ).has(memberKey)
  ) {
    return focusedItem;
  }
  return getNextPresentationInputPlanItem(
    plan,
    memberId,
    allSchedules,
    allPresentations
  );
}

function buildPresentationEntry(stockName, autoItem, plan) {
  const fallbackCategory = document.getElementById('thisTurnCategory').value;
  const category = autoItem?.schedule.category || fallbackCategory;
  const contextItem = getFocusedPresentationPlanItem(plan) || plan?.items?.[0] || null;
  const matchesVisibleContext = !autoItem?.schedule || !contextItem?.schedule ||
    getPresentationIndustryCycle(contextItem.schedule.id, schedules, getOrderedCycleMembers())
      .scheduleIds.includes(String(autoItem.schedule.id));
  const industry = category === 'industry' && matchesVisibleContext
    ? (currentIndustryName || document.getElementById('thisTurnIndustry')?.value?.trim() || '')
    : '';
  if (industry) validatePresentationSharedTheme(industry);
  return {
    category,
    topic: industry ? industry + ' > ' + stockName : stockName,
  };
}

async function registerDraftForFutureCycleIfNeeded(draft, autoItem) {
  if (!draft?.id || autoItem || draft.schedule_id) return false;
  if (!shouldCarryPresentationDraftToNextCycle(
    draft.member_id,
    schedules,
    presentations,
    getOrderedCycleMembers(),
    { fromDate: toDateStr(new Date()) }
  )) {
    return false;
  }
  try {
    await registerPresentationDraftCarryoverIds([draft.id]);
    return true;
  } catch (error) {
    console.error('다음 사이클 발표 초안 보존 오류:', error);
    toast('종목은 저장됐지만 다음 사이클 연결을 보존하지 못했습니다. 다시 저장해 주세요.');
    return false;
  }
}

async function reconcileAutomaticPresentationPlan(fromDate = toDateStr(new Date())) {
  const result = await syncPlannedPresentationsToSchedulePlan(
    sb,
    schedules,
    presentations,
    getOrderedCycleMembers(),
    { fromDate }
  );
  if (result.patches.length) await reloadPresentationSetupData();
  refreshPresentationScheduleViews();
  guessNextTurn();
  if (result.patches.length) {
    toast('발표 순서에 맞춰 ' + result.patches.length + '건의 일정 배정을 자동 조정했습니다.');
  }
  return result;
}

function guessNextTurn() {
  const guide = document.getElementById('turnGuide');
  const plan = getAutomaticPresentationPlan();
  const focusedItem = getFocusedPresentationPlanItem(plan);
  const visibleItem = focusedItem || plan.items?.[0] || null;
  const visibleSchedule = visibleItem?.schedule || null;
  const category = visibleSchedule?.category ||
    getPresentationTurnState(presentations, getOrderedCycleMembers(), { schedules }).category;
  const categorySelect = document.getElementById('thisTurnCategory');
  categorySelect.value = category;
  categorySelect.disabled = Boolean(visibleSchedule);
  document.getElementById('categoryHint').hidden=!visibleSchedule;
  categorySelect.title = visibleSchedule
    ? '발표 종류는 스터디 일정에서 변경할 수 있습니다.'
    : '일정이 등록되기 전 사용할 발표 종류입니다.';
  document.getElementById('roundTopic').hidden=category!=='industry';
  onTurnCategoryChange();

  document.getElementById('turnTitle').textContent = focusedItem
    ? '선택한 스터디 준비 현황'
    : '발표 준비 현황';
  const nextMembers = visibleItem?.members || plan.nextMembers;
  const nextNames = nextMembers.map(member => member.name);
  const when = visibleSchedule
    ? visibleSchedule.event_date + ' 스터디'
    : '다음 스터디 일정 등록 시';
  const categoryLabel = CAT_LABEL[category] || category;
  const guideHtml = nextNames.length
    ? '<strong style="color:var(--accent);">' + escapeHtml(when) + '</strong>' +
      '<span class="presentation-turn-category">' + escapeHtml(categoryLabel) + '</span>' +
      '<span>발표자 <strong>' + nextNames.map(escapeHtml).join(' → ') + '</strong></span>' +
      (nextNames.length < PRESENTATION_GROUP_SIZE ? ' · 이번 발표 순서의 마지막 회차' : '')
    : '활성 발표자가 없습니다.';
  guide.innerHTML = visibleSchedule ? '' : guideHtml;
  loadIndustryNameForContext(plan, category);
}

async function init() {
  const session = await requireAuth();
  presentationEditorAccountId = session?.user?.id || null;
  checkDBConnection();

  try {
    [adminUser, presentationCurrentMember] = await Promise.all([isAdmin(), getCurrentMember()]);
    const [savedOrder] = await Promise.all([getConfigStrict('pres_order'), loadSharedData()]);
    presOrder = normalizePresentationOrder(members, savedOrder).map(member => member.id);
    await syncLoadedPastPresentations(getOrderedCycleMembers());
    const inferredDraftCycle = await getPresentationDraftCycleStateFromSavedMarker(
      schedules,
      presentations,
      getOrderedCycleMembers(),
      { fromDate: toDateStr(new Date()) }
    );
    const draftCycle = await ensurePresentationDraftCycle(
      inferredDraftCycle.cycleKey,
      { cycleMarker: inferredDraftCycle.cycleMarker }
    );
    await recoverInitialPresentationDrafts(
      sb,
      schedules,
      presentations,
      getOrderedCycleMembers(),
      {
        fromDate: toDateStr(new Date()),
        cycleState: draftCycle,
      }
    );
    await reconcileAutomaticPresentationPlan();
    presentationSetupReady = true;
  } catch(e) {
    console.error('데이터 로드 오류:', e.message);
    lockPresentationSetup();
    return false;
  }

  guessNextTurn();
  renderMemberPresPanel();
  document.getElementById('editOrder').hidden = !adminUser;
  const settings=document.getElementById('prepSettings');
  settings.hidden=!adminUser;
  settings.ontoggle=()=>{if(!settings.open && orderEditing)toggleOrderEdit()};
  updatePanelGuide();
  const focus = new URLSearchParams(location.search).get('focus');
  if (focus === 'order') document.getElementById('prepRoster').open=true;
  if (focus === 'order') showMyStudyOrder();
  if (focus === 'mine' && presentationCurrentMember) {
    const plan = getAutomaticPresentationPlan();
    const chosen = getFocusedPresentationPlanItem(plan);
    if (!requestedScheduleId || (chosen && chosen === getMemberPresentationPlanItem(plan, presentationCurrentMember.id))) {
      document.querySelector('#myPresentationCard button')?.click();
    }
  }
}

document.sssInitialLoad = init();

// HTML event handlers and calls from other frames.
Object.assign(window, {
  reloadConflictedPresentation,
  updatePresEditFormat,
  closePresEditModal,
  savePresEditModal,
  clearPresEditStock,
  onTurnCategoryChange,
  onIndustryNameInput,
  saveTurnIndustryName,
  renderMemberPresPanel,
  prepDate,
  showMyStudyOrder,
  updateMyCommonTopic,
  toggleOrderEdit,
  updatePanelGuide,
  getFocusedPresentationPlanItem
});
