// Every page uses a fresh query. Reject partial ledgers before valuation.
async function readAllRows(build) {
  const rows=[], seen=new Set();
  let total;
  for (;;) {
    const start=rows.length;
    const query=build();
    const paged=typeof query.range==='function';
    const page=paged ? query.order('id').range(start,start+499) : query;
    const {data,error,count}=await page;
    if(error)throw error;
    if(!Array.isArray(data))throw Error('목록 조회 실패');
    if(count!=null){
      if(total!=null && total!==count)throw Error('조회 중 자료가 변경됐습니다.');
      total=count;
    }
    for(const row of data){
      if(row.id!=null && seen.has(row.id))throw Error('중복된 자료가 감지됐습니다.');
      seen.add(row.id);
      rows.push(row);
    }
    if(total==null ? data.length<500 : rows.length===total)return rows;
    if(!paged)throw Error('전체 범위 조회를 지원하지 않습니다.');
    if(!data.length || rows.length>total)throw Error('전체 자료를 확인하지 못했습니다.');
  }
}

function readLedgerRows(table, columns, date) {
  const load=()=>readAllRows(()=>sb.from(table).select(columns,{count:'exact'}).order(date,{ascending:false}));
  return typeof sharedRead==='function' ? sharedRead('ledger:'+table+':'+columns+':'+date,0,load) : load();
}

// ============================================================
// js/db.js  v20260427
// 현재가: stock_prices 테이블에서 읽기 (Edge Function 불필요)
// ============================================================

// ── 멤버
async function fetchMembers(opts = {}) {
  if(typeof sharedRead==='function' && !opts.direct && opts.strict){
    const key=opts.includeInactive?'members:all':'members:active';
    return sharedRead(key,0,()=>fetchMembers({...opts,direct:true}));
  }
  let query = sb.from('members').select('*');
  if (!opts.includeInactive) query = query.eq('is_active', true);
  const { data, error } = await query.order('joined_at');
  if (error) {
    if (opts.strict) throw error;
    console.error('fetchMembers:', error);
    return [];
  }
  return data;
}

async function fetchMemberStats() {
  const [members, settlements] = await Promise.all([fetchMembers({strict:true}), fetchSettlements()]);
  const profitByMember = new Map();
  for (const s of settlements) {
    profitByMember.set(s.member_id, (profitByMember.get(s.member_id) || 0) + (s.net_profit || 0));
  }
  return members.map((m, i) => {
    const netProfit  = profitByMember.get(m.id) || 0;
    const returnRate = parseFloat(((m.base_amount - BASE_AMOUNT) / BASE_AMOUNT * 100).toFixed(1));
    return { ...m, net_profit: netProfit, return_rate: returnRate, av_cls: avCls[i % 6] };
  });
}

async function upsertMember(payload) {
  if (payload.id) {
    const { id, ...rest } = payload;
    const { data, error } = await sb.from('members').update(rest).eq('id', id).select().single();
    if (error) throw error;
    return data;
  }
  const { data, error } = await sb.from('members').insert(payload).select().single();
  if (error) throw error;
  return data;
}

async function deactivateMember(id) {
  const { error } = await sb.from('members').update({
    is_active: false,
    deactivated_at: new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Seoul' }),
  }).eq('id', id);
  if (error) throw error;
}

// ── 탑픽
async function fetchPicksByMonth(month) {
  const data=await readAllRows(()=>sb.from('investment_ideas').select('*',{count:'exact'}).eq('month',month).order('submitted_at'));
  return typeof attachCorporatePositions === 'function' ? attachCorporatePositions(data) : data;
}

async function fetchAllPicks(filters = {}, opts = {}) {
  const data=await readAllRows(()=>{
    let q = sb.from('investment_ideas').select('*',{count:'exact'});
    if (filters.member_id) q = q.eq('member_id', filters.member_id);
    if (filters.status)    q = q.eq('status', filters.status);
    return q.order('month', { ascending: false });
  });
  return typeof attachCorporatePositions === 'function' ? attachCorporatePositions(data) : data;
}

async function submitPick(payload) {
  const { data, error } = await sb.from('picks').insert(payload).select().single();
  if (error) throw error;
  return data;
}

// Actual positions are independent of monthly investment ideas.
async function fetchTradePositions(filters = {}, opts = {}) {
  const data=await readAllRows(()=>{
    let q = sb.from('trade_positions').select('*',{count:'exact'});
    if (filters.member_id) q = q.eq('member_id', filters.member_id);
    return q.order('submitted_at', { ascending: false });
  });
  const rows = await attachCorporatePositions(data || []);
  return filters.status ? rows.filter(row => row.status === filters.status) : rows;
}

function prevMonthOf(month) {
  const [year, mon] = String(month || currentMonth()).split('-').map(Number);
  if (!year || !mon) return null;
  return mon === 1
    ? `${year - 1}-12`
    : `${year}-${String(mon - 1).padStart(2, '0')}`;
}

async function fetchRawPriceMap(codes) {
  const uniqueCodes = [...new Set((codes || []).filter(Boolean))];
  if (!uniqueCodes.length) return {};
  if (typeof fetchPriceMapByCodes === 'function') return fetchPriceMapByCodes(uniqueCodes);

  const { data, error } = await sb.from('stock_prices')
    .select('stock_code, price, change_rate, market_cap, quote_date, fetched_at')
    .in('stock_code', uniqueCodes);
  if (error) {
    console.error('fetchRawPriceMap:', error);
    return {};
  }
  return Object.fromEntries((data || []).filter(r => Number(r.price) > 0).map(r => [r.stock_code, {...r, change: r.quote_date && r.change_rate != null ? Number(r.change_rate) : null, quoteDate:r.quote_date || null, updatedAt:r.quote_date ? r.quote_date + 'T00:00:00+09:00' : null}]));
}

async function fetchLatestPriorPicks(month, fields = '*', memberId = null) {
  let data;
  if (memberId != null) {
    const result=await sb.from('investment_ideas').select(fields).eq('member_id',memberId)
      .lt('month',month).order('month',{ascending:false}).order('id').limit(1);
    if(result.error)throw result.error;
    data=result.data;
  } else {
    try {
      data=await readAllRows(()=>sb.rpc('sss_latest_prior_ideas',{p_month:month},{get:true,count:'exact'})
        .select(fields).order('month',{ascending:false}));
    } catch(error) {
      // Older installations may not have applied the home reads migration yet.
      if(error.code!=='PGRST202')throw error;
      data=await readAllRows(()=>sb.from('investment_ideas')
        .select(fields,{count:'exact'}).lt('month',month).order('month',{ascending:false}));
    }
  }

  const latestByMember = new Map();
  for (const pick of data || []) {
    if (pick.member_id && !latestByMember.has(pick.member_id)) {
      latestByMember.set(pick.member_id, pick);
    }
  }
  const rows = [...latestByMember.values()];
  return typeof attachCorporatePositions === 'function' ? attachCorporatePositions(rows) : rows;
}

async function fetchCarryForwardSourcePicks(month, fields = '*', memberId = null) {
  if (typeof currentMonth === 'function' && month === currentMonth()) return [];
  const latestPicks = await fetchLatestPriorPicks(month, fields, memberId);
  return latestPicks.filter(p => p.status === 'idea' || p.status === 'hold');
}

function buildCarryForwardPicks(month, currentPicks = [], priorPicks = [], opts = {}) {
  const activeMemberIds = opts.activeMemberIds || null;
  const visibleCurrentPicks = (currentPicks || []).filter(p =>
    !activeMemberIds || activeMemberIds.has(p.member_id)
  );
  // The live view already includes every eligible holding. An empty row set
  // means no position, even if an earlier recommendation is still on file.
  if (typeof currentMonth === 'function' && month === currentMonth()) {
    return visibleCurrentPicks.filter(p => p.is_auto_pick !== false);
  }
  const currentMemberIds = new Set(visibleCurrentPicks.map(p => p.member_id));
  const latestPriorByMember = new Map();

  [...(priorPicks || [])]
    .filter(p => p.month && p.month < month)
    .sort((a, b) => String(b.month).localeCompare(String(a.month)))
    .forEach(p => {
      if (p.member_id && !latestPriorByMember.has(p.member_id)) {
        latestPriorByMember.set(p.member_id, p);
      }
    });

  const fallbackPicks = [...latestPriorByMember.values()]
    .filter(p =>
      (p.status === 'idea' || p.status === 'hold') &&
      p.member_id &&
      !currentMemberIds.has(p.member_id) &&
      (!activeMemberIds || activeMemberIds.has(p.member_id))
    )
    .map(p => ({
      ...p,
      month,
      carried_from: p.carried_from || p.month,
      price_at: p.price_at || p.buy_price || p.buy_price_ref || null,
      _isCarryFallback: true,
    }));

  return [...visibleCurrentPicks, ...fallbackPicks];
}

function comparePickRecency(a, b) {
  const fields = [
    String(a?.month || ''),
    String(a?.submitted_at || a?.created_at || a?.updated_at || ''),
    String(a?.pick_id || a?.id || ''),
  ];
  const otherFields = [
    String(b?.month || ''),
    String(b?.submitted_at || b?.created_at || b?.updated_at || ''),
    String(b?.pick_id || b?.id || ''),
  ];
  for (let index = 0; index < fields.length; index += 1) {
    const compared = fields[index].localeCompare(otherFields[index]);
    if (compared) return compared;
  }
  return 0;
}

// 홈 카드에서는 같은 자동 연장 계보의 최신 기록만 보인다.
// 모든 상태를 먼저 접은 뒤 hold를 골라야 매도된 체인의 과거 원본이 다시 나타나지 않는다.
function selectLatestHeldPickChains(picks = []) {
  const latestByChain = new Map();

  (picks || []).forEach((pick, index) => {
    if (!pick) return;
    const rowKey = String(pick.pick_id || pick.id || `row-${index}`);
    const memberKey = pick.member_id ? String(pick.member_id) : `row:${rowKey}`;
    const stockCode = String(pick.stock_code || '').trim().toUpperCase();
    const stockName = String(pick.stock_name || '').trim().toLowerCase();
    const stockKey = stockCode
      ? `code:${stockCode}`
      : stockName
        ? `name:${stockName}`
        : `row:${rowKey}`;
    const originMonth = String(pick.carried_from || pick.month || rowKey);
    const chainKey = JSON.stringify([memberKey, stockKey, originMonth]);
    const current = latestByChain.get(chainKey);

    if (!current || comparePickRecency(pick, current) > 0) {
      latestByChain.set(chainKey, pick);
    }
  });

  return [...latestByChain.values()]
    .filter(pick => pick.status === 'hold')
    .sort((a, b) => comparePickRecency(b, a));
}

async function fetchPicksByMonthWithCarryFallback(month, opts = {}) {
  const fields = opts.fields || '*';
  const activeOnly = opts.activeOnly !== false;
  const [currentPicks, priorHoldPicks, activeMembers] = await Promise.all([
    opts.currentPicks ? Promise.resolve(opts.currentPicks) : fetchPicksByMonth(month),
    fetchCarryForwardSourcePicks(month, fields),
    activeOnly && !opts.activeMemberIds ? fetchMembers() : Promise.resolve([]),
  ]);
  const activeMemberIds = activeOnly
    ? (opts.activeMemberIds || new Set((activeMembers || []).map(m => m.id)))
    : null;
  return buildCarryForwardPicks(month, currentPicks, priorHoldPicks, { activeMemberIds });
}

// ── 거래
async function fetchTrades(limit = 30, opts = {}) {
  const { data, error } = await sb.from('trades')
    .select('*, members(name), picks:trade_accounts(stock_name)')
    .order('traded_at', { ascending: false })
    .limit(limit);
  if (error) { if (opts.strict) throw error; console.error('fetchTrades:', error); return []; }
  return data;
}

// Apply filters before pagination so older matching trades are never hidden.
async function fetchTradeHistory({ memberId = '', type = '', from = '', to = '', page = 0 } = {}) {
  if (!Number.isInteger(page) || page < 0) throw new Error('조회 페이지를 확인하세요.');
  const dayStart = day => {
    const time = new Date(day + 'T00:00:00+09:00');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isFinite(time.getTime()) || time.toLocaleDateString('sv-SE', { timeZone: 'Asia/Seoul' }) !== day) throw new Error('조회 날짜를 확인하세요.');
    return time.getTime();
  };
  if (from && to && from > to) throw new Error('시작일은 종료일보다 늦을 수 없습니다.');
  let query = sb.from('trades').select('*, members(name)', { count: 'exact' });
  if (memberId) query = query.eq('member_id', memberId);
  if (type) query = query.eq('trade_type', type);
  if (from) query = query.gte('traded_at', new Date(dayStart(from)).toISOString());
  if (to) query = query.lt('traded_at', new Date(dayStart(to) + 86400000).toISOString());
  const { data, error, count } = await query.order('traded_at', { ascending: false })
    .order('created_at', { ascending: false }).order('id', { ascending: false }).range(page * 50, page * 50 + 49);
  if (error) throw error;
  return { data: data || [], count: count || 0 };
}

async function fetchAllTrades() {
  return readLedgerRows('trades','*, members(name)','traded_at');
}

async function submitTrade(payload) {
  if (typeof corporateBackendAvailable === 'function' && await corporateBackendAvailable()) {
    return submitCorporateTrade(payload);
  }
  throw new Error('안전한 거래 저장 기능의 DB 업데이트가 필요합니다. 관리자에게 문의하세요.');
}

// ── 결산
async function fetchSettlements() {
  return readLedgerRows('settlements','*, members(name), picks:trade_accounts(stock_name)','settled_at');
}

async function submitSettlement(payload) {
  const { data, error } = await sb.from('settlements').insert(payload).select().single();
  if (error) throw error;
  return data;
}

// ── 현재가
async function fetchCurrentPrices(codes) {
  if (!codes?.length) return {};
  if (typeof fetchPriceMapByCodes === 'function') {
    return fetchPriceMapByCodes(codes);
  }
  const { data, error } = await sb.from('stock_prices')
    .select('stock_code, price, change_rate, market_cap, updated_at, quote_date, fetched_at')
    .in('stock_code', codes);
  if (error) { console.error('fetchCurrentPrices:', error); return {}; }
  return Object.fromEntries(
    (data || [])
      .filter(row => row.price > 0)
      .map(row => [row.stock_code, {
        price:     row.price,
        change:    row.quote_date && row.change_rate != null ? Number(row.change_rate) : null,
        marketCap: row.market_cap || null,
        quoteDate: row.quote_date || null,
        fetchedAt: row.fetched_at || row.updated_at || null,
        updatedAt: row.quote_date ? row.quote_date + 'T00:00:00+09:00' : null,
      }])
  );
}

async function upsertStockPrice() {
  // Browser callers cannot independently verify exchange provenance.
  throw new Error('시세는 거래소 기준일 검증 후 서버에서만 갱신합니다.');
}

async function fetchStockPrices() {
  const { data, error } = await sb.from('stock_prices').select('*').order('stock_name');
  if (error) { console.error('fetchStockPrices:', error); return []; }
  return data || [];
}

// ── 일정
async function fetchNextScheduleDate(today){
  const {data,error}=await sb.from('schedules').select('event_date')
    .gte('event_date',today).order('event_date').limit(1);
  if(error)throw error;
  return data?.[0]?.event_date||null;
}

async function fetchSchedules(opts = {}) {
  return readAllRows(()=>sb.from('schedules').select('*',{count:'exact'}).order('event_date',{ascending:true}));
}

async function submitSchedule(payload) {
  const { data, error } = await sb.from('schedules').insert(payload).select().single();
  if (error) throw new Error(error.message);
  return data;
}

async function submitSchedules(payloads) {
  if (!Array.isArray(payloads) || !payloads.length) return [];
  const { data, error } = await sb.from('schedules')
    .insert(payloads)
    .select('id,event_date');
  if (error) throw error;
  return data || [];
}

// Compare original values in the UPDATE itself, including nullable fields.
function matchOriginal(query,original,fields){
  for(const field of fields){
    if(!Object.hasOwn(original,field))continue;
    const value=original[field];
    query=value===null?query.is(field,null):query.eq(field,value);
  }
  return query;
}
async function updateSchedule(id, payload, original) {
  let query=sb.from('schedules').update(payload).eq('id', id);
  if(original)query=matchOriginal(query,original,Object.keys(payload));
  const { data, error } = await query.select().maybeSingle();
  if(!error&&!data)throw Error('다른 사용자가 일정을 변경했습니다. 다시 조회한 후 수정하세요.');
  if (error) throw new Error(error.message);
  return data;
}

async function deleteSchedule(id, original) {
  let query=sb.from('schedules').delete().eq('id', id);
  if(original)query=matchOriginal(query,original,['title','category','event_date','event_time','location','description']);
  const { data,error } = await query.select('id').maybeSingle();
  if(!error&&!data)throw Error('일정이 변경되어 삭제하지 않았습니다. 다시 조회하세요.');
  if (error) throw new Error(error.message);
}

// ── 앱 설정
async function getAppSetting(key) {
  const { data, error } = await sb.from('app_settings').select('value').eq('key', key).single();
  if (error) return null;
  return data?.value || null;
}

async function setAppSetting(key, value) {
  const { error } = await sb.from('app_settings')
    .upsert({ key, value, updated_at: new Date().toISOString() }, { onConflict: 'key' });
  if (error) throw error;
}

// ── 펀드 현황 (보유 종목 매수금액)
async function fetchFundStatus() { return fetchTradePositions(); }

// ── 내 탑픽 (로그인 멤버 기준)
async function fetchMyPicks(memberId, filters = {}) {
  let q = sb.from('investment_ideas').select('*').eq('member_id', memberId);
  if (filters.status) q = q.eq('status', filters.status);
  const { data, error } = await q.order('month', { ascending: false });
  if (error) { console.error('fetchMyPicks:', error); return []; }
  return typeof attachCorporatePositions === 'function' ? attachCorporatePositions(data || []) : data || [];
}

// ── 내 발표 히스토리 (로그인 멤버 기준)
async function fetchMyPresentations(memberId, limit = 20) {
  const { data, error } = await sb.from('presentations')
    .select('*')
    .eq('member_id', memberId)
    .order('presented_at', { ascending: false })
    .limit(limit);
  if (error) { console.error('fetchMyPresentations:', error); return []; }
  return data || [];
}

// ── 내 결산 내역
async function fetchMySettlements(memberId) {
  const { data, error } = await sb.from('settlements')
    .select('*, picks:trade_accounts(stock_name)')
    .eq('member_id', memberId)
    .order('settled_at', { ascending: false });
  if (error) { console.error('fetchMySettlements:', error); return []; }
  return data || [];
}

// ── 스터디 회비
async function fetchFees(filters = {}) {
  let q = sb.from('study_fees').select('*, members(name)').order('paid_at', { ascending: false });
  if (filters.month) q = q.eq('month', filters.month);
  if (filters.member_id) q = q.eq('member_id', filters.member_id);
  const { data, error } = await q;
  if (error) {
    if (error.code === '42P01') return [];   // 테이블 미생성 무시
    console.error('fetchFees:', error);
    return [];
  }
  return data || [];
}

// ── 스터디 지출
async function fetchExpenses(filters = {}) {
  let q = sb.from('study_expenses').select('*').order('spent_at', { ascending: false });
  if (filters.category) q = q.eq('category', filters.category);
  const { data, error } = await q;
  if (error) {
    if (error.code === '42P01') return [];
    console.error('fetchExpenses:', error);
    return [];
  }
  return data || [];
}

// ── 연말 결산 내역
async function fetchAnnualSettlements() {
  const { data, error } = await sb.from('annual_settlements')
    .select('*, members(name)')
    .order('year', { ascending: false });
  if (error) {
    if (error.code === '42P01') return [];
    console.error('fetchAnnualSettlements:', error);
    return [];
  }
  return data || [];
}

// ── 발표 히스토리 (전체 / 필터)
async function fetchPresentations(filters = {}) {
  const data=await readAllRows(()=>{
    let q = sb.from('presentations').select('*, members(name)',{count:'exact'});
    if (filters.member_id) q = q.eq('member_id', filters.member_id);
    if (filters.status)    q = q.eq('status', filters.status);
    if (filters.category)  q = q.eq('category', filters.category);
    return q.order('presented_at',{ascending:false}).order('created_at',{ascending:true});
  });
  return data || [];
}

// ════════════════════════════════════════
// 종목 자동완성 — DB 검색 (공통)
// ════════════════════════════════════════

/**
 * 종목명 또는 코드로 stock_prices 검색
 * @param {string} q - 검색어 (2자 이상)
 * @param {number} limit - 최대 결과 수 (기본 12)
 * @returns {Promise<Array>} 종목 배열 { stock_code, stock_name, market, price, change_rate, market_cap }
 */
async function searchStockPrices(q, limit = 12, {strict=false}={}) {
  const term = String(q || '').replace(/[%_,().]/g, ' ').replace(/\s+/g, ' ').trim();
  if (term.length < 2) return [];
  const { data, error } = await sb.from('stock_prices')
    .select('stock_code, stock_name, market, price, change_rate, market_cap, quote_date')
    .or(`stock_name.ilike.%${term}%,stock_code.ilike.%${term}%`)
    .gt('price', 0)
    .order('market_cap', { ascending: false, nullsFirst: false })
    .limit(limit);
  if (error) { if(strict)throw error; console.error('searchStockPrices:', error); return []; }
  return data || [];
}

/**
 * 종목 자동완성 드롭다운 공통 헬퍼
 * @param {HTMLInputElement} input   - 검색 입력 필드
 * @param {HTMLElement}      ddEl    - 드롭다운 컨테이너 div
 * @param {Function}         onSelect - 항목 선택 시 콜백 (stock 객체 전달)
 * @param {Object}           options  - { delay: 250, limit: 12, showCap: true }
 */
function bindStockSearch(input, ddEl, onSelect, options = {}) {
  const { delay = 250, limit = 12, showCap = true } = options;
  let timer = null;
  let searchVersion = 0;

  input.addEventListener('input', () => {
    const version = ++searchVersion;
    clearTimeout(timer);
    const q = input.value.trim();
    if (q.length < 2) { ddEl.style.display = 'none'; return; }

    // Discard the old options immediately, including during the debounce.
    ddEl.innerHTML = '<div class="sss-inline-wait" role="status" aria-label="종목 검색 중"></div>';
    ddEl.style.display = 'block';
    timer = setTimeout(async () => {
      let stocks;
      try { stocks = await searchStockPrices(q, limit, {strict:true}); }
      catch {
        if (version !== searchVersion || input.value.trim() !== q) return;
        SssView.failure(ddEl,'종목을 검색하지 못했습니다.',()=>input.dispatchEvent(new Event('input')));
        return;
      }
      if (version !== searchVersion || input.value.trim() !== q) return;
      ddEl.innerHTML = '';

      if (!stocks.length) {
        ddEl.innerHTML = '<div style="padding:10px 14px;font-size:13px;color:var(--muted);">검색 결과 없음</div>';
        ddEl.style.display = 'block';
        return;
      }

      stocks.forEach(s => {
        const item = document.createElement('div');
        item.className = 'dd-item';
        const change = s.quote_date && s.change_rate != null && Number.isFinite(Number(s.change_rate)) ? Number(s.change_rate) : null;
        const sign = change !== null && change >= 0 ? '+' : '';
        const cl = change === null ? 'var(--muted)' : change >= 0 ? '#0f6e56' : '#a32d2d';
        const cap  = showCap && s.market_cap ? s.market_cap.toLocaleString() + '억' : '';

        item.innerHTML =
          `<div>
            <span style="font-weight:500;">${escapeHtml(s.stock_name)}</span>
            <span style="color:var(--muted);font-size:11px;margin-left:6px;">${escapeHtml(s.stock_code)} · ${escapeHtml(s.market)}</span>
          </div>
          <div style="text-align:right;">
            <div style="font-weight:500;">${s.price ? s.price.toLocaleString() + '원' : '—'}</div>
            <div style="font-size:11px;color:${cl};">${change === null ? '등락률 미확인' : sign + change.toFixed(2) + '%'}
              ${cap ? `<span style="color:var(--muted);margin-left:4px;">${cap}</span>` : ''}
            </div>
          </div>`;

        item.addEventListener('click', () => {
          ++searchVersion;
          ddEl.style.display = 'none';
          onSelect(s);
        });
        ddEl.appendChild(item);
      });

      ddEl.style.display = 'block';
    }, delay);
  });

  // 외부 클릭 시 닫기
  document.addEventListener('click', (e) => {
    if (!input.contains(e.target) && !ddEl.contains(e.target)) {
      ++searchVersion;
      clearTimeout(timer);
      ddEl.style.display = 'none';
    }
  }, { passive: true });
}

// ── app_config: 키-값 설정 저장소
async function getConfig(key) {
  const { data, error } = await sb.from('app_config').select('value').eq('key', key).maybeSingle();
  if (error) { console.error('getConfig 오류:', error.message); return null; }
  return data?.value ?? null;
}
async function getConfigStrict(key) {
  const { data, error } = await sb.from('app_config')
    .select('value')
    .eq('key', key)
    .maybeSingle();
  if (error) throw error;
  return data?.value ?? null;
}
async function setConfig(key, value) {
  const { error } = await sb.from('app_config').upsert({ key, value }, { onConflict: 'key' });
  if (error) {
    console.error('setConfig 오류:', error.message);
    toast('설정 저장 오류: ' + error.message);
    throw error;
  }
  return true;
}
