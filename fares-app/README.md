# «نسائم لأسعار الطيران» 2.x (internal staff app)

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

## 2.1
- Agency identity: name «نسائم لأسعار الطيران», navy/gold/white, new launcher icon and splash.
- Filters: departure, arrival, date, airline, purchase-account currency.
- Per flight:
  - adult / child / infant: sale price, cheapest purchase account, cost in SDG, profit, and savings versus the dearest usable account
  - last update time, with a clear warning when the price is old or of unknown age
- Rate bar on the search screen: any change recalculates every price instantly. Prices can be
  saved centrally from «الصرف والأرباح».
- Excel import reads the agency's own sheets:
  - Arabic city, airline and currency names
  - commission → net
  - files without a date: the app asks for the date
  - the wide Tarco-engine layout

  Tested on the real Drive file «اسعار التذاكر»: 14 Badr rows imported, 8 empty rows reported.
  That file's lookup sheet has wrong airport codes, so the app uses its own table.
