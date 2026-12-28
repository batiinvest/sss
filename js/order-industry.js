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
          : sb.from('presentations').update({ topic }).eq('id', presentation.id)
            .eq('edit_revision', presentation.edit_revision).select().maybeSingle(),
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
