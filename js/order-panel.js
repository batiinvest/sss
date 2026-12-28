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
