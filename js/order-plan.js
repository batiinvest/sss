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
