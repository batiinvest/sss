import { portfolioRepo } from '../repositories/portfolio.js?v=668393b0ffd2';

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

function deskPortion(buy,cash,price,quantity,percent){
  if(![25,50,100].includes(percent))return 0;
  if(buy&&(!Number.isSafeInteger(price)||price<1))return 0;
  const budget=buy?cash:quantity;
  return Number.isFinite(budget)&&budget>0?Math.floor(budget*percent/100/(buy?price:1)):0;
}
function deskHoldingButtons(id,code){
 if(!deskAccess||deskAccess.me!==id||!/^[0-9A-Z]{6}$/.test(code))return '';
 return '<div class="desk-short">'+['buy','sell'].map(side=>'<button type="button" data-order-side="'+side+'" data-owner="'+escapeHtml(id)+'" data-code="'+code+'">'+(side==='buy'?'매수':'매도')+'</button>').join('')+'</div>';
}
function orderProgress(x){
 const full=x.state==='filled',partial=!full&&x.executed>0;
 const accepted=full||partial||x.delivery==='accepted';
 const approved=accepted||x.state==='approved'||!!x.delivery;
 const stopped=['closed','cancelled','rejected'].includes(x.state)||x.delivery==='declined';
 const complete=full?5:accepted?3:approved?2:1;
 const parts=['신청','승인','접수','체결','장부 반영'].map((text,i)=>{
   const state=i<complete?'done':partial?'partial':!stopped&&i===complete?'active':'waiting';
   const mark={done:'완료',partial:'일부',active:'확인 중',waiting:'미확인'}[state];
   return '<li class="'+state+'" aria-label="'+text+' '+mark+'">'+(state==='done'?'✓ ':'')+text+(state==='partial'?' (일부)':'')+'</li>';
 });
 return '<ol class="order-progress" aria-label="주문 진행 상황">'+parts.join('')+'</ol>';
}
function setupTradeDesk(){
 const el=id=>document.getElementById('desk'+id);
 const root=document.getElementById('desk');
 const label={pending:'승인 대기',approved:'주문 처리 중 · 체결 확인 전',rejected:'반려',cancelled:'신청 취소',closed:'종료',filled:'체결 일치'};
 const live=x=>['pending','approved'].includes(x.state);
 const name=id=>members.find(m=>m.id===id)?.name||'참여자';
 const fmtTime=t=>new Date(t).toLocaleString('ko-KR',{timeZone:'Asia/Seoul',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'});
 const side=x=>x.side==='buy'?'매수':'매도';
 const desc=x=>name(x.owner_id)+' · '+x.stock+' ('+x.symbol+') '+side(x)+' '+x.qty+'주 × '+won(x.price)+' = '+won(x.qty*x.price);
 const call=async p=>{const {data,error}=await portfolioRepo.desk(sb, p);if(error)throw error;return data};
 const delivery={sending:'전송 기록 있음 · 토스 확인 필요',accepted:'토스 접수 · 체결 대기',declined:'토스 거절',unknown:'접수 불명 · 재주문 금지'};
 const feedback={setup:'서버 연결 전입니다. 실주문은 비활성 상태입니다.',connected:'계좌 일치 · 조회 성공. ORDER 권한은 토스 설정에서 확인하세요.',ready:'공용 토스증권 계좌 · 국내 지정가 주문',limit:'배정 예수금 또는 매도 가능 수량을 초과했습니다.',pending:'이미 진행 중인 종목입니다.',held:'다른 참여자가 보유한 종목입니다.',quota:'최근 31일의 해당 한도를 모두 사용했습니다. 주문과 수동 조회는 별도입니다.',hours:'평일 09:00~15:30 한국 시간에 주문하세요. 장외 예약은 지원하지 않습니다.',security:'주문 대상 종목 또는 금액을 확인하세요.',balance:'토스 계좌의 주문가능금액 또는 수량을 확인하세요.',auth:'토스 키 인증 실패',account:'등록 계좌를 확인할 수 없습니다.',stale:'주문이 변경됐거나 확인 시간이 지났습니다.',denied:'권한·잔액·조회 한도를 확인하세요.',offline:'연결 상태를 확인하세요.',accepted:'토스 접수 완료 · 부분·전량 체결을 자동 확인합니다. 확인이 늦어지면 토스 내역을 확인하세요.',declined:'토스 주문 거절 · 권한과 주문 조건을 확인하세요.',unknown:'결과 미확인 · 재주문하지 말고 토스 주문내역을 확인하세요.'};
 const invoke=async body=>{
   try{const r=await portfolioRepo.limitOrder(sb, body);if(!r.error&&r.data?.status)return r.data.status}catch{}
   return body.command==='send'?'unknown':'offline';
 };
 let memberReady=false;
 let data,busy=false,selected=null,seq=0;
 const msg=t=>{el('Msg').textContent=t};
 const problem=e=>msg(e.code==='P0001'?e.message:'처리 결과를 확인할 수 없습니다. 목록을 새로고침하세요.');

 let view=tradeView?'fills':'active';
 function showDeskView(next){
   if(!requestView)return;
   view=next;
   for(const b of el('Views').children)b.setAttribute('aria-pressed',String(b.dataset.view===next));
   el('List').hidden=next==='fills';
   document.getElementById('fundPanel').hidden=next!=='fills';
   if(el('Active'))el('Active').hidden=next!=='active';
   if(el('Past'))el('Past').hidden=next!=='past';
 }
 el('Views').onclick=e=>{if(e.target.dataset.view)showDeskView(e.target.dataset.view)};
 showDeskView(view);
 let openHolding=null,initialRoute=true,skipToggle=false,revision=0;
 let budgetVersion=0;
 async function updateBudget(){
   const box=el('Budget'),version=++budgetVersion;
   box.hidden=!data?.admin||!requestView;
   el('Admin').hidden=box.hidden;
   if(box.hidden){box.textContent='';return}
   if(!box.textContent || box.querySelector('.view-error'))SssView.pending(box,'공용 잔여 한도 조회 중…');
   try{
     const {data:b,error}=await portfolioRepo.budget(sb);
     if(version!==budgetVersion)return;
     if(error||!b||![b.orders,b.manual,b.daily].every(Number.isInteger))throw Error();
     box.textContent='최근 31일 · 공용 잔여 한도\n주문 확인 '+b.orders+'/32회\n수동 조회 '+b.manual+'/13회\n자동 동기화 '+b.daily+'/31회\n주문 전 계좌 조회부터 1회 차감되며, 체결되지 않아도 포함됩니다.';
     if(Number.isInteger(b.available))box.textContent+='\n정기 조회분을 제외한 공용 호출 잔여량 '+b.available+'회 · 주문과 체결 확인이 함께 사용합니다.';
     el('Check').disabled=b.manual<1;
   }catch{if(version===budgetVersion)SssView.failure(box,'공용 잔여 한도를 불러오지 못했습니다.',updateBudget)}
 }
 const badge=d=>{
   const active=d.items.filter(live).length;
   el('Count').dataset.alert=active?'yes':'no';
   el('Count').textContent=active?'진행 중 '+active+'건':'주문 내역';
   investBadge(d);
 };
 const render=()=>{
   revision++;
   deskAccess={admin:data.admin,me:data.me};
   if(!requestView)renderMemberCards();
   openHolding=null;
   selected=null;seq++;
   const mine=members.filter(m=>m.is_active!==false&&m.id===data.me);
   const priority=x=>x.state==='pending'?2:live(x)?1:0;
   const items=data.items.slice().sort((a,b)=>priority(b)-priority(a));
   badge(data);
   el('Check').hidden=!data.admin;updateBudget();
   el('Title').textContent=data.admin?'전체 주문 관리':'내 주문';el('Funds').hidden=true;
   el('Form').innerHTML=mine.length?`<form id="deskOrder">
    <div class="order-grid"><div class="desk-person">주문자<strong>${escapeHtml(mine[0].name)}</strong></div>
    <label>주문 구분<select id="deskSide"><option value="buy">매수</option><option value="sell">매도</option></select></label>
    <div id="deskStock" class="whole"></div>
    <label>주당 지정가 (원)<input id="deskPrice" type="number" inputmode="numeric" required min="1" max="999999999" step="1" aria-describedby="deskQuote"></label>
    <label>수량 (주)<input id="deskQty" type="number" inputmode="numeric" required min="1" max="99999999" step="1" aria-describedby="deskLimit"></label></div>
    <div class="meta" id="deskQuote" aria-live="polite"></div><div class="ratios" id="deskRatios" aria-label="수량 비율"><button type="button" aria-pressed="false" data-ratio="25">25%</button><button type="button" aria-pressed="false" data-ratio="50">50%</button><button type="button" aria-pressed="false" data-ratio="100">100%</button></div>
    <div id="deskLimit" class="meta"></div><div class="desk-total" id="deskTotal" role="status"></div>
    <button class="primary" type="submit" id="deskSubmit" disabled>지정가 주문 확인</button></form>`:'';
   const button=(act,id,text)=>'<button type="button" data-action="'+act+'" data-id="'+id+'">'+text+'</button>';
   const activeCount=items.filter(live).length;
   const tickets=items.map(x=>{
     let controls='';
     if(x.state==='pending'){
       if(x.owner_id===data.me)controls+=button('cancel',x.id,'신청 취소');
     }
     if(x.state==='approved'&&data.admin)controls='<div class="note">토스 주문 내역을 먼저 확인하세요. 재주문하지 마세요. 주문 취소는 토스에서 직접 하세요.</div><a href="https://www.tossinvest.com/" target="_blank" rel="noopener noreferrer">토스증권 열기 ↗</a>'+button('close',x.id,'미주문·취소 확인 후 종료');
     return `<div class="ticket" data-state="${escapeHtml(x.state)}" data-notice="${escapeHtml(x.id)}"><div class="order-head"><strong>${escapeHtml(x.stock)} · ${side(x)}</strong><b>${x.state==='filled'?label.filled:!live(x)?label[x.state]:x.executed>0?'부분 체결':(delivery[x.delivery]||label[x.state])}</b></div>
       ${orderProgress(x)}
       <div>${escapeHtml(name(x.owner_id))} · ${x.symbol} · ${fmt(x.qty)}주 × ${won(x.price)} = ${won(x.qty*x.price)}</div>
       ${x.executed>0?'<div>누적 체결 '+fmt(x.executed)+' / '+fmt(x.qty)+'주 · '+(live(x)?'잔여 ':'미체결 ')+fmt(x.qty-x.executed)+'주 · '+won(x.executed_amount)+'</div>':''}
       <div class="meta">등록 ${fmtTime(x.created_at)}${x.decided_at?' · 처리 '+fmtTime(x.decided_at):''}${x.fill_price?' · 체결가 '+won(x.fill_price):''}</div>${controls}</div>`;
   });
   el('Views').firstElementChild.textContent='진행 중 '+activeCount;
   el('List').innerHTML='<div id="deskActive">'+(tickets.slice(0,activeCount).join('')||'<p class="iv-empty">진행 중인 주문이 없습니다.</p>')+'</div>'+
     '<div id="deskPast"><h3>최근 90일 · '+(items.length-activeCount)+'건</h3>'+(tickets.slice(activeCount).join('')||'<p class="iv-empty">처리된 주문이 없습니다.</p>')+'</div>';
   showDeskView(view);
   if(!mine.length)return;
   const owner=()=>mine[0];
   const val=()=>memberValuation(owner());
   let portion=0;
   const sellable=()=>Math.max(0,Math.floor(Math.min(selected?.quantity||0,Number(selected?._corporatePosition?.tradableQuantity??selected?.quantity??0))));
   const update=()=>{
     const v=val(),buy=el('Side').value==='buy',price=Number(el('Price').value);let qty=Number(el('Qty').value);
     const held=items.filter(x=>live(x)&&x.side==='buy'&&x.owner_id===owner().id).reduce((n,x)=>n+(x.qty-(x.executed||0))*x.price,0);
     const cash=Math.max(0,Math.floor(v.cash-held));
     el('Funds').hidden=!requestView||!Number.isFinite(cash);el('Cash').textContent=won(cash);
     const limit=items.some(x=>live(x)&&x.symbol===selected?.stock_code)?0:sellable();
     for(const b of el('Ratios').children){
       b.disabled=!selected||(buy?!(price>0&&cash>0):!limit);
       b.setAttribute('aria-pressed',String(+b.dataset.ratio===portion));
     }
     if(portion){
       const amount=deskPortion(buy,cash,price,limit,portion);
       el('Qty').value=amount||'';
       qty=amount;
     }
     el('Total').textContent='예상 '+(buy?'매수':'매도')+' 금액 '+won(qty*price);
     el('Limit').textContent=buy?'주문 가능 '+won(cash)+(price>0?' · 최대 '+fmt(deskPortion(true,cash,price,0,100))+'주':'')+
       (held?' · 주문 중 '+won(held):'')+' · 수수료 별도':selected?'보유 '+selected.quantity+'주 · 매도 가능 '+limit+'주':'';
     if(items.some(x=>live(x)&&x.symbol===selected?.stock_code)){el('Limit').textContent='이미 진행 중인 종목입니다.';el('Submit').disabled=true;return}
     if(portion&&!qty)el('Limit').textContent+=' · 선택한 비율로는 1주 미만입니다.';
     el('Submit').disabled=!memberReady||!selected||!Number.isSafeInteger(qty*price)||qty<1||price<1||(buy?qty*price>cash:qty>limit);
   };
   const choose=async position=>{
     const token=++seq;selected=position;portion=0;
     el('Qty').value='';el('Price').value='';update();
     el('Quote').textContent='';
     if(position)SssView.pending(el('Quote'),'참고 시세 확인 중…');
     if(!position)return;
     const code=position.stock_code;
     let entry=memberPriceMap[code];
     try{
       const fetched=(await fetchPriceMapByCodes([code]))[code];
       if(fetched&&(!entry||!Number.isFinite(Date.parse(entry.updatedAt))||Date.parse(fetched.updatedAt)>=Date.parse(entry.updatedAt)))entry=fetched;
     }catch{}
     if(token!==seq)return;
     const t=Date.parse(entry?.updatedAt||entry?.updated_at||'');
     const value=Number(entry?.price);
     if(!Number.isSafeInteger(value)||value<=0||!Number.isFinite(t)||Date.now()-t>4*86400000||t>Date.now()+60000||
       (position._corporatePosition?.history||[]).some(h=>Date.parse(h.ex_date+'T00:00:00+09:00')>t)){
       el('Quote').textContent='최근 시세 미확인 · 지정가를 직접 입력하세요.';return;
     }
     el('Quote').textContent='참고가 '+won(value)+' · '+(entry.quoteDate ? entry.quoteDate+' (시각 미확인)' : fmtTime(t))+' 기준 (한국시간) · 지정가 수정 가능';
     if(!el('Price').value)el('Price').value=value;
     update();
   };
   const reset=()=>{
     portion=0;el('Quote').textContent='';
     seq++;selected=null;msg('');el('Price').value='';el('Qty').value='';
     if(el('Side').value==='sell'){
       const pos=val().positions.filter(x=>x.quantity>0);
       el('Stock').innerHTML='<label>보유 종목<select id="deskHolding"><option value="">'+(pos.length?'종목 선택':'보유 종목 없음')+'</option>'+pos.map((x,i)=>'<option value="'+i+'">'+escapeHtml(x.stock_name)+' · '+fmt(x.quantity)+'주</option>').join('')+'</select></label>';
       el('Holding').onchange=()=>choose(pos[el('Holding').value]);
     }else{
       el('Stock').innerHTML='<label>국내 종목 검색<input autocomplete="off" id="deskQuery" placeholder="종목명 또는 6자리 코드" maxlength="40"></label><div id="deskResults" class="meta"></div>';
       el('Query').oninput=()=>{
         const token=++seq,q=el('Query').value.trim();selected=null;portion=0;el('Quote').textContent='';el('Qty').value='';el('Price').value='';update();el('Results').textContent='';
         if(q)SssView.pending(el('Results'),'종목 검색 중…');
         if(q)setTimeout(async()=>{if(token!==seq)return;
           try{const list=await call({action:'search',q});if(token!==seq)return;
             el('Results').textContent=list.length?'':'등록된 종목이 없습니다.';
             for(const x of list){const b=document.createElement('button');b.type='button';b.textContent=x.name+' · '+x.code;
               b.onclick=()=>{el('Query').value=b.textContent;el('Results').textContent='선택 완료';choose(val().positions.find(v=>v.stock_code===x.code)||{stock_code:x.code,stock_name:x.name})};
               el('Results').appendChild(b)}
           }catch(e){if(token===seq)SssView.failure(el('Results'),'종목을 검색하지 못했습니다.',()=>el('Query').oninput())}
         },300)
       };
     }
     update();
   };
   el('Side').onchange=reset;
   el('Qty').oninput=()=>{portion=0;update()};
   el('Price').oninput=update;
   el('Ratios').onclick=e=>{const b=e.target.closest('[data-ratio]');if(!b||b.disabled)return;portion=+b.dataset.ratio;update()};
   openHolding=(id,code,side)=>{
     if(!mine.some(m=>m.id===id)||!['buy','sell'].includes(side))return;
     const positions=memberValuation(mine.find(m=>m.id===id)).positions.filter(x=>x.quantity>0);
     const idx=positions.findIndex(x=>x.stock_code===code);
     if(idx<0)return;
     if(!root.open){skipToggle=true;root.open=true}
     el('Side').value=side;reset();
     const pos=positions[idx];
     if(side==='sell')el('Holding').value=String(idx);
     else el('Query').value=pos.stock_name+' · '+code;
     choose(pos);
     root.scrollIntoView({block:'start'});el('Qty').focus({preventScroll:true});
   };
   el('Order').onsubmit=e=>{
     e.preventDefault();if(!selected||el('Submit').disabled||busy)return;
     const terms={owner:owner().id,stock:selected.stock_name,code:selected.stock_code,side:el('Side').value,qty:+el('Qty').value,price:+el('Price').value};
     if(!memberReady||terms.owner!==data.me)return;
     sendOrder({mode:'member',id:crypto.randomUUID(),terms},el('Submit'));
   };
   reset();
 };
 async function load(p={}){
   if(busy)return;
   busy=true;
   if(!requestView){
     const error=document.getElementById('memberDeskError');
     if(error.firstChild)SssView.pending(error,'내 주문 정보 확인 중…');
   }
   if(requestView){
     if(p.action)msg('처리 중…');
     else SssView.pending(el('Msg'),'주문 정보 확인 중…');
   }
   if(p.action)document.sssOrderPending=true;
   try{data=await call(p);let status='';
     if(!p.action&&requestView){
       memberReady=false;
       if(data.me){status=await invoke({command:'status',mode:'member'});memberReady=status==='ready'}
       else if(data.admin)status=await invoke({command:'status'});
     }
     render();
     if(!requestView)document.getElementById('memberDeskError').replaceChildren();
     if(!p.action && status==='offline')SssView.failure(el('Msg'),feedback.offline,()=>load());
     else msg(feedback[status]||({cancel:'신청을 취소했습니다.',close:'신청을 종료했습니다.'})[p.action]||'');
   }
   catch(e){
     if(p.action)problem(e);
     else if(requestView)SssView.failure(el('Msg'),'주문 정보를 조회하지 못했습니다.',()=>load());
     else SssView.failure(document.getElementById('memberDeskError'),'내 주문 정보 조회 실패',()=>load());
     return false;
   }finally{
     busy=false;
     if(p.action){
       document.sssOrderPending=false;
       window.parent.postMessage('sss-notices',location.origin);
     }
   }
   if(initialRoute && fundParams.get('desk')==='1' && !fundParams.has('side') && data){
     initialRoute=false;
     if(!root.open){skipToggle=true;root.open=true}
     const id=fundParams.get('notice');
     const card=Array.from(el('List').querySelectorAll('.ticket')).find(t=>t.dataset.notice===id);
     if(card){showDeskView(card.closest('#deskPast')?'past':'active');card.style.outline='2px solid #2374c4';card.tabIndex=-1;card.focus({preventScroll:true})}
     else if(id)msg('이 신청을 확인할 수 없습니다. 계정과 최근 신청 내역을 확인하세요.');
     card?.scrollIntoView({block:'start'});
   }
   if(initialRoute && requestView && openHolding && !fundParams.get('code') && ['buy','sell'].includes(fundParams.get('side'))){
     initialRoute=false;
     el('Side').value=fundParams.get('side');
     el('Side').onchange();
     const idea=fundParams.get('ideaCode');
     if(el('Side').value==='buy'&&/^[0-9A-Z]{6}$/.test(idea||'')){el('Query').value=idea;el('Query').oninput()}
   }
   if(initialRoute&&openHolding){initialRoute=false;openHolding(fundParams.get('member'),fundParams.get('code'),fundParams.get('side'))}
 }
 async function sendOrder(order,button){
   const t=order.terms;
   if(busy||!confirm('실제 공용 토스증권 계좌 · 국내 지정가 주문\n'+desc({...t,owner_id:t.owner,symbol:t.code})+'\n수수료·세금 별도. 확인을 누르면 즉시 실제 주문을 전송합니다.'))return;
   busy=true;button.disabled=true;msg('토스 전송 중 · 다시 누르지 마세요.');
   document.sssOrderPending=true;
   try{
     const status=await invoke({...order,command:'send',confirmedAt:new Date().toISOString(),confirm:'SUBMIT_LIMIT_ORDER'});
     try{data=await call({});render()}catch{memberReady=false;el('Funds').hidden=true}
     msg(feedback[status]||feedback.unknown);
   }finally{
     document.sssOrderPending=false;
     busy=false;
   }
   window.parent.postMessage('sss-notices',location.origin);
 }
 el('List').onclick=async e=>{
   const b=e.target.closest('button[data-action]');if(!b||busy)return;
   const {action,id}=b.dataset,x=data.items.find(i=>i.id===id);
   const ask={cancel:'신청을 취소할까요?',close:'토스에서 미주문 또는 취소를 확인하셨나요? SSS 신청만 종료합니다.'};
   if((action==='cancel'||action==='close')&&x&&confirm(desc(x)+'\n'+ask[action]))load({action,id})
 };
 el('Check').onclick=async()=>{
   if(busy||!data?.admin)return;
   busy=true;SssView.pending(el('Msg'),'주문 없이 토스 계좌 확인 중…');
   const status=await invoke({command:'check'});updateBudget();
   msg(feedback[status]||feedback.offline);busy=false;
 };
 const reloadButton=el('Reload');
 reloadButton.onclick=async()=>{
   if(busy||reloadButton.disabled)return;
   reloadButton.disabled=true;
   try{
     await loadLedger();
     renderMemberCards();
     needsReload=false;
     if(await load()!==false)toast('목록 새로고침 완료');
   }catch{msg('원장 조회 실패 · 다시 새로고침하세요.')}
   finally{reloadButton.disabled=false}
 };
 // Reconcile after connectivity returns. Never replay a submit or approval.
 window.addEventListener('online',()=>{
   if(requestView&&!busy&&!root.querySelector('input:focus,textarea:focus'))load();
 });
 if(requestView){skipToggle=true;root.open=true}
 root.ontoggle=()=>{if(skipToggle){skipToggle=false;return}if(root.open)load()};
 document.getElementById('memberCards').addEventListener('click',e=>{
   const b=e.target.closest('[data-order-side]');if(!b||busy)return;
   navigateToAppRoute('members?'+new URLSearchParams({desk:1,member:b.dataset.owner,code:b.dataset.code,side:b.dataset.orderSide}));
 });
 let refreshing=false,needsReload=false;
 const awaitingFill=()=>data?.items?.some(x=>x.state==='approved'&&x.delivery==='accepted'&&Date.now()-Date.parse(x.decided_at)<7*3600000);
 async function refreshBadge(){
   if(needsReload||!data||busy||refreshing||document.hidden||window.frameElement?.style.display==='none')return;
   refreshing=true;const version=revision;
   try{
     const fresh=await call({});
     if(version!==revision||busy)return;
     const fills=fresh.items.filter(x=>{
       const old=data.items.find(y=>y.id===x.id);
       return (x.state==='filled'&&old?.state!=='filled')||(x.executed||0)>(old?.executed||0)||
         (x.state==='closed'&&old?.state==='approved');
     });
     if(fills.length){
       await loadLedger();
       if(version!==revision||busy)return;
       // Preserve an unsubmitted draft. Never submit it or silently change its terms.
       const drafting=requestView&&!el('Form').hidden&&(el('Qty')?.value||el('Price')?.value||el('Query')?.value);
       if(drafting){
         needsReload=true;
         badge(fresh);
         memberReady=false;
         el('Submit').disabled=true;
         msg('체결이 반영됐습니다. 주문 전 목록 새로고침을 눌러 잔액과 수량을 다시 확인하세요.');
         return;
       }
       data=fresh;
       if(requestView)renderMemberCards();
       render();
       msg(fills.map(x=>x.stock+' '+side(x)+' '+(x.state==='closed'?'잔여 종료 · ':x.state==='filled'?'전량 체결 · ':'부분 체결 · ')+'누적 '+fmt(x.state==='filled'?x.qty:x.executed||0)+'주').join(' · ')+' · 예수금 반영 완료');
       window.parent.postMessage('sss-notices',location.origin);
       return;
     }
     badge(fresh);
     if(fresh.admin&&!awaitingFill())updateBudget();
     if(root.open&&fresh.items.some(x=>x.state==='pending'&&!data.items.some(y=>y.id===x.id)))msg('새 신청이 있습니다. 목록 새로고침을 눌러 확인하세요.');
   }catch{}finally{refreshing=false}
 }
 // Poll only the app ledger, never the brokerage or order endpoint.
 setInterval(()=>{if(awaitingFill())refreshBadge()},5000);
 setInterval(()=>{if(!awaitingFill())refreshBadge()},60000);
 document.addEventListener('visibilitychange',refreshBadge);
 return load;
}

function updateMoney(snapshot){
  if(snapshot.error)money={...money,unavailable:true};
  else money=snapshot.data||{};
}
async function loadLedger() {
  const [snapshot,owners,positions,paid,traded]=await Promise.all([
    portfolioRepo.money(sb),
    fetchMembers({strict:true}),
    fetchTradePositions(),
    fetchSettlements(),
    fetchAllTrades(),
  ]);
  updateMoney(snapshot);
  [members,allPicks,settlements,allTrades]=[owners,positions,paid,traded];
}
async function init() {
  await requireAuth();
  document.querySelector('[data-fund="'+(requestView?'manage':'members')+'"]').setAttribute('aria-current','page');
  if(fundParams.get('reconcile')==='1'){
    const main=document.querySelector('main');
    const panel=document.getElementById('fundPanel');
    main.replaceChildren(panel);
    panel.setAttribute('aria-label','토스증권 연동');
    if(!await isAdmin()){panel.textContent='관리자만 확인할 수 있습니다.';return}
    const retry=document.createElement('button');
    retry.className='btn';retry.textContent='다시 조회';
    const status=document.createElement('p');status.setAttribute('role','status');
    main.prepend(retry,status);
    retry.onclick=async()=>{
      retry.disabled=true;SssView.pending(status,'장부와 연동 자료 확인 중…');
      try{
        await loadLedger();
        const values=members.map(member=>memberValuation(member,{}));
        const cash=values.reduce((n,v)=>n+v.cash,0);
        panel.innerHTML=cashPanel(cash,values);
        const delayed=globalThis.SssPerformance?.freshness(money.checked,'toss');
        status.textContent=money.unavailable?'토스 조회 실패':money.checked?(delayed?'토스 자료 지연 · 기준 시각을 확인하세요.':'장부 대조 완료 · 아래 기준 시각을 확인하세요.'):'연동 기록 없음';
      }catch{status.textContent='장부 조회 실패 · 다시 시도하세요.';return false}
      finally{retry.disabled=false}
    };
    return retry.onclick();
  }
  await loadLedger();
  document.getElementById('desk').hidden=!requestView;
  document.getElementById('ivManage').hidden=!requestView;
  document.getElementById('deskForm').hidden=!['buy','sell'].includes(fundParams.get('side'));
  document.getElementById('personView').hidden=requestView;
  document.getElementById('deskHelp').hidden=!requestView;
  document.getElementById('deskWarning').hidden=document.getElementById('deskForm').hidden;
  document.getElementById('memberCards').hidden=requestView;
  const reloadDesk=setupTradeDesk();
  expandedId=fundParams.get('member');
  renderMemberCards();
  // Wait for the desk identity, order form and list as well as the ledger.
  const [deskLoaded,pricesLoaded]=await Promise.all([
    reloadDesk(),tradeView ? undefined : refreshMemberPrices()
  ]);
  if(tradeView)document.getElementById('fundPanel').scrollIntoView();
  if(!requestView)window.sssResume=async()=>{
    await loadLedger();
    const results=await Promise.all([reloadDesk(),refreshMemberPrices()]);
    if(results.includes(false))throw Error('참여자 자료 조회 실패');
  };

  if(expandedId&&!document.getElementById('desk').open)focusPerson();
  return deskLoaded!==false && pricesLoaded!==false;
}

function memberValuation(member, priceMap = memberPriceMap) {
  const initialAmount = typeof BASE_AMOUNT !== 'undefined' ? BASE_AMOUNT : 500000;
  return buildMemberPortfolioValuation(
    member,
    allPicks,
    allTrades,
    priceMap,
    initialAmount
  );
}

function getMemberPriceCodes() {
  const codes = members.flatMap(member =>
    memberValuation(member, {}).positions.map(position => position.stock_code)
  );
  return [...new Set(codes.filter(Boolean))];
}

function signedWon(value) {
  if (value === null || value === undefined) return '—';
  return `${Number(value) >= 0 ? '+' : ''}${won(value)}`;
}

function renderHoldingRows(valuation,ownerId) {
  if (!valuation.positions.length) {
    return '<tr><td colspan="5" class="empty-cell">현재 보유 중인 종목이 없습니다.</td></tr>';
  }

  return valuation.positions.map(position => {
    const stockName = escapeHtml(position.stock_name || '종목명 미정');
    const stockCode = escapeHtml(position.stock_code || '종목코드 없음');
    const quantity = Number(position.quantity).toLocaleString('ko-KR', { maximumFractionDigits: 4 });
    const currentPrice = position.hasLivePrice
      ? won(position.currentPrice)
      : '<span class="member-valuation-pending">현재가 미확인</span>';
    const marketValue = position.hasLivePrice
      ? won(position.currentValue)
      : '<span class="member-valuation-pending">평가 대기</span>';
    const pnl = position.pnl === null
      ? '<span class="member-valuation-pending">평가 대기</span>'
      : `<span class="${rCls(position.pnl)}">${signedWon(position.pnl)}</span>
         <span class="member-holding-rate ${rCls(position.returnRate)}">${pct(position.returnRate)}</span>`;

    return `<tr>
      <td>
        <span class="member-holding-name">${stockName}</span>
        <span class="member-holding-meta">${stockCode}</span>${deskHoldingButtons(ownerId,position.stock_code)}
      </td>
      <td class="member-number-cell">
        <span>${quantity}주</span>
        <span class="member-holding-meta">평균 ${won(position.buyPrice)}</span>
      </td>
      <td class="member-number-cell">${currentPrice}</td>
      <td class="member-number-cell">${marketValue}</td>
      <td class="member-number-cell">${pnl}</td>
    </tr>`;
  }).join('');
}

function renderHistoryRows(picks, mySettles) {
  if (!picks.length) {
    return '<tr><td colspan="7" class="empty-cell">종목 없음</td></tr>';
  }

  return picks.map(pick => {
    const pickSettlements = mySettles.filter(item =>
      String(item.pick_id || '') === String(pick.pick_id || pick.id || '')
    );
    const correction=money.corrections?.[pick.pick_id||pick.id]||0;
    const settledProfit = pickSettlements.length||correction
      ? pickSettlements.reduce((sum, item) => sum + Number(item.net_profit || 0), 0)+correction
      : null;
    const realizedReturn = pick.realized_return;
    const month = escapeHtml((pick.month || '').replace('-', '년 '));
    const stockName = escapeHtml(pick.stock_name || '종목명 미정');
    return `<tr>
      <td class="muted">${month}${month ? '월' : '—'}</td>
      <td class="fw-500">${stockName}</td>
      <td>${pick.buy_price ? won(pick.buy_price) : '—'}</td>
      <td>${pick.sell_price ? won(pick.sell_price) : '—'}</td>
      <td class="${rCls(realizedReturn)}">${realizedReturn == null ? '—' : pct(realizedReturn)}</td>
      <td class="${rCls(settledProfit)}">${settledProfit === null ? '—' : signedWon(settledProfit)}</td>
      <td>${statusBadge(pick.status)}</td>
    </tr>`;
  }).join('');
}

function renderMemberCards() {
  const container = document.getElementById('memberCards');
  const prices = document.querySelector('.member-price-actions');
  prices.hidden = requestView || !members.length;
  if (!members.length) {
    document.getElementById('fundPanel').innerHTML='';
    container.innerHTML = `<div class="card member-empty-state" role="status">
      <strong>표시할 참여자가 없습니다.</strong>
      <p>참여 중인데 이름이 보이지 않으면 관리자에게 계정 연결을 요청해 주세요.</p>
      <button type="button" class="btn" onclick="navigateToAppRoute('mypage')">내 정보 확인</button>
    </div>`;
    return [];
  }

  const valuations = members.map(member => memberValuation(member));
  const info = prices.querySelector('.info-note');
  info.hidden = !valuations.some(v => v.holdingCount > 0);
  if(info.hidden) info.open = false;
  renderFund(valuations);
  if(requestView || !expandedId){container.innerHTML='';return valuations;}
  container.innerHTML = members.map((member, index) => {
    const memberId = String(member.id);
    if(memberId!==expandedId)return '';
    const myTrades=allTrades.filter(t=>String(t.member_id)===memberId);
    const picks = allPicks.filter(pick => String(pick.member_id) === memberId);
    const mySettles = settlements.filter(settle => String(settle.member_id) === memberId);
    const valuation = valuations[index];
    const initialAmount = valuation.initialAmount;
    const hasCompletePricing = valuation.hasCompletePricing;
    const isExpanded = historyOpen===memberId;
    const historyId = `member-history-${index}`;
    const toggleId = `member-history-toggle-${index}`;
    const cardId = `member-card-${index}`;
    const titleId = `member-name-${index}`;
    const missingPriceCount = valuation.holdingCount - valuation.priceMatchedCount;
    const pricingLabel = missingPriceCount ? `현재가 미확인 ${missingPriceCount}건` : '';
    const totalAssetText = hasCompletePricing ? won(valuation.totalAsset) : '평가 대기';
    const comparisonText = hasCompletePricing
      ? `${signedWon(valuation.totalProfit)} (${pct(valuation.totalReturnRate)})`
      : '현재가 확인 후 계산됩니다.';
    const marketValueText = hasCompletePricing ? won(valuation.totalMarketValue) : '평가 대기';
    const pnlText = hasCompletePricing ? signedWon(valuation.unrealizedPnl) : '평가 대기';
    const returnRate = hasCompletePricing ? valuation.totalReturnRate : null;
    const barWidth = returnRate === null ? 0 : Math.min(Math.abs(returnRate) * 4, 100);
    const barClass = returnRate === null ? '' : (returnRate >= 0 ? 'bar-up' : 'bar-dn');
    return `<article tabindex="-1" id="${cardId}" class="card member-card" data-member-card-id="${escapeHtml(memberId)}" aria-labelledby="${titleId}">
      <button class="fund-link" onclick="showPerson(${index})">← 참여자 목록</button>
      <div class="member-card-header">
        <div class="member-identity">
          <div class="avatar ${avCls[index % 6]} member-avatar">${escapeHtml(String(member.name || '').slice(0, 2))}</div>
          <div>
            <h2 id="${titleId}" class="member-name">${escapeHtml(member.name)}</h2>
            <div class="member-joined">참여일 ${escapeHtml(member.joined_at || '—')}</div>
          </div>
        </div>
        <div class="member-asset-summary">
          <span class="member-asset-label">현재 총자산</span>
          <strong class="member-asset-value ${rCls(returnRate)}">${totalAssetText}</strong>
          <span class="member-asset-comparison ${rCls(valuation.totalProfit)}">최초 ${won(initialAmount)} 대비 ${comparisonText}</span>
          ${pricingLabel ? `<span class="member-price-chip is-pending">${pricingLabel}</span>` : ''}
        </div>
      </div>

      <div class="member-return-track" aria-hidden="true">
        <div class="prog-bar ${barClass}" style="width:${barWidth}%;"></div>
      </div>

      <div class="member-stat-grid">
        <div class="member-stat">
          <span>확정손익 반영액</span>
          <strong>${won(valuation.baseAmount)}</strong>
        </div>
        <div class="member-stat">
          <span>보유 매입금액</span>
          <strong>${won(valuation.totalCost)}</strong>
        </div>
        <div class="member-stat">
          <span>배정 예수금</span>
          <strong class="${rCls(valuation.cash)}">${won(valuation.cash)}</strong>
        </div>
        <div class="member-stat">
          <span>보유종목 평가금액</span>
          <strong>${marketValueText}</strong>
        </div>
        <div class="member-stat">
          <span>평가손익</span>
          <strong class="${rCls(valuation.unrealizedPnl)}">${pnlText}</strong>
        </div>
        <div class="member-stat">
          <span>누적 확정손익</span>
          <strong class="${tone(valuation.baseAmount-initialAmount)}">${signedWon(valuation.baseAmount-initialAmount)}</strong>
        </div>
      </div>

      <section class="member-holdings-section" aria-labelledby="member-holdings-title-${index}">
        <div class="member-section-head">
          <h3 id="member-holdings-title-${index}">현재 보유종목</h3>
          <span>${valuation.holdingCount}건</span>
        </div>
        <div class="member-table-scroll" role="region" aria-label="${escapeHtml(member.name || '참여자')}님의 현재 보유종목" tabindex="0">
          <table class="member-holdings-table">
            <caption class="sr-only">현재 보유종목의 수량, 평균매수가, 현재가, 평가금액과 평가손익</caption>
            <thead><tr>
              <th scope="col">종목</th>
              <th scope="col">보유수량</th>
              <th scope="col">현재가</th>
              <th scope="col">평가금액</th>
              <th scope="col">평가손익</th>
            </tr></thead>
            <tbody>${renderHoldingRows(valuation,memberId)}</tbody>
          </table>
        </div>
      </section>

      <section class="fund-ledger"><div class="member-section-head"><h3>거래 내역</h3><span>${myTrades.length}건</span></div>
      ${tradeTable(myTrades)}<p class="fund-note">단위 원 · 최근 체결순 · 매수 비용과 매도 손익을 구분해 표시합니다.</p></section>

      <div id="${historyId}" class="hist-wrap" ${isExpanded ? '' : 'hidden'}>
        <div class="member-section-head">
          <h3>종목 히스토리</h3>
          <span>${picks.length}건</span>
        </div>
        <div class="member-table-scroll" role="region" aria-label="${escapeHtml(member.name || '참여자')}님의 종목 히스토리" tabindex="0">
          <table class="member-history-table">
            <caption class="sr-only">종목별 매수가, 매도가, 수익률과 확정 손익 히스토리</caption>
            <thead><tr>
              <th scope="col">월</th><th scope="col">종목</th><th scope="col">매수가</th><th scope="col">매도가</th><th scope="col">주가 수익률</th><th scope="col">확정 손익</th><th scope="col">상태</th>
            </tr></thead>
            <tbody>${renderHistoryRows(picks, mySettles)}</tbody>
          </table>
        </div>
      </div>

      <button id="${toggleId}" class="member-history-toggle" type="button" aria-expanded="${isExpanded}" aria-controls="${historyId}" data-member-id="${escapeHtml(memberId)}" onclick="toggleHistory(this.dataset.memberId)">
        ${isExpanded ? '▲ 종목 히스토리 접기' : '▼ 종목 히스토리 보기'}
      </button>
    </article>`;
  }).join('');

  return valuations;
}

async function refreshMemberPrices(options = {}) {
  const status = document.getElementById('memberPriceStatus');
  const button = document.getElementById('memberPriceRefreshBtn');
  const announce = options.announce === true;
  if(document.sssPriceLoading || (announce && (button.disabled || document.sssLoading)))return;
  const codes = getMemberPriceCodes();

  document.sssPriceLoading = true;
  button.disabled = true;
  if(announce){button.textContent = '조회 중…';button.classList.add('sss-busy')}

  try {
    if(announce){const fresh=await portfolioRepo.money(sb);updateMoney(fresh);}
    memberPriceMap=codes.length?await investmentQuotes(codes,announce||requestView?fetchPriceMapByCodes(codes):displayPrices(codes,()=>fetchPriceMapByCodes(codes)),money):{};
    const valuations = renderMemberCards();
    const holdingCount = valuations.reduce((sum, valuation) => sum + valuation.holdingCount, 0);
    const matchedCount = valuations.reduce((sum, valuation) => sum + valuation.priceMatchedCount, 0);
    status.textContent = !members.length || holdingCount || expandedId ? '' : '현재 보유종목이 없습니다.';
    if (announce && holdingCount) {
      toast(matchedCount === holdingCount
          ? '저장된 최신 현재가를 불러왔습니다.'
          : '일부 종목의 현재가를 확인하지 못했습니다.');
    }
  } catch (error) {
    console.error('참여자 현재가 조회 오류:', error);
    SssView.failure(status,'현재가를 불러오지 못했습니다.',()=>refreshMemberPrices({announce:true}));
    if (announce) toast('현재가를 불러오지 못했습니다.');
    return false;
  } finally {
    document.sssPriceLoading = false;
    button.classList.remove('sss-busy');
    button.disabled = false;
    button.textContent = '시세 조회';
  }
}

function toggleHistory(memberId) {
  historyOpen = historyOpen === String(memberId) ? null : String(memberId);
  renderMemberCards();

  const index = members.findIndex(member => String(member.id) === String(memberId));
  if (index < 0) return;
  const button = document.getElementById(`member-history-toggle-${index}`);
  button?.focus({ preventScroll: true });
  if (historyOpen) {
    document.getElementById(`member-history-${index}`)?.scrollIntoView({
      behavior: 'smooth',
      block: 'nearest',
    });
  }
}

// Only the expanded read-only card, never the order form.
globalThis.sssMemberView=()=>!requestView&&expandedId?{id:expandedId,history:historyOpen===expandedId}:null;
globalThis.sssRestoreMember=state=>{
  if(requestView||!members.some(m=>String(m.id)===state.id))return;
  expandedId=state.id;
  historyOpen=state.history?state.id:null;
  renderMemberCards();
};
document.sssInitialLoad = init().catch(()=>{
  SssView.failure(document.getElementById('memberDeskError'),'장부를 불러오지 못했습니다.',()=>location.reload());
  document.getElementById('memberPriceStatus').textContent='조회 실패';
  document.getElementById('memberPriceRefreshBtn').disabled=true;
  return false;
});

// HTML event handlers and calls from other frames.
Object.assign(window, {
  changeSortBy,
  changeSideFilter,
  changeTradeFilter,
  flipSummary,
  renderTradeView,
  showPerson,
  deskPortion,
  memberValuation,
  renderMemberCards,
  refreshMemberPrices,
  toggleHistory
});
