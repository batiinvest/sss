async function loadPresentationOrderData(memberTask,resuming=false) {
  const [presentationResult, scheduleResult, memberResult, savedOrder] = await Promise.all([
    readAllRows(()=>sb.from('presentations')
      .select('id, member_id, category, topic, status, schedule_id, presented_at, created_at',{count:'exact'})
      .order('presented_at', {ascending:true}).order('created_at',{ascending:true})).then(data=>({data})),
    loadHomeSchedules(),
    memberTask ? memberTask.then(data=>({data})) : sb.from('members')
      .select('id,name,is_active,joined_at').eq('is_active',true).order('joined_at'),
    getConfigStrict('pres_order'),
    loadPresentationManualRosters(),
  ]);
  if (presentationResult.error) throw presentationResult.error;
  if (memberResult.error) throw memberResult.error;
  let presentationRows = presentationResult.data || [];
  let completedIds = [];
  const orderedMembers = normalizePresentationOrder(
    memberResult.data || [],
    savedOrder
  );
  const completion = resuming ? {patches:[],carryoverPatches:[]} : await syncPastScheduledPresentationsDone(
    sb,
    scheduleResult.data || [],
    presentationRows,
    { orderedMembers }
  );
  completedIds = completion.patches.map(patch => patch.id);
  const completedIdSet = new Set(completedIds.map(String));
  const carryoverIdSet = new Set(
    completion.carryoverPatches.map(patch => String(patch.id))
  );
  presentationRows = presentationRows.map(row => {
    if (completedIdSet.has(String(row.id))) return { ...row, status: 'done' };
    if (carryoverIdSet.has(String(row.id))) {
      return { ...row, schedule_id: null };
    }
    return row;
  });
  return {
    presentations: presentationRows,
    schedules: scheduleResult.data,
    order: Array.isArray(savedOrder) ? savedOrder : [],
    completedIds,
    carryoverIds: [...carryoverIdSet],
  };
}

function renderDashboardPresentationOrder(memberRows, turnData) {
  const roots = document.querySelectorAll('.dashboard-presentation-order');
  const safeMembers = (memberRows || []).filter(Boolean);
  const orderedMembers = normalizePresentationOrder(safeMembers, turnData?.order || []);
  const plan = buildPresentationSchedulePlan(
    turnData?.schedules || [],
    turnData?.presentations || [],
    orderedMembers,
    { fromDate: toDateStr(new Date()) }
  );
  const nextIds = new Set(plan.nextMemberIds.map(String));

  roots.forEach(root => {
    const statusEl = root.querySelector('.presentation-order-status');
    const listEl = root.querySelector('.presentation-order-list');
    if (!orderedMembers.length) {
      statusEl.textContent = '등록된 발표자가 없습니다.';
      listEl.innerHTML = '';
      return;
    }

    const nextNames = plan.nextMembers.map(member => member.name);
    statusEl.innerHTML = nextNames.length
      ? plan.nextSchedule
        ? `<strong>${escapeHtml(plan.nextSchedule.event_date)}</strong> · ${nextNames.map(escapeHtml).join(', ')}`
        : `다음 스터디 등록 시 <strong>${nextNames.map(escapeHtml).join(', ')}</strong>`
      : '등록된 발표자가 없습니다.';

    listEl.innerHTML = orderedMembers.map((member, index) => {
      const isNext = nextIds.has(String(member.id));
      return `<li class="presentation-order-person${isNext ? ' is-next' : ''}">
        <span class="presentation-order-number">${index + 1}</span>
        <span class="presentation-order-name">${escapeHtml(member.name)}</span>
        <span class="presentation-order-state">${isNext ? '이번' : ''}</span>
      </li>`;
    }).join('');
  });
}

function setHomePriorityCard(action, { state, title, meta, tone = 'neutral', until, progress, loadState='ready' }) {
  const card = document.querySelector(`[data-home-action="${action}"]`);
  if (!card) return;
  card.dataset.loadState=loadState;
  const urgent=until>=0&&until<=3;
  card.dataset.urgent=urgent?'yes':'no';
  if(progress)state=progress;
  if(urgent)state=(until?'D-'+until:'오늘')+' · '+state;
  card.classList.remove('is-ready', 'needs-action', 'is-neutral');
  card.classList.add(tone === 'ready' ? 'is-ready' : tone === 'attention' ? 'needs-action' : 'is-neutral');
  const prefix = action === 'next-study'
    ? 'homeNextStudy'
    : action === 'next-presentation'
      ? 'homeNextPresentation'
      : action === 'monthly-idea'
        ? 'homeMonthlyIdea'
        : 'homeFund';
  document.getElementById(`${prefix}State`).textContent = state;
  document.getElementById(`${prefix}Title`).textContent = title;
  document.getElementById(`${prefix}Meta`).textContent = meta;
}

function formatHomeScheduleDate(value) {
  if (!value) return '날짜 미정';
  const dateValue = String(value).slice(0, 10);
  const date = new Date(`${dateValue}T00:00:00`);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString('ko-KR', { month: 'long', day: 'numeric', weekday: 'short' });
}

function renderMyStocks({me,members=[],holdings=[],allTradesData=[]}, valuations) {
  const box=document.getElementById('myStocks');
  if(!me?.id || me.is_active===false) {
    box.hidden=true;
    box.replaceChildren();
    delete box.viewKey;
    globalThis.SssHistory?.refresh();
    return;
  }
  const owner=members.find(m=>String(m.id)===String(me.id))||me;
  const account=valuations?.find(v=>v.memberId===String(me.id)) ?? buildMemberPortfolioValuation(owner,holdings,allTradesData,globalPriceMap||{},typeof BASE_AMOUNT==='undefined'?500000:BASE_AMOUNT);
  const positions=account.positions.filter(p=>p.quantity>0 && String(p.member_id)===String(me.id));
  const priced=owner.base_amount!=null && account.totalAsset!=null && account.totalReturnRate!=null;
  const viewKey=JSON.stringify([me.id,me.name,priced,account.totalAsset,account.totalProfit,
    account.totalReturnRate,account.initialAmount,owner.base_amount,account.cash,account.totalCost,
    positions.map(p=>[p.stock_code,p.stock_name,p.quantity,p.buyPrice,p.returnRate,p.hasLivePrice,p.currentPrice])]);
  function showAssetTimes(){
    const stamp=box.querySelector('#ownChecked');
    if(!stamp)return;
    const label=document.createElement('span');
    label.textContent=document.getElementById('assetChecked')?.textContent||'';
    stamp.replaceChildren(label);
    if(positions.length)stamp.append(document.createElement('br'),portfolioPriceAsOf(positions,globalPriceMap));
  }
  if(!box.hidden && box.viewKey===viewKey && box.querySelector('.own-list')){
    showAssetTimes();
    globalThis.SssPerformance?.status(box.querySelector('#syncTimes'),positions,globalPriceMap);
    globalThis.SssHistory?.refresh();
    return;
  }
  const sign=account.totalProfit>0?'+':'';
  const result=priced?'누적 손익 <span class="profit-won">'+sign+won(account.totalProfit)+'</span>  (<span class="profit-rate">'+pct(account.totalReturnRate)+'</span>)':'시세와 잔액을 확인하고 있습니다';
  const tone=priced && account.totalProfit ? (account.totalProfit>0?' gain':' loss') : '';
  const expanded=box.querySelector('.facts-toggle')?.getAttribute('aria-expanded')==='true';
  box.innerHTML='<header><h2 id="ownTitle">'+escapeHtml(me.name||'회원')+'님의 투자 자산</h2><button type="button">내 거래 내역 ›</button>' +
    '<div class="own-total"><span>'+(priced?won(account.totalAsset):'평가 대기')+'</span><button type="button" data-mask class="eye-toggle" aria-label="홈 금액 숨기기"><svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M2 12Q12 -3 22 12Q12 27 2 12Z"/><circle cx="12" cy="12" r="3"/><path class="eye-slash" d="M3 3L21 21"/></svg></button><button type="button" class="quote-info" aria-expanded="false" aria-controls="syncDetail" aria-label="시세 정보" onclick="const panel=document.getElementById(&quot;syncDetail&quot;);panel.hidden=!panel.hidden;this.setAttribute(&quot;aria-expanded&quot;,String(!panel.hidden))">ⓘ</button></div><div class="own-result'+tone+'">'+result+'</div>'+
    '<div id="dayChange" data-value="'+(priced?account.totalAsset:'')+'">전일 기록 확인 중</div><div id="syncTimes" class="syncTimes"></div>'+
    '<small id="ownChecked" class="quote-time"></small>'+
    '<small id="syncDetail" class="quote-time" hidden></small>'+
    '<button type="button" class="facts-toggle" aria-controls="assetFacts" aria-expanded="'+expanded+'">원금·예수금·매수 금액</button>'+
    '<dl class="asset-facts" id="assetFacts"><div><dt>투자 원금</dt><dd>'+won(account.initialAmount)+'</dd></div>' +
    '<div><dt>배정 예수금</dt><dd>'+(owner.base_amount==null?'—':won(account.cash))+'</dd></div>' +
    '<div><dt>매수 금액</dt><dd>'+won(account.totalCost)+'</dd></div></dl><div id="myTrend" class="asset-trend"><span class="view-state view-loading" role="status">내 자산 추이 조회 중…</span></div></header>' +
    '<div class="own-list"><div class="own-title"><span>내 보유 종목 '+positions.length+'</span></div></div>';
  globalThis.SssPerformance?.status(box.querySelector('#syncTimes'),positions,globalPriceMap);
  showAssetTimes();
  const ownList=box.querySelector('.own-list');
  const factsToggle=box.querySelector('.facts-toggle');
  factsToggle.onclick=()=>factsToggle.setAttribute('aria-expanded',String(factsToggle.getAttribute('aria-expanded')!=='true'));
  box.querySelector('button').onclick=()=>navigateToAppRoute('members?member='+encodeURIComponent(me.id));
  const addBuy=document.createElement('button');
  addBuy.type='button';addBuy.className='btn btn-primary';addBuy.textContent='매수 주문';
  addBuy.onclick=()=>navigateToAppRoute('members?desk=1&side=buy');
  ownList.querySelector('.own-title span').after(addBuy);
  for(const p of positions){
    const row=document.createElement('div');row.className='own-row';
    const name=p.stock_name||p.stock_code||'종목명 미확인';
    const code=String(p.stock_code||'');
    const qty=Number(p.quantity).toLocaleString('ko-KR',{maximumFractionDigits:6});
    const trend=p.returnRate>0?'own-up':p.returnRate<0?'own-down':'';
    row.innerHTML='<div class="own-name"><strong>'+escapeHtml(name)+'</strong><small>'+qty+'주 <span>평균 '+won(p.buyPrice)+'</span></small></div>' +
      '<div class="own-price"><strong class="'+trend+'">'+(p.returnRate==null?'—':pct(p.returnRate))+'</strong><small>'+(p.hasLivePrice?'현재 '+won(p.currentPrice):'시세 대기')+'</small></div>';
    if(/^[A-Z0-9]{6}$/.test(code) && positions.filter(x=>x.stock_code===p.stock_code).length===1){
      const sell=document.createElement('button');sell.type='button';sell.textContent='매도 주문';
      sell.setAttribute('aria-label',name+' 매도 주문');
      sell.onclick=()=>navigateToAppRoute('members?'+new URLSearchParams({desk:'1',member:me.id,code,side:'sell'}));
      row.append(sell);
    }else row.insertAdjacentHTML('beforeend','<small>종목 확인 필요</small>');
    ownList.append(row);
  }
  if(!positions.length)ownList.insertAdjacentHTML('beforeend','<p class="view-state view-empty" role="status">현재 보유 중인 종목이 없습니다.</p>');
  box.viewKey=viewKey;
  box.hidden=false;
  globalThis.parent?.SssDisplay?.home?.(box);
  globalThis.SssMotion?.roll('asset:'+me.id,box.querySelector('.own-total>span'),priced ? account.totalAsset : null);
  globalThis.SssMotion?.roll('profit:'+me.id,box.querySelector('.profit-won'),priced ? account.totalProfit : null);
  globalThis.SssMotion?.roll('rate:'+me.id,box.querySelector('.profit-rate'),priced ? account.totalReturnRate : null);
  globalThis.SssHistory?.refresh();
}
function nextHomeEvent(rows, today) {
  const key = s => s.event_date + 'T' + (s.event_time || '99:99');
  return rows.filter(s => s.event_date >= today).sort((a,b) => key(a).localeCompare(key(b)))[0];
}

let homeScheduleRequest=0;
let latestHomeSchedules=null;
async function loadHomeSchedules() {
  const request=++homeScheduleRequest;
  try {
    const data=await fetchSchedules({strict:true});
    if(!Array.isArray(data))throw new Error('일정 응답을 확인할 수 없습니다.');
    if(request===homeScheduleRequest){
      latestHomeSchedules=data;
      renderNextHomeEvent(data);
    }
    return {data};
  } catch(error) {
    if(request===homeScheduleRequest){
      latestHomeSchedules=null;
      setHomePriorityCard('next-study',{
        state:'조회 실패',title:'일정을 확인할 수 없습니다',meta:'일정 탭에서 다시 확인해 주세요.',loadState:'error'
      });
      const link=document.getElementById('homeNextStudyLink');
      link.textContent='일정 보기 →';
      link.onclick=()=>navigateToAppRoute('schedule-calendar');
    }
    throw error;
  }
}

function renderNextHomeEvent(rows, plan) {
  const nextSchedule = nextHomeEvent(rows, toDateStr(new Date()));
  const presenting = nextSchedule && isPresentationSchedule(nextSchedule);
  const names = presenting && plan?.nextSchedule?.id === nextSchedule.id
    ? plan.nextMembers.map(member => member.name).join(', ') : '';
  const label = nextSchedule?.category === 'dinner' ? '회식' : presenting ? '스터디' : '기타 일정';
  const title = nextSchedule?.title?.trim() || label;
  const nextStudyTitle = nextSchedule
    ? `${formatHomeScheduleDate(nextSchedule.event_date)} · ${title}`
    : '예정된 일정이 없습니다';
  const nextStudyMeta = nextSchedule
    ? [
        nextSchedule.event_time?.slice(0, 5) || '시간 미정',
        nextSchedule.location?.trim(),
        names ? '발표 ' + names : '',
      ].filter(Boolean).join(' · ')
    : '일정 조회 완료 · 새 일정이 등록되면 여기에 표시됩니다.';
  const days = nextSchedule ? Math.round((Date.parse(nextSchedule.event_date)-Date.parse(toDateStr(new Date())))/86400000) : null;
  setHomePriorityCard('next-study', {
    state: nextSchedule ? (days===0 ? '오늘' : days>0 ? 'D-'+days : label) : '일정 없음',
    title: nextStudyTitle,
    meta: nextStudyMeta,
    tone: nextSchedule ? 'ready' : 'attention',
  });
  const studyLink = document.getElementById('homeNextStudyLink');
  studyLink.textContent = nextSchedule ? '일정 상세 →' : '일정 보기 →';
  studyLink.onclick = () => navigateToAppRoute(
    nextSchedule?.id
      ? `schedule-calendar?schedule=${encodeURIComponent(nextSchedule.id)}`
      : 'schedule-calendar'
  );
}

function renderHomePriorities(dashboardData, myData, assetsReady=false) {
  if (!dashboardData) return;
  if(!assetsReady){
    renderMyStocks(dashboardData);
    renderHomeScore(dashboardData);
  }
  const now = new Date();
  const { members = [], picks = [], holdings = [], allTradesData = [], turnData = {}, me = null } = dashboardData;
  document.getElementById('mobileHomeDate').textContent = now.toLocaleDateString('ko-KR', {
    year: 'numeric', month: 'long', day: 'numeric', weekday: 'short',
  });
  document.getElementById('mobileHomeGreeting').textContent = me?.name
    ? `${me.name}님, 오늘 일정과 투자 현황을 확인하세요.`
    : '다음 일정과 펀드 상태를 한곳에서 확인하세요.';

  const orderedMembers = normalizePresentationOrder(members.filter(Boolean), turnData.order || []);
  const plan = buildPresentationSchedulePlan(
    turnData.schedules || [],
    turnData.presentations || [],
    orderedMembers,
    { fromDate: toDateStr(now) }
  );
  // A late price refresh can carry schedules from an earlier dashboard.
  if(latestHomeSchedules && turnData.schedules===latestHomeSchedules){
    renderNextHomeEvent(turnData.schedules, plan);
  }

  if (!me) {
    setHomePriorityCard('next-presentation', {
      state: '연동 필요',
      title: '멤버 정보가 연결되지 않았습니다',
      meta: '관리자에게 계정 이메일 연결을 요청해 주세요.',
      tone: 'attention',
    });
    setHomePriorityCard('monthly-idea', {
      state: '연동 필요',
      title: '내 탑픽 상태를 확인할 수 없습니다',
      meta: '멤버 연결 후 직접 등록·자동 연장 상태가 표시됩니다.',
      tone: 'attention',
    });
  } else if (!myData) {
    // A late price refresh must not restart a failed personal-data load.
    if(document.querySelector('#mobileActionHome [data-load-state="error"]'))return;
    setHomePriorityCard('next-presentation', {
      state: '확인 중', title: '내 발표 상태를 불러오는 중...', meta: '잠시만 기다려 주세요.', loadState:'loading',
    });
    setHomePriorityCard('monthly-idea', {
      state: '확인 중', title: '내 탑픽 상태를 불러오는 중...', meta: '잠시만 기다려 주세요.', loadState:'loading',
    });
  } else {
    const mySchedule = getNextPresentationInputPlanItem(
      plan, me.id, turnData.schedules, turnData.presentations
    )?.schedule;
    const until=mySchedule ? (Date.parse(mySchedule.event_date)-Date.parse(toDateStr(now)))/86400000 : Infinity;
    if (!mySchedule) {
      setHomePriorityCard('next-presentation', {
        state: '배정 대기',
        title: globalThis.StudyOverview?.orderLabel(orderedMembers,me.id) || '',
        meta: '날짜 미정',
        tone: 'neutral',
      });
    } else {
      const turn = getPresentationTurnState(turnData.presentations || [], orderedMembers, {
        schedules: turnData.schedules, untilDate: toDateStr(now),
      });
      const draft = findCurrentPresentationDraft(myData.presentations, me.id, {
        scheduleId: mySchedule.id,
        category: mySchedule.category,
        afterDate: turn.completedThrough,
        draftEpoch: presentationDraftEpoch,
      });
      const topic = draft && mobilePresentationName(draft);
      const hasTopic = !!topic && topic !== '종목 미입력';
      setHomePriorityCard('next-presentation', {
        state: hasTopic ? '준비 중' : '주제 입력 필요',
        until, progress: hasTopic ? (draft.reason?.trim()?'내용 등록':'주제 등록') : null,
        title: hasTopic ? topic : '발표 주제를 입력해 주세요',
        meta: [formatHomeScheduleDate(mySchedule.event_date), mySchedule.title || '스터디'].join(' · '),
        tone: hasTopic ? 'ready' : 'attention',
      });
    }

    const month = currentMonth();
    const myPicks = myData.picks || [];
    const directPick = myPicks.find(pick => pick.month === month);
    const effectivePick = buildCarryForwardPicks(
      month,
      myPicks.filter(pick => pick.month === month),
      myPicks,
      { activeMemberIds: me.is_active === false ? new Set() : new Set([me.id]) }
    ).find(pick => String(pick.member_id) === String(me.id));
    const ideaLink = document.getElementById('homeMonthlyIdeaLink');
    if (directPick && effectivePick) {
      setHomePriorityCard('monthly-idea', {
        state: directPick.is_auto_pick ? '자동 반영' : '직접 등록',
        title: directPick.stock_name || '이번 달 탑픽 등록 완료',
        meta: directPick.is_auto_pick ? '보유 종목 중 가장 최근에 매수한 종목입니다.' : `${month.replace('-', '년 ')}월 탑픽을 직접 등록했습니다.`,
        tone: 'ready',
      });
      ideaLink.textContent = '탑픽 변경 →';
      ideaLink.onclick = () => navigateToAppRoute('top-picks?action=new&view=ideas');
    } else if (effectivePick?._isCarryFallback) {
      setHomePriorityCard('monthly-idea', {
        state: '자동 연장',
        title: effectivePick.stock_name || '이전 탑픽 유지 중',
        meta: `${automaticPickLabel(effectivePick)}`,
        tone: 'ready',
      });
      ideaLink.textContent = '탑픽 변경 →';
      ideaLink.onclick = () => navigateToAppRoute('top-picks?action=new&view=ideas');
    } else {
      setHomePriorityCard('monthly-idea', {
        state: '미등록',
        title: '보유 종목이 없습니다',
        meta: '매수 내역이 반영되면 탑픽이 자동으로 등록됩니다.',
        tone: 'neutral',
      });
      ideaLink.textContent = '탑픽 보기 →';
      ideaLink.onclick = () => navigateToAppRoute('top-picks');
    }
  }

}
