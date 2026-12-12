import datetime as dt
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import fare_bridge as fb  # noqa: E402

TODAY = dt.date(2026, 12, 8)
OBS = "2026-12-08T10:00:00+00:00"


def route(o, d, date, prices):
    return {"origin": o, "destination": d, "date": date, "prices": prices}


class FareBridgeTest(unittest.TestCase):
    def test_app_slots_expand_per_currency_account(self):
        data = {"routes": [route("كسلا (KSL)", "الخرطوم (KRT)", "2026-12-20", [8320, None, 600, 590, None, None, 1520000, None])]}
        fares = fb.from_app(data, source="TARCO", airline="3T", observed_at=OBS)
        by = {f["account"]: f for f in fares}
        self.assertEqual(set(by), {"TARCO-EGP", "TARCO-SAR", "TARCO-SDG"})
        self.assertEqual(by["TARCO-SAR"]["netAmount"], 590)
        self.assertEqual(by["TARCO-SAR"]["totalAmount"], 600)
        self.assertEqual(by["TARCO-EGP"]["origin"], "KSL")

    def test_cheapest_uses_net_and_agency_rates(self):
        data = {"routes": [route("KRT", "JED", "2026-12-20", [10000, None, 700, 650, 70, None, 2200000, None])]}
        fares = fb.from_app(data, source="TARCO", airline="3T", observed_at=OBS)
        _, _, cheapest = fb.analyse(fares, fb.DEFAULT_RATES, today=TODAY)
        sdg, f = cheapest[("KRT", "JED", "2026-12-20", "3T", "-", "-", "ADULT")]
        # EGP 10000*219=2.19M, SAR net 650*3150=2.0475M, OMR 70*31500=2.205M, SDG 2.2M
        self.assertEqual(f["account"], "TARCO-SAR")
        self.assertEqual(round(sdg), 2047500)

    def test_past_dates_bad_prices_and_outliers_flagged(self):
        data = {"routes": [
            route("KRT", "DOG", "2026-12-25", [18000, None, 600, None, 55, None, 1900000, None]),  # EGP ~3.9M outlier
            route("KRT", "PZU", "2026-11-01", [8000, None, None, None, None, None, None, None]),
        ]}
        fares = fb.from_app(data, source="TARCO", airline="3T", observed_at=OBS)
        usable, issues, _ = fb.analyse(fares, fb.DEFAULT_RATES, today=TODAY)
        kinds = {(i[0], i[2]) for i in issues}
        self.assertIn(("OUTLIER", "TARCO-EGP"), kinds)
        self.assertIn(("PAST_DATE", "TARCO-EGP"), kinds)
        self.assertEqual(len(usable), 4)

    def test_send_refuses_non_staging_host_without_token_leak(self):
        rc = fb.main([str(Path(__file__).resolve().parent / "sample.json"), "--observed-at", dt.datetime.now(dt.timezone.utc).isoformat(), "--send", "--url", "https://api.example.com/x", "--today", "2026-12-08"])
        self.assertEqual(rc, 2)


    def test_csv_badr_six_currencies_and_dedupe(self):
        import tempfile, os
        rows = ["source,account,origin,destination,departDate,flightNumber,cabin,passengerType,totalAmount,netAmount,currency,seatsAvailable,observedAt",
                "BADR,BADR-AED,KRT,DXB,2026-12-20,J4 501,Y,ADULT,900,880,AED,4,2026-12-08T08:00:00+00:00",
                "BADR,BADR-AED,KRT,DXB,2026-12-20,J4 501,Y,ADULT,950,930,AED,2,2026-12-08T09:00:00+00:00",
                "BADR,BADR-USD,KRT,DXB,2026-12-20,J4 501,Y,ADULT,260,,USD,0,2026-12-08T09:00:00+00:00"]
        with tempfile.NamedTemporaryFile("w", suffix=".csv", delete=False, encoding="utf-8") as fh:
            fh.write("\n".join(rows))
        try:
            fares = fb.dedupe(fb.from_csv(fh.name, default_source="BADR"))
        finally:
            os.unlink(fh.name)
        self.assertEqual(fb.validate(fares), [])
        self.assertEqual(len(fares), 2)
        aed = next(f for f in fares if f["currency"] == "AED")
        self.assertEqual((aed["airlineCode"], aed["totalAmount"], aed["seatsAvailable"]), ("J4", 950, 2))
        usd = next(f for f in fares if f["currency"] == "USD")
        self.assertFalse(usd["available"], "0 seats = not available")

    def test_unknown_currency_rejected(self):
        self.assertTrue(fb.validate([{"source": "TARCO", "currency": "QAR"}]))

    def test_app_snapshot_needs_explicit_recent_time(self):
        path = str(Path(__file__).resolve().parent / "sample.json")
        self.assertEqual(fb.main([path, "--today", "2026-12-08"]), 2, "no --observed-at: refused")
        self.assertEqual(fb.main([path, "--observed-at", "2026-10-16T14:38:00+00:00", "--send", "--today", "2026-12-08"]), 2)


if __name__ == "__main__":
    unittest.main()
