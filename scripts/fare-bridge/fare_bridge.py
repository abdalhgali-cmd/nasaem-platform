#!/usr/bin/env python3
"""Nasaem fare bridge: Tarco/Badr price data -> Naseem bot fare ingest.

Inputs (Tarco and Badr, the six currencies SDG SAR OMR AED USD EGP):
  * CSV from a monitor, one row per fare and account (see CSV_COLUMNS);
  * JSON in the ingest format ({"fares": [...]});
  * the old «نسائم-أسعار تاركو» app table (data.json / Nasaem-Fares-Backup.json:
    routes[] with an 8-slot prices[] = EGP, SAR, OMR, SDG x screen/net).
    That is a SNAPSHOT, not live prices: it is only sent with an explicit
    --observed-at within the freshness window (default 24 h), never by file
    date, so APK-bundled data can never reach customers as a live price.

It:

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

CURRENCIES = ("SDG", "SAR", "OMR", "AED", "USD", "EGP")
AIRLINES = {"TARCO": "3T", "BADR": "J4"}
PASSENGER_TYPES = ("ADULT", "CHILD", "INFANT")
CSV_COLUMNS = ("source", "account", "airlineCode", "origin", "destination", "departDate", "flightNumber",
               "cabin", "passengerType", "totalAmount", "netAmount", "currency", "seatsAvailable", "observedAt")
SNAPSHOT_MAX_AGE_HOURS = 24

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


def _num(v):
    v = (v or "").strip() if isinstance(v, str) else v
    return None if v in (None, "") else float(v)


def from_csv(path: str, *, default_source: str) -> list[dict]:
    import csv
    fares = []
    with open(path, encoding="utf-8-sig", newline="") as fh:
        for i, row in enumerate(csv.DictReader(fh), start=2):
            src = (row.get("source") or default_source).strip().upper()
            fare = {
                "source": src, "account": (row.get("account") or "").strip(),
                "airlineCode": (row.get("airlineCode") or AIRLINES.get(src, "")).strip().upper(),
                "origin": iata(row["origin"]), "destination": iata(row["destination"]),
                "departDate": row["departDate"].strip(),
                "flightNumber": (row.get("flightNumber") or "").strip() or None,
                "cabin": (row.get("cabin") or "").strip() or None,
                "passengerType": (row.get("passengerType") or "ADULT").strip().upper(),
                "totalAmount": _num(row.get("totalAmount")), "netAmount": _num(row.get("netAmount")),
                "currency": (row.get("currency") or "").strip().upper(),
                "available": True, "observedAt": (row.get("observedAt") or "").strip(),
            }
            seats = _num(row.get("seatsAvailable"))
            if seats is not None:
                fare["seatsAvailable"] = int(seats)
                fare["available"] = seats > 0
            if not fare["account"] or not fare["observedAt"]:
                raise ValueError(f"row {i}: account and observedAt are required")
            fares.append(fare)
    return fares


def validate(fares: list[dict]) -> list[str]:
    errors = []
    for i, f in enumerate(fares):
        if f.get("source") not in AIRLINES and f.get("source") != "OTHER":
            errors.append(f"#{i}: source {f.get('source')!r}")
        if f.get("currency") not in CURRENCIES:
            errors.append(f"#{i}: currency {f.get('currency')!r} not in {CURRENCIES}")
        if f.get("passengerType", "ADULT") not in PASSENGER_TYPES:
            errors.append(f"#{i}: passengerType {f.get('passengerType')!r}")
    return errors


def dedupe(fares: list[dict]) -> list[dict]:
    """One fare per quote key (newest observation wins), as the server stores it."""
    best = {}
    for f in fares:
        key = (f["source"], f["account"], f["airlineCode"], f["origin"], f["destination"], f["departDate"],
               f.get("flightNumber") or "-", f.get("cabin") or "-", f.get("passengerType") or "ADULT")
        if key not in best or f["observedAt"] > best[key]["observedAt"]:
            best[key] = f
    return list(best.values())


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
        key = (f["origin"], f["destination"], f["departDate"], f.get("airlineCode"), f.get("flightNumber") or "-", f.get("cabin") or "-", f.get("passengerType") or "ADULT")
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


def ping(url: str, token: str, *, timeout: int = 15) -> int:
    """Token check against /fares/ingest/ping: stores nothing; never prints the token."""
    req = urllib.request.Request(url.rstrip("/") + "/ping", headers={"Authorization": f"Bearer {token}"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return resp.status
    except urllib.error.HTTPError as e:
        return e.code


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


def _guard(a) -> int:
    host = urlparse(a.url).hostname or ""
    if host not in ALLOWED_HOSTS and not a.allow_host:
        print(f"refused: {host} is not in the staging allow-list", file=sys.stderr)
        return 2
    if len(os.environ.get("FARE_INGEST_TOKEN", "")) < 24:
        print("FARE_INGEST_TOKEN is not set (or too short)", file=sys.stderr)
        return 2
    return 0


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("file", nargs="?", help="monitor CSV, {fares:[...]} ingest JSON, or the old app data.json / backup")
    ap.add_argument("--source", default="TARCO", choices=["TARCO", "BADR", "OTHER"])
    ap.add_argument("--airline", help="airline IATA code (default: TARCO 3T, BADR J4)")
    ap.add_argument("--observed-at", help="ISO time the app snapshot was read (required for the app format)")
    ap.add_argument("--ping", action="store_true", help="only check the token against staging (stores nothing)")
    ap.add_argument("--rates", help='JSON of SDG rates, e.g. {"SAR":3150} (merged over defaults)')
    ap.add_argument("--exclude-outliers", action="store_true", help="do not send fares flagged OUTLIER (default: send; the server quarantines them)")
    ap.add_argument("--send", action="store_true", help="actually POST (default: dry run)")
    ap.add_argument("--url", default="https://adaptable-quietude-staging.up.railway.app/api/whatsapp-bot/fares/ingest")
    ap.add_argument("--allow-host", action="store_true", help="permit a host outside the staging allow-list")
    ap.add_argument("--today", help=argparse.SUPPRESS)
    a = ap.parse_args(argv)

    rates = dict(DEFAULT_RATES)
    if a.rates:
        rates.update({k.upper(): float(v) for k, v in json.loads(a.rates).items()})
    if a.ping:
        guard = _guard(a)
        if guard:
            return guard
        status = ping(a.url, os.environ["FARE_INGEST_TOKEN"])
        print("token OK (200)" if status == 200 else f"token refused ({status})")
        return 0 if status == 200 else 1
    if not a.file:
        ap.error("file is required unless --ping")
    airline = a.airline or AIRLINES.get(a.source, "")
    if a.file.lower().endswith(".csv"):
        fares = from_csv(a.file, default_source=a.source)
    else:
        with open(a.file, encoding="utf-8-sig") as fh:
            data = json.load(fh)
        if "fares" in data:
            fares = data["fares"]
        else:
            if not a.observed_at:
                print("app snapshot: --observed-at is required (file dates are not used; old APK data is not a live price)", file=sys.stderr)
                return 2
            age = dt.datetime.now(dt.timezone.utc) - dt.datetime.fromisoformat(a.observed_at)
            if age > dt.timedelta(hours=SNAPSHOT_MAX_AGE_HOURS) and a.send:
                print(f"app snapshot is {age} old: not sent as live prices (limit {SNAPSHOT_MAX_AGE_HOURS} h)", file=sys.stderr)
                return 2
            fares = from_app(data, source=a.source, airline=airline, observed_at=a.observed_at)
    errors = validate(fares)
    if errors:
        print("invalid fares:\n  " + "\n  ".join(errors[:20]), file=sys.stderr)
        return 2
    fares = dedupe(fares)
    today = dt.date.fromisoformat(a.today) if a.today else dt.date.today()
    usable, issues, cheapest = analyse(fares, rates, today=today)

    # Outliers are still sent unless --exclude-outliers: the server holds them
    # (QUARANTINED) for staff review instead of losing them.
    outliers = {(k, acc) for kind, k, acc, _ in issues if kind == "OUTLIER"}
    to_send = [f for f in usable if not a.exclude_outliers or ((f["origin"], f["destination"], f["departDate"], f.get("airlineCode"), f.get("flightNumber") or "-", f.get("cabin") or "-", f.get("passengerType") or "ADULT"), f["account"]) not in outliers]

    print(f"rates (SDG): {rates}")
    print(f"fares read: {len(fares)} | usable: {len(usable)} | to send: {len(to_send)} | issues: {len(issues)}")
    for kind, key, acc, extra in sorted(issues, key=lambda x: (x[0], x[1])):
        print(f"  {kind:12} {key[0]}-{key[1]} {key[2]} {acc} {extra if extra is not None else ''}")
    print("cheapest purchase account per route (cost SDG, before margin):")
    for key, (sdg, f) in sorted(cheapest.items()):
        flight = " ".join(x for x in (key[3], key[4] if key[4] != "-" else "", key[5] if key[5] != "-" else "", key[6] if key[6] != "ADULT" else "") if x)
        print(f"  {key[0]}-{key[1]} {key[2]} {flight}: {f['account']} {round(sdg):,}")

    if not a.send:
        print("dry run: nothing sent (use --send)")
        return 0
    guard = _guard(a)
    if guard:
        return guard
    results = send(to_send, a.url, os.environ["FARE_INGEST_TOKEN"])
    print(json.dumps(results, ensure_ascii=False))
    return 0 if all(r.get("success") for r in results) else 1


if __name__ == "__main__":
    sys.exit(main())
