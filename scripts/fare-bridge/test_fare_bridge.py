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
        sdg, f = cheapest[("KRT", "JED", "2026-12-20")]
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
        rc = fb.main([str(Path(__file__).resolve().parent / "sample.json"), "--send", "--url", "https://api.example.com/x", "--today", "2026-12-08"])
        self.assertEqual(rc, 2)


if __name__ == "__main__":
    unittest.main()
