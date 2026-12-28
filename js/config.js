// ============================================================
// js/config.js  v20260426
// ⚠️  SUPABASE_URL · SUPABASE_ANON 만 수정하세요
// ============================================================

// ── Supabase 연결 정보
const SUPABASE_URL  = 'https://xqqrxmxjvvzxcfxmqfks.supabase.co';
const SUPABASE_ANON = 'sb_publishable_M6XoN8lfV6_KEZ72yQ8OQQ_8tqo_nx2';

// ── 펀드 설정
const BASE_AMOUNT = 500_000;   // 1인당 초기 기준금액 (원)

// ── 관리자 이메일 목록
const ADMIN_EMAILS = [
  'batiinvestment@gmail.com',  // 김정훈
];

// ── GitHub 저장소 (현재가 갱신 Actions용) ← 버그 수정
window.GH_REPO = 'batiinvestment/SSS';

window.APP_PUBLIC_URL = '';

// ── Supabase 클라이언트 초기화
const { createClient } = supabase;
const sharedRuntime = (()=>{try{return window.parent?.SssRuntime}catch{return null}})();
const sb = sharedRuntime?.client || createClient(SUPABASE_URL, SUPABASE_ANON,
  sharedRuntime ? {global:{fetch:sharedRuntime.request}} : undefined);
if(sharedRuntime && window===window.parent)sharedRuntime.client=sb;
// A missing module must not leave an empty page after a release.
if(typeof window!=='undefined' && window.addEventListener){
  window.addEventListener('error',event=>{
    if(event.target?.tagName!=='SCRIPT'||!document.body||document.getElementById('moduleFailure'))return;
    const panel=document.createElement('div'), button=document.createElement('button');
    panel.id='moduleFailure';
    panel.className='warn-banner';
    panel.setAttribute('role','alert');
    panel.style.cssText='position:fixed;inset:10px 10px auto;z-index:2147483647';
    button.className='btn';button.textContent='다시 열기';
    button.onclick=()=>location.reload();
    panel.append('화면 파일을 불러오지 못했습니다. 연결을 확인하세요. ',button);
    document.body.prepend(panel);
  },true);
}
const readPolicy=Object.freeze({prices:30000,profile:600000,history:1800000});
function sharedRead(key,ms,load){
  return sharedRuntime ? sharedRuntime.read(key,ms,load) : load();
}
function displayPrices(codes,load){
  return sharedRead('prices:'+Array.from(new Set(codes)).sort().join(','),readPolicy.prices,async()=>{
    const rows=await load();
    if(codes.length&&!Object.keys(rows).length)return null;
    return rows;
  }).then(value=>value||{});
}

// ── 공통 유틸리티
const won  = (n) => n != null ? Number(n).toLocaleString('ko-KR') + '원' : '-';
const pct  = (n, d = 1) => n != null ? (Number(n) >= 0 ? '+' : '') + Number(n).toFixed(d) + '%' : '-';
const rCls = (n) => n == null ? '' : Number(n) >= 0 ? 'up' : 'dn';
const avCls = ['av1', 'av2', 'av3', 'av4', 'av1', 'av2'];

// ── 날짜 포맷 (타임스탬프 문자열 또는 Date → 표시용 문자열)
// fmtDate('2025-04-15T10:30:00') → '2025.4.15'
function fmtDate(ts) {
  if (!ts) return '—';
  const d = ts instanceof Date ? ts : new Date(ts);
  if (isNaN(d)) return String(ts).slice(0, 10).replace(/-/g, '.');
  return `${d.getFullYear()}.${d.getMonth() + 1}.${d.getDate()}`;
}

// fmtDateTime('2025-04-15T10:30:00') → '2025.4.15 10:30'
function fmtDateTime(ts) {
  if (!ts) return '—';
  const d = ts instanceof Date ? ts : new Date(ts);
  if (isNaN(d)) return String(ts).slice(0, 16).replace('T', ' ');
  return `${d.getFullYear()}.${d.getMonth() + 1}.${d.getDate()} ` +
    `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

// ── 상태 뱃지 HTML 반환
// statusBadge('hold') → '<span class="badge b-hold">보유중</span>'
function statusBadge(status) {
  const map = {
    hold:     ['b-hold',  '보유중'],
    sold:     ['b-sold',  '매도완료'],
    buy:      ['b-buy',   '매수'],
    sell:     ['b-sell',  '매도'],
    planned:  ['b-warn',  '예정'],
    done:     ['b-sold',  '완료'],
    regular:  ['b-hold',  '정기'],
    extra:    ['b-dn',    '추가'],
    review:   ['b-warn',  '검토 중'],
    waiting:  ['b-warn',  '매수 대기'],
    investing:['b-buy',   '투자 진행'],
    archived: ['b-hold',  '추적 종료'],
  };
  const [cls, label] = map[status] || ['b-hold', status || '—'];
  return `<span class="badge ${cls}">${label}</span>`;
}

let toastTimer;
function toast(msg, ms = 2500) {
  let el = document.getElementById('toast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'toast';
    el.className = 'toast';
    document.body.appendChild(el);
  }
  el.setAttribute('role', 'status');
  el.setAttribute('aria-live', 'polite');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer=setTimeout(() => el.classList.remove('show'), msg.length<=20 && ms===2500 ? 1800 : ms);
}

function currentMonth() {
  const d = new Date();
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
}

// ── DB 연결 상태 배너
async function checkDBConnection() {
  const banner = document.getElementById('db-banner');
  if (!banner) return;
  if (SUPABASE_URL.includes('YOUR_PROJECT_ID')) {
    banner.className = 'db-banner error';
    banner.innerHTML = '❌ <strong>DB 미연결</strong> — js/config.js 에서 SUPABASE_URL 과 SUPABASE_ANON 을 설정하세요.';
    return;
  }
  banner.className = 'db-banner pending';
  banner.textContent = 'DB 연결 확인 중...';
  try {
    const { error } = await sb.from('members').select('id').limit(1);
    if (error) throw error;
    banner.className = 'db-banner ok';
    banner.innerHTML = '✅ DB 연결됨';
    setTimeout(() => { banner.style.display = 'none'; }, 3000);
  } catch (e) {
    banner.className = 'db-banner error';
    banner.innerHTML = 'DB 연결 실패: ' + e.message;
  }
}

// ── 인증
async function getSession(strict=false) {
  const { data,error } = await sb.auth.getSession();
  if(error && strict)throw error;
  return data.session;
}

async function requireAuth() {
  const session = await getSession(!!document.getElementById('sessionRetry'));
  // app.html이 인증 UI를 한 번만 소유한다. iframe 내부 페이지가 같은
  // 로그인 창을 중복 생성하면 모바일에서 두 겹으로 보이고 포커스도 꼬인다.
  if (!session) {
    if (window === window.parent) showAuthOverlay();
    // 로그인 성공 시 페이지가 다시 로드된다. 그전까지 호출부를 대기시켜
    // 오버레이 뒤에서 익명 데이터 요청이 이어지지 않게 한다.
    return new Promise(() => {});
  }
  return session;
}

function showAuthOverlay() {
  if (document.getElementById('auth-overlay')) return;
  const overlay = document.createElement('div');
  overlay.className = 'auth-overlay';
  overlay.id = 'auth-overlay';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-labelledby', 'auth-title');
  overlay.innerHTML =
    '<div class="auth-box">' +
      '<img class="auth-mark" src="assets/sss-b3-180.png" width="52" height="52" alt="SSS">' +
      '<div class="auth-title" id="auth-title">수지주식스터디</div>' +
      '<div class="auth-description">스터디 계정으로 로그인하세요.</div>' +
      '<div class="form-section">' +
        '<div class="form-group"><label for="auth-id">아이디</label>' +
          '<input type="text" id="auth-id" placeholder="아이디 입력" autocomplete="username" autocapitalize="none"' +
          ' onkeydown="if(event.key===\'Enter\') document.getElementById(\'auth-pw\').focus()" /></div>' +
        '<div class="form-group"><label for="auth-pw">비밀번호</label>' +
          '<input type="password" id="auth-pw" placeholder="비밀번호" autocomplete="current-password"' +
          ' onkeydown="if(event.key===\'Enter\') doLogin()" /></div>' +
        '<button class="btn btn-primary" id="auth-submit" style="width:100%;margin-top:4px;justify-content:center;" onclick="doLogin()">로그인</button>' +
        '<div id="auth-err" role="alert"></div>' +
      '</div>' +
    '</div>';
  document.body.appendChild(overlay);
  setTimeout(() => document.getElementById('auth-id')?.focus(), 100);
}

async function doLogin() {
  const userId = (document.getElementById('auth-id')?.value || '').trim();
  const pw     = document.getElementById('auth-pw')?.value || '';
  const errEl  = document.getElementById('auth-err');
  const submit = document.getElementById('auth-submit');
  const idInput = document.getElementById('auth-id');
  const pwInput = document.getElementById('auth-pw');
  idInput?.removeAttribute('aria-invalid');
  pwInput?.removeAttribute('aria-invalid');
  if (!userId || !pw) {
    errEl.textContent = '아이디와 비밀번호를 입력하세요.';
    const invalid = !userId ? idInput : pwInput;
    invalid?.setAttribute('aria-invalid', 'true');
    invalid?.focus();
    return;
  }
  const email = userId.includes('@') ? userId : userId + '@study.local';
  errEl.textContent = '';
  if (submit) { submit.disabled = true; submit.textContent = '로그인 중…'; }
  try {
    const { error } = await sb.auth.signInWithPassword({ email, password: pw });
    if (error) {
      errEl.textContent = '아이디 또는 비밀번호가 올바르지 않습니다.';
      pwInput?.setAttribute('aria-invalid', 'true');
      pwInput?.focus();
    } else {
      document.getElementById('auth-overlay')?.remove();
      const page = location.pathname.split('/').pop() || 'index.html';
      if (window === window.parent && page !== 'app.html') {
        const route = (page.replace(/\.html$/i, '') || 'index') + location.search;
        location.href = 'app.html#' + route;
      } else {
        // 현재 해시를 유지하므로 로그인 전 공유받은 상세 링크로 돌아간다.
        location.reload();
      }
    }
  } finally {
    if (submit && document.body.contains(submit)) {
      submit.disabled = false;
      submit.textContent = '로그인';
    }
  }
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>'"]/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;'
  })[char]);
}

function navigateToAppRoute(route) {
  const safeRoute = String(route || 'index').replace(/^#/, '');
  if (window.parent !== window && typeof window.parent.loadPage === 'function') {
    window.parent.loadPage(safeRoute);
    return;
  }
  location.href = 'app.html#' + safeRoute;
}

async function copyShareLink(route) {
  const configured = String(window.APP_PUBLIC_URL || '').replace(/\/$/, '');
  const base = (configured
    ? (/\.html$/i.test(configured) ? configured : configured + '/app.html')
    : location.href.split('#')[0].replace(/[^/]+$/, 'app.html')
  ).replace(/#.*$/, '');
  const url = base + '#' + String(route || 'index').replace(/^#/, '');
  try {
    await navigator.clipboard.writeText(url);
    toast('공유 링크를 복사했습니다.');
  } catch (error) {
    window.prompt('아래 링크를 복사하세요.', url);
  }
  return url;
}

// 공통 모달/하단 시트 안에서 Tab 포커스가 화면 뒤로 빠져나가지 않게 한다.
document.addEventListener('keydown', event => {
  if (event.key !== 'Tab') return;
  const candidates = Array.from(document.querySelectorAll(
    '.detail-overlay.open, .app-sheet.open, #pickModal, #presModal, #presEditModal'
  ));
  const modal = candidates.reverse().find(element => getComputedStyle(element).display !== 'none');
  if (!modal) return;
  const focusable = Array.from(modal.querySelectorAll(
    'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
  )).filter(element => getComputedStyle(element).display !== 'none');
  if (!focusable.length) return;
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault(); last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault(); first.focus();
  }
});

async function doLogout() {
  await sb.auth.signOut();
  location.href = 'index.html';
}

// ── 관리자 확인
function isAdminEmail(email){
  return !!email && ADMIN_EMAILS.includes(email);
}
async function isAdmin() {
  const { data } = await sb.auth.getSession();
  const email = data?.session?.user?.email || '';
  return isAdminEmail(email);
}

// ── 현재 로그인 멤버 (세션 내 캐싱)
let _currentMember = undefined;

async function getCurrentMember() {
  if (_currentMember !== undefined && !sharedRuntime) return _currentMember;
  return sharedRead('profile',readPolicy.profile,lookupMember);
}
async function lookupMember(){
  const { data } = await sb.auth.getSession();
  const email = data?.session?.user?.email;
  if (!email) { _currentMember = null; return null; }

  // 1차: 이메일 직접 조회
  let { data: member,error } = await sb.from('members').select('*').eq('email', email).maybeSingle();
  if(error)throw error;

  // 2차: @study.local 형식 처리
  if (!member && email.endsWith('@study.local')) {
    const userId = email.replace('@study.local', '');
    const { data: m2,error:lookupError } = await sb.from('members').select('*').ilike('email', userId + '@%').maybeSingle();
    if(lookupError)throw lookupError;
    member = m2;
  }

  _currentMember = member || null;
  return _currentMember;
}

// ── 사이드바 권한 제어 + 미니 프로필 카드
async function initSidebarAuth() {
  const status=document.getElementById('sideStatus');
  try {
    if(!document.getElementById('sideProfile'))return;
    const [admin, me] = await Promise.all([isAdmin(), getCurrentMember()]);

    // 관리자 메뉴 토글
    document.getElementById('nav-admin')?.classList.toggle('visible', admin);

    // 미니 프로필 카드
    const card = document.getElementById('sideProfile');
    if (!card || !me) return;
    const amounts=['sideInvested','sideCash'].map(id=>document.getElementById(id));
    for(const amount of amounts)if(amount.textContent==='—')amount.parentElement.hidden=true;
    SssView.pending(status,'투자금과 잔액 조회 중…');
    card.style.display = 'block';

    document.getElementById('sideAvatar').textContent = me.name.slice(0, 2);
    document.getElementById('sideName').textContent   = me.name;

    const retRate = ((me.base_amount - BASE_AMOUNT) / BASE_AMOUNT * 100).toFixed(1);
    document.getElementById('sideBase').textContent   = Math.round(me.base_amount / 10000) + '만원';
    document.getElementById('sideReturn').textContent = (retRate >= 0 ? '+' : '') + retRate + '%';
    document.getElementById('sideReturn').style.color = retRate >= 0 ? '#0f6e56' : '#a32d2d';

    // Use remaining acquisition cost, consistent with the portfolio overview.
    const [holdingsResult, tradesResult] = await Promise.all([
      sb.from('trade_positions').select('*').eq('member_id', me.id),
      sb.from('trades').select('*').eq('member_id', me.id),
    ]);
    if (holdingsResult.error || tradesResult.error) throw holdingsResult.error || tradesResult.error;
    const holdings = typeof attachCorporatePositions === 'function'
      ? await attachCorporatePositions(holdingsResult.data || []) : holdingsResult.data || [];
    const valuation = buildMemberPortfolioValuation(me, holdings, tradesResult.data || [], {});
    const invested = valuation.totalCost;
    const cash = valuation.cash;

    document.getElementById('sideInvested').textContent = Math.round(invested / 10000) + '만원';
    document.getElementById('sideCash').textContent     = Math.round(cash / 10000) + '만원';
    document.getElementById('sideCash').style.color     = cash < 0 ? '#a32d2d' : '';
    for(const amount of amounts)amount.parentElement.hidden=false;
    status.replaceChildren();
  } catch (e) {
    if(status)SssView.failure(status,'투자금과 잔액 조회 실패',initSidebarAuth);
    console.warn('initSidebarAuth 오류:', e.message);
  }
}

// ── 햄버거 메뉴 (모바일)
(function () {
  function setup() {
    // The shell owns the overlay in an iframe. Direct links need their own.
    if(document.sssInitialLoad && window===window.parent){
      const wait=document.createElement('div');
      wait.className='sss-page-wait';
      wait.setAttribute('role','status');
      wait.setAttribute('aria-label','화면 불러오는 중');
      document.body.append(wait);
      const done=()=>wait.remove();
      document.sssInitialLoad.then(done,done);
    }
    const sidebar = document.querySelector('.sidebar');
    if (!sidebar) return;

    const btn = document.createElement('button');
    btn.className = 'hamburger';
    btn.setAttribute('aria-label', '메뉴');
    btn.innerHTML = '<span></span><span></span><span></span>';
    sidebar.appendChild(btn);

    btn.addEventListener('click', () => {
      const open = sidebar.classList.toggle('nav-open');
      btn.classList.toggle('open', open);
    });
    sidebar.querySelectorAll('.nav-item').forEach(item => {
      item.addEventListener('click', () => {
        sidebar.classList.remove('nav-open');
        btn.classList.remove('open');
      });
    });
    document.addEventListener('click', (e) => {
      if (!sidebar.contains(e.target)) {
        sidebar.classList.remove('nav-open');
        btn.classList.remove('open');
      }
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', setup);
  } else {
    setup();
  }

  if(sharedRuntime && window!==window.parent)return;
  sb.auth.onAuthStateChange((event, session) => {
    sharedRuntime?.identify(session?.user?.id);
    if (session) {
      _currentMember = undefined;
      if(!sharedRuntime && document.getElementById('sideProfile'))initSidebarAuth();
    }
  });
})();
