import importlib.util
from datetime import date, datetime
from pathlib import Path
from unittest import TestCase, main
from unittest.mock import Mock, patch
import sys
import types
import os
import json

spec = importlib.util.spec_from_file_location("update_stock_quotes", Path(__file__).parents[1]/"scripts/update_stock_quotes.py")
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)

def at(value):
    return datetime.fromisoformat(value + "+09:00")

def row(code="005930", **kwargs):
    return {"ISU_SRT_CD": code, "ISU_ABBRV": "모의종목", "TDD_CLSPRC":"100,000",
            "TDD_OPNPRC":"100,000","ACC_TRDVOL":"123","FLUC_RT":"0.00","MKTCAP":"1000000000", **kwargs}

class StockQuotes(TestCase):
    def fixture(self, now="2027-01-04T10:05:00", source="2027-01-04",
                calendar="2027-01-04", raw=None, mode="picks"):
        day = date.fromisoformat(source)
        clock = Mock(return_value=at(now))
        calendar_day = Mock(return_value=date.fromisoformat(calendar))
        latest_day = Mock(return_value=day)
        listing = Mock(side_effect=lambda m,d: [row("005930")] if m=="KOSPI" else [row("123456")])
        if raw is not None:
            listing.side_effect = None
            listing.return_value=raw
        held_codes=Mock(return_value=["005930"])
        save=Mock()
        args=locals().copy()
        return {k:args[k] for k in ("mode","clock","calendar_day","latest_day","listing","held_codes","save")}

    def test_actual_dec31_holiday_no_api_or_write(self):
        for mode in ("picks","all"):
            f=self.fixture(now="2026-12-31T16:42:00", source="2026-12-30", mode=mode)
            self.assertEqual(mod.run_update(**f)[0],0)
            for name in ("calendar_day","latest_day","listing","held_codes","save"):
                f[name].assert_not_called()

    def test_jan4_0930_no_fetch_or_write_even_if_source_claims_today(self):
        f=self.fixture(now="2027-01-04T09:30:00")
        self.assertEqual(mod.run_update(**f)[0],0)
        f["listing"].assert_not_called()
        f["save"].assert_not_called()

    def test_jan4_after_open_source_still_previous_day_no_write(self):
        f=self.fixture(source="2026-12-30")
        self.assertEqual(mod.run_update(**f)[0],0)
        f["listing"].assert_not_called()
        f["save"].assert_not_called()

    def test_jan4_after_open_verified_today_only_held_codes_written(self):
        f=self.fixture()
        self.assertEqual(mod.run_update(**f)[0],1)
        f["listing"].assert_any_call("KOSPI", date(2027,1,4))
        saved=f["save"].call_args.args[0][0]
        self.assertEqual(saved["quote_date"],"2027-01-04")
        self.assertEqual(saved["fetched_at"],"2027-01-04T01:05:00+00:00")
        self.assertEqual(saved["price"],100000)
        self.assertEqual(saved["change_rate"],0.0)
        self.assertEqual(saved["market_cap"],10)
        self.assertEqual(saved["updated_at"],saved["fetched_at"])

    def test_all_mode_both_markets(self):
        f=self.fixture(mode="all")
        self.assertEqual(mod.run_update(**f)[0],2)
        f["held_codes"].assert_not_called()
        self.assertEqual({r["market"] for r in f["save"].call_args.args[0]}, {"KOSPI","KOSDAQ"})

    def test_exchange_substitute_holiday(self):
        f=self.fixture(now="2027-02-08T16:10:00",calendar="2027-02-05",source="2027-02-05")
        self.assertEqual(mod.run_update(**f)[0],0)
        f["latest_day"].assert_not_called()
        f["save"].assert_not_called()

    def test_missing_malformed_change_is_null_not_zero(self):
        for change in (None,"","-","NaN","Infinity","invalid"):
            rows=mod.build_rows([row(FLUC_RT=change)],"KOSPI",date(2027,1,4),at("2027-01-04T10:05:00"),None)
            self.assertIsNone(rows[0]["change_rate"])
        rows=mod.build_rows([row(FLUC_RT="-1.25")],"KOSPI",date(2027,1,4),at("2027-01-04T10:05:00"),None)
        self.assertEqual(rows[0]["change_rate"],-1.25)

    def test_suspended_or_invalid_price_never_overwrites(self):
        for fields in ({"ACC_TRDVOL":"0"},{"TDD_OPNPRC":"0"},{"TDD_CLSPRC":"0"},{"TDD_CLSPRC":"NaN"}):
            self.assertEqual(mod.build_rows([row(**fields)],"KOSPI",date(2027,1,4),at("2027-01-04T10:05:00"),None),[])

    def test_wrong_explicit_row_date_fails_closed(self):
        f=self.fixture()
        f["listing"].side_effect=None
        f["listing"].return_value=[row(TRD_DD="20261230")]
        with self.assertRaises(ValueError):mod.run_update(**f)
        f["save"].assert_not_called()

    def test_blank_date_and_provider_failure_no_write(self):
        f=self.fixture()
        f["latest_day"].return_value=None
        with self.assertRaises(ValueError):mod.run_update(**f)
        f["save"].assert_not_called()
        f=self.fixture()
        f["listing"].side_effect=[[row()],RuntimeError("KRX unavailable")]
        with self.assertRaises(RuntimeError):mod.run_update(**f)
        f["save"].assert_not_called()

    def test_empty_second_market_no_partial_write(self):
        f=self.fixture()
        f["listing"].side_effect=[[row()],[]]
        self.assertEqual(mod.run_update(**f)[0],0)
        f["save"].assert_not_called()

    def test_source_date_passed_to_exchange_endpoint(self):
        f=Mock(return_value={"OutBlock_1":[row()]})
        mod.krx_listing(f,"KOSPI",date(2027,1,4))
        self.assertEqual(f.call_args.args[0]["trdDd"],"20270104")
        self.assertEqual(f.call_args.args[0]["mktId"],"STK")

    def test_entry_point_uses_real_adapter_with_mocked_http(self):
        # Exercise main's production path; every provider and HTTP call is fake.
        provider=types.ModuleType("FinanceDataReader.krx._http")
        provider.krx_last_trading_date=Mock(return_value=at("2027-01-04T00:00:00"))
        provider.krx_json=Mock(side_effect=lambda data: {"OutBlock_1":[row("005930" if data["mktId"]=="STK" else "123456")]})
        response=Mock()
        response.__enter__=Mock(return_value=response)
        response.__exit__=Mock(return_value=False)
        response.read.return_value=b'[]'
        # Keep isinstance(as_date) valid by replacing only datetime.now through a subclass.
        class FrozenDateTime(datetime):
            @classmethod
            def now(cls,tz=None):return at("2027-01-04T10:06:00").astimezone(tz)
        provider.krx_last_trading_date.return_value=date(2027,1,4)
        with patch.dict(sys.modules,{"FinanceDataReader.krx._http":provider}), \
             patch.dict(os.environ,{"SUPABASE_URL":"https://mock.invalid","SUPABASE_SERVICE_KEY":"mock"}), \
             patch.object(mod,"datetime",FrozenDateTime),patch.object(mod,"urlopen",return_value=response) as http:
            mod.main("all")
        self.assertEqual(http.call_count,1)
        req=http.call_args.args[0]
        self.assertEqual(req.get_method(),"POST")
        self.assertEqual(len(json.loads(req.data)),2)
        self.assertTrue(all(r["quote_date"]=="2027-01-04" for r in json.loads(req.data)))

if __name__=="__main__":main()
