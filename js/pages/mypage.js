import { profileRepo } from '../repositories/profile.js?v=9f7d78e2f456';

let myMember    = null;
const byId=id=>document.getElementById(id);
async function init() {
  await requireAuth();
  checkDBConnection();
  try {
    myMember=await getCurrentMember();
    if(!myMember){
      byId('pageSubtitle').textContent='회원 정보를 찾을 수 없습니다. 관리자에게 이메일 연동을 요청하세요.';
      return;
    }
    renderProfile();
    byId('pageSubtitle').hidden=true;
    byId('profileContent').hidden=false;
    byId('myInvestmentLink').onclick = () => navigateToAppRoute('members?member='+encodeURIComponent(myMember.id));
    byId('myInvestmentLink').disabled=false;
    isAdmin().then(admin=>byId('profileRole').textContent=admin?'관리자':'회원').catch(()=>byId('profileRole').hidden=true);
    await Promise.all([renderMetrics(),renderMyPicks(),renderMyPresentations(),renderMySettles()]);
  }catch(e){byId('pageSubtitle').textContent='내 정보를 불러오지 못했습니다.';return false}
}

function renderProfile(){
  const m=myMember;
  byId('profileAvatar').textContent=m.name.slice(0,2);
  byId('profileName').textContent=m.name;
  byId('profileEmail').textContent=m.email?(m.email.includes('@')?m.email.slice(0,1)+'•••@'+m.email.split('@').pop():'•••'):'이메일 미등록';
  const digits=String(m.phone||'').replace(/[^0-9]/g,'');
  byId('profilePhone').textContent=digits.length>=10?digits.slice(0,3)+'-••••-'+digits.slice(-4):digits?'••••':'전화번호 미등록';
  byId('profileJoined').textContent=m.joined_at||'—';
  byId('profileNote').textContent=m.note||'';
}
async function profileTrades(){
  return readAllRows(()=>profileRepo.trades(sb, myMember));
}
function signedValue(n){return (n>0?'+':'')+won(n)}
function holdingPerformance(positions){
  const rows=positions.filter(p=>p.quantity>0);
  const priced=rows.filter(p=>Number.isFinite(p.returnRate));
  const counts=[0,0,0];
  let best=null;
  for(const p of priced){
    counts[p.returnRate>0?0:p.returnRate<0?2:1]++;
    if(!best||p.returnRate>best.returnRate)best=p;
  }
  return {counts,best,missing:rows.length-priced.length,total:rows.length};
}
function renderHoldingPerformance(v){
  const {counts,best,missing,total}=holdingPerformance(v.positions);
  const state=byId('myPerformanceState'),box=byId('myBreadth');
  box.hidden=!best;
  state.textContent=!total?'현재 보유 종목이 없습니다.':missing?'시세 미확인 '+missing+'건 제외':'';
  if(!best)return;
  const bars=box.querySelectorAll('.breadth-bar i');
  ['myGains','myFlat','myLosses'].forEach((id,i)=>{
    bars[i].style.flex=String(counts[i]);
    byId(id).textContent=['수익','보합','손실'][i]+' '+counts[i]+'건';
  });
  byId('myLeader').textContent=(total-missing>1?'최고 수익률 · ':'')+(best.stock_name||best.stock_code||'보유 종목')+
    ' '+(best.returnRate>0?'+':'')+best.returnRate.toFixed(2)+'%';
}
async function renderMetrics(){
  try{
    const [positions,trades]=await Promise.all([fetchTradePositions({member_id:myMember.id}),profileTrades()]);
    const value=prices=>buildMemberPortfolioValuation(myMember,positions,trades,prices,typeof BASE_AMOUNT==='undefined'?500000:BASE_AMOUNT);
    const base=value({});
    byId('myInitial').textContent=won(base.initialAmount);
    byId('myCash').textContent=won(base.cash);
    byId('myRealized').textContent=signedValue(base.baseAmount-base.initialAmount);
    const codes=[...new Set(base.positions.map(p=>p.stock_code).filter(Boolean))];
    const v=value(codes.length?await investmentQuotes(codes,fetchPriceMapByCodes(codes)):{});
    byId('myAssets').textContent=v.hasCompletePricing?won(v.totalAsset):'평가 대기';
    byId('myOpenProfit').textContent=v.hasCompletePricing&&Number.isFinite(v.unrealizedPnl)?signedValue(v.unrealizedPnl):'평가 대기';
    renderHoldingPerformance(v);
    if(!v.hasCompletePricing)return;
    byId('myMarket').textContent=won(v.totalAsset-v.cash);
    const rate=v.totalReturnRate;
    byId('myReturnRate').textContent='누적 '+signedValue(v.totalProfit)+(rate==null?'':' ('+(rate>0?'+':'')+rate.toFixed(1)+'%)');
    byId('myReturnRate').style.color=v.totalProfit>0?'#ffacaa':v.totalProfit<0?'#99ceff':'inherit';
  }catch(e){
    byId('myAssets').textContent='조회 실패';
    byId('myBreadth').hidden=true;
    byId('myPerformanceState').textContent='보유 종목을 불러오지 못했습니다.';
  }
}
async function renderMyPicks(){
  try{
    const ideas=await fetchAllPicks({member_id:myMember.id},{strict:true});
    byId('myPickCount').textContent=ideas.length+'건';
    const month=currentMonth();
    const current=buildCarryForwardPicks(month,ideas.filter(x=>x.month===month),ideas);
    byId('carryHint').hidden=!current.some(x=>x._isCarryFallback);
  }catch(e){byId('myPickCount').textContent='조회 실패'}
}
async function renderMyPresentations(){
  try{
    const {count,error}=await profileRepo.completed(sb, myMember);
    if(error)throw error;
    byId('myPresCount').textContent=count+'회';
  }catch(e){byId('myPresCount').textContent='조회 실패'}
}
// ── 결산 내역
async function renderMySettles(){
  const box=byId('mySettles');
  try{
    const {data,error}=await profileRepo.settlements(sb, myMember);
    if(error)throw error;
    if(!data.length){box.textContent='아직 결산 내역이 없습니다.';return}
    const wins=data.filter(s=>s.net_profit>0).length;
    box.innerHTML='<p>결산 승률 '+Math.round(wins/data.length*100)+'% · '+wins+'승 / '+data.length+'건</p>'+
      data.slice(0,3).map(s=>{
        const rate=s.buy_price?((s.sell_price/s.buy_price-1)*100).toFixed(1)+'%':'—';
        return `<div class="settleRow"><div><b>${escapeHtml(s.picks?.stock_name||'—')}</b><br>${escapeHtml(fmtDate(s.settled_at))}</div>
        <div>순손익 <strong class="${rCls(s.net_profit)}">${signedValue(s.net_profit)}</strong><br>매수 ${won(s.buy_price)} → 매도 ${won(s.sell_price)} · ${rate}</div></div>`;
      }).join('');
  }catch(e){box.textContent='결산 내역을 불러오지 못했습니다.'}
}

// ── 정보 수정 폼
function openEditForm() {
  const m = myMember;
  document.getElementById('edit-name').value  = m.name || '';
  document.getElementById('edit-phone').value = m.phone || '';
  document.getElementById('edit-note').value  = m.note || '';
  document.getElementById('editForm').style.display = 'block';
  document.getElementById('editForm').scrollIntoView({behavior:'smooth', block:'start'});
}
function closeEditForm() {
  document.getElementById('editForm').style.display = 'none';
  document.getElementById('edit-pw').value  = '';
  document.getElementById('edit-pw2').value = '';
  document.getElementById('pwMsg').textContent = '';
}

async function changePassword() {
  const pw  = document.getElementById('edit-pw').value;
  const pw2 = document.getElementById('edit-pw2').value;
  const msg = document.getElementById('pwMsg');

  if (!pw) { msg.style.color='#a32d2d'; msg.textContent='새 비밀번호를 입력하세요.'; return; }
  if (pw.length < 6) { msg.style.color='#a32d2d'; msg.textContent='비밀번호는 6자 이상이어야 합니다.'; return; }
  if (pw !== pw2) { msg.style.color='#a32d2d'; msg.textContent='비밀번호가 일치하지 않습니다.'; return; }

  const { error } = await profileRepo.changePassword(sb, pw);
  if (error) {
    msg.style.color = '#a32d2d';
    msg.textContent = '변경 실패: ' + error.message;
  } else {
    msg.style.color = '#0f6e56';
    msg.textContent = '✅ 비밀번호가 변경되었습니다.';
    document.getElementById('edit-pw').value  = '';
    document.getElementById('edit-pw2').value = '';
    setTimeout(() => { msg.textContent = ''; }, 3000);
  }
}

async function saveProfile() {
  const name  = document.getElementById('edit-name').value.trim();
  const phone = document.getElementById('edit-phone').value.trim();
  const note  = document.getElementById('edit-note').value.trim();
  if (!name) { toast('이름을 입력하세요.'); return; }

  const { error } = await profileRepo.updateProfile(sb, name, phone, note, myMember);
  if (error) { toast('저장 오류: ' + error.message); return; }

  // 로컬 업데이트
  myMember.name  = name;
  myMember.phone = phone;
  myMember.note  = note;
  _currentMember = myMember;
  if(parent!==window)parent.refreshProfileName?.(name);

  renderProfile();
  closeEditForm();
  toast('✅ 저장되었습니다.');
}

document.sssInitialLoad = init();

// HTML event handlers and calls from other frames.
Object.assign(window, {
  openEditForm,
  closeEditForm,
  changePassword,
  saveProfile
});
