const { krxCalendarKey, validateKrxDays, installKrxCalendar, krxYearDays } = require('../js/utils/presentation.js');

// The provider receives a public year only. Never attach Supabase credentials here.
async function fetchPublicDays(year) {
  const url = 'https://raw.githubusercontent.com/hyunbinseo/holidays-kr/main/public/' + year + '.json';
  const response = await fetch(url, { signal: AbortSignal.timeout(12000) });
  if (response.status === 404) return null; // Next year's calendar may not be published yet.
  if (!response.ok) throw Error('Calendar HTTP ' + response.status);
  const data = await response.json();
  return Object.keys(data).sort();
}

function validatedYears(value) {
  if (value == null) return {};
  if (typeof value !== 'object' || Array.isArray(value)) throw Error('Invalid stored calendar');
  for (const [year, dates] of Object.entries(value)) {
    if (!validateKrxDays(Number(year), dates)) throw Error('Invalid stored calendar year ' + year);
  }
  return value;
}

async function refreshCalendar({ now = new Date(), read, save, get = fetchPublicDays }) {
  const current = new Date(now.getTime() + 9 * 3600000).getUTCFullYear();
  const stored = validatedYears(await read());
  const years = { ...stored };
  const pending = [], cached = [], unavailable = [];
  // Recheck current and upcoming holidays on each run, keeping completed years.
  for (let year = 2027; year <= current + 1; year++) {
    if (year < current && years[year]) continue;
    try {
      const dates = await get(year);
      if (!dates && year > current && !years[year]) { pending.push(year); continue; }
      if (!validateKrxDays(year, dates)) throw Error('Incomplete calendar');
      years[year] = dates.slice().sort();
    } catch (error) {
      console.warn('KRX calendar', year, error.message);
      if (years[year]) cached.push(year);
      else unavailable.push(year);
    }
  }
  const changed = Object.keys(years).filter(key => JSON.stringify(years[key]) !== JSON.stringify(stored[key]));
  if (changed.length && save) {
    await save(years);
    const saved = validatedYears(await read());
    if (changed.some(key => JSON.stringify(years[key]) !== JSON.stringify(saved[key]))) {
      throw Error('Calendar read-back mismatch');
    }
  }
  installKrxCalendar(years);
  const summary = Object.entries(years).map(([key, dates]) => {
    const closed = [...krxYearDays(Number(key), dates)].filter(d => ![0,6].includes(new Date(d).getUTCDay())).sort();
    return { year:key, weekdays:closed.length, last:closed.at(-1) };
  });
  return { summary, changed, pending, cached, unavailable };
}

function syncKrxCalendar(base, headers, request, apply) {
  const endpoint = base + '/rest/v1/app_config';
  return refreshCalendar({
    read:async () => {
      const data = JSON.parse(await request(endpoint + '?select=value&key=eq.' + krxCalendarKey, { headers }));
      if (!Array.isArray(data)) throw Error('Invalid calendar response');
      return data[0]?.value;
    },
    save:apply ? value => request(endpoint + '?on_conflict=key', {
      method:'POST', headers:{ ...headers, Prefer:'resolution=merge-duplicates,return=minimal' },
      body:JSON.stringify({key:krxCalendarKey,value})
    }) : null
  });
}

module.exports = { refreshCalendar, syncKrxCalendar };
