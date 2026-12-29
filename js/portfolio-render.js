let members = [];
let allTrades = [];
let allPicks = [];
let settlements = [];
let memberPriceMap = {};
let money = {};
function cashPanel(cash,valuations){
  if(money.unavailable)return '<p role="alert" class="fund-note">토스 조회 실패 · '+(money.checked?'이전 조회 자료 사용 중 ('+new Date(money.checked).toLocaleString('ko-KR')+')':'SSS 장부 기준')+' · 새로고침해 주세요.</p>';
  if(!money.checked)return '<p class="fund-note">토스 금액 대조 자료가 없습니다. SSS 장부 기준입니다.</p>';
  const stamp=new Date(money.checked).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'});
  const same=portfolioQuantityMatch(valuations,money.prices);

  const charges=Object.values(money.costs||{}).reduce((a,[c,t])=>[a[0]+c,a[1]+t],[0,0]);
  const stampLine='<p class="fund-note">토스 원화 계좌 · '+stamp+' 기준 · '+(same?'보유 수량 일치':'수량 또는 시세 확인 필요')+
    '<br>연결된 거래 '+Object.keys(money.costs||{}).length+'건 · 수수료 '+won(charges[0])+' · 세금 '+won(charges[1])+'</p>';
  if(money.power==null)return stampLine;
  const gap=money.power-Math.round(cash);
  const sumFlow=kind=>(money.flows||[]).filter(f=>f.kind===kind&&f.settled&&!f.cancel).reduce((n,f)=>n+Number(f.net??f.amount??0),0);
  const income=sumFlow('INTEREST')+sumFlow('DIVIDEND');
  const labels={DEPOSIT:'입금',WITHDRAWAL:'출금',EXCHANGE_IN:'환전 입금',EXCHANGE_OUT:'환전 출금',DIVIDEND:'배당',INTEREST:'이자',FEE:'수수료',SECURITIES_TRANSFER_IN:'입고',SECURITIES_TRANSFER_OUT:'출고'};
  const entries=(money.flows||[]).map(f=>`<tr><td class="left">${escapeHtml(f.date||'—')}</td><td class="left">${escapeHtml(labels[f.kind]||'기타')} ${escapeHtml(f.symbol||'')}</td><td>${fmt(f.net??f.amount)}</td><td>${f.cancel?'취소':f.settled?'결제':'미결제'}</td></tr>`).join('');
  return `<section class="fund-box"><div class="fund-head"><h2>토스 대조 · 관리자</h2><b>주문가능금액 ${won(money.power)}</b></div>
    <p class="fund-note">SSS 현금 ${won(Math.round(cash))} · 차이 <strong>${signedWon(gap)}</strong> · 비용 미연결 ${money.unmatched}건<br>주문가능금액은 예수금과 다를 수 있습니다. 차액은 개인에게 배분하지 않습니다.</p>
    ${stampLine}
    ${money.complete?`<p class="fund-note">2026년 1월 이후 · 순입금 ${won(sumFlow('DEPOSIT')-sumFlow('WITHDRAWAL'))} · 매매 결제 순액 ${money.netTrades==null?'—':signedWon(money.netTrades)}<br>세후 이자 ${won(sumFlow('INTEREST'))} · 배당 ${won(sumFlow('DIVIDEND'))} · 이자·배당 제외 차이 ${signedWon(gap-income)}</p>`:''}
    <details><summary class="fund-note" style="cursor:pointer">입출금 · 배당 · 이자 ${money.complete?'('+money.flows.length+'건)':'조회 미완료'}</summary>
    <p class="fund-note">2026년 1월부터 원화 기준 · 개인 귀속 확인 전 · ${money.complete?'거래별 금액은 원 단위입니다.':'마지막 조회 자료가 표시될 수 있습니다.'}</p>
    <div class="fund-scroll"><table class="fund-table"><thead><tr><th class="left">결제일</th><th class="left">구분</th><th>금액</th><th>상태</th></tr></thead><tbody>${entries}</tbody></table></div></details></section>`;
}
let expandedId = null, historyOpen=null;
const fundParams = new URLSearchParams(location.search);
const tradeView = fundParams.get('view') === 'trades';
const requestView = tradeView || fundParams.get('desk')==='1'||fundParams.has('side');
let maskSummary=false;
function flipSummary(){
 maskSummary=!maskSummary;
 renderMemberCards();
 document.getElementById('ivEye')?.focus({preventScroll:true});
}
let sortBy = 'totalReturnRate';
let tradeFilter = '';
let sideFilter = '';

const tone = n => n ? rCls(n) : 'flat';
const fmt = n => n == null ? '평가 대기' : Number(n).toLocaleString('ko-KR',{maximumFractionDigits:0});
const delta = n => n == null ? '평가 대기' : (n>0?'+':'')+fmt(n);
const rateLabel = n => n == null ? '평가 대기' : n===0?'0.0%':pct(n);
const dateLabel = stamp => {
  const time = Date.parse(stamp);
  return Number.isFinite(time) ? new Date(time+32400000).toISOString().slice(0,10) : '—';
};
function tradeTable(list){
  const names = new Map(allPicks.map(p=>[String(p.pick_id || p.id),p.stock_name]));
  const realized = new Map(),gross=new Map();
  for(const s of settlements){
    if(s.source_trade_id)gross.set(s.source_trade_id,(gross.get(s.source_trade_id)??0)+Number(s.gross_profit));
    if(s.source_trade_id)realized.set(s.source_trade_id,(realized.get(s.source_trade_id)||0)+Number(s.net_profit||0));
  }
  const rows = list.map(t=>{
    const name = escapeHtml(t.members?.name || members.find(m=>m.id===t.member_id)?.name || '—');
    const stock = escapeHtml(names.get(String(t.pick_id)) || t.stock_name || '종목 확인 필요');
    const side = t.trade_type==='buy'?'매수':t.trade_type==='sell'?'매도':'기타';
    const cost=money.costs?.[t.id];
    const fee=cost?cost[0]+cost[1]:null;
    const gain=fee==null?realized.get(t.id):t.trade_type==='buy'?-fee:
      gross.has(t.id)?gross.get(t.id)-fee:null;
    return `<tr><td class="left">${dateLabel(t.traded_at)}<small>${name}</small></td>
      <td class="left stock">${stock}</td><td class="${side==='매수'?'up':'dn'}">${side}</td>
      <td>${fmt(t.quantity)}주<small>${fmt(t.price)}원</small></td>
      <td>${fmt(t.quantity*t.price+(cost?.[2]||0))}<small>${cost?'수수료 '+fmt(cost[0])+' · 세금 '+fmt(cost[1])+(cost[2]?' · 매입액 보정 '+signedWon(cost[2]):''):'비용 미연결'}</small></td><td class="${tone(gain)}">${gain==null?'—':delta(gain)}</td></tr>`;
  }).join('');
  return `<div class="fund-scroll" tabindex="0" role="region" aria-label="체결일순 거래 내역"><table class="fund-table">
    <thead><tr><th class="left">체결일 · 참여자</th><th class="left">종목</th><th>구분</th><th>수량 · 단가</th><th>거래금액</th><th>확정손익</th></tr></thead>
    <tbody>${rows||'<tr><td colspan="6" class="left">해당 거래가 없습니다.</td></tr>'}</tbody></table></div>`;
}
function renderTradeView(page=0){
  // readLedgerRows returns the entire ledger ordered by traded_at descending.
  const rows=allTrades.filter(t=>(!tradeFilter || t.member_id===tradeFilter)&&(!sideFilter || sideFilter===t.trade_type));
  const size=50, pages=Math.ceil(rows.length/size);
  const target=document.getElementById('fundTrades');
  target.innerHTML=tradeTable(rows.slice(page*size,(page+1)*size))+`<p class="fund-note">${rows.length}건 · 단위 원 · 체결일은 한국시간 기준입니다. 매수 비용은 매수일에, 매도 손익은 매도 비용을 뺀 금액으로 표시합니다.</p>`;
  if(pages>1){
    const pager=document.createElement('div');
    pager.className='fund-head';
    for(const step of [-1,1]){
      const button=document.createElement('button');
      button.className='btn';
      button.textContent=step<0?'이전':'다음';
      button.disabled=page+step<0||page+step>=pages;
      button.onclick=()=>{renderTradeView(page+step);target.scrollIntoView({block:'start'})};
      pager.append(button);
      if(step<0)pager.append((page+1)+' / '+pages);
    }
    target.append(pager);
  }
}
function renderFund(valuations){
  const panel=document.getElementById('fundPanel');
  if(requestView){
    if(!document.getElementById('fundTrades')){
      const choices=new Map(allTrades.map(t=>[t.member_id,t.members?.name||'이전 참여자']));
      members.forEach(m=>choices.set(m.id,m.name));
      panel.innerHTML=`<section class="fund-box"><div class="fund-head"><h2>체결 내역</h2>
      <div><select aria-label="참여자 선택" onchange="changeTradeFilter(this.value)"><option value="">전체 참여자</option>
      ${[...choices].map(([id,name])=>`<option value="${escapeHtml(id)}">${escapeHtml(name)}</option>`).join('')}</select>
      <select aria-label="매매 구분" onchange="changeSideFilter(this.value)"><option value="">매수·매도</option><option value="buy">매수</option><option value="sell">매도</option></select></div></div>
      <div id="fundTrades"></div></section>`;
    }
    renderTradeView();
    return;
  }
  const sum=key=>valuations.reduce((total,v)=>total+v[key],0);
  const ready=valuations.every(v=>v.hasCompletePricing);
  const initial=sum('initialAmount'), assets=ready?sum('totalAsset'):null;
  const profit=ready?assets-initial:null;
  const rate=ready&&initial?profit/initial*100:null;
  const statsOpen=document.getElementById('salesAnalysis')?.open;
  const monthlyOpen=document.getElementById('monthlyPerformance')?.open;
  const maxRate=Math.max(0,...valuations.map(v=>Math.abs(v.totalReturnRate)||0));
  const rows=valuations.map((v,i)=>({v,m:members[i],i})).sort((a,b)=>
    sortBy==='name'?a.m.name.localeCompare(b.m.name,'ko'):
    (b.v[sortBy]??-Infinity)-(a.v[sortBy]??-Infinity)||a.i-b.i);
  const own=rows.find(r=>r.m.id===deskAccess?.me)?.v;
  const hiddenValue=value=>maskSummary?'••••••':value;
  const detailsOpen=document.getElementById('ivTotals')?.open||fundParams.get('reconcile')==='1';
  panel.innerHTML=`${own?`<section class="iv-hero">
    <div class="iv-line">내 총자산<button id="ivEye" onclick="flipSummary()" aria-label="내 요약 금액 ${maskSummary?'보기':'숨기기'}"><svg viewBox="0 0 24 24" width="20" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M2 12Q12 -3 22 12Q12 27 2 12Z"/><circle cx="12" cy="12" r="3"/>${maskSummary?'<path d="M3 3L21 21"/>':''}</svg></button></div>
    <strong>${hiddenValue(own.hasCompletePricing?won(own.totalAsset):'평가 대기')}</strong>
    <div class="iv-profit" style="color:${own.totalProfit>0?'#ffacaa':own.totalProfit<0?'#99ceff':'inherit'}">누적 ${hiddenValue(own.hasCompletePricing?signedWon(own.totalProfit)+' ('+rateLabel(own.totalReturnRate)+')':'평가 대기')}</div>
    <div class="iv-metrics"><div>투자 원금<b>${hiddenValue(won(own.initialAmount))}</b></div><div>보유 평가액<b>${hiddenValue(own.hasCompletePricing?won(own.totalAsset-own.cash):'—')}</b></div><div>배정 예수금<b>${hiddenValue(won(own.cash))}</b></div></div>
    <div class="iv-actions"><button onclick="navigateToAppRoute('members?desk=1&side=buy')">매수 주문</button><button onclick="navigateToAppRoute('members?desk=1&side=sell')">매도 주문</button></div></section>`:''}
  <div id="syncTimes" class="syncTimes"></div>
  <details class="viz-box performance" id="salesAnalysis" ${statsOpen?'open':''}><summary>매도 성과 · 승률</summary>
    ${globalThis.SssPerformance?.salePanel(allTrades,settlements,deskAccess?.me,maskSummary)||''}
  </details>
  <details id="monthlyPerformance" class="viz-box" ${monthlyOpen?'open':''}><summary>스터디 월별 성과</summary><div class="viz" id="studyMonths"><div class="view-state view-loading" role="status">월별 기록을 불러오는 중…</div></div></details>
  <section class="fund-box"><div class="fund-head"><h2>참여자 ${members.length}명</h2>
  <select id="fundSort" aria-label="참여자 정렬" onchange="changeSortBy(this.value);document.getElementById('fundSort').focus()">
  <option value="totalReturnRate">수익률순</option><option value="cash">예수금 많은 순</option><option value="name">이름순</option></select></div>
  <div class="fund-scroll"><table class="fund-table iv-rank"><thead><tr>
  <th class="left">참여자</th><th class="left medium">보유종목</th><th class="wide">확정손익</th><th class="wide">평가손익</th>
  <th>배정 예수금</th><th>총자산</th><th>수익률</th></tr></thead><tbody>
  ${rows.map(({v,m,i})=>{
    const selected=expandedId===String(m.id);
    const stock=escapeHtml(v.positions.map(p=>p.stock_name).join(' · ')||'보유 없음');
    const fixed=v.baseAmount-v.initialAmount;
    const rank=v.totalReturnRate==null?'–':1+rows.filter(r=>r.v.totalReturnRate!=null&&r.v.totalReturnRate>v.totalReturnRate).length;
    const mine=deskAccess?.me!=null && String(m.id)===String(deskAccess.me);
    return `<tr data-person="${i}" class="${mine?'iv-me':''} ${selected?'chosen':''}" onclick="showPerson(${i})">
    <td class="left"><button id="person-${i}" class="fund-link" aria-expanded="${selected}" aria-controls="memberCards"><span class="iv-no">${rank}</span> ${escapeHtml(m.name)}${mine?' · 나':''} ${selected?'⌃':'›'}</button><small class="mobile-stock" title="${stock}">${stock}</small></td>
    <td class="left medium stock">${stock}</td><td class="wide ${tone(fixed)}">${delta(fixed)}</td>
    <td class="wide ${tone(v.unrealizedPnl)}">${delta(v.unrealizedPnl)}</td><td>${fmt(v.cash)}</td>
    <td><strong>${fmt(v.totalAsset)}</strong></td><td class="${tone(v.totalReturnRate)}"><strong>${rateLabel(v.totalReturnRate)}</strong><small>${delta(v.totalProfit)}</small>${globalThis.SssCharts?.bar(v.totalReturnRate,maxRate)||''}</td></tr>`;
  }).join('')}</tbody></table></div>
  <p class="fund-note">단위 원 · 이름 선택 시 거래 내역 표시</p>
  <details class="info-note"><summary>정산 기준</summary>종목별 거래가 모두 연결되면 실제 수수료와 세금으로 정산합니다.</details></section>
  <details id="ivTotals" ${detailsOpen?'open':''}><summary>전체 자산　${ready?won(assets):'평가 대기'}　${rateLabel(rate)}</summary>
  <section class="fund-summary" aria-label="전체 운용 요약">
    <div>전체 원금<b>${won(initial)}</b><span>${members.length}명 × ${won(BASE_AMOUNT)}</span></div>
    <div>현재 총자산<b>${ready?won(assets):'평가 대기'}</b><span>현금 ${won(sum('cash'))}</span></div>
    <div>누적 손익<b class="${tone(profit)}">${ready?signedWon(profit):'평가 대기'}</b><span>확정 ${signedWon(sum('baseAmount')-initial)}</span></div>
    <div>누적 수익률<b class="${tone(rate)}">${rateLabel(rate)}</b><span>투자 원금 기준</span></div>
  </section>
  <div id="fundTrend" class="asset-trend"><span class="view-state view-loading" role="status">전체 자산 추이 조회 중…</span></div>
  ${cashPanel(sum('cash'),valuations)}</details>`;
  globalThis.SssPerformance?.status(document.getElementById('syncTimes'),valuations.flatMap(v=>v.positions),memberPriceMap,money);
  const totals=document.getElementById('ivTotals');
  totals.ontoggle=()=>{if(totals.open)globalThis.SssHistory?.refresh()};
  const monthly=document.getElementById('monthlyPerformance');
  monthly.ontoggle=()=>{if(monthly.open)globalThis.SssHistory?.refresh()};
  if(totals.open||monthly.open)globalThis.SssHistory?.refresh();
  document.getElementById('fundSort').value=sortBy;
}
function focusPerson(){
  const detail=document.querySelector('#memberCards article');
  if(detail){detail.focus({preventScroll:true});detail.scrollIntoView({block:'start'});}
}
function showPerson(i){
  const id=String(members[i].id);
  expandedId=expandedId===id?null:id;
  renderMemberCards();
  if(expandedId)focusPerson();
  else document.getElementById('person-'+i)?.focus();
}

let deskAccess=null;

function changeTradeFilter(value) {
  tradeFilter = value;
  renderTradeView();
}

function changeSideFilter(value) {
  sideFilter = value;
  renderTradeView();
}

function changeSortBy(value) {
  sortBy = value;
  renderMemberCards();
}
