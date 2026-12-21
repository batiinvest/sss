function setSheetOpen(id, open) {
  const sheet = document.getElementById(id);
  if (!sheet) return;
  if (open) {
    sheetReturnFocus = document.activeElement;
    sheet.hidden = false;
    requestAnimationFrame(() => {if(!sheet.hidden)sheet.classList.add('open')});
    document.body.classList.add('sheet-open');
    setTimeout(() => sheet.querySelector('input, button:not(.app-sheet-backdrop)')?.focus(), 0);
  } else {
    if(id==='quickAddSheet'&&!sheet.hidden){
      document.querySelector('.layout').inert=false;
      sheetReturnFocus?.setAttribute('aria-expanded','false');
      sheetReturnFocus?.focus?.({preventScroll:true});
    }
    sheet.classList.remove('open');
    sheet.hidden = true;
    if (!document.querySelector('.app-sheet.open')) document.body.classList.remove('sheet-open');
  }
}

function closeAllSheets() {
  clearTimeout(searchTimer);
  searchRequestId++;
  ['globalSearch', 'quickAddSheet'].forEach(id => setSheetOpen(id, false));
}

function openGlobalSearch() {
  setSheetOpen('globalSearch', true);
  document.querySelector('[data-search-nav]')?.classList.add('active');
  const input = document.getElementById('globalSearchInput');
  if (!input.value.trim()) renderRecentSearches();
  else runGlobalSearch(input.value);
  setTimeout(() => input.focus(), 0);
}

function closeGlobalSearch() {
  clearTimeout(searchTimer);
  searchRequestId++;
  setSheetOpen('globalSearch', false);
  document.querySelector('[data-search-nav]')?.classList.remove('active');
  sheetReturnFocus?.focus?.();
}

function openQuickAdd(trigger) {
  setSheetOpen('quickAddSheet', true);
  sheetReturnFocus=trigger||document.activeElement;
  sheetReturnFocus?.setAttribute('aria-expanded','true');
  document.querySelector('.layout').inert=true;
  document.querySelector('#quickAddSheet section').scrollTop=0;
}
function closeQuickAdd() { setSheetOpen('quickAddSheet', false); }
function refreshProfileName(name){
  if(_currentMember)_currentMember.name=name;
  document.getElementById('sideName').textContent=name;
}
function canShowAdminMenu() {
  return currentUserIsAdmin && currentRoute === 'more?section=admin';
}
function runQuickRoute(route) {
  if(route==='schedule-calendar?action=new'&&!currentUserIsAdmin)return;
  if(edited&&!confirm('입력한 내용이 사라질 수 있습니다. 화면을 이동할까요?'))return;
  closeQuickAdd();
  loadPage(route,route===currentRoute?{force:true,historyMode:'replace'}:{});
}

function recentSearches() {
  try { return JSON.parse(localStorage.getItem('sss_recent_searches') || '[]'); }
  catch (error) { return []; }
}

function rememberSearch(item) {
  const next = [item, ...recentSearches().filter(saved => saved.route !== item.route)].slice(0, 5);
  localStorage.setItem('sss_recent_searches', JSON.stringify(next));
}

function bindSearchResultButtons() {
  decorateResults();
  document.querySelectorAll('#globalSearchResults [data-route]').forEach(button => {
    button.addEventListener('click', () => {
      const item = { route: button.dataset.route, label: button.dataset.label || button.textContent.trim() };
      rememberSearch(item);
      closeGlobalSearch();
      loadPage(item.route);
    });
  });
}

function renderRecentSearches() {
  const results = document.getElementById('globalSearchResults');
  const saved = recentSearches();
  if (!saved.length) {
    results.innerHTML = '<div class="search-empty"><strong>종목을 빠르게 찾아보세요.</strong><span>발표종목과 탑픽을 한 번에 검색할 수 있습니다.</span></div>';
    savedRows();bindSearchResultButtons();return;
  }
  results.innerHTML = '<div class="search-section-title">최근 본 종목</div>' + saved.map(item =>
    `<button type="button" class="search-result-row" data-route="${escapeHtml(item.route)}" data-label="${escapeHtml(item.label)}"><span class="search-result-icon" aria-hidden="true">↻</span><span><strong>${escapeHtml(item.label)}</strong><small>최근 검색</small></span><span aria-hidden="true">›</span></button>`
  ).join('');
  savedRows();bindSearchResultButtons();
}

function investmentStateLabel(pick) {
  if (pick.status === 'sold') return '완료';
  if (Number(pick.buy_quantity) > 0 || Number(pick.buy_price) > 0) return '보유 중';
  return '탑픽';
}

async function runGlobalSearch(rawQuery) {
  const requestId = ++searchRequestId;
  const results = document.getElementById('globalSearchResults');
  const query = rawQuery.trim();
  if (query.length < 2) { renderRecentSearches(); return; }
  const term = query.replace(/[%_,().]/g, ' ').trim();
  if (term.length < 2) { renderRecentSearches(); return; }
  document.getElementById('searchChips').textContent='';
  results.innerHTML = '<div class="sss-inline-wait" role="status" aria-label="검색 중"></div>';

  try {
    const [stocks, presResult, pickResult] = await Promise.all([
      searchStockPrices(term, 8, {strict:true}),
      sb.from('presentations')
        .select('id,schedule_id,topic,stock_code,status,presented_at,category,members(name)')
        .or(`topic.ilike.%${term}%,stock_code.ilike.%${term}%`)
        .not('presented_at', 'is', null)
        .order('presented_at', { ascending: false, nullsFirst: false }).limit(8),
      sb.from('investment_ideas')
        .select('pick_id,stock_name,stock_code,status,member_name,month,buy_price,buy_quantity,realized_return')
        .or(`stock_name.ilike.%${term}%,stock_code.ilike.%${term}%`)
        .order('month', { ascending: false }).limit(8)
    ]);
    const presentations = presResult.data || [];
    const picks = pickResult.data || [];
    if (requestId !== searchRequestId) return;
    if (presResult.error || pickResult.error) throw presResult.error || pickResult.error;
    if (!presentations.length && !picks.length && !stocks.length) {
      results.innerHTML = '<div class="search-empty"><strong>검색 결과가 없습니다.</strong><span>종목명이나 코드를 다시 확인해 보세요.</span></div>';
      return;
    }

    let html = '';
    if (presentations.length) {
      html += '<div class="search-section-title">발표종목</div>' + presentations.map(item => {
        const name = formatPresentationTopicLabel(item);
        const meta = [item.members?.name, item.presented_at].filter(Boolean).join(' · ');
        const route = item.status === 'planned'
          ? 'presentations?view=prepare' + (item.schedule_id ? '&schedule=' + encodeURIComponent(item.schedule_id) : '')
          : 'presentations?view=history&id=' + encodeURIComponent(item.id);
        return `<button type="button" class="search-result-row" data-route="${route}" data-label="${escapeHtml(name)}"><span class="search-result-icon search-result-pres" aria-hidden="true">▤</span><span><strong>${escapeHtml(name)}</strong><small>${escapeHtml(meta || '발표종목')}</small></span><span class="search-result-state">${item.status === 'planned' ? '예정' : '발표 완료'}</span></button>`;
      }).join('');
    }
    if (picks.length) {
      html += '<div class="search-section-title">투자</div>' + picks.map(item =>
        `<button type="button" class="search-result-row" data-route="top-picks?id=${encodeURIComponent(item.pick_id)}" data-label="${escapeHtml(item.stock_name)}"><span class="search-result-icon search-result-pick" aria-hidden="true">◇</span><span><strong>${escapeHtml(item.stock_name)}</strong><small>${escapeHtml([item.member_name, item.stock_code].filter(Boolean).join(' · '))}</small></span><span class="search-result-state">탑픽</span></button>`
      ).join('');
    }
    if (stocks.length) {
      html += '<div class="search-section-title">전체 종목</div>' + stocks.slice(0, 5).map(item =>
        `<button type="button" class="search-result-row" data-route="top-picks?search=${encodeURIComponent(item.stock_name)}" data-label="${escapeHtml(item.stock_name)}"><span class="search-result-icon" aria-hidden="true">⌕</span><span><strong>${escapeHtml(item.stock_name)}</strong><small>${escapeHtml(item.stock_code + ' · ' + (item.market || ''))}</small></span><span class="search-result-price">${item.price ? Number(item.price).toLocaleString('ko-KR') + '원' : '—'}</span></button>`
      ).join('');
    }
    results.innerHTML = html;
    bindSearchResultButtons();
  } catch (error) {
    if (requestId !== searchRequestId) return;
    SssView.failure(results,'검색하지 못했습니다.',()=>runGlobalSearch(rawQuery));
  }
}

document.getElementById('globalSearchInput').addEventListener('input', event => {
  searchRequestId++;
  clearTimeout(searchTimer);
  const query=event.target.value;
  if(query.trim().length<2){renderRecentSearches();return}
  SssView.pending(document.getElementById('globalSearchResults'),'검색 중…');
  searchTimer = setTimeout(() => runGlobalSearch(query), 280);
});

document.addEventListener('keydown', event => {
  if (event.key === 'Escape') closeAllSheets();
  if(event.key!=='Tab')return;
  const sheet=document.getElementById('quickAddSheet');
  if(sheet.hidden)return;
  const buttons=sheet.querySelectorAll('section button:not([hidden]):not(:disabled)');
  const first=buttons[0],last=buttons[buttons.length-1];
  if(document.activeElement===(event.shiftKey?first:last)){
    event.preventDefault();
    (event.shiftKey?last:first).focus();
  }
});
