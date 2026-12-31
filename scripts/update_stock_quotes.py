"""KRX dated cash-equity snapshots. Never write a previous session as today's.
The exchange supplies a session DATE, not a per-security timestamp.
All external dependencies are injected in run_update for offline tests.
"""
from datetime import date, datetime, time, timedelta, timezone
from decimal import Decimal, InvalidOperation
import json
import os
import re
from urllib.request import Request, urlopen
from zoneinfo import ZoneInfo

KST = ZoneInfo("Asia/Seoul")
MARKETS = {"KOSPI": "STK", "KOSDAQ": "KSQ"}
FIXED_CLOSURES = {"01-01", "03-01", "05-01", "05-05", "06-06", "08-15",
                  "10-03", "10-09", "12-25"}
# KRX notice 2026-12-17: regular equity market opens 10:00 KST on 2027-01-04.
OPEN_OVERRIDES = {date(2027, 1, 4): time(10)}
# Source exchange calendar also checks substitute/special holidays.
def locally_closed(day):
    if day.weekday() >= 5 or day.strftime("%m-%d") in FIXED_CLOSURES:
        return True
    last = date(day.year, 12, 31)
    while last.weekday() >= 5:
        last -= timedelta(days=1)
    return day == last

def as_date(value):
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value
    if isinstance(value, str):
        return datetime.strptime(value, "%Y%m%d").date() if re.fullmatch(r"\d{8}", value) else date.fromisoformat(value)
    raise ValueError("Missing KRX source date")

def finite_decimal(value):
    if value is None or isinstance(value, bool):
        return None
    try:
        val = Decimal(str(value).strip().replace(",", ""))
        return val if val.is_finite() else None
    except (InvalidOperation, ValueError):
        return None

def positive_int(value):
    val = finite_decimal(value)
    return int(val) if val is not None and val > 0 and val == val.to_integral_value() else None

def build_rows(raw, market, session, retrieved_at, wanted):
    stamp = retrieved_at.astimezone(timezone.utc).isoformat()
    rows = []
    for item in raw:
        if not isinstance(item, dict):
            raise ValueError("Invalid KRX row")
        code = str(item.get("ISU_SRT_CD", "")).strip()
        name = item.get("ISU_ABBRV")
        if not re.fullmatch(r"\d{6}", code) or not isinstance(name, str) or not name.strip():
            continue
        if wanted is not None and code not in wanted:
            continue
        # Some provider variants include an explicit date; reject mismatches.
        if item.get("TRD_DD") is not None and as_date(item["TRD_DD"]) != session:
            raise ValueError("KRX row date differs from requested session")
        price = positive_int(item.get("TDD_CLSPRC"))
        # No regular-session trade observed: do not refresh a stale/suspended ticker.
        if not price or not positive_int(item.get("ACC_TRDVOL")) or not positive_int(item.get("TDD_OPNPRC")):
            continue
        cap = positive_int(item.get("MKTCAP"))
        ratio = finite_decimal(item.get("FLUC_RT"))
        rows.append(dict(stock_code=code, stock_name=name.strip(), market=market,
                         price=price, change_rate=float(round(ratio, 2)) if ratio is not None else None,
                         market_cap=cap // 100_000_000 if cap else None,
                         quote_date=session.isoformat(), fetched_at=stamp,
                         updated_at=stamp))
    return rows

def run_update(*, mode, clock, calendar_day, latest_day, listing, held_codes, save):
    if mode not in {"all", "picks"}:
        raise ValueError("Unknown update mode")
    started = clock()
    if started.tzinfo is None:
        raise ValueError("Clock must have a timezone")
    local = started.astimezone(KST)
    today = local.date()
    if locally_closed(today) or local.time() < OPEN_OVERRIDES.get(today, time(9)):
        return 0, "휴장/개장 전: 기존 시세 유지"
    # B161 verifies the target is a trading day; B128 verifies today's data exists.
    if as_date(calendar_day(today)) != today:
        return 0, "거래소 휴장: 기존 시세 유지"
    if as_date(latest_day()) != today:
        return 0, "당일 시세 미공개: 기존 시세 유지"
    wanted = set(held_codes()) if mode == "picks" else None
    if wanted == set():
        return 0, "보유 탑픽 없음"
    rows = []
    # Fetch explicitly dated snapshots, NOT StockListing's undated latest snapshot.
    # Collect both markets before any write; provider failures leave the DB untouched.
    for market in MARKETS:
        observed = clock()
        raw = listing(market, today)
        if not isinstance(raw, list) or not raw:
            return 0, "당일 시장 자료 없음: 기존 시세 유지"
        if clock().astimezone(KST).date() != today:
            return 0, "조회 중 거래일 변경: 기존 시세 유지"
        rows.extend(build_rows(raw, market, today, observed, wanted))
    if len({row["stock_code"] for row in rows}) != len(rows):
        raise ValueError("Duplicate security codes in KRX snapshots")
    if not rows:
        return 0, "검증된 시세 없음: 기존 시세 유지"
    for i in range(0, len(rows), 100):
        save(rows[i:i+100])
    return len(rows), "검증된 거래일 시세 업서트 제출"

def krx_listing(krx_json, market, session):
    result = krx_json({"bld": "dbms/MDC/STAT/standard/MDCSTAT01501",
                       "mktId": MARKETS[market], "trdDd": session.strftime("%Y%m%d"),
                       "share": "1", "money": "1", "csvxls_isNo": "false"})
    return result["OutBlock_1"]

def main(mode):
    from FinanceDataReader.krx._http import krx_json, krx_last_trading_date
    base = os.environ["SUPABASE_URL"].rstrip("/")
    key = os.environ["SUPABASE_SERVICE_KEY"]
    headers = {"apikey": key, "Authorization": "Bearer " + key}
    def held_codes():
        # Top Picks are a small subset. Use range pagination rather than default API cap.
        codes = set()
        offset = 0
        while True:
            request = Request(base + "/rest/v1/picks_with_trades?select=stock_code&status=eq.hold&stock_code=not.is.null&order=stock_code",
                              headers={**headers, "Range": f"{offset}-{offset+999}"})
            with urlopen(request, timeout=30) as response:
                page = json.load(response)
            codes.update(row["stock_code"] for row in page)
            if len(page) < 1000:
                return codes
            offset += len(page)
    def save(rows):
        request = Request(base + "/rest/v1/stock_prices?on_conflict=stock_code",
                          data=json.dumps(rows, allow_nan=False).encode(),
                          headers={**headers, "Content-Type": "application/json",
                                   "Prefer": "resolution=merge-duplicates,return=minimal"},
                          method="POST")
        with urlopen(request, timeout=30) as response:
            response.read()
    count, reason = run_update(mode=mode, clock=lambda: datetime.now(timezone.utc),
                              calendar_day=krx_last_trading_date, latest_day=krx_last_trading_date,
                              listing=lambda market, day: krx_listing(krx_json, market, day),
                              held_codes=held_codes, save=save)
    print(f"{reason}: {count}건")

if __name__ == "__main__":
    import argparse
    parser = argparse.ArgumentParser()
    parser.add_argument("--mode", required=True, choices=["all", "picks"])
    main(parser.parse_args().mode)
