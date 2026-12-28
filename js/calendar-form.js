function splitScheduleDescription(description) {
  let text = String(description || '').replace(/\r/g, '').trim();
  const presentationBlocks = [];
  while (text) {
    const lines = text.split('\n');
    if (!/^[《【].+[》】]$/.test((lines[0] || '').trim())) break;
    let index = 1;
    let foundPresentation = false;
    while (index < lines.length && /^\d+\.\s+.+\s+[—-]\s+.+$/.test(lines[index].trim())) {
      foundPresentation = true;
      index += 1;
    }
    if (!foundPresentation) break;
    presentationBlocks.push(lines.slice(0, index).join('\n').trim());
    while (index < lines.length && !lines[index].trim()) index += 1;
    text = lines.slice(index).join('\n').trim();
  }
  return {
    presentationPrefix: presentationBlocks.join('\n\n'),
    memo: text,
  };
}

function extractScheduleMemo(description) {
  return splitScheduleDescription(description).memo;
}

function showScheduleFormError(message, field) {
  const error = document.getElementById('scheduleFormError');
  error.textContent = message || '';
  document.querySelectorAll('#scheduleForm [aria-invalid="true"]').forEach(input => input.removeAttribute('aria-invalid'));
  if (field) {
    field.setAttribute('aria-invalid', 'true');
    field.focus();
  }
}

function getSelectedScheduleEventType() {
  const type = document.getElementById('s-event-type').value;
  return type === 'cycle' ? 'study' : type || 'study';
}

const STUDY_VENUE='슈가맨워크 수지성복역점';
function usesStudyVenue(type,date,original){
  if(type!=='study')return false;
  // An unrelated edit must not rewrite an earlier meeting's venue.
  return !(original?.id && isPresentationSchedule(original) && date===original.event_date && date<studyClock().day);
}
function syncStudyVenue(){
  const input=document.getElementById('s-location');
  if(!input)return;
  const original=editingScheduleId?schedules.find(row=>String(row.id)===String(editingScheduleId)):null;
  const fixed=usesStudyVenue(getSelectedScheduleEventType(),document.getElementById('s-date').value,original);
  if(fixed&&!input.readOnly)input.dataset.manual=input.value;
  if(!fixed&&input.readOnly)input.value=input.dataset.manual||'';
  input.readOnly=fixed;
  if(fixed)input.value=STUDY_VENUE;
  document.getElementById('venueHint').hidden=!fixed;
}
function getSelectedScheduleCategory() {
  return getScheduleCategoryForEventType(
    getSelectedScheduleEventType(),
    document.getElementById('s-category').value
  );
}

function getResolvedScheduleTitle() {
  const category = getSelectedScheduleCategory();
  return resolveScheduleTitle({
    eventType: getSelectedScheduleEventType(),
    category,
    otherTitle: document.getElementById('s-title').value,
    editing: Boolean(editingScheduleId),
    originalEventType: formOriginalScheduleType,
    originalCategory: formOriginalScheduleCategory,
    originalTitle: formOriginalScheduleTitle,
  });
}

function updateScheduleTypeFields(resetSeries = false) {
  const eventType = getSelectedScheduleEventType();
  const themeGroup = document.getElementById('s-theme-group');
  const themeSelect = document.getElementById('s-category');
  const otherTitleGroup = document.getElementById('s-other-title-group');
  const otherTitleInput = document.getElementById('s-title');
  const isStudy = eventType === 'study';
  const isOther = eventType === 'other';

  syncStudyVenue();
  themeGroup.hidden = !isStudy;
  themeSelect.disabled = !isStudy;
  otherTitleGroup.hidden = !isOther;
  otherTitleInput.disabled = !isOther;
  if (isOther && !otherTitleInput.value.trim()) {
    otherTitleInput.value = getAutomaticScheduleTitle('other');
  }
  updateScheduleSeriesPreview(resetSeries);
}

function handleScheduleTypeChange() {
  updateScheduleTypeFields(true);
}

function handleScheduleThemeChange() {
  updateScheduleSeriesPreview();
}

function registrationMode() {
  return editingScheduleId ? 'single' : document.getElementById('s-event-type').value;
}

function isScheduleSeriesEnabled() {
  const category = getSelectedScheduleCategory();
  return !editingScheduleId &&
    isPresentationSchedule({ category }) &&
    registrationMode() === 'cycle';
}

function updateScheduleSeriesPreview() {
  const eventType = getSelectedScheduleEventType();
  const themeSelect = document.getElementById('s-category');
  const studyCycleMode = registrationMode() === 'cycle';
  if (studyCycleMode && !editingScheduleId && eventType === 'study') {
    themeSelect.value = getNextStudyCycleState(schedules, normalizePresentationOrder(members, presOrder), {
      startDate: document.getElementById('s-date').value, presentations,
    }).category;
    themeSelect.disabled = true;
  }
  const category = getSelectedScheduleCategory();
  const studyName = category === 'stock' ? '기업스터디' : '산업스터디';
  const eligible = !editingScheduleId && isPresentationSchedule({ category });
  const section = document.getElementById('scheduleSeriesSection');
  const series = isScheduleSeriesEnabled();
  const preview = document.getElementById('scheduleSeriesPreview');
  const saveButton = document.getElementById('saveScheduleBtn');
  const guide = document.getElementById('scheduleFormGuide');


  const sessionCount = Math.ceil(normalizePresentationOrder(members, presOrder).length / PRESENTATION_GROUP_SIZE);
  document.getElementById('scheduleSeriesLabel').textContent =
    `2주 간격 · 회당 최대 ${PRESENTATION_GROUP_SIZE}명 · 총 ${sessionCount}회 자동 편성`;

  section.hidden = !series;
  guide.textContent = editingScheduleId
    ? '선택한 일정 한 건만 수정하며, 연결된 발표 순서는 저장 후 자동으로 다시 맞춰집니다.'
    : eligible
      ? (series ? '시작일에 따라 산업 분석과 기업 분석을 번갈아 자동 선택합니다.' : '선택한 날짜에 스터디 한 건만 등록합니다.')
      : eventType === 'dinner'
        ? '회식은 선택한 날짜에 한 번 등록되며 제목은 자동으로 정해집니다.'
        : '기타 일정은 선택한 날짜에 한 번만 등록됩니다.';


  if (!eligible) {
    preview.textContent = '';
  } else if (!series) {
    preview.textContent = '이번 일정만 1회 등록합니다.';
  } else {
    const startDate = document.getElementById('s-date').value;
    if (!startDate) {
      preview.textContent = '시작일을 선택하면 회차별 날짜와 발표자를 미리 보여드립니다.';
    } else {
      try {
        const plan = planStudyCycle(schedules, { category, event_date: startDate }, normalizePresentationOrder(members, presOrder), { presentations });
        preview.innerHTML = plan.sessions.map((session, index) =>
          `<span class="schedule-series-date">${index + 1}회 · ${escapeHtml(formatScheduleDate(session.event_date))} · ${session.members.map(member => escapeHtml(member.name)).join(' → ')}</span>`
        ).join('');
      } catch (error) {
        preview.textContent = error.message;
      }
    }
  }

  if (!saveButton.disabled) {
    saveButton.textContent = series ? `${sessionCount}회 ${studyName} 저장` : '일정 저장';
  }
}

function getScheduleFormState() {
  return JSON.stringify(Array.from(
    document.querySelectorAll('#scheduleFormElement input, #scheduleFormElement select, #scheduleFormElement textarea')
  ).map(field => [
    field.id || field.className,
    field.disabled
      ? null
      : field.type === 'checkbox'
        ? field.checked
        : field.value,
    field.dataset.presentationId || '',
  ]));
}

function isScheduleFormDirty() {
  return Boolean(formInitialState) && getScheduleFormState() !== formInitialState;
}

let originalSchedule;
function openForm(prefill={}) {
  if(!scheduleAdmin)return;
  if (!scheduleDataReady) {
    toast('일정 데이터를 모두 확인한 뒤 편집할 수 있습니다. 새로고침해 주세요.');
    return;
  }
  formReturnFocus = document.activeElement;
  originalSchedule={...prefill};
  editingScheduleId = prefill.id || null;
  const eventSelect = document.getElementById('s-event-type');
  const cycleOption = eventSelect.querySelector('option[value="cycle"]');
  cycleOption.hidden = cycleOption.disabled = Boolean(editingScheduleId);
  eventSelect.querySelector('option[value="study"]').textContent = editingScheduleId ? '스터디 · 이 일정만 수정' : '추가 스터디 · 1회';
  document.getElementById('formTitle').textContent = editingScheduleId ? '일정 수정' : '일정 등록';
  showScheduleFormError('');
  const catVal = prefill.category || getPresentationTurnState(
    presentations, normalizePresentationOrder(members, presOrder), { schedules }
  ).category;
  const eventType = getScheduleEventType(catVal);
  formOriginalScheduleType = editingScheduleId ? eventType : null;
  formOriginalScheduleCategory = editingScheduleId ? catVal : null;
  formOriginalScheduleTitle = editingScheduleId ? String(prefill.title || '') : '';
  eventSelect.value = !editingScheduleId && eventType === 'study' ? 'cycle' : eventType;
  document.getElementById('s-category').value = isPresentationSchedule({ category: catVal })
    ? catVal
    : 'industry';
  document.getElementById('s-title').value = eventType === 'other'
    ? (prefill.title || getAutomaticScheduleTitle('other'))
    : '';
  document.getElementById('s-date').value     = prefill.event_date  || '';
  document.getElementById('s-time').value     = prefill.event_time
    ? prefill.event_time.slice(0,5)
    : (editingScheduleId ? '' : '20:00');
  const venueInput=document.getElementById('s-location');
  venueInput.readOnly=false;
  venueInput.value=prefill.location||'';
  if(eventType==='study'&&usesStudyVenue(eventType,prefill.event_date,prefill))venueInput.value='';
  document.getElementById('s-member').value   = prefill.created_by  || '';
  const descriptionParts = splitScheduleDescription(prefill.description);
  const hasStoredTopics = prefill.id && getLinkedSchedulePresentations(
    prefill,
    schedules,
    presentations
  ).some(presentation => presentation.topic);
  formLegacyPresentationPrefix = hasStoredTopics
    ? ''
    : descriptionParts.presentationPrefix;
  document.getElementById('s-desc').value = descriptionParts.memo;
  updateScheduleTypeFields(true);

  formInitialState = getScheduleFormState();

  const modal = document.getElementById('scheduleForm');
  modal.hidden = false;
  requestAnimationFrame(() => modal.classList.add('open'));
  document.body.classList.add('sheet-open');
  setTimeout(() => document.getElementById('s-event-type').focus(), 0);
}

function closeForm(force = false) {
  if (!force && isScheduleFormDirty() && !confirm('작성 중인 내용이 있습니다. 입력을 취소할까요?')) return false;
  editingScheduleId = null;
  formInitialState = '';
  formLegacyPresentationPrefix = '';
  formOriginalScheduleType = null;
  formOriginalScheduleCategory = null;
  formOriginalScheduleTitle = '';
  const modal = document.getElementById('scheduleForm');
  modal.classList.remove('open');
  modal.hidden = true;
  if (!document.getElementById('detailModal').classList.contains('open')) document.body.classList.remove('sheet-open');
  formReturnFocus?.focus?.();
  return true;
}

function editSchedule(id) {
  const s = schedules.find(s => s.id === id);
  if (s) openForm(s);
}

async function saveSchedule(event) {
  event?.preventDefault?.();
  if(!scheduleAdmin)return;
  if (!scheduleDataReady) {
    showScheduleFormError('일정 데이터를 모두 확인하지 못해 저장하지 않았습니다. 새로고침해 주세요.');
    return;
  }
  const category = getSelectedScheduleCategory();
  const title    = getResolvedScheduleTitle();
  const date     = document.getElementById('s-date').value;
  const time     = document.getElementById('s-time').value || null;
  const memberId = document.getElementById('s-member').value || null;
  const memo     = document.getElementById('s-desc').value.trim();
  const desc     = [formLegacyPresentationPrefix, memo].filter(Boolean).join('\n\n') || null;
  const previousSchedule = editingScheduleId
    ? schedules.find(schedule => String(schedule.id) === String(editingScheduleId))
    : null;
  const previousCategory = previousSchedule?.category || null;
  const fixedVenue=usesStudyVenue(getSelectedScheduleEventType(),date,previousSchedule);
  const location=fixedVenue?STUDY_VENUE:(document.getElementById('s-location').value.trim()||null);

  showScheduleFormError('');

  if (!date) {
    showScheduleFormError('일정 날짜를 선택하세요.', document.getElementById('s-date'));
    return;
  }

  const saveAsSeries = isScheduleSeriesEnabled();
  if (saveAsSeries) {
    try {
      planStudyCycle(schedules, { category, event_date: date }, normalizePresentationOrder(members, presOrder), { presentations });
    } catch (error) {
      showScheduleFormError(error.message, document.getElementById('s-date'));
      return;
    }
  }
  const btn = document.getElementById('saveScheduleBtn');
  if(btn.disabled)return;
  btn.textContent = saveAsSeries ? '스터디 저장 중...' : '저장 중...';
  btn.disabled = true;

  let reopenedDoneIds = [];
  let reopenedDoneRows = false;
  let seriesPlan = null;
  let seriesWriteAttempted = false;
  let seriesRowsCommitted = false;
  let seriesResponseMismatch = false;
  let keepFormLocked = false;
  try {
    const payload = { title, category, event_date: date, event_time: time, location, created_by: memberId, description: desc };
    let savedSchedule = null;
    const wasEditing = Boolean(editingScheduleId);
    // Saving a prefilled venue alone should not recalculate the roster or replace other fields.
    if(fixedVenue && previousSchedule && previousSchedule.location!==location && !isScheduleFormDirty()){
      const {data,error}=await sb.from('schedules').update({location})
        .eq('id',previousSchedule.id).eq('event_date',previousSchedule.event_date)
        .eq('category',previousSchedule.category)
        .filter('location',previousSchedule.location==null?'is':'eq',previousSchedule.location??'null').select('id,location').single();
      if(error||data?.location!==location)throw Error('장소를 저장하지 못했습니다. 일정을 다시 확인하세요.');
      previousSchedule.location=data.location;
      closeForm(true);
      refreshSchedulePageViews();
      toast('스터디 장소를 저장했습니다.');
      return;
    }
    if (editingScheduleId) {
      if (previousSchedule && (previousSchedule.event_date !== date || previousSchedule.category !== category)) {
        const names = getSchedulePresentations(previousSchedule.id, previousSchedule.event_date)
          .map(p => p.members?.name || '발표자').join(', ');
        const impact = isPresentationSchedule(previousSchedule) && !isPresentationSchedule(payload)
          ? '이 회차의 발표는 이후 스터디로 순연되고 뒤 회차의 편성도 달라질 수 있습니다.'
          : '연결된 발표 날짜·테마와 이후 자동 편성이 변경될 수 있습니다.';
        if (!confirm('일정 변경 내용을 확인해 주세요.\n' +
          previousSchedule.event_date + ' · ' + CAT_LABEL[previousSchedule.category] + ' → ' + date + ' · ' + CAT_LABEL[category] +
          (names ? '\n현재 발표자: ' + names : '') + '\n' + impact + '\n저장할까요?')) return;
      }
      if (
        isPresentationSchedule(previousSchedule) &&
        !['industry', 'stock'].includes(category)
      ) {
        const { data: doneRows, error: doneRowsError } = await sb
          .from('presentations')
          .select('id')
          .eq('schedule_id', editingScheduleId)
          .eq('status', 'done');
        if (doneRowsError) throw doneRowsError;
        reopenedDoneIds = (doneRows || []).map(presentation => presentation.id);
        if (reopenedDoneIds.length) {
          await registerPresentationDraftCarryoverIds(reopenedDoneIds);
          const { error: reopenError } = await sb.from('presentations')
            .update({ status: 'planned' })
            .in('id', reopenedDoneIds);
          if (reopenError) throw reopenError;
          reopenedDoneRows = true;
        }
      }
      try {
        await updateSchedule(editingScheduleId, payload, originalSchedule);
      } catch (updateError) {
        if (reopenedDoneRows) {
          const { error: rollbackError } = await sb.from('presentations')
            .update({ status: 'done' })
            .in('id', reopenedDoneIds);
          if (rollbackError) {
            throw new Error(
              (updateError.message || '일정 저장 실패') +
              ' · 발표 상태 복구에도 실패했습니다: ' +
              rollbackError.message
            );
          }
        }
        throw updateError;
      }
    } else if (saveAsSeries) {
      const latestSchedules = await fetchSchedules({ strict: true });
      const [latestMembers, latestOrder] = await Promise.all([
        fetchMembers({ strict: true }), getConfigStrict('pres_order'),
      ]);
      const ordered = normalizePresentationOrder(latestMembers, latestOrder);
      if (JSON.stringify(ordered.map(m => String(m.id))) !==
          JSON.stringify(normalizePresentationOrder(members, presOrder).map(m => String(m.id)))) {
        members = latestMembers;
        presOrder = ordered.map(m => m.id);
        showScheduleFormError('발표 순서 또는 멤버가 변경됐습니다. 갱신된 미리보기를 확인한 뒤 다시 저장하세요.');
        return;
      }
      seriesPlan = planStudyCycle(latestSchedules, payload, ordered, { presentations });
      if (seriesPlan.category !== category) {
        schedules = latestSchedules;
        showScheduleFormError('스터디 순서가 변경됐습니다. 갱신된 종류와 미리보기를 확인한 뒤 다시 저장하세요.');
        return;
      }
      if (seriesPlan.conflicts.length) {
        const conflictDates = seriesPlan.conflicts
          .map(conflict => formatScheduleDate(conflict.event_date))
          .join(', ');
        showScheduleFormError(
          `${conflictDates}에 이미 다른 일정이 있습니다. 시작일을 바꾸거나 자동 등록을 해제하세요.`,
          document.getElementById('s-date')
        );
        return;
      }
      const latestPresentations = await reloadPresentations({ strict: true });
      seriesPlan.rowsToCreate = await prepareStudyCycleRosters(seriesPlan, latestPresentations);
      if (seriesPlan.rowsToCreate.length) {
        seriesWriteAttempted = true;
        const createdRows = await submitSchedules(seriesPlan.rowsToCreate);
        seriesRowsCommitted = true;
        if (createdRows.length !== seriesPlan.rowsToCreate.length) {
          seriesResponseMismatch = true;
          throw new Error('자동 등록된 일정 수를 확인하지 못했습니다.');
        }
      }
    } else {
      if (isPresentationSchedule(payload)) {
        const latestSchedules = await fetchSchedules({ strict: true });
        const existingTalk = latestSchedules.find(schedule =>
          schedule.event_date === payload.event_date &&
          isPresentationSchedule(schedule)
        );
        if (existingTalk) {
          showScheduleFormError(
            `${formatScheduleDate(payload.event_date)}에 발표 일정이 이미 있습니다. 기존 일정을 수정하거나 다른 날짜를 선택하세요.`,
            document.getElementById('s-date')
          );
          return;
        }
      }
      savedSchedule = await submitSchedule(payload);
      // 발표 저장이 실패해도 재시도 시 같은 일정을 수정하도록 새 ID를 즉시 보존한다.
      editingScheduleId = savedSchedule?.id || null;
      if (!editingScheduleId) throw new Error('저장된 일정 ID를 확인하지 못했습니다.');
    }

    if (
      editingScheduleId &&
      previousCategory &&
      previousCategory !== category &&
      ['industry', 'stock'].includes(category)
    ) {
      const linkedPlanned = presentations.filter(presentation =>
        String(presentation.schedule_id || '') === String(editingScheduleId) &&
        presentation.status === 'planned'
      );
      const results = await Promise.all(linkedPlanned.map(presentation => {
        const topic = category === 'stock' && presentation.topic?.includes('>')
          ? presentationTopicTail(presentation)
          : presentation.topic;
        return sb.from('presentations')
          .update({ category, topic })
          .eq('id', presentation.id);
      }));
      const failed = results.find(result => result.error);
      if (failed?.error) throw failed.error;
    }

    // 발표 목록과 일정 목록을 함께 갱신해 모든 화면의 연결 상태를 맞춘다.
    presentations = await reloadPresentations({ strict: true });
    schedules = await fetchSchedules({ strict: true });
    await ensurePresentationCycleRegistry(schedules, await fetchMembers({ strict: true, includeInactive: true }));
    const today = toDateStr(new Date());
    await reconcileAutomaticPresentationAssignments(today);
    refreshSchedulePageViews();
    if (saveAsSeries) {
      const reusedCount = seriesPlan?.reused.length || 0;
      const createdCount = seriesPlan?.rowsToCreate.length || 0;
      toast(reusedCount
        ? `기존 ${reusedCount}회 유지 · 새 ${createdCount}회 등록 후 발표 순서를 반영했습니다.`
        : `${seriesPlan.sessions.length}회 스터디와 발표 순서를 등록했습니다.`);
    } else {
      toast(wasEditing
        ? '일정과 발표 순서가 자동으로 조정되었습니다.'
        : '일정이 추가되고 발표 순서가 자동 반영되었습니다!');
    }
    closeForm(true);
  } catch(e) {
    if (saveAsSeries && seriesRowsCommitted) {
      keepFormLocked = true;
      lockScheduleData();
      showScheduleFormError(seriesResponseMismatch
        ? '일정 저장은 완료됐지만 저장된 건수를 확인하지 못했습니다. 중복 등록하지 말고 새로고침해 주세요.'
        : '일정 저장은 완료됐지만 발표 순서를 반영하지 못했습니다. 중복 등록하지 말고 새로고침해 주세요.');
    } else if (saveAsSeries && seriesWriteAttempted && e?.code) {
      showScheduleFormError('스터디 일정은 저장되지 않았습니다. ' + (e.message || '입력값과 권한을 확인해 주세요.'));
    } else if (saveAsSeries && seriesWriteAttempted) {
      keepFormLocked = true;
      lockScheduleData();
      showScheduleFormError('일정 저장 결과를 확정하지 못했습니다. 중복 등록을 피하려면 새로고침한 뒤 일정을 확인해 주세요.');
    } else {
      keepFormLocked = true;
      lockScheduleData();
      showScheduleFormError('저장하지 못했습니다. ' + (e.message || '잠시 후 다시 시도하세요.'));
    }
    toast('오류: ' + e.message);
  }
  finally {
    if (keepFormLocked) {
      btn.disabled = true;
      btn.textContent = '새로고침 후 확인';
    } else {
      btn.disabled = false;
      updateScheduleSeriesPreview();
    }
  }
}

async function confirmDelete(id) {
  if(!scheduleAdmin)return;
  if (!scheduleDataReady) {
    toast('일정 데이터를 모두 확인하지 못해 삭제하지 않았습니다. 새로고침해 주세요.');
    return;
  }
  const s = schedules.find(s => s.id === id);
  if (!s || !confirm(`"${getRenderedScheduleTitle(s)}" 일정을 삭제할까요?`)) return;
  const { data: linkedRowsData, error: linkedRowsError } = await sb
    .from('presentations')
    .select('id,status,presented_at')
    .eq('schedule_id', id);
  if (linkedRowsError) {
    toast('연결된 발표를 확인하지 못해 일정을 삭제하지 않았습니다: ' + linkedRowsError.message);
    return;
  }
  const linkedRows = linkedRowsData || [];
  const plannedIds = linkedRows
    .filter(p => p.status === 'planned')
    .map(p => p.id);
  const historyIds = linkedRows
    .filter(p => p.status !== 'planned')
    .map(p => p.id);
  let plannedDetached = false;
  let historyDetached = false;
  let scheduleDeleted = false;
  let rollbackFailed = false;
  try {
    if (plannedIds.length) {
      await registerPresentationDraftCarryoverIds(plannedIds);
      const { error } = await sb.from('presentations')
        .update({ schedule_id: null })
        .in('id', plannedIds);
      if (error) throw error;
      plannedDetached = true;
    }
    if (historyIds.length) {
      const { error } = await sb.from('presentations')
        .update({ schedule_id: null })
        .in('id', historyIds);
      if (error) throw error;
      historyDetached = true;
    }
    await deleteSchedule(id,s);
    scheduleDeleted = true;
    schedules = await fetchSchedules({ strict: true });
    presentations = await reloadPresentations({ strict: true });
    const today = toDateStr(new Date());
    await reconcileAutomaticPresentationAssignments(today);
    refreshSchedulePageViews();
    toast('일정이 삭제되고 이후 발표 순서가 자동으로 조정되었습니다.');
  } catch(e) {
    lockScheduleData();
    if (!scheduleDeleted && (plannedDetached || historyDetached)) {
      const rollbackTasks = [];
      if (plannedDetached) {
        linkedRows
          .filter(row => row.status === 'planned')
          .forEach(row => {
            rollbackTasks.push(
              sb.from('presentations')
                .update({ schedule_id: id, presented_at: row.presented_at })
                .eq('id', row.id)
            );
          });
      }
      if (historyDetached) {
        rollbackTasks.push(
          sb.from('presentations')
            .update({ schedule_id: id })
            .in('id', historyIds)
        );
      }
      const rollbackResults = await Promise.allSettled(rollbackTasks);
      rollbackFailed = rollbackResults.some(result =>
        result.status === 'rejected' || result.value?.error
      );
      if (rollbackFailed) {
        console.error('일정 삭제 롤백 오류:', rollbackResults);
      }
      presentations = await reloadPresentations();
    }
    if (scheduleDeleted) {
      refreshSchedulePageViews();
      toast('일정은 삭제됐지만 이후 발표 순서를 조정하지 못했습니다. 화면을 다시 열어 주세요.');
      return;
    }
    toast(rollbackFailed
      ? '일정 삭제와 발표 연결 복구에 실패했습니다. 화면을 다시 열고 연결 상태를 확인해 주세요.'
      : '일정을 삭제하지 못했습니다. 기존 발표 연결을 복구했습니다: ' + e.message);
  }
}

// ── 상세 모달
