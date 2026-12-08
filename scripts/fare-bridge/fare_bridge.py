#!/usr/bin/env python3
"""Nasaem fare bridge: Tarco/Badr price data -> Naseem bot fare ingest.

Reads the fares table used by the «نسائم-أسعار تاركو» app (its data.json /
"Nasaem-Fares-Backup.json" backup: routes[] with origin, destination, date and
an 8-slot prices[] = EGP, SAR, OMR, SDG accounts x (screen, net)), or a JSON
file in the ingest format, and:

  * flags anomalies (one account far above the others for the same route,
    past dates, zero/negative prices) using the agency FX rates;
  * shows the cheapest purchase account per route (cost in SDG);
  * builds the payload for POST /api/whatsapp-bot/fares/ingest.

Default is a dry run: nothing is sent. --send posts to --url with the token
from the FARE_INGEST_TOKEN environment variable (never a command-line flag, so
it does not land in shell history). Only hosts in ALLOWED_HOSTS are accepted
unless --allow-host is given, so a test run cannot reach production by mistake.
Nothing here books, issues or confirms a ticket.

Standard library only (Python 3.9+), runs on the office PC as-is.
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import re
import statistics
import sys
import urllib.error
import urllib.request
from urllib.parse import urlparse

# Agency rates (SDG per 1 unit), owner instruction 2026-12-08.
DEFAULT_RATES = {"SDG": 1.0, "SAR": 3150.0, "OMR": 31500.0, "AED": 3390.0, "USD": 12200.0, "EGP": 219.0}

# Slot layout of the app's prices[] (confirmed from Nasaem-Tarco 1.2: the
# bundled rates [172, 2400, 23800, 1] line up with EGP, SAR, OMR, SDG pairs).
APP_SLOTS = [("EGP", "screen"), ("EGP", "net"), ("SAR", "screen"), ("SAR", "net"),
             ("OMR", "screen"), ("OMR", "net"), ("SDG", "screen"), ("SDG", "net")]

ALLOWED_HOSTS = {"adaptable-quietude-staging.up.railway.app", "localhost", "127.0.0.1"}
BATCH = 500
IATA = re.compile(r"\(([A-Z]{3})\)\s*$")


def iata(value: str) -> str:
    value = (value or "").strip()
    m = IATA.search(value)
    code = m.group(1) if m else value.upper()
    if not re.fullmatch(r"[A-Z]{3}", code):
        raise ValueError(f"no IATA code in {value!r}")
    return code


def from_app(data: dict, *, source: str, airline: str, observed_at: str) -> list[dict]:
    """Expand the app table into one ingest fare per account (currency)."""
    fares = []
    for route in data.get("routes", []):
        prices = list(route.get("prices") or []) + [None] * len(APP_SLOTS)
        by_cur: dict[str, dict] = {}
        for (cur, kind), value in zip(APP_SLOTS, prices):
            if value is None:
                continue
            by_cur.setdefault(cur, {})[kind] = float(value)
        for cur, p in by_cur.items():
            total = p.get("screen") or p.get("net")
            fares.append({
                "source": source, "account": f"{source}-{cur}", "airlineCode": airline,
                "origin": iata(route["origin"]), "destination": iata(route["destination"]),
                "departDate": route["date"], "totalAmount": total, "netAmount": p.get("net"),
                "currency": cur, "available": True, "observedAt": observed_at,
            })
    return fares


def cost_sdg(fare: dict, rates: dict) -> float | None:
    rate = rates.get(fare["currency"])
    if not rate:
        return None
    amount = fare.get("netAmount") or fare["totalAmount"]  # net has priority, as in the app
    return amount * rate


def analyse(fares: list[dict], rates: dict, *, today: dt.date, spread: float = 1.6):
    """Return (usable fares, issues, cheapest-per-route)."""
    issues, usable, groups = [], [], {}
    for f in fares:
        key = (f["origin"], f["destination"], f["departDate"])
        if f["origin"] == f["destination"]:
            issues.append(("SAME_AIRPORT", key, f["account"], None)); continue
        if f["totalAmount"] is None or f["totalAmount"] <= 0:
            issues.append(("BAD_PRICE", key, f["account"], f["totalAmount"])); continue
        if dt.date.fromisoformat(f["departDate"]) < today:
            issues.append(("PAST_DATE", key, f["account"], None)); continue
        sdg = cost_sdg(f, rates)
        if sdg is None:
            issues.append(("NO_RATE", key, f["account"], f["currency"])); continue
        usable.append(f)
        groups.setdefault(key, []).append((sdg, f))
    cheapest = {}
    for key, items in groups.items():
        items.sort(key=lambda x: x[0])
        cheapest[key] = items[0]
        if len(items) >= 3:
            med = statistics.median(s for s, _ in items)
            for s, f in items:
                if s > med * spread or s < med / spread:
                    issues.append(("OUTLIER", key, f["account"], round(s / med, 2)))
    return usable, issues, cheapest


def send(fares: list[dict], url: str, token: str, *, timeout: int = 30) -> list[dict]:
    results = []
    for i in range(0, len(fares), BATCH):
        body = json.dumps({"fares": fares[i:i + BATCH]}).encode()
        req = urllib.request.Request(url, data=body, method="POST", headers={
            "Content-Type": "application/json", "Authorization": f"Bearer {token}"})
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                results.append(json.loads(resp.read().decode()))
        except urllib.error.HTTPError as e:  # report, do not print the token
            results.append({"success": False, "status": e.code, "body": e.read().decode()[:500]})
    return results


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("file", help="app data.json / backup JSON, or {fares:[...]} ingest JSON")
    ap.add_argument("--source", default="TARCO", choices=["TARCO", "BADR", "OTHER"])
    ap.add_argument("--airline", default="3T", help="airline IATA code (Tarco = 3T)")
    ap.add_argument("--observed-at", help="ISO time the prices were read (default: file modified time)")
    ap.add_argument("--rates", help='JSON of SDG rates, e.g. {"SAR":3150} (merged over defaults)')
    ap.add_argument("--include-outliers", action="store_true", help="also send fares flagged OUTLIER")
    ap.add_argument("--send", action="store_true", help="actually POST (default: dry run)")
    ap.add_argument("--url", default="https://adaptable-quietude-staging.up.railway.app/api/whatsapp-bot/fares/ingest")
    ap.add_argument("--allow-host", action="store_true", help="permit a host outside the staging allow-list")
    ap.add_argument("--today", help=argparse.SUPPRESS)
    a = ap.parse_args(argv)

    rates = dict(DEFAULT_RATES)
    if a.rates:
        rates.update({k.upper(): float(v) for k, v in json.loads(a.rates).items()})
    with open(a.file, encoding="utf-8-sig") as fh:
        data = json.load(fh)
    observed = a.observed_at or dt.datetime.fromtimestamp(os.path.getmtime(a.file), dt.timezone.utc).isoformat(timespec="seconds")
    fares = data["fares"] if "fares" in data else from_app(data, source=a.source, airline=a.airline, observed_at=observed)
    today = dt.date.fromisoformat(a.today) if a.today else dt.date.today()
    usable, issues, cheapest = analyse(fares, rates, today=today)

    outliers = {(k, acc) for kind, k, acc, _ in issues if kind == "OUTLIER"}
    to_send = [f for f in usable if a.include_outliers or ((f["origin"], f["destination"], f["departDate"]), f["account"]) not in outliers]

    print(f"rates (SDG): {rates}")
    print(f"fares read: {len(fares)} | usable: {len(usable)} | to send: {len(to_send)} | issues: {len(issues)}")
    for kind, key, acc, extra in sorted(issues, key=lambda x: (x[0], x[1])):
        print(f"  {kind:12} {key[0]}-{key[1]} {key[2]} {acc} {extra if extra is not None else ''}")
    print("cheapest purchase account per route (cost SDG, before margin):")
    for key, (sdg, f) in sorted(cheapest.items()):
        print(f"  {key[0]}-{key[1]} {key[2]}: {f['account']} {round(sdg):,}")

    if not a.send:
        print("dry run: nothing sent (use --send)")
        return 0
    host = urlparse(a.url).hostname or ""
    if host not in ALLOWED_HOSTS and not a.allow_host:
        print(f"refused: {host} is not in the staging allow-list", file=sys.stderr)
        return 2
    token = os.environ.get("FARE_INGEST_TOKEN", "")
    if len(token) < 24:
        print("FARE_INGEST_TOKEN is not set (or too short)", file=sys.stderr)
        return 2
    results = send(to_send, a.url, token)
    print(json.dumps(results, ensure_ascii=False))
    return 0 if all(r.get("success") for r in results) else 1


if __name__ == "__main__":
    sys.exit(main())
