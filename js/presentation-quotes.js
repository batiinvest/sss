async function loadPresentationPriceContext() {
  try {
    // 1. stock_code 있는 항목 - 코드로 직접 조회
    const codes = [...new Set(allData.filter(p => !isFreePresentation(p) && p.stock_code).map(p => p.stock_code))];

    // 2. stock_code 없는 항목 - 종목명 수집
    const noCodeItems  = allData.filter(p => !isFreePresentation(p) && !p.stock_code);
    const stockNames   = [...new Set(
      noCodeItems
        .map(p => parseStockName(p))
        .filter(n => n && n.length >= 2)
    )];

    // 코드 조회 + 종목명 OR 조회를 동시에 실행
    const [codePriceMap, nameRows] = await Promise.all([
      fetchPriceMapByCodes(codes),
      fetchPriceRowsByNames(stockNames)
    ]);

    const allPrices = [...Object.values(codePriceMap), ...nameRows.map(normalizePriceRow).filter(Boolean)];

    // priceMap 구성
    priceMap = mergePriceMaps(priceMap, codePriceMap, buildPriceMap(nameRows));

    // stock_code 없는 이전 데이터는 화면 안에서만 정확히 매칭한다.
    // 조회만으로 DB를 수정하지 않는다.
    for (const item of noCodeItems) {
      const sName = parseStockName(item);
      if (!sName || sName.length < 2) continue;

      // 완전 일치만 사용 (포함 검색은 "드림씨아이에스" 같은 오매칭 발생)
      const exact=Object.values(priceMap).filter(sp=>sp.stock_name===sName);
      const matched=exact.length===1?exact[0]:null;

      if (matched) {
        item.stock_code = matched.stock_code;
        priceMap[matched.stock_code] = matched;
      }
    }

    // 마지막 업데이트 시각
    const latest = allPrices
      .filter(p => p.updated_at)
      .sort((a,b) => new Date(b.updated_at) - new Date(a.updated_at))[0];
    if (latest) {
      const d = new Date(latest.updated_at);
      document.getElementById('priceUpdatedAt').textContent =
        `현재가 기준: ${d.toLocaleDateString('ko-KR')} ${d.toLocaleTimeString('ko-KR',{hour:'2-digit',minute:'2-digit'})}`;
    }
  } catch(e) {
    console.warn('현재가 조회 오류:', e.message);
  }
}

function applyFilter() {
  document.getElementById('mobileFilterMember').value = document.getElementById('filterMember').value;
  document.getElementById('mobileFilterCategory').value = document.getElementById('filterCategory').value;
  document.getElementById('mobileFilterFormat').value = document.getElementById('filterFormat').value;
  document.getElementById('mobileFilterCycle').value = document.getElementById('filterCycle').value;
  renderAll(getFilteredData());
}

function getCurPrice(p) {
  if (isFreePresentation(p)) return null;
  if(p.stock_code)return priceMap[p.stock_code]||null;
  const name=parseStockName(p);
  if(!name)return null;
  const exact=Object.values(priceMap).filter(sp=>sp.stock_name===name);
  return exact.length===1?exact[0]:null;
}

function getReturn(p) {
  const cur = getCurPrice(p);
  return calcReturnRate(getPresentationReturnBase(p), cur?.price);
}

function getCapReturn(p) {
  const cur = getCurPrice(p);
  if (!cur?.market_cap) return null;
  const basePrice = getPresentationReturnBase(p);
  if (basePrice && cur.price) {
    return calcMarketCapReturn(calcMarketCapAt(basePrice, cur.price, cur.market_cap), cur.market_cap);
  }
  return calcMarketCapReturn(p.market_cap_at, cur.market_cap);
}

// 산업명 추출 (topic = "테마명 > 종목명" 또는 "종목명")
function parseIndustry(p) {
  return parsePresentationIndustry(p);
}

function parseStockName(p) {
  return parsePresentationStockName(p);
}
