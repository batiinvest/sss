const STOCK_PRICE_SELECT = 'stock_code,stock_name,market,price,change_rate,market_cap,updated_at,quote_date,fetched_at';

// A date-only quote has no trade minute. The KST midnight anchor is for
// day comparisons (corporate actions/calendar), never an actual trade time.
function normalizePriceRow(row) {
  if (!row || !Number.isFinite(Number(row.price)) || Number(row.price) <= 0) return null;
  const date = typeof row.quote_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(row.quote_date)
    && Number.isFinite(Date.parse(row.quote_date + 'T00:00:00Z'))
    && new Date(row.quote_date + 'T00:00:00Z').toISOString().slice(0,10) === row.quote_date
    ? row.quote_date : null;
  const anchor = date ? date + 'T00:00:00+09:00' : null;
  const change = row.change_rate == null || String(row.change_rate).trim() === '' ? null : Number(row.change_rate);
  return {
    ...row,
    price: Number(row.price),
    change: date && Number.isFinite(change) ? change : null,
    change_rate: date && Number.isFinite(change) ? change : null,
    marketCap: row.market_cap || null,
    quoteDate: date,
    quote_date: date,
    fetchedAt: row.fetched_at || row.updated_at || null,
    updated_at: anchor,
    updatedAt: anchor,
  };
}

function quoteDateSummary(rows) {
  const values = (rows || []).filter(Boolean);
  const dates = [...new Set(values.map(row => row.quoteDate).filter(Boolean))].sort();
  if (!dates.length) return '시세 기준일 미확인';
  const span = dates.length === 1 ? dates[0] : dates[0] + ' ~ ' + dates.at(-1);
  return '시세 기준일: ' + span + ' (정확한 시각 미확인)' +
    (values.some(row => !row.quoteDate) ? ' · 일부 기준일 미확인' : '');
}

function buildPriceMap(rows) {
  const map = {};
  for (const row of (rows || [])) {
    const normalized = normalizePriceRow(row);
    if (normalized?.stock_code) map[normalized.stock_code] = normalized;
  }
  return map;
}

async function fetchPriceMapByCodes(codes,{strict=false}={}) {
  const uniqueCodes = [...new Set((codes || []).filter(Boolean))];
  if (!uniqueCodes.length) return {};

  const { data, error } = await sb.from('stock_prices')
    .select(STOCK_PRICE_SELECT)
    .in('stock_code', uniqueCodes);
  if (error) {
    if(strict)throw error;
    console.error('fetchPriceMapByCodes:', error);
    return {};
  }
  return buildPriceMap(data || []);
}

async function fetchPriceRowsByNames(stockNames, limitMultiplier = 3) {
  const names = [...new Set((stockNames || []).map(n => String(n || '').trim()).filter(n => n.length >= 2))];
  if (!names.length) return [];

  const { data, error } = await sb.from('stock_prices')
    .select(STOCK_PRICE_SELECT)
    .or(names.map(n => `stock_name.eq.${n}`).join(','))
    .gt('price', 0)
    .order('market_cap', { ascending: false, nullsFirst: false })
    .limit(names.length * limitMultiplier);
  if (error) {
    console.error('fetchPriceRowsByNames:', error);
    return [];
  }
  return data || [];
}

function mergePriceMaps(...maps) {
  return Object.assign({}, ...maps.filter(Boolean));
}
