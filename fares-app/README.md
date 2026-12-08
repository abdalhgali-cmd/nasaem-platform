# «نسائم-أسعار الطيران» 2.x (internal staff app)

The new version of «نسائم-أسعار تاركو» (1.x, `com.nasaem.fares`). It has its own package id,
`com.nasaem.airfares`, so the stable 1.2 app stays installed beside it.

- Tarco (3T) and Badr (J4); the six currencies SDG, SAR, OMR, AED, USD, EGP.
- Search and comparison: same flight (airline, route, day, flight number, cabin, passenger type),
  every purchase account in SDG, the cheapest usable account, and the sale price from the central
  margin rules. A manual margin can be set for what-if comparisons.
- Sync: automatic (on open, every 30 min, when back online) and manual. Reads
  `GET /api/whatsapp-bot/admin/fares/feed` with the manager's own session (`POST /api/auth/login`).
  No key or token is built into the APK.
- Offline: the last synced data stays on the phone, labelled with its sync time. It is marked
  stale past the server's freshness limit (24 h). Excel imports are labelled as snapshots, not live
  prices.
- FX: editable on the phone, or centrally (`PATCH /api/flights/admin/rates`, the same rates as the
  admin panel). Profit calculator included.
- Anomalies: server review status (quarantined / rejected / approved), plus a local outlier check
  (more than 1.6× above or below the median of the same flight).
- Excel import/export (`.xlsx`, sheets «الرحلات» and «أسعار الصرف»), with a one-step undo.

Rules match the server (`tests/pricing.test.mjs` runs both on the same fares).
`npm test` · CI: `.github/workflows/fares-app-apk.yml` builds a QA APK artifact only (no release,
no distribution).
Production servers are not listed in `www/js/config.js` until the owner approves.
