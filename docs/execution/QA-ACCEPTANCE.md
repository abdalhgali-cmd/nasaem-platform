# QA acceptance — 2027-01-02

QA is the isolated Railway project `nasaem-qa-umrah` (environment `qa`, its own PostgreSQL and `/data/uploads`). No production service, database or variable was touched.

## Deployed
| Service | Source | SHA | Deployment | Result |
|---|---|---|---|---|
| qa-backend | `integration/nasaem-release-2-20270102` (pinned) | `2fc95507` | `eecc8134` SUCCESS 09:08 UTC | `/api/health` 200, database connected, `pricesAreTestData: true` |
| qa-website | same | `2fc95507` | `c56427e4` SUCCESS 09:08 UTC | `/umrah` 200 |
| qa-backend | `main` (pinned) | `e12deed6` (merge of #257) | `833a4bf3` SUCCESS 11:07 UTC | `/api/health` 200, database connected, `environment: staging`, `pricesAreTestData: true` |
| qa-website | `main` (pinned) | `e12deed6` | `0a722ab4` SUCCESS 11:08 UTC | `/umrah` 200 |

Previous QA SHA: `a91569a` (rollback = reconnect both services to that SHA; the new migrations only add tables/columns, so the old code runs on the new schema).

## Smoke checks (QA only, synthetic data)
| Check | Result |
|---|---|
| `GET /api/outbox`, `/api/passport-custody`, `POST /api/contact-requests/duplicate-exceptions` without a session | 401 (protected) — VERIFIED |
| `/umrah` on Pixel 5 (727 px): banner 94 px, first package at 551 px | VERIFIED (`docs/audits/screenshots-2027-01-02/umrah-mobile-after.png`) |
| Staff flows of the new features end to end in the QA browser | NOT TESTED (covered by backend API tests only) |

The APK below was built from `2fc95507`; `main` differs from it only in the admin web navigation (`5015f7b`), which the app does not bundle.

## Android QA APK
| Item | Value |
|---|---|
| Release | GitHub prerelease `qa-v0.3.334` (target `2fc95507`) |
| File | `Nasaem-AlHaramain-QA-0.3.334.apk`, 6,714,256 bytes |
| SHA-256 | `db74cbcf244235edae7a91076fe980c084e720e54553750915b610376a205e4a` (matches `SHA256SUMS.txt` after download) |
| versionCode / versionName | 334 / 0.3.334 (checked by the workflow's badging step) |
| Backend | only `https://qa-backend-qa-ae86.up.railway.app` found in the bundle — VERIFIED |
| Signing | QA key (workflow); not the customer key |
| Emulator check | success (workflow run 53276739425) |
| Real device | NOT TESTED (needs the owner's phone) |

## Not claimed
- No real customer data, payment or message was used.
- Synthetic backup drill in CI does not prove production recovery.
