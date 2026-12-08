# Fare bridge: Tarco/Badr prices → Naseem bot (staging)

`fare_bridge.py` reads the fare table of the «نسائم-أسعار تاركو» app (`data.json` or the
in-app backup `Nasaem-Fares-Backup.json`: `prices[]` = EGP, SAR, OMR, SDG × screen/net), or a
JSON already in the ingest format (`{"fares":[...]}`). It then:

- flags past dates, bad prices and outliers (one account more than 1.6× above or below the
  route median), and leaves outliers out of the send unless `--include-outliers` is passed;
- prints the cheapest purchase account per route, as a cost in SDG before margin (net price
  first, as in the app);
- posts to `POST /api/whatsapp-bot/fares/ingest` in batches of 500.

Default rates (SDG): SAR 3150, OMR 31500, AED 3390, USD 12200, EGP 219 (owner, 2026-12-08).
Override them with `--rates '{"SAR":3200}'`.

```
python fare_bridge.py Nasaem-Fares-Backup.json              # dry run, nothing is sent
set FARE_INGEST_TOKEN=...   (PowerShell: $env:FARE_INGEST_TOKEN="...")
python fare_bridge.py Nasaem-Fares-Backup.json --send       # staging only
```

Safety:
- The token is read from the environment only, never from a flag.
- Hosts outside the staging allow-list are refused.
- The bridge never books, issues or confirms anything.
- The bot ignores fares older than `WHATSAPP_BOT_FARE_MAX_AGE_HOURS` (24 h by default).
- The bot quotes nothing without an FX rate and a margin rule.

Tests: `python test_fare_bridge.py`
