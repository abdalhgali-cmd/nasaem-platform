# Nasaem Platform — Release Tasks

## Repository consolidation — 2027-01-02 (#260, `integration/nasaem-consolidation-20270102`)

- VERIFIED: 420 branches, 237 pull request heads and 8 tags compared with `main` (`docs/consolidation/REGISTER.md`). Recovery: `recovery/main-20270102-7bef17c0`. No branch deleted, no force-push.
- RECOVERED: #247 in full (its failing browser tests fixed), per-pilgrim travel (#224), staff password reset (#16).
- NEW: receipt reference and amount read on the server, duplicate receipt or reference refused at confirmation, `/admin/transfers`; passport and residence permit recognition (flag `DOCUMENT_TYPE_CHECK`); one inbox (`/admin/workboard`) with the next step; an employee's file (`/admin/users/:id`).
- A receipt's reading never confirms a payment; finance types the amount from the bank statement.
- VERIFIED: merged to `main` as `f34da7a5`; every GitHub check green (Playwright 351 passed); QA runs the same commit; QA APK `qa-v0.3.344`. Evidence: `docs/consolidation/FINAL_REPORT.md`.
- NOT TESTED: reading accuracy on real passports, permits and receipts (synthetic specimens only); a physical Android phone; any live airline connection.
- NEXT: owner prices (B-01 to B-03); before production: verified backup and restore, backend before website.

## Eight services program — started 2026-12-22

- Plan, evidence, decisions and blockers: `docs/implementation/` (start with `MASTER_PROGRESS.md`). Stacked draft PRs on top of #231; no merge, deployment or live data.
- TESTED LOCALLY, PR 1 (`feat/services-foundation-20261222`): #215 merged, #223's remaining guard ported, working calendar, change requests, duplicate passports refused. CI: see #233.
- TESTED LOCALLY, PR 2 (#234): dated service prices, exchange rate at payment with customer confirmation, reconciliation of mismatched transfers, official invoices. Fixed: supplier cost and margin were visible to the customer in quotes made with the price calculator.
- TESTED LOCALLY, PR 3 (`feat/umrah-group-schedules-20261222`): shared group program, «تحديث مواعيد الفوج», supplier confirmations, ferry/flight offer after a visa. Fixed: Umrah groups were visible to and editable by every agency.
- TESTED LOCALLY, PR 4 (`feat/egypt-circulation-rules-20261222`): validity terms and offers, approval with a flight or bus ticket, 72-hour rule, paid emergency circular by explicit choice, circular date change and reissue with the agency's approval.
- TESTED LOCALLY, PR 5 (`feat/country-visas-20261222`): Ethiopia, Uganda and South Sudan on one server-described application form (website and app), working-hours target, Uganda express, partial issuance. Prices are not set (B-01).
- TESTED LOCALLY, PR 6 (`feat/family-visit-20261222`): relationship evidence rules, original/attestation states, price by age, biometric appointments with reminders, no-show fee by the customer's agreement, embassy receipts. Prices are not set (B-02).
- TESTED LOCALLY, PR 7 (`feat/ferry-booking-20261222`): vessels, fares and reviewed timetables, direct booking of a published sailing, sailing messages, ticket changes and cancellations with one evidenced refund. Fares are not set (B-03).
- TESTED LOCALLY, PR 8 (`feat/flight-providers-20261222`): stored-data search with a calendar, preliminary reservation before any payment, airline deadline, manual ticketing, durable schedule reads. No airline is connected (B-04); connected-source behaviour is proved with test doubles only.
- TESTED LOCALLY, PR 9 (`feat/service-operations-20261222`): assignment with working hours, limits and a waiting queue; reassignment reasons; independent financial authorization; free expediting; support conversations with the assistant; operations board. Transcription, the language model and push need credentials; voice on a real phone is NOT TESTED.
- TESTED LOCALLY, PR 10 (`feat/services-acceptance-20261222`): passport reading and saved drafts in the service forms, branches screen, every mandatory scenario mapped to a test (`docs/implementation/SCENARIOS.md`), final report (`FINAL_REPORT.md`). Fixed: branches were readable and editable by every agency.
- NOT TESTED: a physical Android phone, real WhatsApp/e-mail delivery, any live airline connection, Tarco Monitor on the agency's machine.
- VERIFIED on QA 2026-12-23 (owner-approved deployment, synthetic data, website and backend `69c37b19`, all GitHub Actions green): the eight services from the form to the downloaded file on the website and with the APK's own interface, a reviewed quotation accepted with the phone code, control-centre pages, private routes 401. Evidence and links: `docs/implementation/QA_REPORT.md`.
- VERIFIED: QA APK `qa-v0.3.300` on an Android 14 emulator. QA-only code inbox (`/admin/qa-otp`); a server that is not attested staging refuses to start with it.
- Cleanup done: no TEST price, fare, sailing, flight or account is active; the three `qa-test-*` accounts are disabled. Production was not touched.
- NEXT: owner tries QA and a physical phone; prices (B-01 to B-03); review of #233 to #242. Before production: verified backup and restore, backend before website, and the service definitions a deployment does not create (B-10).

## Services backend consolidation — 2026-12-12 (isolated candidate)

- Local integration of main `af5467c` and dev/naseem `6c32c8f`, preserving both service/customer work and Claude's learning center. Existing TASKS histories retained; no deployment branch updated.
- Ported selected safety fixes from #213; did not duplicate its standalone import-preview parser.
- Regression proved: repeated flight inventory ID accepted with HTTP 201 and charged as two segments. Added pre-creation `DUPLICATE_FLIGHT_SEGMENT` refusal and no-order-created assertion. Integrated journey validation is recorded against the candidate SHA in its PR, not inferred from parent CI.
- New synthetic database: 79 existing migrations applied; no live database operation. Scope/acceptance matrix and remaining work: `docs/BACKEND_SERVICES_EXECUTION.md`.
- TESTED LOCALLY: integrated service/payment/isolation/RBAC/learning acceptance selection **112/112**, 0 failed/skipped, one run. This is not the full backend or browser suite; final CI is required on the integration SHA.
- No main merge, deployment, real booking/payment, price/secret change, or official Meta-number activation.

## Umrah round 3 — 2026-11-26 (Codex review of c00ae71, PR #211)

- VERIFIED (fixed): account visa downloads now send the stored bearer token (fetch + blob) instead of a plain link that had no session when the API's cookie is blocked across domains. `umrah-recovery-journey` removes the cookie and downloads in the browser: Authorization: Bearer sent, PDF saved.
- VERIFIED (type-checked, no dedicated e2e): the account journey is keyed by request id, so a booking reference from request A is no longer shown on request B.
- Local: tsc and eslint clean; Playwright umrah-recovery-journey, account-correction, umrah-acceptance (3), umrah-payment-journey VISA_ONLY/AIR/SEA, platform3 Umrah (4) all pass. CI and QA on the pushed SHA: see PR #211.
- NOT TESTED: physical Android device (camera/gallery, hardware back through the 3 steps, lock + biometric + resume, notification tap opening the exact row, file open); WhatsApp OTP and app Google sign-in on QA.
- NEXT: owner review of #211; merge into main and Production only with owner approval.

## Umrah round 2 — 2026-11-26 (same branch, PR #211 kept open)

- Website account: a correction notification opens the exact pilgrim's file (Notification.requirementId/travelerId, additive migration `20261126090000_notification_document_target`); each checklist row is replaced on its own requirement and pilgrim (the old untargeted upload replaced nothing).
- Android: the Umrah flow is three steps (package; pilgrims and guarantor; review and send) with «السابق», «تعديل» and the phone's back button keeping every field and picked file. Merges cleanly with #210.
- VERIFIED (GitHub Actions on `5fbfcfa`): Backend, Frontend, Playwright E2E, build-apk, backup drill — all success.
- VERIFIED locally: backend `umrahCorrectionTarget` (two pilgrims; replacing pilgrim 2's passport keeps pilgrim 1's passport, the receipt, payment state and the reference); Playwright `account-correction` (same through the website); mobile-app project with Back/Edit round trips; mobile 158/158. Local `egypt-pricing` fails on main code too (local data state; green in CI).
- QA: `qa-backend` and `qa-website` SUCCESS on `5fbfcfa`. QA APK `qa-v0.3.221`: direct download 200, SHA-256 `a5192213742e30072d3bcf8bcd7b42457ccaa9a158854d503bbc82176f977a0a` = SHA256SUMS, QA API, appVersion 0.3.221, three-step code inside, QA certificate.
- NOT TESTED (physical phone): camera/gallery, hardware back through the three steps, biometric lock + resume, notification tap → exact row, file open.
- Probe branch `probe/qa-umrah-acceptance-20261126`: unused (no PR), but this session cannot delete branches; delete it from GitHub.

## Umrah journey acceptance — 2026-11-26 (branch `feat/umrah-journey-acceptance-20261125`, draft PR #211)

- VERIFIED (GitHub Actions on `593b9ef`): Backend tests, Frontend typecheck + build, Playwright E2E, build-apk, backup + restore drill — all success. `Vercel` is the known external «Account is blocked».
- VERIFIED locally (PostgreSQL 16, synthetic data): backend full suite 1227/1227 on a clean database; mobile 158/158; Playwright `umrah-acceptance` 3/3, `mobile-app` 33/33, Umrah/admin/security specs green.
- VERIFIED on QA (`nasaem-qa-umrah`, synthetic data; GitHub Actions probe run 45756360555): API health 200 (`environment: staging`, `pricesAreTestData: true`); `/umrah-focus` and `/tracking/requests` refuse without a session (401); QA website `https://qa-website-qa.up.railway.app` `/umrah` offers exactly 3 packages with «الخطوة 1 من 3»; `/admin/login`, `/track` 200; no API error in the page; same-origin `/api` proxy works. Synthetic two-pilgrim visa-only request created through the website: `cmwx2a6ze0001s72bc6u76otk`.
- QA config: `qa-backend` follows the branch (additive migration `20261125090000_umrah_queue_attention` applied on QA); new `qa-website` service (root `/web`) with `NEXT_PUBLIC_API_URL=/api` + `INTERNAL_API_URL` (QA API); new `CSRF_TRUSTED_ORIGINS` on `qa-backend` = the QA website. `CORS_ORIGIN` was not changed.
- VERIFIED QA APK `qa-v0.3.217` (prerelease, «اختبار فقط»): direct download without login (200, APK), SHA-256 `637b0aca1f93eb98f40141f5ca4496241c2a05b32efb7151cafa5c56b8631e79` = published SHA256SUMS, points at the QA API, `appVersion` 0.3.217, QA signing certificate.
- NOT TESTED: real Android device (camera/picker, inactivity lock + biometric unlock + resume, notification tap → file row, file open); Google sign-in on QA (Android OAuth client); WhatsApp delivery (no provider); staff steps on QA (owner holds the QA admin account).
- KNOWN GAPS: website account notifications do not deep-link (the app does); the app's Umrah screen is one page with three labelled parts (full three screens after #210).
- NEXT: owner runs the QA test script on a real phone; owner decision to merge #211 (not merged, not on Production).
## «نسيم» WhatsApp assistant — 2026-12-07 (branch `claude/naseem-whatsapp-bot-as5dn5`, local test version)

Owner request: Sudanese-dialect WhatsApp bot on the official Cloud API, prices only from existing data (cheapest purchase cost by current FX + margin, sale price only to the customer), flights / Umrah / visas / security approval, admin panel, human handoff, no automatic booking, no duplicate replies, survives connection loss, runs on the cloud server. Local test first; **no official number, no deployment without owner approval.** Design and setup: `docs/whatsapp-bot.md`.

- Added: `backend/src/modules/whatsapp-bot/` (webhook with Meta signature check, fare ingest for the Tarco/Badr monitors, pricing on top of the existing FX rates and catalog pricing, dialect rules + optional Claude extraction, outbox with retries), additive migration `20261207100000_whatsapp_bot` (4 new tables), feature flag `WHATSAPP_BOT`, FX rate `OMR`, admin page `/admin/whatsapp`. `fx-refresh.service.js` now uses the shared FX key list (QAR/OMR inventory prices did not follow rate changes).
- VERIFIED (local disposable PostgreSQL 16): new suites whatsappBotDialect + whatsappBotPricing + whatsappBotFlow 44/44; rbacMatrix, featureFlags, exchangeRates, flightFxRefresh green; web typecheck, lint (changed files) and `next build` green.
- VERIFIED (full backend suite on `ebb8bd6`, local PostgreSQL 16): 1257/1264 on the first run; the 7 failures were local-setup only (missing `CORS_ORIGIN`; a Unix-socket `?host=` URL overriding the startup tests' proxy host; a database name outside the synthetic-DB allow-list). Re-run over TCP against `nasaem_platform_test` with `CORS_ORIGIN=http://localhost:3000`: those 6 files 25/25. GitHub Actions not run on this branch.
- NOT TESTED: real Meta test number / public webhook, Claude with a real key, voice transcription provider, the actual Tarco/Badr monitors pushing fares, staging, GitHub Actions.
- STAGING (owner-approved 2026-12-08, test mode): Railway `spirited-luck` / staging — `adaptable-quietude` (API) and `nasaem-website-staging` switched from `fix/railway-recovery-20261102` / `fix/umrah-required-passports-20261110` to this branch, PINNED to `e5c4578` (staging only; production untouched). Added on the staging API only: `WHATSAPP_BOT_ENABLED=true`, `WHATSAPP_BOT_TEST_MODE=true`, `EXPECTED_DATABASE_HOST=postgres-hs.railway.internal` (the staging database, confirmed from the service's DNS/network logs). No Meta credentials yet: the webhook refuses every request and replies are not sent (`NOT_CONFIGURED`); the admin simulator works.
- VERIFIED 2026-12-08 (Railway logs): API deployment `2c2a72b1` SUCCESS — `[database] target postgres-hs.railway.internal:5432/railway (matches EXPECTED_DATABASE_*)`, 10 pending migrations applied incl. `20261207100000_whatsapp_bot`, API running. Website deployment `cb32a720` SUCCESS. Public URLs not checked from here (egress blocked). NEXT: Meta test-number variables on the staging API (owner enters the token and app secret in Railway), webhook subscription, first real test message.
- META TEST NUMBER (2026-12-08, staging only): Phone Number ID `1517483678111065` (+1 555-143-3844, verified) and allow-list `249911034372` set on the staging API; the naseem-bot token can read the number and, after the owner's asset assignment, the WABA `1536136408351663` ("Test Messaging Account"). The Naseem app (`1816807382865821`) is now subscribed to that WABA (`subscribed_apps` → Naseem). Commit `0fb73b3`: placeholder secrets are treated as unset and the bot logs a value-free self-check at startup; tests 52/52 (whatsappBot* + rbacMatrix). Staging deployment `5eeab5fa` SUCCESS, self-check: `placeholder: [WHATSAPP_BOT_API_TOKEN, WHATSAPP_APP_SECRET]`, `graphAccess: NOT_CONFIGURED` — the owner's values did not reach `adaptable-quietude` in staging; the webhook rejects every request until they do (fail-closed). BLOCKED: real secret values on the staging API, then App-Dashboard webhook (callback + verify token) and the first real message.
- VERIFIED 2026-12-08 09:17 (staging deployment `c1f69bbd`): owner's secrets in place — self-check `placeholder: []`, `appSecretFormatOk: true`, `graphAccess: ok`. New 256-bit verify token set (old one retired; value handed to the owner as a file, not in chat). Webhook tested from outside: correct token echoes the challenge (200), wrong token 403, unsigned POST 401, bad signature 401. Meta API refused a per-WABA callback override until the app-level webhook is saved in the App Dashboard (owner). NEXT: owner rotates the App Secret (previously exposed) and updates `WHATSAPP_APP_SECRET` on staging, saves the webhook in the App Dashboard with the new verify token and subscribes `messages`; then the first real message.
- VERIFIED 2026-12-08 09:29–09:31 UTC (Railway http logs): Meta webhook verification 403 ×2 (wrong token) then 200 at 09:29:08 (64-char token matched); Meta test event POST at 09:30:54 → 200 (signature valid with the current App Secret). Sender 16505551111 is not allow-listed, so no reply (test mode). NEXT: owner resets the App Secret (previously exposed) and updates staging, re-test with Meta's Test button; then a real message from 249911034372. App stays in Development mode unless real messages do not arrive (owner approval needed to go Live).
- NEXT (owner): Meta developer app + test number and the env values in `docs/whatsapp-bot.md`; margin rules and FX rates; approval to deploy to staging. Then connect the monitors to `/api/whatsapp-bot/fares/ingest`.

## Production release — 2026-11-12 (owner-approved, all production data is test data per owner)

- MERGED: PR #197 (`chore/security-deps-20261111` → `main`, merge commit `8795547a3ef364820bbe1f887161ec7585689ee1`) carrying #191–#196. Its tree equals the CI-verified head `739c8f5` (Backend, Frontend build, Playwright E2E, build-apk, backup drill all green). #192–#196 remain open only because their bases were intermediate branches.
- DEPLOYED API: Railway `spirited-luck` / production / `nasaem-platform`, deployment `c17f8125-e31a-4e27-ba5c-13aa431bbad1`. Built from `backend/Dockerfile`; `prisma migrate deploy` applied the 7 pending migrations (73 total) without error. Redeployed as `ac00c8d7-6732-4ecd-be4a-781e219713ff` after the owner added the website origin to `CORS_ORIGIN` ("No pending migrations to apply"). VERIFIED by the owner: `/api/health` → `database: connected`, `environment: production`, `pricesAreTestData: true`.
- DEPLOYED WEBSITE: new service `nasaem-website` (production), root `/web`, `next` 16.4.6, deployment `7bc9933b-b6a9-40a9-9942-418d309fa77d`, domain `https://nasaem-website-production.up.railway.app`, health check `/healthz`. Variables: `NEXT_PUBLIC_API_URL` = production API, `NEXT_PUBLIC_PRODUCTION_WEB_HOSTS` = the Railway domain, `NODE_ENV=production`, `NEXT_TELEMETRY_DISABLED=1`, `PORT=8080`. VERIFIED by the owner: staff login to the admin panel works from the website.
- Deploy mechanism: production does NOT auto-deploy from `main` (the #190 merge of 2026-11-09 produced no deployment). Both services are PINNED to commit `8795547` (Railway source `commitSha`). To release a newer commit, re-pin the source to that commit after its CI is green. Unpinning makes the service follow `main` again.
- Rejected design: same-origin `/api` proxy for production. With `trust proxy` = 1 hop every customer would share the website's egress IP, so per-IP rate limits (login, public contact, tracking codes) would apply to all customers together. The production website calls the API directly; the API allows its origin through `CORS_ORIGIN`.
- NOT DONE / NEXT:
  1. Owner: attach `nasaem-alharamain.com` (and `www` if used) as a custom domain on `nasaem-website`, create the DNS records Railway shows, then remove the domain from Vercel. Both hosts are already production hosts in `web/src/lib/api-url.ts`; `https://nasaem-alharamain.com` is already in the API's `CORS_ORIGIN`, `www` is not.
  2. Owner, admin panel: Egypt approval variants (air / land) and their fixed prices, Umrah package prices, payment accounts, exchange rates; then `PRICES_APPROVED=true` on the API when prices are final.
  3. Not configured in production: WhatsApp (tracking codes are not delivered), `GOOGLE_CLIENT_ID` (Google login hidden), API health check path on Railway.
  4. Android: real-device test, agency release key, `android-release.yml` with `MOBILE_API_BASE_URL` = production API.
  5. Uploads volume backup and an off-platform copy of `prod-20261111T175746Z.pgcustom` (backup service `prod-db-backup`).

## All-services readiness — verification and fixes (2026-11-11, branch `feat/all-services-readiness-20261110`, draft PR #195; dependency upgrade in draft PR #196)

Stack (all Draft, nothing merged, nothing deployed): #191 → #192 → #193 → #194 → #195 → #196.

- VERIFIED (GitHub Actions on `1998b6f`, PR #195): Backend tests, Frontend typecheck + build, Playwright E2E, build-apk, PostgreSQL backup + restore drill — all success. The previous head `71a235a` had Backend failing (9 tests) and Playwright skipped.
- VERIFIED (GitHub Actions on `30da4c5`, PR #196): Backend, Frontend typecheck + build, Playwright E2E, backup drill — all success with `next` 16.4.6.
- Fixed on #195:
  - `service-scope/intake-scope.js`: the catalog availability guard no longer pre-empts the established answers — an unknown id keeps its 409 and a disabled Egypt variant keeps `EGYPT_VARIANT_UNAVAILABLE`; any other disabled catalog item is still refused under every scope, `ALL` included.
  - `mobile/www/js/screens/home.js`: home threw a ReferenceError (`visaCount`, `serviceCountText` undefined) once the visas hub tile returned to the bento, so home showed «تعذر تحميل الخدمات».
  - Browser tests aligned with the owner's 2026-11-10 scope; the Egypt journey fills passport number and birth date per traveler; passport files are picked one at a time; a service-only Egypt request is refused when new and kept as a historical fixture for follow-up.
- Owner decisions 2026-11-11: (1) do not merge the stack into `main` yet; (2) hotels stay postponed in the app (not on home, not in the services list). NOT DECIDED: whether hotels are also removed from the website home/footer and from `APPROVED_INTAKE_SCOPE`.
- NOT TESTED: real Android device, real Google sign-in, staging/production. `npm audit` still reports `xlsx` (no fix available), `zod` (major upgrade) and `deepmerge-ts` in the backend.
- Known, not code: the `Vercel` commit status fails on every commit including `main` («Account is blocked»). Railway project `reasonable-connection` (old staging) has failed every `main` deployment since 2026-10-30.
- Production (Railway `spirited-luck` / `nasaem-platform`) is still on `eb8eaa36` (2026-11-06); the #190 merge of 2026-11-09 produced no production deployment. `main` is 6 migrations ahead of production and this stack adds 1.
- VERIFIED 2026-11-11 (owner-approved, Railway `spirited-luck` / production, new service `prod-db-backup` on its own volume `prod-db-backups`, read-only connection, no public database port):
  - Backup: `pg_dump` custom format of the production database (PostgreSQL 18.6), file `prod-20261111T175746Z.pgcustom`, 200,581 bytes, sha256 `212c725b2d7e5f0e371e58b6478be18d5615c376340d429fd5bced96e01709a4`. Deployment `92861608-dd84-4236-966b-27f39dc554b4`.
  - Restore: the dump restored into a throwaway server inside the backup container; all 56 tables match the source row counts (139 rows). Production has 66 migrations applied (latest `20261102120000_umrah_visa_service_deliverables`).
  - Migration drill on that restored copy (deployment `75b2137a-2623-4f79-afd3-72a5908ebc4e`, no connection to production): the 7 pending migration files applied in order without error. Only changes: new empty table `UmrahQueueEntry`, `VisaRequirement` 4 → 5 (the required Umrah passport). Payments 0 and invoices 0 before and after.
  - Limits: the drill ran the migration SQL files with `psql`, not `prisma migrate deploy`, and did not run `release:rollback-check`. NOT DONE: uploads volume backup (attached to the API service; owner takes a manual Railway volume backup) and an off-platform copy of the dump.
- BLOCKED before a production deploy: uploads volume backup and an off-platform copy of the dump (owner).
- NEXT: owner — production backup/restore, then merge order #191 → #196; decide the hotel scope on the website; resolve the Vercel integration.

## Umrah audit P0 draft privacy — 2026-11-08

Owner approved implementation of the audit plan. Branch: `fix/umrah-p0-draft-privacy-20261108`, stacked on audit documentation #171.

- VERIFIED: local isolated PostgreSQL; draftPrivacy + intakeDrafts + intakeDraftIntegrity + intakeDraftPricing: 16 passed, 0 failed. Access logs redact draft bearer URLs and omit queries/Referer; expired reads/submits return 410 without personal data; active drafts remain compatible.
- NOT TESTED: installed Android, live proxy logs, staging/production. No deployment, merge, live migration or price changes.
- NEXT: T02 immutable package obligations, with explicit provenance for legacy records; staged token hash/header migration remains separate. See `docs/umrah-audit/P0-implementation.md`.

**T02 (فرع `fix/umrah-t02-package-snapshot-20261108`):** VERIFIED محليًا — لقطة `intakeData.umrahPackage` في المسارين مع provenance `LEGACY_CATALOG` للقديم؛ umrahPackageSnapshot 7/7 ومجموعة الصلة 199/199 على PostgreSQL اصطناعي. NOT TESTED: Android/staging/production. NEXT: token hash/header، ثم T04/T03. التفاصيل: `docs/umrah-audit/FOLLOWUP.md`.

**الدفعات اللاحقة (كلها Draft، مكدّسة):** T04 #174 (تزامن المسودات)، رمز المسودة header+hash #175 (migration إضافية على قاعدة اصطناعية فقط)، T06 #176 (submissionKey دائم). NEXT: T03 (إرسال موحد من المسودة)، T05/T07/T08... ما يحتاج قرار مالك يُسجَّل في F-decisions.

**تحديث:** U-05 #177، T08 (ربط تقني) #178، T05 (حراس DB) #179 — كلها Draft ومكدّسة؛ الباكند كاملًا 1109/1125 والـ16 فشلًا نفسها على #172. T03 مؤجل بقرار موثّق (يحتاج تحقق متصفح). المتبقي يحتاج قرار مالك (T07/T10/سياسة التذاكر) أو تحقق جهاز/متصفح (T03/T13) أو تصميم أكبر (T09/T11/T14–T16). التفاصيل: docs/umrah-audit/FOLLOWUP.md.

**آخر تشغيل كامل (فرع T14، قاعدة نظيفة):** الباكند 1141 اختبارًا، 1125 ناجحًا، 16 فاشلًا، وهي نفسها الفاشلة على #172 قبل الدفعات؛ لا فشل جديد. الدفعات #172–#183 كلها Draft ومكدّسة؛ migrations الإضافية الثلاث (#175، #178، #179) طُبّقت على قواعد اصطناعية فقط. CI على GitHub لم يُشغَّل بعد. الجدول والمؤجَّل في docs/umrah-audit/FOLLOWUP.md.

Historical release evidence below refers to its named branches, not this P0 candidate.

All critical automated suites pass on `claude/release-integration`; release is stopped at the approval gate (merge, staging, deployment).

Single source of truth for release progress. Only results of runs actually executed are recorded here; anything not run is listed as not run.

Integration branch: `claude/release-integration` = PR #87 (`claude/busy-hamilton-1ccxm1`) + PR #88 + PR #89 + the fix below. Not merged into `main`; nothing deployed.

## Umrah journey «رحلتي إلى الحرمين» — 2026-11-02 (branch `feat/umrah-journey-20261102`, draft PR #160, base #158 → #157)

**VERIFIED (local, disposable DBs):**
- backend full suite on a fresh migrated+seeded DB: 1091/1092; the single failure (RBAC baseline: new route) fixed, `rbacMatrix` 5/5
- new: `umrahJourney.test.js` (7), `umrahJourneyFlow.test.js` (full HTTP journey: 3 pilgrims, retry without duplicate, document rejected → requested → replaced, receipt rejected → replaced → accepted, no double confirmation, one visa of three → all, own-download only, services gate completion, roles, VISA_ONLY)
- mobile 150/150; web typecheck, lint, build; Playwright: umrah-payment-journey ×3 packages (incl. website «رحلتي»), admin-umrah-workspace 3/3, security-umrah-egypt, mobile-app project incl. service-journeys

**Rules added:** AIR/SEA complete only after a visa per pilgrim AND the included services (`SERVICES_INCOMPLETE`); deliverable kinds VISA/SERVICE (additive enum migration `20261102120000`).

**NOT TESTED:** full journey on Staging (needs owner-approved deploy of #160); real device; WhatsApp delivery.
**BLOCKED (owner):** Staging `DEPLOYMENT_ENVIRONMENT` holds a 64-hex value → set `staging`, rotate the leaked key (code fix #158); production backup unverified → no production data change.
**NEXT:** CI + APK on #160; owner approval to deploy #157→#158→#160 to Staging; run the full journey there.

## Unified administration dashboard + staging data decision — 2026-11-01

Owner decisions (2026-11-01): (1) all current staging records are disposable test data — a staging backup/restore is NOT a blocker for development or a staging release (production backup requirements unchanged; never delete/overwrite production data); (2) the Operations Center is THE admin dashboard, one entry, no second dashboard. Branch `feat/mobile-home-concept-c-20261019`, stacked on #152. Not merged, nothing deployed, no migration, no price change.

| Item | Status | Evidence |
|---|---|---|
| `/admin` = Operations Center; `/admin/login` (same `POST /auth/login`); `/admin/operations` → `/admin`; signed-out/logout → `/admin/login?next=` (same-site `/admin` only) | VERIFIED (local) | `web/e2e/admin-unified.spec.ts` 14/14 |
| One role-based navigation (6 groups); old back-office gaps (orders, customers, flight bookings, payments log, office order, Egypt prices/alerts, payment accounts, offers, coupons, branches, suppliers, flight inventory, airlines, airports, ferries) open inside it at `/admin/tools/<key>` (embedded existing screens, workflows unchanged) | VERIFIED (local) | same spec: embedded screens without old header/tabs, EMPLOYEE refused by page and API 403, ACCOUNTANT payments; 360/768/1280 no overflow; screenshots `docs/admin-design-system/unified/` |
| Old addresses (`/login.html`, `/admin-dashboard.html` + `#/…`, `?order=`…) forward to the unified pages (website copy); API host redirects only when `ADMIN_APP_URL` is set | VERIFIED (local) | spec «old back-office addresses»; `backend/tests/adminAppUrl.test.js` 3/3 |
| Shell + Operations Center specs updated to `/admin` | VERIFIED (local) | `admin-shell.spec.ts` 8/8, `admin-operations-center.spec.ts` 4/4 |
| Backend suite (fresh DB) | VERIFIED (local) | 1075/1075 |
| Mobile unit tests | VERIFIED (local) | 142/142 |
| Web lint, typecheck, build | VERIFIED (local) | clean; `/admin/login`, `/admin/tools`, `/admin/tools/[tool]` built |
| Full CI on `52dafd6` (PR #153) | VERIFIED | GitHub Actions run 41280799970: Backend tests ✅, Frontend typecheck + build ✅, Playwright E2E (full suite, 4 projects) ✅, PostgreSQL backup + restore drill ✅; QA APK run 41280804837 ✅ (`Nasaem-AlHaramain-release-apk`); Vercel ❌ «Account is blocked» (account, not code — same on #147–#152) |
| Codex review | SKIPPED | Codex usage limit until 2026-11-04; self-review fixed one issue (embed mode only under a same-origin parent) |
| Not rebuilt natively yet | OPEN | the embedded `/admin/tools/*` screens (old styling restyled to Cairo/navy/gold) are the next candidates to rebuild |
| Real device, staging | NOT VERIFIED | no device; staging deploy needs owner approval |

## Admin design system — Phase 1 (Admin Shell, PR #147), Phase 2 (Operations Center, PR #148), Phase 3 (Egypt, PR #149) and Phase 4 (Umrah) — 2026-10-31

Approved design: `claude/sleepy-gates-ta16m1` @ `ee120037` (`design-system-build/`). Next.js `/admin/*` is the approved future admin; the static back-office stays in service. Not merged, nothing deployed, no backend/API/pricing/payment/permission change, no migration.

| Item | Status | Evidence |
|---|---|---|
| Phase 0 + 1: admin-scoped tokens (`web/src/app/admin/admin-theme.css`), Admin Shell (official logo, navy rail, breadcrumb, role label, drawer), Appearance colours now public-site only | VERIFIED (local + CI) | PR #147 `feat/admin-ds-shell-20261031`. CI run 41205709340: Backend ✅, Frontend ✅, Backup drill ✅, Playwright 115 passed / 4 failed — the same 4 static-customer-app tests fail on base `bd7e3b9` (run 41026017928: 111/4); Vercel «Account is blocked» on base too |
| Shell roles, session, notifications | VERIFIED (local) | `web/e2e/admin-shell.spec.ts` 8/8: SUPER_ADMIN, ADMIN, EMPLOYEE, ACCOUNTANT menus; signed-out redirect; notifications link; logout ends the session (`4d0fe06`) |
| Phase 2: Operations Center on real data only | VERIFIED (local) | Branch `feat/admin-ds-ops-center-20261031` (stacked on #147). Sources: `/dashboard/operations` (all staff), `/contact-requests/egypt/queue?view=schedule`, `/contact-requests?serviceKind=UMRAH`, `/contact-requests/queue-summary` (SUPER_ADMIN/ADMIN/EMPLOYEE; never called for ACCOUNTANT). R1: Egypt panel ordered by travel date, undated last. R2: red only for `pastDue` (dueAt), an open Egypt request past its travel date, or SLA `OVERDUE`; 24 h inactivity amber «ليس تأخرًا عن موعد». Payments read-only, decisions only on `/admin/payment-review` |
| Operations Center tests | VERIFIED (local) | `ops-model.spec.ts` 9/9 (R2, owners, workload), `admin-operations-center.spec.ts` 4/4 (3 roles, no failed API calls, no approve/reject buttons, row opens its workspace), `web.spec.ts` mobile Operations Center/Payment Review 4/4 (4 filter selects, refresh, search unchanged). Screenshots `docs/admin-design-system/phase-2/` (local DB; TEST-OPS Egypt rows inserted into the disposable DB only) |
| Known limits (not faked) | OPEN | Request-form rows other than Egypt/Umrah have no owner on `/dashboard/operations` → «يظهر في مساحة العمل»; ACCOUNTANT has no deadline data → no red for that role; Umrah travel date is the customer's provisional preference |
| Codex review | SKIPPED (owner decision 2026-10-31) | Codex usage limit; owner chose to proceed without it |
| Real Android device, staging | NOT VERIFIED | no device, no staging access/approval |

| Phase 3: Egypt Case Workspace | VERIFIED (local) | Branch `feat/admin-egypt-workspace-20261031` (stacked on Phase 2). `/admin/egypt`: `GET /contact-requests/egypt/queue` with view/stage/operational filter/assignee (mine, unassigned, or a colleague seen in results)/entry/travel from–to/search; alert counts (تجاوز موعد الإنجاز، متأخر أو عاجل، سفر خلال N أيام، بلا موظف) apply the server filter. Case tab «الموافقة الأمنية» (`/admin/cases?requestId=…&tab=egypt`, Egypt requests only) mirrors the back-office panel and calls only the existing transitions (priority/dueAt, approval, travel date + reason, tickets, flight details, circular start/upload, receipt resend). Nav item for SUPER_ADMIN/ADMIN/EMPLOYEE = backend `EGYPT_WORK`. No new state, rule, endpoint or permission |
| Phase 3 tests | VERIFIED (local) | `admin-egypt-workspace.spec.ts` 3/3: request created via the public intake API; row content = server stage/next action; stage/assignee filters; row opens the tab; approval before payment refused by the server (`NOT_RELEASABLE`, message shown, state unchanged); travel date, priority/dueAt, flight details saved and audited (`EGYPT_TRAVEL_DATE_CHANGED`, `CONTACT_REQUEST_PRIORITY_UPDATED` with the user); EMPLOYEE works the queue; ACCOUNTANT: no menu item, page shows the server refusal, API 403. Admin suite on a fresh DB 28/28. Screenshots `docs/admin-design-system/phase-3/` (overflow 0 at 390 px) |
| Phase 3 not migrated | OPEN | Egypt alert settings and Egypt pricing administration remain only in the static back-office |

| Phase 4: Umrah Case Workspace | VERIFIED (local) | Branch `feat/admin-umrah-workspace-20261031` (stacked on #149). `/admin/umrah` = Umrah requests from `GET /contact-requests?serviceKind=UMRAH` (server filters: search, status, payment, assignee, package, dates; page filters: stage, package type, alerts; sort: next action first / nearest travel date / newest). Case tab «العمرة»: server `progress` steps, `umrahQueue` next step, blockers, guarantor phone + «إقامة الضامن» status (U1), package type (U2), payment state from the server (U3), per-pilgrim documents and final files, completion blockers; work stays in existing tabs. Groups/packages moved unchanged to `/admin/umrah/groups`. ACCOUNTANT: read-only list, no case link, no groups. No backend change |
| Phase 4 tests | VERIFIED (local) | `admin-umrah-workspace.spec.ts` 3/3: request submitted via the public API with documents; row = server stage/next step; payment/type/assignee filters; tab shows the server's steps in order and state, guarantor, pilgrim documents; full existing workflow receipt → ACCOUNTANT confirms payment → staff accept documents in the UI → execution → final file → server closes it (stage «مغلق», all steps done), audit log with the accountant; EMPLOYEE works requests; ACCOUNTANT read-only and 403 on workflow actions. Fresh-DB admin suite + `umrah-payment-journey` 34/34. Screenshots `docs/admin-design-system/phase-4/` |

| Phase 5: customer UX (Umrah, Egypt) | VERIFIED (local) | PR #151 `feat/ux-umrah-egypt-20261031`: Umrah «يبدأ من» price RTL order; Egypt live «قبل الإرسال: …» hint; floating WhatsApp hidden on phones on the two booking pages. `customer-ux-umrah-egypt.spec.ts` 3/3; before/after screenshots `docs/admin-design-system/phase-5/` |
| Phase 6: security | VERIFIED (local) | `security-umrah-egypt.spec.ts` 6/6 (no session, CSRF origin, payment-link token, role boundaries, payment state rules incl. two simultaneous confirmations → one, audit, passport masking). No product change needed |
| Phase 7: Egypt customer-app journey | FIXED (test) / VERIFIED (local) | `egypt-approval.spec.ts` was stale since `9f236eb` (app stays on the payment screen after the receipt); updated; 4/4 locally |
| Phase 7: Umrah journey to closed | VERIFIED (local) | `admin-umrah-workspace.spec.ts` + `umrah-payment-journey.spec.ts` |
| Old failures (base too) | FIXED in #151 (owner decision 2026-10-31) | `mobile-app.spec.ts:135`, `pricing-progress.spec.ts:153`, `service-journeys.spec.ts:320` — see the scope rows below |
| Stack integrity | VERIFIED | #147 ⊂ #148 ⊂ #149 ⊂ #150 ⊂ #151; base `bd7e3b9` unchanged; no `backend/` or `mobile/` change in the stack; no migration |
| Staging | NOT VERIFIED | not reachable from this environment; real backup + restore and owner approval required first |

| Owner scope decision (2026-10-31): customers see only Umrah + Egypt | DONE (#151) | Website: `/services` catalog filtered to `/umrah` + `/visas/egypt-security-approval` (`web/src/lib/active-services.ts`); Egypt page without other-visa cross-sell or `/visas` breadcrumb; sitemap = home, umrah, egypt, about, contact, track. App was already scoped (`service-view.js`). Nothing deleted: other routes, components, APIs and data stay and open directly. Egypt optional flight-ticket assistance unchanged |
| Real bug found: «طلب بانتظار الدفع» card stayed after the receipt | FIXED (#151 `0a49b05`) | `request-payment.js` re-saved the pending marker when it re-rendered after the upload (since `9f236eb`); now cleared on UNDER_REVIEW/CONFIRMED. Caught by `pricing-progress.spec` once it could run |
| Legacy failing tests (3) + tests hidden behind them | FIXED (tests, #151) | Cause: home tiles removed in `34f75b5`. Kept-but-hidden flows open through the app's own dispatcher (`helpers.ts openKeptAppService`); exchange rate checked on the Umrah chooser; post-receipt assertions follow `9f236eb`; 4 platform3 catalog tests follow the scoped catalog. Locally: `mobile-app` project 33/33 (was 25 pass, 1 fail, 7 not run) incl. full Umrah + Egypt app journeys; `platform3` 118 pass + updated 9/9, remaining local failures = 2 known sandbox-network cases |

| Pre-release review (2026-11-01): only Umrah + Egypt accept NEW applications | DONE (new PR on #151) | Found: the API still accepted flight / work-visa requests from direct links or old apps. `backend/src/modules/service-scope/intake-scope.js` refuses them (403 `SERVICE_NOT_OFFERED`) on POST /contact-requests, intake drafts (create + submit), POST /customer/orders, POST /flight-bookings. Existing requests, staff requests, contact form, Egypt linked flight inquiry and all data unchanged. `PUBLIC_INTAKE_SCOPE` unset = UMRAH,EGYPT_CLEARANCE, `ALL` = everything (tests). Local: `publicIntakeScope.test.js` 6/6; backend 1066/1067 (+ contactRequests 8/8 with CI env); production default: Umrah/Egypt e2e 18/18, Egypt app journey 4/4 |
| Android QA APK | BUILT (CI) | Run 41255293960 on `7697ceb`, artifact `Nasaem-AlHaramain-release-apk` (expires 2026-12-01), stable QA key, staging API. Not distributed. Real-device test NOT DONE |
| Staging | NOT VERIFIED | Network policy blocks staging / production domain / vercel.com from this environment. Backup + restore per `docs/RELEASE-91-RAILWAY-RUNBOOK.md` §2–3 still required |
| Vercel | BLOCKED (account) | Recommendation: host `web/` on Railway next to the backend; or Vercel Pro / support |

| Real-testing readiness (2026-11-01, phase 2) | DONE (docs + read-only tool, #152) | `docs/release/REAL-TESTING-READINESS-ar.md`: merge plan #146–#152 (no migrations in #147–#152), APK link + install steps, local restore-drill rehearsal PASS (exit 0, 65 migrations, 0 missing files), Railway config/cost estimate, price inventory (SAR→SDG rate missing — not invented), WhatsApp/email audit, 360px app screenshots (`docs/release/screens/`, overflow 0). New read-only `npm run release:readiness` (`backend/src/scripts/release-readiness.js`, `releaseReadiness.test.js` 2/2: no secret ever printed) |
| Prices are test data (owner, 2026-11-01) | DONE (#152), CI pending | Price confirmation is no longer a release blocker. All prices stay editable in admin («الأسعار والباقات», «التأشيرات»). `backend/src/config/deployment.js`: only NODE_ENV=production with DEPLOYMENT_ENVIRONMENT unset/production is production; `/api/health` → `pricesAreTestData`. Website + admin show a «بيانات تجريبية» strip outside production (`web/src/components/layout/test-data-notice.tsx`); app badge says «الأسعار تجريبية». `release:readiness`: unpriced = warning outside production. Fixed the order-dependent `releaseReadiness` test (failed CI on `54ef785`) — 5/5 |
| Independent Codex review of #147–#152 | BLOCKED (credentials) | Codex CLI installed but not signed in (no `OPENAI_API_KEY`). Brief + command ready: `docs/release/CODEX-REVIEW-BRIEF.md`. NOT a substitute: no Claude-only review has been presented as Codex |
| Staging backup + real restore | NOT DONE — owner | Network policy blocks staging from this environment; commands in the report §3 |

Final Arabic report: `docs/admin-design-system/FINAL-REPORT-ar.md`. Pre-release readiness report: `docs/release/READINESS-REPORT-2026-11-01-ar.md`; manual test checklist: `docs/release/MANUAL-TEST-CHECKLIST-ar.md`.

**NEXT:** owner decisions in the report §8; CI on #151's final SHA.

## Umrah + Egypt only — audit and first fix (2026-10-26, branch `ccr-089babd5-hgh9qj`, base `fix/egypt-intake-staging-20261024` @ `fef0f41` / PR #139)

Scope: Umrah and Egypt security approval only (`docs/CLAUDE_NASAEM_UMRAH_EGYPT_ONLY.md`); other services untouched. Not merged, nothing deployed, no migration, no live data.

| Area | Status | Evidence |
|---|---|---|
| Umrah: 3 types, server SAR/SDG price, guarantor phone, receipt → under review, «جارٍ إصدار التأشيرة/التذاكر», per-pilgrim delivery | EXISTS (earlier sections, #99) | `umrahPackageTypes.test.js`, `umrah-payment-journey.spec.ts` |
| Egypt: air/land variants, server USD+SDG, route defaults, approval → optional agency ticket → travel data → circular, close gate | EXISTS (#100, #128–#137) | `egyptApprovalWorkflow`, `egyptClearanceVariants`, G-04 |
| P1 FIXED — website `/track` travel follow-up diverged from the app and server: over land it asked «هل لديك حجز؟», **required a ticket file** (server: air only) and never collected «منفذ الدخول» (needed for completion, `ENTRY_PORT_MISSING`); by air it had no flight-details fields | FIXED | `web/src/components/sections/egypt-clearance-travel-followup.tsx`: land → entry point (prefilled from the request) + arrival date, no ticket; air → own ticket + optional flight number/airline/times, or agency ticket. E2E `egypt-passport-upload.spec.ts` 6/6 locally (fresh DB, real backend); on the old form the new assertions fail |
| CI on #140 `e341704`: Backend 1034/1035 — `activityLog.test.js` VISA_TYPE_CREATED missing | FIXED (test only, not caused by the web fix) | `logActivity()` is fire-and-forget; the test read the log once before the row was written. It now re-reads for up to 3 s (`7533a35`). CI Backend ✅ on `7533a35` |
| Admin Egypt queue (travel-date order, assignee, payment, next action, 3-day/overdue alerts, documents, filters) | EXISTS | `egypt-queue.service.js` (#128/#134); no change |
| Admin Umrah queue: no next step, created-date order only | FIXED | `backend/src/modules/umrah/umrah-staff-queue.js` → `umrahQueue {nextAction, rank}` on Umrah rows of `GET /contact-requests` only; `/admin/cases` shows «الخطوة التالية» and, with the Umrah filter, sorts «needs action first» (receipt → documents → guarantor phone → execution → delivery → waiting on customer). Tests: `umrahStaffQueue.test.js` 5/5, `staffServiceQueues` (other kinds carry no field), E2E `umrah-payment-journey` 3/3 + `admin-cases-filters` + `admin-workflow` 7/7 |
| PR #135 | REUSED (Umrah parts only) | Took the `/umrah` heading «اختر باقة العمرة» without the long intro, and dropped the app's «لا عرض سعر ولا موافقة لاحقة» hint; prices and inclusions/exclusions kept. Its homepage redesign (all services, removes the multi-service chooser and its tests) was **not** taken: out of scope |
| Umrah preferred travel date (owner decision 2026-10-26: visa only optional; flight/sea required; provisional, not a booking) | DONE | Server `umrah-packages.js resolveUmrahTravel` on `POST /contact-requests` and draft submit: `preferredTravelDate` YYYY-MM-DD, not past (1 day slack), ≤ 730 days; stored `intakeData.umrahTravel {preferredDate, provisional:true}`; empty on a flight/sea package → 400 `TRAVEL_DATE_REQUIRED`, nothing created. **Compatibility:** the new web/app always send the field; an installed older app does not send it at all → accepted and flagged `preferredDateMissing` (staff next step «طلب تاريخ السفر المفضل من العميل»), existing requests untouched (no migration). Website wizard (trip step required for AIR/SEA, note «تاريخ مبدئي وليس حجزًا مؤكدًا»), app intake («موعد السفر» section), admin row + case detail; Umrah queue ties sorted by nearest date |
| P1 FIXED — optional ticket booking after the visas was also offered on flight/sea packages that already include their tickets (would book and price them twice). Owner decision 2026-11-07: **visa-only packages only** | FIXED (local) | `umrah-delivery.js umrahTicketBooking`: not available when `umrahServicesRequired` (adds `ticketsIncluded`); `POST …/umrah/tickets` on such a package → 409 `TICKETS_INCLUDED`, nothing created; an inquiry opened before the fix is still returned (idempotent). Tests: `umrahJourney.test.js` (AIR/SEA before and after services), `umrahJourneyFlow.test.js` AIR journey (409, 0 inquiries, 0 audit rows) — both fail on the old code; `umrah-payment-journey.spec.ts` AIR/SEA: no booking block, VISA_ONLY unchanged |
| P2 FIXED — optional Umrah ticket booking: (1) offered while its booking service (SVC-FLIGHT/SVC-FERRY) was missing or switched off, then refused with 409; (2) no confirmation to the customer (the Egypt flight inquiry sends one) | FIXED (local) | (1) `umrah/umrah-ticket-services.js` reads the active booking services once per customer page (phone tracking list, account list and detail) and `umrahTicketBooking` hides the booking (`serviceAvailable: false`); the lookup is not sent to the customer; the endpoint opens an inquiry only on an **active** service, else 409 `BOOKING_SERVICE_UNAVAILABLE`. Staff views are unchanged. (2) The inquiry is created with `pendingConfirmationCreate` (WhatsApp + e-mail rows, minimal text: reference + service) and `sendRequestConfirmations` runs after commit (reconciler as backup). Tests: `umrahJourney.test.js`, `umrahJourneyFlow.test.js` (service off → hidden on tracking and account, 409, 0 inquiries; back on → offered; exactly one REQUEST_CONFIRMATION row) — fail on the old code |
| Tests | VERIFIED (local) | Backend full suite 1044/1044 on a fresh test DB (the rate-limit test needs CI's env, passes 8/8 with it); `umrahPackageTypes` +3 tests, `umrahStaffQueue` 6/6; mobile unit 128/128; Playwright on a fresh seeded DB 32/32 (`umrah-payment-journey` 3/3 with the date rule, `service-journeys`, `mobile-app`, `pricing-progress`, `egypt-passport-upload`, `admin-cases-filters`) |
| Real Android device, staging | NOT VERIFIED | no device, no staging access/approval |

| QA APK `b8cd2f9`: Umrah screen «اختر باقة العمرة» + «غير متاحة للحجز حاليًا», no package | ROOT CAUSE (code verified; staging data NOT VERIFIED) | The app books Umrah only at a FIXED price (`pricing-view.js fixedPricing`: `pricingMode === "FIXED"` and `basePrice > 0`). On a freshly seeded DB `/services/public/packages` returns SVC-UMRAH-VISA / -SERVICES / -GROUP all `QUOTE`, and SVC-UMRAH-AIR / -SEA are **inactive, QUOTE, 0** (`setup-umrah-packages.js`, no invented price) → no bookable package → that message. The QA APK talks to `https://adaptable-quietude-staging.up.railway.app/api` (`mobile/www/js/config.js`); this environment cannot reach it (proxy 403), so the staging rows were not read. Activation is an owner step (back-office → العمرة: set each type's approved FIXED SAR price, activate AIR/SEA; SDG appears only with an active SAR exchange rate) |
| App: load failures were not told apart | FIXED | `umrah-view.js umrahLoadState`: NETWORK / API_ERROR (with the HTTP code) → own message + «إعادة المحاولة», never «غير متاحة للحجز»; NONE (nothing published); UNPRICED (published packages listed, disabled, «لم تُحدِّد الوكالة سعر هذه الباقة بعد»); READY. Unit 129/129; E2E `mobile-app` «customer app: Umrah packages» 2/2 (offline → retry → 502 → retry → real answer; unpriced listed; three types at fixture FIXED prices with SAR + server SDG; AIR refused without the preferred date, then sent; request in the staff Umrah queue with the date). Fresh-DB Playwright 34/34 |

| CI Playwright on `b8cd2f9`: 1/132 — `mobile-app` «back-office … audits an exchange rate» | FIXED (test only; not caused by this PR) | Same root cause as `activityLog`: the FX history is read from the activity log, written fire-and-forget, so the page's reload right after saving can miss the newest row. The test now reloads until the row is there (6/6 locally). **Product note (exchange rates, out of this PR's scope):** awaiting `logActivity` in `flights.controller.js` (rates update) would make the history consistent immediately |

| Approved Umrah prices (owner 2026-10-28): VISA 795, AIR 3500, SEA 2650 SAR per pilgrim, FIXED, active | READY — NOT APPLIED ON STAGING | Staging unreachable from this environment (proxy 403, no admin credentials), so nothing was written there. `backend/src/scripts/activate-umrah-pricing.js` (admin `PATCH /api/services/:id`, only these 3 codes, dry run by default, refuses non-staging hosts, no secrets printed, re-reads + checks the public catalog). Rehearsed on a fresh seeded DB: before QUOTE/1200, QUOTE/0 inactive ×2 → saved + public, rerun idempotent. Runbook `docs/umrah-staging-activation.md` (descriptions to confirm: tickets round trip / baggage) |
| E2E at the approved prices | VERIFIED (local) | `mobile-app` «customer app: Umrah at the approved prices»: exact SAR prices + server SDG on all three cards, no «يبدأ من»/quote wording; 1/2/3 pilgrims → totals 795 / 7,000 / 7,950 SAR shown and stored on the invoice; double tap → one request; guarantor, documents, preferred date stored; `/admin/cases` Umrah filter shows next step + date, request opens with guarantor and date |

**NEXT:** owner runs the activation script on staging (or gives this environment access), then installs the QA APK and tests on a device.

## Egypt security approval — complete customer & staff workflow (2026-10-19, branch `feat/egypt-approval-workflow-20261019`, stacked on `feat/mobile-home-concept-c-20261019` `8794eb2` / PR #127)

| Item | Status / evidence |
|---|---|
| Migration `20261019090000_egypt_approval_workflow` (additive; typed versioned files `DeliverableKind`, canonical `travelEntryDate` + schedule revision, `TravelReminder`, `PaymentReceipt`, linked requests, document quality hints; exception-safe backfills) + capability `egypt-approval-workflow-v1` | VERIFIED on disposable DB (malformed-date backfill checked by hand). NOT applied to staging/production |
| Approval issuance (dated, per-traveler, file verified on disk before status), versions/supersession, circular processing + PDF-only upload (needs approval + complete travel preparation), staff ticket upload, staff travel-date edit with reason + audit | `egyptApprovalWorkflow.test.js` 15/15 |
| 3-day staff reminders (09:00 Africa/Khartoum, URGENT when closer, deduplicated, superseded on date change, cancelled on close, revision-checked under lock, reconciler for backfilled dates); notification text with entry/approval/circular/missing | `egyptApprovalRules.test.js` 7/7 + workflow tests |
| Paid receipt «إيصال سداد» (not a tax invoice) created atomically with payment confirmation, PDF (pdfkit + Amiri OFL, RTL checked by rendering), e-mail outbox with retries/UNCERTAIN/SKIPPED, audited staff re-send, ownership-scoped downloads | `egyptReceiptAndFlight.test.js` 12/12 (capture transport only — no real e-mail) |
| Linked flight booking inquiry (one per approval, QUOTE, no fare/PNR), repair pass; passport device hints (sanitized) and Egypt signal-only OCR | same file |
| Admin: Egypt tab (queue / travel schedule, filters, next action) + request workspace | `egyptAdminDashboard.test.js` 2/2, staff admin suites |
| App: 3 steps, passport camera/upload with preview + layered checks, invoice e-mail, flight question, six-step timeline, files, «تجهيز السفر والتعميم» | mobile unit 119/119; `web/e2e/egypt-approval.spec.ts` 4/4 local (browser bundle, NOT a device) |
| Backend full suite | 944/944 local before the mobile milestone |
| Codex reviews | plan + 4 code reviews; findings fixed (see PR) |
| Real Android device, real e-mail provider, staging | NOT TESTED / BLOCKED (no device, no mail credentials, no staging approval) |

## Mobile customer journeys — Concept C and simplified flows (2026-10-19, branch `feat/mobile-home-concept-c-20261019`, base `integration/phase2-completion-20261017` `40e928f`)

Claude Code implemented; Codex reviewed through MCP (read-only tools only, no `codex_implement`).

**VERIFIED**
- Home: Concept C bento (`faedc31` cherry-picked), Umrah card listing the published kinds with their fixed SAR price and the server's SDG (tap opens that package), Egypt card with both entry prices (USD + server SDG), live service count, hotels hidden, white 4-tab navigation.
- Request form: one «المتطلبات» screen (traveller cards with their own passport slots, guarantor/request documents, contact, agency questions, fixed total + explicit confirmation beside the send button). Payload to `POST /contact-requests` unchanged.
- Umrah and Egypt bookable only at a fixed price on every path (home, services list, preselection, drafts); no quote fallback. Fixed-price services show Choose → Requirements → Pay → Track, never quote copy.
- Payment: «إرسال إشعار التحويل», resume kept after «سأحوّل لاحقًا», no receipt upload when no account exists for the currency.
- Tracking: customer moments (request → payment → issuing → ready), the customer's own task first, every server stage under «تفاصيل كل المراحل».
- First launch: sign in or «المتابعة كزائر» (remembered); biometric accounts lock after 5 min idle/background; pinch-zoom allowed; focus moves to each screen title.
- Codex: gap review + plan review + 9 code-review rounds; 24 confirmed findings fixed; final round on `1abc29b`: no confirmed findings.
- Mobile unit tests 109/109, `npm run check` ok; web typecheck ok.
- Playwright `mobile-app` project (mobile-app 11, service-journeys 6, pricing-progress 5) on a fresh disposable PostgreSQL + real backend: **22/22 on `1abc29b`**.
- Full CI e2e command (all 4 projects) on `93a0b35`: 109/110; the one failure (`mobile-web` flight-search, website code this branch does not touch) passed 2/2 on rerun.
- Real-backend screenshots (welcome → home → Umrah → payment + receipt → guest OTP tracking → Egypt) at 360/390 px and 130% text: no horizontal overflow, no page errors; a real-stack run found and fixed the "receipt in while documents are reviewed" tracker state.

**NOT TESTED / BLOCKED**
- Android APK not built here: `dl.google.com` (Android SDK) is blocked by this environment's network policy. The repository's `android-apk.yml` builds the signed QA APK on the pull request.
- No real-device test; screenshots are Chromium renders of the web bundle.
- Hotels e2e journey removed: hotel discovery was already hidden on the base branch by agency decision (now asserted absent instead).

**Owner decisions / follow-ups**
- Staging data: set FIXED prices on the Umrah packages and Egypt variants in the back-office (seeded as QUOTE → shown as unavailable).
- Server copy (cross-surface, not in this branch): after payment confirmation it says «تم قبول الدفع، بانتظار بدء التنفيذ»; Egypt execution says «جارٍ استخراج الموافقة الأمنية» instead of «جاري إصدار الموافقة».
- Egypt travel plan is still a post-payment customer step (collecting it at intake changes the staff workflow).
- Customer passport OCR (today staff-only) could prefill traveller names.

**NEXT:** review the PR into `integration/phase2-completion-20261017`, install the QA APK from its workflow run, real-device check at 360/390 dp and 130% font.

## Issue #98 — homepage service selection (2026-10-17)

| Item | Status | Evidence |
|---|---|---|
| One mobile-first homepage chooser for Umrah, security approval, visas, flights, ferries, hotels and offers; no duplicate service/package sections | VERIFIED | `BookingSearchWidget`; homepage keeps one `#start-request`; Playwright Android-width/RTL/no-overflow check |
| Selected type shows the backend catalog price and public required documents; an unpublished FIXED price is never guessed and disables booking | VERIFIED | Browser fetches `/services/public`, `/services/public/packages` and the selected requirements endpoint; mocked API acceptance test covers `1,250 SAR`, per-traveler pricing, passport requirement and unavailable FIXED pricing |
| Direct guest start; existing dedicated service routes reused | VERIFIED | Family visit, Egypt security approval and ferry link assertions; guest copy shown; no registration gate added |

Local results: web typecheck ✅, ESLint ✅, production build ✅ (`NODE_ENV=production`), targeted homepage Playwright **6/6**. Full CI and deployment NOT TESTED; no merge or deployment performed.

## DONE (verified)

| Item | Evidence |
|---|---|
| PR #87 — explicit FIXED/QUOTE pricing, server-recomputed total + price snapshot, no quote stage for FIXED, payment locked until documents approved, admin config (back-office + Next.js), `/track` parity, interactive progress circles, Egypt task `systemKey`, test-only `PUBLIC_CONTACT_RATE_LIMIT` | PR #87 body; `docs/WORKFLOW-POLICY.md`, `docs/SERVICE-ACCEPTANCE.md` |
| PR #88 — a confirmed fixed total must also confirm its currency; app review refreshes the currency after `PRICE_CHANGED` | reviewed diff; `pricingModes*.test.js`, `mobile/tests/pricing-view.test.mjs` |
| PR #89 — `pendingReview: "false"` no longer becomes `true` (string truthiness); invalid flags rejected | reviewed diff; only caller (back-office) sends a real boolean; `paymentSettlement.test.js` |
| Audit-log race: airline create/update/delete now write the audit entry before responding | `activityLog.test.js` failed once in the full run (`AIRLINE_DELETED` missing), 5/5 green after the fix |
| Rollback check: `fixed-pricing-v1` capability required once the pricing migration is applied; existing FIXED requests named | `backend/src/release/compatibility.js`, `release-compatibility.json`, `rollbackSafety.test.js` |
| Railway staging plan (no live action) | `docs/RELEASE-91-RAILWAY-RUNBOOK.md` + `scripts/release-restore-drill.sh` |
| Website flight search says results are not instant bookings | `web/src/components/sections/flight-search-client.tsx` |
| Migrations `20261014090000_case_task_system_key`, `20261014100000_explicit_pricing_mode` are additive | upgraded a DB at the previous schema with data in place: Egypt tasks keyed, manual tasks untouched, existing items stay `QUOTE`, invoices unchanged |

## Test results on `claude/release-integration`

| Suite | Result |
|---|---|
| Targeted (pricing, payments): `pricingModes.test.js`, `pricingModes.unit.test.js`, `paymentSettlement.test.js` | 44/44 |
| Backend full (`node --test`, fresh isolated PostgreSQL), before the airline fix | 850/851 — the one failure is the audit race fixed above |
| Backend full, after the airline fix (fresh DB) | **851/851** |
| Mobile unit (`mobile/tests`) | 74/74 |
| Mobile JS syntax check (`npm run check`) | ok |
| Web typecheck / lint / `next build` | ok / ok / ok |
| Back-office copy sync check | ok |
| Playwright, all projects (Chromium, local backend on this branch) | **87/87** |
| GitHub Actions run 507 on `5098dba` | Playwright E2E ❌ 86/87: `platform3` "Security approvals" raced its own upload (test waited for text already on the page). Test fixed in `5c9ca08` (waits for the 201 upload response); passes locally |
| GitHub Actions on `5c9ca08` and `19387de` | all check suites completed with no failure (the Playwright test fix is green in CI) |
| **GitHub Actions on `ca2461f`** (release candidate code head; later commits change `TASKS.md` only) | **Backend tests ✅, Frontend typecheck + build ✅, Playwright E2E ✅, PostgreSQL backup + restore drill (synthetic) ✅, build-apk ✅** |
| **GitHub Actions on `a65b275`** (current code head: drill hard-fail + CI drill steps) | **Backend tests ✅, Frontend typecheck + build ✅, Playwright E2E ✅, PostgreSQL backup + restore drill ✅ (incl. the release drill: passes on the clean dump, fails as required on a FIXED dump), build-apk ✅** |
| Vercel status on #91 | ❌ "Account is blocked" — Vercel account issue, not code; owner must resolve in Vercel |
| Rollback guard (`rollbackSafety.test.js`, `startupGuard.test.js`) incl. new fixed-pricing case | 24/24 (local, disposable DB) |
| `scripts/release-restore-drill.sh` on a synthetic `main`-schema dump | applies 11 migrations; counts and payment total unchanged; all items `QUOTE`; rollback-check exit 2 (roll-forward only, expected); uploads check 0 missing; refuses non-local hosts. **Synthetic only: not evidence of a real staging backup.** |
| Drill is now a hard pass/fail (owner review on #91, 2026-10-12) | exits non-zero on: changed counts/payment total, any FIXED item or request, rollback-check exit ≠ expected (default 2), missing upload files, or no uploads archive (unless `DRILL_ALLOW_NO_UPLOADS=1`, CI only). `releaseDrillChecks.test.js` 5/5; local runs: clean → 0, FIXED → 1, no uploads → 1, wrong rollback exit → 1. CI backup job now runs the script twice (must pass / must fail on a FIXED service) |

## Egypt variants: bookable only at a published fixed price; website chooser (2026-10-12, `b280a95`)

| Item | Status | Evidence |
|---|---|---|
| Website variant chooser before traveler details and documents | DONE | `web/src/components/sections/egypt-clearance-booking.tsx` + `egypt-security-approval/page.tsx` (catalog not cached): both cards, each with its configured price; the form (traveler, passport) mounts only after choosing; the original item's single price is no longer shown |
| Only an active FIXED-priced variant can be booked; otherwise «غير متاحة للحجز حاليًا»; no quote fallback, no legacy routing | DONE | Server `egyptVariantBookingError`: inactive/QUOTE/unpriced → 409 `EGYPT_VARIANT_UNAVAILABLE`; no confirmed total → 400 `FIXED_TOTAL_REQUIRED` (both `/contact-requests` and draft submit). App and website list both variants; unconfigured ones disabled with «غير متاحة للحجز حاليًا», no form, no fallback to `VISA-EGYPT-CLEARANCE`. Existing orders untouched (no data change); old APKs still post to the original item, which the server keeps accepting (preserves their in-flight bookings) |
| Flow: variant + price → travelers/documents → confirm total once → payment (account details + receipt) → no quote approval | VERIFIED | App: `mobile-app.spec.ts` «Egypt variants» (both) + `service-journeys.spec.ts` Egypt journey now on the fixed air variant (no staff quote, no approve button, receipt → under review → accepted → execution → delivery → travel plan). Website: `egypt-passport-upload.spec.ts` (both variants submitted FIXED + approved invoice + entry method stored; air → `/track` payment step with account details, copy, receipt → `UNDER_REVIEW`; price changed after display → 409, new total shown, re-confirmed) |
| Unconfigured catalog tested | VERIFIED | Backend `egyptClearanceVariants.test.js` (inactive / QUOTE / no total refused, nothing created; hidden from catalog); app «Egypt, unconfigured catalog»; website «unconfigured catalog»; mobile unit `egypt-view.test.mjs` |

Local results: backend Egypt/pricing/intake/workflow/progress/CSRF suites 145/145 (fresh DB); mobile unit 81/81; Playwright website Egypt 6/6 + app 10/10; web tsc/eslint ok. Service journeys + platform3 + home entry: 56/58 in the full run; the Egypt journey failed because the **app's request screen only offered the travel plan for the exact original code** (variant requests had no «بيانات السفر والتعميم» button) — fixed (app `requests.js`, website `egypt-clearance-travel-followup.tsx`, website routes for the variant codes); the Egypt journey and the one serial test that did not run then passed (1/1 + 1/1). Latest-head CI on `a4782a4` (run 38301165664): Backend tests ✅ (first attempt 1/872 failed, not reproducible locally at 872/872; the single re-run passed), Playwright E2E ✅ (incl. the Egypt journey that failed on `b0aacff`), Frontend typecheck + build ✅, PostgreSQL backup + restore drill ✅, build-apk ✅. Vercel ❌ — account blocked (not code).

## Egypt clearance (موافقة حربي) — real-device feedback (2026-10-12)

| # | Feedback | Status | Evidence / remaining gap |
|---|---|---|---|
| 1 | Variant + entry method first, each with its configured price | DONE (app) | Two visa types `VISA-EGYPT-CLEARANCE-AIR` «موافقة حربي — دخول بالطيران» and `-BORDER` «… دخول عبر المعبر», each priced in the back-office (pricing mode, price, currency, unit). The app's Egypt screen lists the published variants with their own price (fresh catalog), or «يُحدَّد السعر بعد مراجعة الطلب» when unpriced; the service-info page shows the variant prices instead of the original item's single price. **No price is invented:** `prisma/setup-egypt-clearance-variants.js` creates them INACTIVE and unpriced; without active variants the app keeps the original item. |
| 2 | Variant → travelers → documents → confirm total → payment → receipt review → processing → delivery; no quote stage for fixed price; existing orders preserved | VERIFIED | Existing fixed-price engine (server recomputes, approved invoice, no QUOTE stage); Egypt rules (travel plan, progress, completion) recognise the variants. Existing requests and the original `VISA-EGYPT-CLEARANCE` untouched (no data migration). `backend/tests/egyptClearanceVariants.test.js`: AIR and BORDER each end to end (payment → receipt «under review» → confirm → documents → execution → delivery, travel plan follows, accepted price unchanged) |
| 3 | `[object Object]` in the entry-method dropdown | FIXED | App rendered `{value,label}` options as strings (all SELECT questions). Now label shown, stable value submitted (`mobile/www/js/egypt-view.js` `selectOptions`). Server records the entry method (`intakeData.egyptEntryMode` + the answer) from the variant and refuses a contradicting (`ENTRY_MODE_MISMATCH`) or unknown value such as `[object Object]` (`ENTRY_MODE_INVALID`), on `/contact-requests` and draft submit |
| 4 | FAQ below the flow / collapsed | DONE (app) | Compact header → variant chooser with prices → form → FAQ in a collapsed «مساعدة: الأسئلة الشائعة» |
| 5 | Payment: account details, copy, image/PDF receipt together; upload = under review | VERIFIED (earlier) | Payment-step rows above; Egypt variants reuse it |

Tests: backend `egyptClearanceVariants.test.js` 5/5 (catalog prices per variant; AIR and BORDER end to end; tampered total / other variant's price / wrong currency → 409, nothing created; entry-method mismatch and `[object Object]` refused) + related suites (Egypt, pricing, intake, workflow, progress) 134/134 on a fresh DB. Mobile unit 80/80 (`egypt-view.test.mjs`). App browser `mobile-app.spec.ts` 10/10 and website Egypt + service journeys (incl. Egypt clearance) + pricing-progress 14/14 (local), incl. new «Egypt variants» (both variants priced in admin, chosen first, total confirmed, FIXED + approved invoice + entry method stored) and the dropdown regression.

**Required outside code (not done, owner):** (a) deploy this backend (no migration); (b) run `node prisma/setup-egypt-clearance-variants.js` once on the target DB (creates 2 inactive visa types + copies requirements; additive), then in الإدارة → التأشيرات set each variant's fixed price/currency and activate it; (c) a new APK. **Staging compatibility (NOT TESTED live; Railway unreachable from here):** the last recorded staging build `f2616659` has no pricing fields in the public catalog (pre-#87), so even with variants an old backend cannot price them; the new app falls back to the original item there. **Website gap:** the website Egypt page still uses the original item (its dropdown already showed labels); variant selection on the website is not implemented.

## Android staging blocker: registration refused with CSRF_REJECTED (2026-10-12)

- **Root cause (VERIFIED in code):** the app (Capacitor 8.5.3, `CapacitorHttp` enabled) sends every request through the native HTTP stack: no `Origin`, `Referer` or `Sec-Fetch-Site`, and a global native cookie jar (`CapacitorCookies`, ACCEPT_ALL) that replays any session cookie the API set (`customerAccessToken` after sign-in/registration, `trackingAccessToken` after a phone-code sign-in). With such a cookie stored, a write without a Bearer token (registration, sign-in, tracking code request) is cookie-carrying, so `csrf.middleware.js` requires provenance; with no provenance header and no `X-Requested-With` it answers 403 «تم رفض الطلب لأنه لم يصدر من صفحة موثوقة…». Same middleware on HEAD and on the build staging last ran (`f2616659`).
- **Fix (app only, CSRF unchanged):** `mobile/www/js/api.js` sends `X-Requested-With: com.nasaemalharamain.app` on every API request (fetch and the XHR upload path). This is the existing custom-header rule; an untrusted/`null` Origin, cross-site fetch metadata or a foreign Referer still win over it. `https://localhost` (the WebView page origin) is **not** trusted and need not be: the app never sends it. No wildcard, no new trusted origin, no route exemption.
- **Tests:** `backend/tests/nativeAppCsrf.test.js` (app request shape with replayed cookies registers; same request without the header → 403; header + `https://evil.example` / `null` / `https://localhost` / cross-site / foreign Referer → 403; tracking code request with/without header) + `csrfProtection.test.js`: 9/9 (fresh DB). `mobile/tests/api-headers.test.mjs` 1/1; mobile unit 77/77; app browser journeys (`mobile-app.spec.ts`, `pricing-progress.spec.ts`, Chromium, local backend) 13/13 with the header (CORS preflight ok).
- **Needed to fix staging:** a **new APK** built from this branch (installed `efa3bc7` APKs keep failing whenever a session cookie is stored). **No backend deployment and no staging configuration change** are needed for this fix. NOT TESTED on a real device or against live staging: this environment cannot reach the Railway host (proxy 403), so the deployed backend version could not be read.

## Owner requirements — status (reconciled 2026-10-12 on `claude/release-next`)

| # | Requirement | Status | Evidence / remaining gap |
|---|---|---|---|
| 1 | Fixed price: confirm the shown total once, then payment; no quote approval | VERIFIED (app, website service wizard, `/track`) | Server recomputes the total; mismatch → 409, nothing created; FIXED → approved invoice, no QUOTE stage, quote/approve refused (`pricingModes.test.js` "…with no quote stage", "a total that differs…", "payment after document review…"; `intakeDraftPricing.test.js`). App: `pricing-progress.spec.ts` fixed-price test. Website: `website-fixed-price.spec.ts` + `website-fixed-price-real.spec.ts` (real backend: reprice → 409 → re-confirm; then `/track` has no QUOTE circle, no approve button, payment amount shown). **Gap:** website hotel/ferry forms have no fixed-total step (a FIXED item there falls back to QUOTE, never charged unseen). |
| 2 | Quote-required: explicit pricing mode, version-checked approval | VERIFIED | `pricingMode` enum, default QUOTE, set in back-office/Next.js; approval needs the exact `invoiceVersion` (`QUOTE_VERSION_REQUIRED` / `QUOTE_CHANGED`, `workflow-policy.js`). Tests: `pricingModes.test.js` "the agency quotes and the customer approves the exact version", "empty-body approval refused"; `pricing-progress.spec.ts` quote-required; `admin-workflow.spec.ts` "website /track: … stale or repriced approval is refused in Arabic". |
| 3 | Interactive service-specific progress circles, accurate states | VERIFIED (app); **FIXED NOW (website `/track`)** | Website previously built its own timeline in the browser (could disagree with the server, not tappable). Now renders the server's `deriveRequestProgress` steps as an accessible tab list with status line and action button. `website-payment-step.spec.ts` (QUOTE: one current stage, tap/Home key, action focuses the approve button, after receipt PAYMENT done / PAYMENT_REVIEW current) and `website-fixed-price-real.spec.ts` (every circle equals the server's state, no QUOTE stage). App: `progress-circles.test.mjs`, `progress-view.test.mjs`, `pricing-progress.spec.ts`. |
| 4 | Payment: amount/currency, bank, holder, copyable number, image/PDF receipt together; receipt = under review | VERIFIED | See the payment-step row above (`website-payment-step.spec.ts`, `mobile-app.spec.ts`). |
| 5 | Per-traveler requirements; one complete staff request workspace | VERIFIED | Per-traveler checklist and uploads (`mobile-app.spec.ts` family visit + replaced document; Umrah pilgrims); per-traveler deliverables and delivery gate (`admin-workflow.spec.ts` "/admin/cases «سير العمل»: … per-traveler files, completion"). Next.js `/admin/cases` workspace: overview, workflow (price, receipt accept/reject, execution, publish files), travelers, documents, tasks, provider, notes, activity. Payment review also has its own queue (`/admin/payment-review`). |

Local runs for this reconciliation: website/platform3 Playwright project 55/55 (incl. `admin-workflow`, `platform3`, website pricing/payment specs); web tsc/eslint ok. CI pending on the pushed head.

## Service flow: Umrah section, Egypt approval, direct payment, admin queues (2026-10-13, branch `ccr-6f320531-vdqix0`, based on `claude/release-next`)

Not merged, nothing deployed, no live data touched. Two **additive** migrations: `20261015090000_request_payment_access` (2 nullable columns + unique index), `20261015100000_umrah_guarantor_residence` (requirement rows: Umrah personal photo **deactivated, never deleted**; «إقامة الضامن» added once where missing).

| Item | Status | Evidence |
|---|---|---|
| Unified flow: service → applicant → details → documents → summary + final price → **payment straight away** (amount, account in that currency, receipt) → submit for review → confirmation with number, request and payment status | VERIFIED (website Umrah/visa wizard, website Egypt form, app intake) | Request-scoped payment token returned on creation (`POST /contact-requests` and draft submit) for FIXED requests; stored as SHA-256 hash, 72h, opens only `GET /contact-requests/:id/payment-access` and `POST …/payment-access/receipt`. `paymentAccess.test.js` 5/5, `intakeDraftPricing.test.js`; e2e `umrah-payment-journey.spec.ts`, `egypt-passport-upload.spec.ts` (BORDER pays on the spot), `pricing-progress.spec.ts` «payment open: straight to the payment screen» |
| Receipt ≠ paid: status «بانتظار مراجعة التحويل» (`UNDER_REVIEW`); only ACCOUNTANT/ADMIN confirm; audited with amount/currency/status change; staff notification linked to the request | VERIFIED | `paymentAccess.test.js` (employee 403, accountant 200, audit row, notification `contactRequestId`) |
| Duplicate submissions | VERIFIED | Website wizard now sends one `submissionKey` per form + in-flight guard (app already did); retry returns the same request with a fresh token, old token stops working (`paymentAccess.test.js`, `website-fixed-price.spec.ts`, e2e double-click in `umrah-payment-journey.spec.ts`) |
| Umrah as its own section | VERIFIED | `/umrah` uses the intake wizard on Umrah packages (documents, final price, payment) instead of the contact-only form; Umrah visa types removed from `/visas`, homepage visa list, wizard visa list and the app's visas hub (`platform3.spec.ts`, `service-view.test.mjs`). Existing Umrah requests untouched |
| «إقامة الضامن» instead of the personal photo (Umrah only) | VERIFIED | Migration + seed; `umrahGuarantorRequirement.test.js` 6/6; checked on a DB with existing data and on a fresh DB; other packages keep their photo |
| Prices SAR + SDG, admin-managed, no default rate | VERIFIED (existing + review line) | Prices come from the catalog (admin); SDG shown only from the agency's active FX rate (`fxRateToSdg`), otherwise «غير متاح حاليًا» (`pricing-view.test.mjs`). Seed's initial Umrah package prices are dev seed values only (QUOTE until the admin sets FIXED) |
| Egypt form | VERIFIED (most was already done on `claude/release-next`: variants, `[object Object]`, entry method, FAQ) | Website form now shows a review of the data before sending and goes straight to payment |
| Admin: Umrah / Egypt queues, receipt, statuses | VERIFIED | `GET /contact-requests?serviceKind=UMRAH|EGYPT_CLEARANCE` + case-workspace filter, service and payment chips; payment-review queue links the latest receipt (`staffServiceQueues.test.js` 2/2) |

PR: **#94** (`ccr-6f320531-vdqix0` → `claude/release-next`). Owner approval covers opening the PR, verifying and fixing only — no merge, no deploy, no live data.

Follow-up on owner review (2026-10-13):

| Item | Status | Evidence |
|---|---|---|
| Payment token security | VERIFIED | Scoped to one request (another request's token → 404); expires (72h, expired → 404 `PAYMENT_ACCESS_INVALID`, nothing changes); header only (query string refused); hash never returned. Cannot confirm/reject a payment, open the staff detail, document files or tracking routes (all 401, as header or as Bearer). Summary exposes payment facts only (no documents, travelers, phone, passport, file names). Receipt upload: file required, type checked (text → 400), refused once under review/confirmed (409) and on a closed request; only ACCOUNTANT/ADMIN confirm. `paymentAccess.test.js` 9/9 |
| Refresh during payment: no duplicate, clear way to finish | VERIFIED (fixed a real gap) | Website: after a submit the server-draft token was still stored, so a refresh offered «متابعة الطلب» and could resend the request → now dropped; the pending payment is kept per tab and a refresh returns to the payment step («طلبك محفوظ مسبقًا ولن يُرسل مرة أخرى»), same for the Egypt form. App: pending payment kept on the device, home screen card «طلب بانتظار الدفع» until finished or expired. e2e: `umrah-payment-journey.spec.ts` (reload → resumed, still 1 request), `pricing-progress.spec.ts` (reload app → resume → receipt, 1 request); unit `experience-core.test.mjs` |
| New Umrah packages inherit «إقامة الضامن» | VERIFIED | Created (or moved into an Umrah category) in the same transaction; other services untouched; a deactivated one is not re-added. `umrahGuarantorRequirement.test.js` 9/9 |
| Migrations on a DB with old requests and documents | VERIFIED (local) | DB built with the base code `eee34d1` (migrations + seed) + Umrah/family requests whose documents point at the photo requirement, receipts, invoices. After this branch's migrations: requests 5, documents 15, travelers 5, invoices 2 identical field by field; no requirement deleted; 0 dangling document→requirement links (3 documents still linked to the now-inactive photo requirement); staff API: every old request 200, every file downloaded (15/15), Umrah queue lists them; token hash never returned. `scripts/release-restore-drill.sh` on a dump of that data + uploads archive: verdict pass (counts/payment total unchanged, 0 missing files, rollback-check to `eee34d1` exit 2 = roll-forward only, as designed) |

Local results on `23e96be` (disposable PostgreSQL 16): backend full **891/891**; mobile unit **84/84**; Playwright, all four CI projects in one run (`mobile-web`, `mobile-frontend`, `platform3`, `mobile-app`) **96/96** — includes the «homepage Services grid: Family Visit card» test that failed once earlier (73/74), now green in the full run; web tsc/eslint ok.

GitHub Actions (PR #94):
- `23e96be` and `b81ec67`: Backend ✅, Frontend ✅, backup/restore drill ✅, build-apk ✅, **Playwright ❌ 95/96** — the new `umrah-payment-journey.spec.ts` used a non-exact heading locator («اختر الباقة» also matched the page h1 «اختر الباقة وأرسل طلبك»; strict-mode violation in CI, passed locally only because the h1 rendered alone first). Fixed in `3cd1a01` (exact locators, also for «تم استلام طلبك»).
- **`3cd1a01`: Backend tests ✅, Frontend typecheck + build ✅, Playwright E2E ✅, PostgreSQL backup + restore drill ✅, build-apk ✅.** Vercel ❌ «Account is blocked» (account issue, not code; same on #91/#92).

NOT TESTED: real Android device, live staging/production (no access, no approval). (The earlier gaps — reload during the website payment step, new Umrah packages without «إقامة الضامن» — are fixed above.)

## Registration signs the customer in straight away (2026-10-13, `claude/release-next`, PR #92 merged into `claude/release-integration` as `4c32651`)

| Item | Status | Evidence |
|---|---|---|
| Root cause | VERIFIED | Website (`nasaem-alharamain.com`) and API (`*.up.railway.app`) are different sites, so the `customerAccessToken` cookie is third-party and often blocked: registration succeeded but the account page then got 401 and asked to sign in. Reproduced in e2e by stripping `Set-Cookie`; fails without the fix |
| Website | VERIFIED | Token from register/login kept in `localStorage` (`customer-session.ts`, `exp` checked) and sent as `Authorization: Bearer`; 401 forgets it and returns to login with «انتهت جلستك…»; existing phone (409) offers sign-in with the number prefilled; network loss shows a clear message; double clicks send one request; logout revokes and clears. No OTP exists on registration today — nothing bypassed. `account-registration.spec.ts` 3/3 |
| App | VERIFIED | `startSession` stores the token and loads the customer, goes to the account; existing phone routes to sign-in prefilled. `mobile-app.spec.ts` registration test |
| Backend | VERIFIED | Token-only session from the website Origin works for profile/logout; logout revokes; duplicate phone 409 returns no data. `customerRegistrationSession.test.js` 2/2 |
| CI on `1384019` | VERIFIED | Backend, Frontend, Playwright, backup/restore, build-apk ✅; Vercel ❌ account blocked |

## PR #94 merged with `claude/release-next` (2026-10-13, merge `b37ccee`)

Owner chose: include PR #94 in `claude/release-next` before opening `claude/release-next` → `claude/release-integration`. Only conflict: `web/playwright.config.ts` `testMatch` (kept both `account-registration` and `umrah-payment-journey`). No new migrations from `release-next`; with PR #94 the release carries **13** additive migrations vs `main` (11 + `20261015090000_request_payment_access`, `20261015100000_umrah_guarantor_residence`).

Local on `b37ccee` (fresh PostgreSQL, migrate + seed as CI): backend **893/893**; mobile unit **84/84** + syntax check; web tsc/eslint ok; `next build` ok; Playwright, all four CI projects in one run, **100/100**.

Production gate NOT passed: no production backup yet (owner, 2026-10-13), production branch/Vercel project not verified, Vercel account blocked. No merge into `main`, no deploy, no DB change, no Android distribution.

## Epic #96 — Issue #99 Umrah: three package types, guarantor contacts, direct payment (2026-10-17, branch `claude/umrah-packages-99`, base `claude/release-integration` `821df72`)

Not merged, nothing deployed, no live data touched. **No migration**: the package type is a `KIND: VISA_ONLY|AIR|SEA` entry in `Service.features`, next to the existing `INCLUDED:`/`EXCLUDED:` lines.

| Requirement | Status | Evidence |
|---|---|---|
| 3 types: visa only / flight services / sea services | VERIFIED (local) | `prisma/setup-umrah-packages.js` (idempotent, called by the seed): sets `KIND: VISA_ONLY` on `SVC-UMRAH-VISA` only if it has no type; creates `SVC-UMRAH-AIR` and `SVC-UMRAH-SEA` **inactive, QUOTE, price 0** (no invented price) with the visa-only checklist + «إقامة الضامن». Other packages and requests untouched. Admin «نوع الباقة» select (`umrah-package-manager.tsx`) |
| Real price per type, SAR + SDG from the active agency rate only | VERIFIED (local) | Package card on `/umrah` (wizard select step), app Umrah screen and homepage cards: a FIXED package shows «السعر: 1,250 SAR للمعتمر» (not «يبدأ من»); SDG only from `priceSdg` (active FX rate), otherwise «المقابل بالجنيه السوداني غير متاح حاليًا». Homepage: coordinated with Codex PR #111 (#98) — it removes `FeaturedUmrah` (which said «التكلفة النهائية يحددها الموظف» / «يبدأ من») from the homepage and shows a FIXED price, «غير متاح للحجز» for an unpriced FIXED item and «بعد مراجعة الطلب» for a quoted one; this branch does not touch homepage files |
| Short texts, included / not included | VERIFIED (local) | Card shows type badge + «يشمل: …» / «لا يشمل: …» from the package's own lines |
| Applicant + every pilgrim's passport + guarantor residence + **guarantor phone required** + optional extra contact | VERIFIED (local) | The website wizard and app form require the guarantor phone before submitting. Server (`umrah/umrah-packages.js` `resolveUmrahContacts`, `POST /contact-requests` and draft submit, Umrah service/package only, not a visa type): an invalid guarantor or extra-contact phone is refused before anything is created (400 `GUARANTOR_PHONE_INVALID` / `EXTRA_CONTACT_PHONE_INVALID`); a **missing** one is accepted and flagged `guarantorPhoneMissing` (older installed apps cannot send it), shown to staff in `/admin/cases` as «رقم هاتف الضامن لم يُرسل — اطلبه من العميل». Stored as `intakeData.umrahContacts`; shown on the review step |
| Review → account in the right currency → PDF/image receipt → `UNDER_REVIEW` until finance confirms | VERIFIED (existing flow, re-tested per type) | `umrahPackageTypes.test.js` and e2e: amount = fixed total, accounts only in SAR, receipt → `UNDER_REVIEW`, employee 403 on confirm, accountant confirms |
| Execution «جارٍ إصدار التأشيرة» / «جارٍ إصدار التذاكر», then delivery | VERIFIED (local) | `request-progress.js`: Umrah visa only → «جارٍ إصدار التأشيرة», delivery «تسليم التأشيرة»; AIR/SEA → «جارٍ إصدار التذاكر», «تسليم التأشيرة والتذاكر» (same label for staff, tracking and app) |
| No «price decided later» on FIXED packages; server price can't be bypassed | VERIFIED | Existing `resolveSubmissionPricing` (409 `PRICE_CHANGED` re-tested with 2 pilgrims at one pilgrim's price; nothing created) |
| 3 E2E scenarios package → delivery; several pilgrims; guarantor; 409; no duplicate; receipt review | VERIFIED (local) | Playwright `umrah-payment-journey.spec.ts` 3/3 (VISA_ONLY, AIR, SEA: card type/price/inclusions, «التالي» disabled until the guarantor phone, 2 pilgrims, 3 documents, review shows the guarantor, double-click + reload = 1 request, payment, receipt `UNDER_REVIEW`, staff confirm, execution label, per-pilgrim delivery → `CLOSED/COMPLETED`). Backend `umrahPackageTypes.test.js` 7/7 (seed types, contact rules, refusals create nothing, draft route, 3 journeys incl. retry with the same `submissionKey` → same request) |

Other results (local, fresh DB): backend full suite 891/892 before the one expected fix (`contactRequestIntake` submitted an Umrah request without a guarantor phone → test updated), then the affected suites 39/39; mobile unit 87/87 (`umrah-view.test.mjs` new); web `tsc`/`eslint` clean. Browser suites touching Umrah/intake: see the PR.

Compatibility: an **installed app older than this branch** keeps submitting Umrah requests exactly as before (no new required field server-side; fixed price, payment token and receipt unchanged), verified by `umrahPackageTypes.test.js` «an older app without the guarantor field still submits» and the unmodified `contactRequestIntake.test.js` Umrah submission. NOT TESTED: real Android device, staging/production.

Activation (owner): deploy after approval → `node prisma/setup-umrah-packages.js` on the target DB → in الإدارة → العمرة set each package's FIXED price/currency, check «يشمل/لا يشمل» and requirements, then publish; decide whether the older `SVC-UMRAH-SERVICES` / `SVC-UMRAH-GROUP` stay published.
## Epic #96 — Issue #100 Egypt security approval: air / land, fixed price, short form (2026-10-17, branch `claude/egypt-approval-100`, base `claude/release-integration` `821df72`)

Not merged, nothing deployed, no live data touched. **No migration.** Builds on the variant work already merged (#92/#95): variant chooser, FIXED-only booking, entry method fixed by the variant, direct payment.

| Requirement | Status | Evidence |
|---|---|---|
| Two types first: «جوي — مطار القاهرة» / «بري — المعبر», with the server's USD/SDG price | VERIFIED (local) | Website cards and app cards show the short type label (by code; the agency's catalog name is not changed). Price = the variant's own FIXED price; SDG equivalent only from the active rate (`priceSdg`). New variants created by `setup-egypt-clearance-variants.js` get «موافقة حربي — جوي — مطار القاهرة» / «… — بري — المعبر»; existing rows untouched |
| Air: departure «بورتسودان» and arrival «القاهرة», editable; land: «منفذ الدخول» | VERIFIED (local) | Website form and app form; review shows the route. Server `resolveEgyptRoute` (POST /contact-requests and draft submit) stores `intakeData.egyptRoute` (`{entryMode, departureCity, arrivalAirport}` or `{entryMode, entryPort}`); fields of the other method ignored; >80 chars → 400 `ROUTE_INVALID`, nothing created; an older client without the fields gets the air defaults (land: no entry point) |
| Passports, clear fields, no `[object Object]`, entry method asked once | VERIFIED | `[object Object]` was fixed in round 1 (above; regression test kept). The travel-plan step of a variant request no longer asks the entry method (website `/track` and app show it); the server takes it from the variant and refuses a different one (400 `ENTRY_MODE_MISMATCH`); the original item still requires it (`ENTRY_MODE_REQUIRED`) |
| No quote after submission; review → direct payment → receipt under review → approval → delivery | VERIFIED (existing flow, re-tested) | `egyptClearanceVariants.test.js` AIR/BORDER journeys; e2e `egypt-passport-upload.spec.ts`, `service-journeys.spec.ts` (Egypt) |
| Price and entry method protected by the server (409) | VERIFIED (existing) | `egyptClearanceVariants.test.js` tampering test (other variant's price, wrong currency → 409, nothing created) |
| Unconfigured price / unpublished type not accepted; old requests intact | VERIFIED (existing + new) | Unbookable-variant tests; original-item requests keep their behaviour (travel plan still asks the entry method) |

Tests (local, fresh DB): backend `egyptClearanceVariants.test.js` 12/12 (5 new: route rules, stored route incl. older-client defaults and overlong refusal, draft route, variant travel plan fixed/mismatch, original item still asks). Backend full suite 897/897 (fresh DB). Mobile unit 85/85. Playwright (local) 29/29: `egypt-passport-upload` (labels, air defaults edited, land entry point, stored route, price change), `mobile-app` (labels, route stored), `service-journeys` (Egypt AIR travel plan shows the fixed entry method, no selector), `pricing-progress`.

NOT TESTED: real Android device, staging/production. Activation is unchanged from the variant work: deploy after approval, run `setup-egypt-clearance-variants.js` if the variants do not exist, set each variant's FIXED price/currency and publish it.
## Epic #96 — Issue #101 Unified request → payment → tracking (2026-10-17, branch `claude/payment-recovery-101`, base `claude/release-integration` `821df72`)

Not merged, nothing deployed, no live data touched, no migration. Most of #101 already existed (#94/#95, see the service-flow section above): FIXED total recomputed by the server (409), request-scoped 72h payment token (hash only, one request, payment facts only), duplicate prevention by `submissionKey`, payment resume after refresh, receipt → `UNDER_REVIEW` only, finance-only confirm/reject with audit and customer notification. This branch closes what was still missing.

| Item | Status | Evidence |
|---|---|---|
| Lost connection on submit (the server created the request, the reply was lost) | FIXED + VERIFIED (local) | The website showed the browser's English «Failed to fetch». Now an Arabic message says retrying is safe; the retry keeps the same `submissionKey` and lands on the same request's payment step (`web/src/lib/network-error.ts`; wizard, Egypt form, `/track`, payment step). e2e `payment-recovery.spec.ts`: 1 request after the dropped reply + retry (200, same id) |
| Receipt reached the server but the reply was lost | FIXED + VERIFIED (local) | Retrying used to fail with 409 although the receipt was stored. The payment step now re-reads the payment summary and finishes when the server already has it under review (`request-payment-step.tsx`). e2e: one financial document, `UNDER_REVIEW` |
| Rejection → reason → new receipt | VERIFIED (existing behaviour, new tests) | Backend `paymentAccess.test.js` (new test): employee 403, accountant rejects, the same link reopens the payment with the reason and the SAR/USD account, a new receipt → `UNDER_REVIEW`, the reason is cleared, the first receipt stays `REJECTED`, never confirmed. e2e: `/track` shows the reason, re-upload → under review |
| No passport/phone on the payment link; payment never «confirmed» by a receipt | VERIFIED (existing tests) | `paymentAccess.test.js` «summary shows only payment facts», «token never confirms or rejects» |
| App | VERIFIED (existing) | The app already shows Arabic network errors (`mobile/www/js/api.js`) and resumes the pending payment from the home screen |

Tests (local, fresh DB): backend `paymentAccess` + `paymentReviewFlow` 12/12. Playwright (local) 10/10: `payment-recovery` (new), `website-payment-step`, `website-fixed-price-real`, `umrah-payment-journey`, `egypt-passport-upload`.

NOT TESTED: real Android device, staging/production.
## Epic #96 — Issue #102 Admin: open the exact request, filters, phone layout (2026-10-17, branch `claude/admin-cases-102`, base `claude/release-integration` `821df72`)

Not merged, nothing deployed, no backend change, no migration. Existing and re-used (not rebuilt): `/admin/cases`, `/admin/payment-review`, `/admin/reports`, `/admin/umrah`; Umrah/Egypt service filter; payment chips; finance-only confirm/reject with reason, audit and customer notification (`paymentReviewFlow.test.js`, `rbacMatrix.test.js`); receipts linked from the payment-review queue; reports per currency (`totalsByCurrency`, `contactRequestPayments`, mixed currencies never summed); staff document isolation (`customerDataIsolation.test.js`); notification links open the exact request in the back-office (`mobile-app.spec.ts` «staff: opening the notification goes to that exact request»).

| Item | Status | Evidence |
|---|---|---|
| A link to a request opens it (payment review «فتح الطلب», operations centre, `?requestId=`) | FIXED + VERIFIED (local) | The workspace only showed a linked request when it was among the first 50 loaded and matched the filters; otherwise the detail stayed empty. It now fetches that request on its own (same `GET /contact-requests/:id`, same roles), says it is outside the current list/filters, and shows an error for an unknown id. e2e `admin-cases-filters.spec.ts` |
| Payment-status and date filters | ADDED + VERIFIED (local) | Server-side (`paymentStatus`, `createdFrom`, `createdTo` already supported by the list API): «كل حالات الدفع» + the payment labels, «من تاريخ» / «إلى تاريخ». e2e: outside the CONFIRMED filter the request leaves the list; tomorrow's date → empty list |
| Phone layout | FIXED + VERIFIED (local) | The case list overflowed by 83 px at 360 px (heading + two selects on one unwrappable row). Now it wraps; e2e checks no sideways scroll at 360 px with a request open |

Tests (local): Playwright `admin-cases-filters` (new) + `admin-workflow` 4/4; web `tsc`/`eslint` clean.

NOT TESTED: real phone, staging.
## Issue #103 — passport scan with mandatory review (branch `claude/passport-mrz-103`, base `claude/release-integration`)

Already present before this branch: local tesseract MRZ reading (no external service), TD3 check-digit validation (an invalid MRZ returns nothing rather than a guess), the PASSPORT_OCR flag, image-size limits, and staff expiry and OCR-mismatch warnings.

| Change | Evidence |
|---|---|
| Website traveler form: the «تعبئة البيانات من صورة الجواز» button never ran OCR, because the upload carried no requirement. It now tags the service's OCR-enabled passport requirement, and it is hidden when the service has none. | `web/e2e/passport-scan-review.spec.ts` |
| A scan fills the name, passport number, nationality, birth date, sex and passport expiry, never overwriting typed values. The step stays blocked until the customer ticks the review box. A blurry photo falls back to manual entry. | same spec |
| The scanned photo becomes that traveler's passport document (only if that slot is empty). The temporary draft copy is deleted after reading. | same spec: one passport per traveler, carrying the OCR result |
| The same passport on two travelers blocks the step (client side). Staff also get the new `DUPLICATE_PASSPORT_IN_REQUEST` warning, which covers older app builds. | `caseIntelligence.test.js` |
| Passport validity under 6 months after the travel date only warns, never blocks. No service sets its own rule yet; the backend uses the same fallback. | spec + `web/src/lib/passport-review.ts` |
| Egypt intake: the birth date was never prefilled, because the code read `ocr.birthDate` but OCR returns `dateOfBirth`. | `egypt-clearance-intake.tsx` |
| Blurry and wrong-checksum test images both return 422. Passport text never reaches console logs. One draft's scan is never visible from another draft. | `passportOcr.test.js` (new fixtures `passport-mrz-blurry.png`, `passport-mrz-bad-checksum.png`) |

- **VERIFIED locally:** passportOcr + caseIntelligence + intakeDrafts, 37/37 on a fresh DB; Playwright `platform3` project 72/72, including `passport-scan-review.spec.ts`, against the real backend with real OCR.
- **NOT TESTED:**
  - a real Android device (camera capture through the browser file picker), and real passport photos (all test images are synthetic);
  - the Android app (`mobile/www`), which has no passport scan; this branch does not add one.

## Integration test: #111 → #115 → #112 → #113 → #116 → #117 → #118 → #114 (branch `claude/integration-111-118`, test only, not for merging)

All local runs below are against fresh, disposable PostgreSQL databases. Nothing was merged into `release-integration` or `main`, nothing was deployed, and no live database was touched.

Conflicts resolved (both sides kept in every case):

| Pair | Files | Resolution |
|---|---|---|
| #112 + #113 | `contact-requests` / `intake-drafts` controllers, services and validators; `mobile/www/js/screens/intake.js`; `web/e2e/mobile-app.spec.ts` | Kept both features: Umrah guarantor contacts (`umrahContacts`) and the Egypt route (`egyptRoute`, error `ROUTE_INVALID`). Both are written into `intakeData`, and draft submit accepts both sets of fields. In the app form, both sections, both review rows and both validators are kept. |
| #116 + #112 | `service-intake-wizard.tsx` | Kept both imports. |
| #117 + #116, #118 | `web/playwright.config.ts` | Took the union of the `platform3` test lists. |
| #118 + #112/#116 | `service-intake-wizard.tsx` | Kept all imports. The guarantor check (customer step) and the passport review check (details step) are independent. |
| all | `TASKS.md` | Kept every section. |

| Suite | Result |
|---|---|
| Backend full (`node --test`, fresh DB) | **911/911** |
| Web `tsc` + `eslint` | clean |
| Web production build | ok with `next build --webpack`. Turbopack refuses this local worktree's symlinked `node_modules` (setup only); CI builds with a real install. |
| Mobile `npm run check` + unit tests | ok, **88/88** |
| Playwright `mobile-web`, `mobile-frontend`, `platform3`, `mobile-app` (CI projects and env, fresh seeded DB) | **111/111** |

NOT TESTED:
- real Android device;
- staging backup/restore;
- the Vercel check, which fails on every PR with "Account is blocked".

## Issue #132 — Egypt payment: agency-approved SDG settlement, receipt capture, staff review (2026-10-20, PR #133, branch `feat/egypt-payment-receipt-20261020`, base #131)

- VERIFIED (GitHub Actions on `a699839`): backend tests, frontend typecheck + build, Playwright E2E, CI backup/restore drill (synthetic), build-apk — all success. QA APK: run 39406973933, artifact `Nasaem-AlHaramain-release-apk` (id 12257592686).
- VERIFIED locally: backend 965/965; mobile unit 126/126; new `tests/invoiceSettlement.test.js` 13/13; E2E `payment-settlement.spec.ts` (360/390 px, camera → PDF replace, offline retry, admin download, token isolation).
- Additive migration `20261020090000_payment_settlement` (PaymentAccount.acceptsForeignInvoices default false; ContactRequestDocument.paymentSettlement; PaymentReceipt.settlement*).
- NOT TESTED: real Android device camera/gallery/PDF; staging (unreachable from the agent environment, no Railway credentials; no verified real backup/restore).
- BLOCKED (owner): a real SDG bank account must be marked «يقبل المقابل بالجنيه» in admin before the SDG option appears; no bank data was created. Vercel status «Account is blocked» (account, not code).
- PENDING: customer website still uploads without account choice (legacy, invoice currency); Codex review (usage limit, retry scheduled).

## Phase 3 — Egypt journey completion, smart operations, website payment parity (2026-10-20, PR #134, branch `feat/egypt-phase3-20261020`, base #133)

- VERIFIED (GitHub Actions on `4917a7f`): backend tests, frontend typecheck + build, Playwright E2E, CI backup/restore drill (synthetic), build-apk — all success. QA APK: run 39449195966, artifact `Nasaem-AlHaramain-release-apk` (id 12277610942).
- VERIFIED locally: backend 979/979 (`8262edf`); mobile unit 127/127; web tsc + eslint clean.
- Codex (read-only, file-scoped) findings fixed: account FOR SHARE lock during receipt; orphan upload cleanup on transaction failure (both also on #133); per-organization alert settings; full alert scan; serialized settings saves; clearable flight fields; circular withdrawn on flight change; mobile refresh race / retry / preview; web upload timeout + safe reconciliation.
- Additive migration `20261021090000_egypt_phase3_operations` (ContactRequest.priority default NORMAL; OperationalAlert).
- NOT TESTED: real Android device camera/gallery/PDF.
- STAGING (reported by the owner on PR #134, 2026-10-23; not reachable from the agent environment, so not independently checked here): fresh builds of `0a3784b` — backend deployment `d65d2cc6-085b-431f-bbc9-41047c2dbdee` SUCCESS with `20261021090000_egypt_phase3_operations` applied, website deployment `85d2bf42-47a5-41d4-9647-9b1d536120b0` SUCCESS; production unchanged (`2a50cd4`). Pending: browser/manual smoke test of payment, admin alerts and Egypt timeline on staging; APK on a real device.
- KNOWN: `flight-search-issue-104` "no-results" E2E intermittent locally (area untouched; green in CI).
- PENDING: website form for entering travel/flight details (shown read-only, customers use the app); agency must mark a real SDG account.

## Phase 01 — P0 fixes from AUDIT-00 (2026-10-24, branch `fix/phase01-p0-flight-booking-20261024`, base `feat/egypt-phase3-20261020` @ `2d811ef`)

- G-01 (website flight booking charged one passenger): server total = seat price × seated passengers per segment; the order carries the same total; the booking form shows per-passenger price and the total for all passengers. Owner decision 2026-10-24: adults and children pay the seat price; a booking with an infant (decided by birth date on the first departure, not by the label) is quoted by staff (`INFANT_REQUIRES_QUOTE`); birth date required and validated (`INVALID_BIRTH_DATE`, `PASSENGER_AGE_MISMATCH`).
- G-02 (provider results shown as bookable): Trip.com results are «للاطلاع فقط» on the website and refused by the server (`FLIGHT_NOT_BOOKABLE`); departed flights (`FLIGHT_DEPARTED`) and flights with fewer staff-maintained `available_seats` than passengers (`FLIGHT_SOLD_OUT`) are refused; inventory rows are locked while pricing. Seats are checked, not decremented (allotment holds are an owner decision).
- VERIFIED locally: backend 988/988 (fresh disposable DB); new `flightBookingPricing.test.js` + `flightBookingInventory.test.js` fail on the old service (7/7 then-new cases) and pass now; `flight-search-issue-104.spec.ts` 12/12 (×3) including the provider/total/infant cases; web tsc + eslint clean.
- FIXED: the intermittent `flight-search-issue-104` "no-results" E2E — fields were filled before hydration; the spec now waits for React to attach handlers (20/20 over 5 repeats).
- Codex (read-only): P1 infant label trusted → fixed (server age check); P2 rounded total → fixed; P2 invalid calendar dates → fixed; P2 birthday boundary → not reproducible (search matches the date as a UTC day, the same day the server uses), boundary tests added.
- NOT TESTED: GitHub Actions on this branch; staging; no migration.
- NEXT: Phase 01 P1 (below).

## Phase 01 — P1 fixes from AUDIT-00 (2026-10-24, branch `fix/phase01-p1-20261024`, base `fix/phase01-p0-flight-booking-20261024`)

Owner decisions 2026-10-24: G-05 confirming without a receipt is allowed with a written, audited reason; G-11 e-mail stays optional (sent when given, otherwise SKIPPED NO_RECIPIENT).

| Gap | Change | Evidence (local, disposable DB) |
|---|---|---|
| G-12 | `PROVIDER_EMAIL_TRANSPORT=capture` is ignored in production (real transport or NOT_CONFIGURED, startup warning; startup is not refused so a misconfigured staging is not taken down) | `providerEmailTransport.test.js` 2/2 |
| G-04 | Egypt completion needs a current CIRCULAR file (`CIRCULAR_NOT_ISSUED`) and, over land, the entry point (`ENTRY_PORT_MISSING`) | `pricingModes.unit`, `requestProgress`, `serviceJourneys`, `workflowCompletionAndQuoteVersion`; E2E `service-journeys` Egypt |
| G-08 | Draft document refs resolve through each named traveler's submitted index | `intakeDraftIntegrity.test.js` (fails on old code) |
| G-09 | Draft claimed conditionally inside the transaction: one draft, one request | same file; the race reproduced on old code (two requests) |
| G-11 / G-13 | REQUEST_CONFIRMATION EMAIL row in the same insert on every creation path (form, draft, linked flight); same claim/retry/UNCERTAIN rules as the receipt e-mail; staff re-send by channel | `requestEmailConfirmation.test.js` 4/4; `guestSubmissionAndConfirmation` 16/16 |
| G-05 | Confirm without a current receipt → `RECEIPT_OR_REASON_REQUIRED` unless a reason (≥5 chars); reason + `withoutReceipt` on the audit row; reason field on static admin, web case panel and payment-review (redrawn on that refusal) | `contactRequestInvoice`, `staffAdminWorkflows` (jsdom); E2E `platform3` Security approvals |
| G-10 | Re-deciding a decided document after execution: managers only (`CORRECTION_MANAGER_ONLY`) with a reason (`CORRECTION_REASON_REQUIRED`), audited with the previous status | `workflowIntegrity.test.js` |

- VERIFIED locally: backend 999/999 (before the jsdom test was added; that file 14/14); full Playwright 122/123, the one failure was this change's own effect (`platform3` confirmed a declared transfer without a reason), fixed and re-run 1/1; web tsc + eslint clean; static admin in sync.
- Codex (read-only): backend PASS; staff UIs PASS WITH GAPS (stale screen hid the reason field) → fixed in `d19323d`.
- VERIFIED (GitHub Actions, PR #137, run 40075836975 on `d751660`): Backend tests, Frontend typecheck + build, Playwright E2E, PostgreSQL backup + restore drill — all success.
- E-mail confirmation delivery (owner request): `requestEmailDelivery.test.js` 3/3 — a request submitted through the public API with a valid synthetic address (`example.test`) makes the server call the mail API (a local 127.0.0.1 stub, not capture) exactly once with the reference and no passport data, with `Authorization` and `Idempotency-Key` = delivery id; a 503 is retried by the reconciler with the same key and delivered once; competing senders while the provider is still answering produce one HTTP request and one attempt. NOT TESTED: arrival in a real inbox (needs the owner's mail provider credentials, SPF/DKIM; decision 2 in 07 §6).
- Codex final (read-only): e-mail test + sender PASS WITH GAPS → concurrency test and stronger retry assertions added; staff UIs + policy PASS.
- NOT TESTED: staging; no migration.
- G-10 follow-up: static admin now exposes decided-document corrections to managers and sends the trimmed reason with acceptance; both acceptance and rejection require at least 5 characters for corrections. The React documents tab labels and validates the same reason. Server authorization and audit enforcement are unchanged. Regression coverage: `staffAdminWorkflows.test.js` and `workflowIntegrity.test.js` (rejected-to-accepted, missing/short reason, non-manager refusal, ordinary acceptance before execution, previous-status/reason audit).
- G-10 local validation (Windows, disposable PostgreSQL on port 55437): staff UI 15/15; workflow integrity + pricing policy 32/33, including the G-10 regression. The sole failure is the existing history-file download returning 404 instead of 200; reproduced with the pre-fix workflow policy restored. Web TypeScript and targeted ESLint pass; static-admin sync check passes. CI for this follow-up is pending until the commit is pushed and checked; this is not a full green local suite.
- KNOWN LIMITS: a staff re-send that gets a temporary 5xx is retried automatically with the delivery's own idempotency key, not the re-send's (same rule as the paid-receipt e-mail; keeping the key needs a column). WhatsApp timeout handling (G-14) unchanged. Staging and real mailbox delivery remain unverified.

### Remaining P1 — plan only, NOT STARTED (needs owner decisions)

| Gap | Problem (verified in 02b/03) | Proposed plan | Owner decision needed |
|---|---|---|---|
| G-03 | Website flight bookings have no receipt rejection, cancellation, refund, PNR or customer notifications | A: move flight bookings onto the ContactRequest workflow (reuses receipt review, cancellation, refunds, notifications, outbox, tracking); B: keep `flight_bookings` and add the missing transitions (reject receipt → re-upload, cancel before ticketing, refund record, PNR required before FINAL_TICKET_ISSUED, notifications) | A or B (07 §6 decision 4); refund policy and who may cancel; whether seats are held (decremented) while a booking is open |
| G-06 | Website hotel / ferry requests send `travelerCount` with no travelers and can never become "ready" | A: collect traveler names (and passport where the provider needs it) on the hotel/ferry forms; B: readiness for hotels/ferries not traveler-based (lead guest only) | Which data hotels and ferries really need per traveler |
| G-07 | Editing or deleting a visa type/service changes old requests (`onDelete: SetNull`); Egypt rules can be lost | Additive migration: snapshot service code + procedure version on each request; refuse hard delete of a catalog item that has requests (deactivate instead); backfill existing rows | Approval of the migration and backfill on staging (real backup + restore first, per CLAUDE.md); whether hard delete stays possible at all |
| G-27 | A public flight booking may attach to another customer's record found by passport (and its phone) | Never match an unauthenticated booking to an existing customer by passport; create a new customer, flag a possible duplicate for staff merge (audited) | Matching rule (phone + passport, or never); who may merge customers |

## BLOCKED (needs owner / infrastructure)

- **Staging access**: staging exists on Railway (project `spirited-luck`, service `adaptable-quietude` on `f2616659`, DB `Postgres-_h_s` PostgreSQL 18, uploads volume at `/data/uploads`; owner inventory 2026-10-12). It is **not** disposable and Claude has no access. The DB has no public TCP proxy (do not open one). Deploying #91 applies **6** migrations on staging (11 vs `main`) and needs explicit owner approval.
- **Staging backup + restore**: NOT DONE — Drive backup folder empty; no verified external encrypted backup; no real restore test (owner inventory 2026-10-12). Before any (separately approved) staging migration: Railway manual snapshots of both volumes **plus** an off-platform encrypted PG18 custom-format dump and uploads archive via a private route, then `scripts/release-restore-drill.sh` with `ROLLBACK_REF=f2616659…` must exit 0 (`docs/RELEASE-91-RAILWAY-RUNBOOK.md` §2–§3). Never use Railway **Restore** on staging for a test. CI's synthetic backup/restore drill (green on #91) is not sufficient. Also follow `docs/admin-remediation-release.md` (roll-forward recovery: earlier refund/session migrations can make rollback to old app code unsafe). NOT TESTED.
- **Android build / devices**: no Android SDK here; CI `build-apk` is green on `ca2461f` (CI build only, nothing distributed); no real-device test. Installed-app compatibility on a device must be validated before enabling FIXED pricing.
- **Owner decisions**: real document requirements for flights/ferries/hotels; which services become FIXED (after the new app is distributed); payment accounts and exchange rates; legal/commercial texts.

## NEXT

1. Owner review of #91 (CI green on `a65b275`; Vercel status is an account block, not code) — merge needs owner approval.
2. Owner: follow `docs/RELEASE-91-RAILWAY-RUNBOOK.md` — real staging DB + `/data/uploads` backup, run `scripts/release-restore-drill.sh` on it, then approve deploying #91 to Railway staging. Note: the container runs `prisma migrate deploy` on start, so deploying to staging (currently `f2616659`) applies **6** migrations (11 vs `main` for production); afterwards the environment is roll-forward only.
3. Build and distribute the new Android app (signed release via `android-release.yml`, owner-triggered) **before** switching any service to FIXED — older installed apps can't approve quotes (`QUOTE_VERSION_REQUIRED`).
4. Staging smoke per `docs/staging-deployment.md`; then the production approval gate.

VERIFIED wording: app flight and hotel screens and the website flight search say results are agency-entered and that availability and final price are confirmed by staff before any payment (not live bookable inventory).

## Follow-up branch `claude/release-next` (base `claude/release-integration`, not merged)

| Item | Evidence |
|---|---|
| Staff `CASE_ASSIGNED` notification now links to the assigned request (`contactRequestId`); all other staff/customer request notifications already did | `notificationContactRequestLink.test.js` 2/2 |
| `POST /api/intake-drafts/:token/submit` accepts `acceptedTotal`/`acceptedCurrency` with the app's server pricing: match → FIXED + approved invoice; missing/wrong currency or total → 409 `PRICE_CHANGED`, nothing created, draft intact; no total → QUOTE (reason kept); total on a quoted item → 409 `PRICING_MODE_CHANGED` | `intakeDraftPricing.test.js` + `intakeDrafts.test.js` 11/11 (fresh DB) |
| Website service wizard (umrah/package/visa; posts `/contact-requests`): FIXED items show the server-equivalent final total (per traveler/per request) and currency, require an explicit confirmation, send `acceptedTotal`/`acceptedCurrency`; 409 `PRICE_CHANGED` replaces the total and asks again; quoted items label their figure as an estimate; success screen states the payment next step for FIXED | UI: `web/e2e/website-fixed-price.spec.ts` (API mocked). **Real backend** (owner review on #92): `web/e2e/website-fixed-price-real.spec.ts` — the wizard's multipart `POST /api/contact-requests`; agency reprices after review → 409, no request created, new total shown, re-confirmed → FIXED request + approved invoice at the new price: 1/1 local. Draft-submit route verified separately by `intakeDraftPricing.test.js` |
| Payment step (website `/track` + app): amount and currency, the agency's account for that currency (bank, account holder, account number and IBAN with copy buttons) and an image/PDF receipt field shown together; a receipt makes the payment «قيد المراجعة» (`UNDER_REVIEW`), never paid, until staff confirm; a rejected receipt shows the reason and asks for a new one. «تم تحويل المبلغ» stays as the no-receipt fallback | Real backend: `web/e2e/website-payment-step.spec.ts` 1/1 (copy verified via clipboard; server `paymentStatus` = `UNDER_REVIEW`); `mobile-app.spec.ts` payment test extended (amount, bank, holder, copy button, receipt field in one panel) 9/9; `platform3` Security approvals 1/1; mobile unit 74/74; web tsc/eslint ok. Other journeys using the payment step: `service-journeys` (flights, ferries, hotels, Umrah, family visit) 5/5 + `pricing-progress` 4/4 local; `admin-workflow` 3/3 local (first attempt aborted at `page.goto('/admin/cases')`, a page this change does not touch; passed on rerun with clean ports) |
| Android release workflow: `version_name` validated (`X.Y.Z`) and passed via env (was interpolated into shell/node); device checklist includes the QUOTE/FIXED checks | `android-release.yml`, `docs/ANDROID-RELEASE.md` — NOT RUN (owner-triggered, needs signing secrets) |
| Flights/hotels/ferries readiness: website and app wording reviewed — flight results are agency-entered, hotels/ferries are requests whose availability and price staff confirm; no instant-booking claims | grep review; no code change needed |

**GitHub Actions on `3328e17` (PR #92)**: Backend tests ✅, Frontend typecheck + build ✅, Playwright E2E (full suite, incl. `website-fixed-price.spec.ts`) ✅, PostgreSQL backup + restore drill ✅. The local full Playwright run did not finish (session time limit); CI is the evidence.

BLOCKED: `nasaem-website-change-plan.md` (named by the owner as the implementation reference) is not in either repository (any branch) nor findable in Google Drive; only the requirements stated directly by the owner were implemented against it.

Remaining known gaps (not blockers while every service is QUOTE): hotel and ferry forms have no fixed-total step (a FIXED item there falls back to QUOTE, never charged unseen). FIXED stays disabled until the new Android app is distributed and checked on a real device.

## Fare bridge (Tarco app → bot ingest), 2026-12-08
- VERIFIED: the Nasaem-Tarco 1.2 APK (Drive) is offline-only (no INTERNET permission). Its data comes from Excel import of the Tarco engine XLSX plus a JSON backup; prices[] = EGP, SAR, OMR, SDG × screen/net. Its bundled rates are old (EGP 172, SAR 2400, OMR 23800) and it has no USD/AED.
- VERIFIED: `scripts/fare-bridge` (dry run by default, staging allow-list, token from env), 4/4 tests. A dry run on the APK data at the 2026-12-08 rates: 271 fares, 39 past-dated, 5 outliers (e.g. KRT-DOG 12-25 EGP account 2.29× the median).
- The bot already picks the cheapest account per trip after FX (fare-quote.js `pickCheapest`, with alternatives kept internal).
- BLOCKED: FARE_INGEST_TOKEN is not set on staging. The owner enters it in Railway (staging, adaptable-quietude), like the other secrets.
- BLOCKED: staging FX rates and margin rules need an admin entry. The PC monitors (V1.3/V2/Badr) are not reachable from the cloud ("not_available").
- NEXT: the owner sets the token, then a `--send` test to staging; then a real WhatsApp quote with rates and margin.

## Prices system: ingest hardening, review, central pricing, new app 2.x — 2026-12-08
- VERIFIED (local, disposable DB): bot and RBAC suites 67/67, fare bridge 7/7, fares-app 7/7, web tsc and eslint clean.
- Ingest now covers:
  - six currencies (SDG/SAR/OMR/AED/USD/EGP) and passenger type
  - dedupe by quote key (re-import = `unchanged`)
  - refusal of readings older than 7 days
  - token ping `GET /fares/ingest/ping`
- Implausible prices: more than 1.6× above or below the same-flight median (3+ readings) → `QUARANTINED`. They stay stored and are never quoted until a manager approves or rejects them (`POST /admin/fares/:id/review`). Nothing is deleted.
- Admin (نسيم ← الأسعار والهوامش):
  - same-flight comparison with the cheapest purchase account
  - review buttons
  - margin rules by airline, route and passenger type
  - the central FX panel already existed (أسعار الصرف tab)
- Migration `20261208120000_fare_review_passenger_type`: additive columns with defaults (rollback-safe).
- `fares-app/` «نسائم-أسعار الطيران» 2.x (`com.nasaem.airfares`; stable 1.2 `com.nasaem.fares` untouched). No secret in the APK: managers sign in and the app reads `/admin/fares/feed`. CI workflow `fares-app-apk.yml` builds a QA artifact only.
- NOT TESTED: APK on a real device; Excel files from the real Tarco engine template (the layout is unknown — the PC is not reachable).
- BLOCKED: FARE_INGEST_TOKEN on staging (owner enters it); FX values on staging (admin panel).

## Fares app 2.1 + staging readiness — 2026-12-08
- VERIFIED:
  - CI APK build run 48129784933 (2.0.x) succeeded; 2.1 rebuilt on this commit
  - app tests 9/9
  - backend bot + RBAC + app↔API suites 72/72 (real sign-in, sync, employee 403, central rates via Bearer, logout revokes)
- VERIFIED: a real Excel file (Drive «اسعار التذاكر», agency Badr sheet) imports 14 rows and reports 8 empty rows; the date is asked because the file has none. Its lookup sheet has wrong IATA codes; the app uses its own table.
- VERIFIED: migration on the old schema with data, and the old code (f0a33b7) running on the migrated DB. Plan: docs/fares-staging-rollout.md.
- NOT TESTED:
  - APK on a real phone
  - Excel exports from the PC monitors (Tarco V1.3/V2, Badr): the PC is not reachable
  - the staging deploy itself (awaiting approval)
- BLOCKED: FARE_INGEST_TOKEN (owner); staging deploy approval.

## dev/naseem — admin recovery, CI gate, staging price pipeline — 2026-12-08
Branch `dev/naseem` (from `a506302`). Staging stays on `a506302` (deployment `18d1eeec`, deployed by the owner 18:39 UTC; no new staging deploy from this branch).
- VERIFIED staging: `/api/health` 200; `GET /fares/ingest/ping` without token → 401; migrations: "No pending migrations"; bot self-check ok (test mode, allow-list 1).
- VERIFIED (name only, value not read): `FARE_INGEST_TOKEN` and `SEED_ADMIN_PASSWORD` exist on staging/adaptable-quietude.
- NEW `backend/src/scripts/admin-account.js` (`npm run admin:account`): read-only check of `admin@nasaem-platform.local` (exists / role / status / whether SEED_ADMIN_PASSWORD matches, yes/no); `--apply --confirm-database=<host>/<db>` creates it or resets its password to SEED_ADMIN_PASSWORD, ACTIVE + SUPER_ADMIN, ends old sessions, audit-logged. Refused on production; prints no password/hash/token. Tests: `adminAccountScript.test.js` 4/4.
- BLOCKED (owner): running it on staging needs a shell in the service (`railway ssh`) — not available to Claude. Existence of the admin on staging is therefore NOT TESTED.
- NEW CI: `ci.yml` runs on `dev/naseem` and this branch too, adds `fare_bridge` (python unittest + dry run) and `fares_app` (npm audit + tests) jobs and `release_gate` ("Staging release gate", green only if backend + fare bridge + fares app + web are green). `fares-app-apk.yml` also builds on `dev/naseem`.
- NEW `scripts/staging-deploy-gate.sh <sha>`: refuses a staging deploy unless "Staging release gate" is green and no check failed/pending on that exact SHA. On `a506302` it answers BLOCKED (its backend suite never ran in GitHub CI; only the APK build did) — the deployed staging commit was tested locally only (72/72).
- VERIFIED locally (disposable DB, same code): bridge dry-run, ping 200/401, Tarco+Badr 12-row batch → 11 stored (in-batch duplicate collapsed, newest Badr reading kept), resend → 0 stored / 11 unchanged, AED 3.58× outlier QUARANTINED, cheapest TARCO-SAR 1,858,500 / BADR-SAR 2,583,000 SDG; rates PATCH with owner values (SAR 3150, OMR 31500, AED 3390, USD 12200, EGP 219, SDG 1) → 200.
- VERIFIED locally, real app UI (www, Pixel 7): manager sign-in, sync 11 fares, no secret in cache, offline: banner + cached results + last-update time + "no connection" on sync, real agency Excel import offline (snapshot label), logout clears session, password never stored.
- NEW bot test: quarantined/rejected-only fare → no price sent, staff take over. Existing: stale → `PRICE_STALE_FARES` handoff, sale price only.
- NOT TESTED on staging: ping with the real token, limited batch to staging, FX rates on staging, app sign-in against staging, real WhatsApp inbound — all need the owner (token in the proxy form or run by owner; admin login).
- Margins: none created (owner forbids approving margins); app shows "بلا قاعدة ربح" and the bot hands over instead of quoting.

## «نسيم» after the first real WhatsApp chat — 2026-12-09 (branch `dev/naseem`)
- VERIFIED (Railway logs, staging `a506302`): 2026-12-09 15:19:54–15:22:44 UTC (17:19–17:22 Sudan) 17 signed Meta webhooks, all 200 (customer messages + sent/delivered/read receipts). The bot logs no per-message line; DB rows (slots, handoff, delivery status) NOT TESTED on staging (no DB/admin access from Claude). Note: `/admin/whatsapp` was opened on the API host (404); the panel is on the website host.
- Reproduced locally (same code path): «عايز تذكرة من الخرطوم للقاهرة لشخص بالغ» → date asked → «23/12» → «ما عندي سعر محدّث…», HUMAN mode `PRICE_NO_FARES`, slots KRT/CAI/date/1 adult kept, staff notification + attention list now carry the trip («الخرطوم ← القاهرة · 2026-12-23 · 1 بالغ»).
- NEW loop protection: business auto-replies/away messages and echoes of «نسيم»'s own lines are stored but never answered (`AUTO_REPLY`, `ECHO_OF_BOT`); a bare greeting right after our welcome gets no second answer; >6 bot replies in 10 min → silent + handoff `LOOP_GUARD`.
- NEW Sudanese greetings: «وعليكم السلام ورحمة الله وبركاته», «صباح النور», «الحمد لله تمام، إنت كيفنك؟»; the salam is answered before a request; a customer welcomed in the last 6 h gets a short welcome, not the menu again.
- FIX Umrah misclassification: «الحرمين» (the agency's own name) no longer means Umrah; Umrah packages only for explicit عمرة/معتمر/اعتمر, also when the language model says UMRAH.
- NEW pricing: round trip (return date parsed, asked when missing), adults/children/infants («2 كبار وطفل ورضيع», «انا وشافع») with each type from its own fares; a type or leg without its fare is shown as «يؤكده الموظف», no total, staff flagged; nearby-day alternatives unchanged.
- NEW voice: Sudanese vocabulary prompt sent to the speech-to-text endpoint (`WHATSAPP_BOT_STT_PROMPT` to override). Transcription itself still needs `WHATSAPP_BOT_STT_URL` (+ key) — NOT CONFIGURED on staging.
- Admin panel: trip summary per conversation, delivery status (أُرسلت/وصلت/قُرئت) per message; take over / hand back to «نسيم» buttons (existing) and automatic return after 240 min idle — tested.
- Tests: `whatsappBotConversation.test.js` 11/11; all bot tests 66/66; RBAC/app sync 9/9; web tsc clean.
- BLOCKED: real Tarco/Badr prices on staging (owner: FARE_INGEST_TOKEN to the bridge, office PC monitors), approved margin rules (owner decision), staging deploy of this branch (owner approval) — DONE below.

## Staging deploy e4cba07 + «نسيم» understanding — 2026-12-09 (branch `dev/naseem`)
- VERIFIED staging deploy (owner approved «e4cba07 على Staging فقط بعد نجاح CI»): `scripts/staging-deploy-gate.sh e4cba07…` OK (8/8 checks incl. "Staging release gate"); staged patch reviewed (only source → dev/naseem@e4cba07 for `adaptable-quietude` + `nasaem-website-staging`, non-destructive); backend deployment `6a680bd5` SUCCESS, website `8229e6d2` SUCCESS (2026-12-09 19:55 UTC). Production untouched.
- VERIFIED smoke on staging backend: `/api/health` 200 (environment staging, database connected, pricesAreTestData true); `prisma migrate deploy` "No pending migrations" (76); bot self-check enabled, testMode, allow-list 1, graphAccess ok, nothing missing; webhook wrong verify token 403, unsigned POST 401; ingest ping and admin status 401 without credentials.
- NOT TESTED from Claude: website host (blocked by this sandbox's proxy) — deployment SUCCESS only; a real WhatsApp round trip on the new version (needs a message from the test number) and the admin panel (admin login still pending: `npm run admin:account` via `railway ssh`, owner).
- FIX (since the first bot version): every visa / Egypt security-approval question crashed (`features` is not a VisaType field) and went to staff as `BOT_ERROR`. Removed from the shared select; regression test added.
- NEW understanding: spelling mistakes in place names (one letter, two for long names: «الخرطون», «القاهرا», «بورتسوان», «اسطمبول»; common words such as «السلام/الدوام/الحرمين» never read as places); «تكت/تكيت» = ticket; «ماشي/اسافر + مكان» = destination.
- NEW intents: COMPLAINT (شكوى، اتأخرتو، ما في رد، التذكرة ما وصلت، استرداد…) → apology + handoff `COMPLAINT` with its own label; «ما مشكلة» is not a complaint; a complaint the rules see is never downgraded by the model. Inquiry (FLIGHT/UMRAH/VISA…), booking (BOOK), complaint and «موظف» (HUMAN) are now separate.
- NEW conversation: «لا، خليها جدة» / «خليها يوم 21» re-price with the change, nothing asked again; several missing details asked in one question; the same question never sent a third time (→ staff `NOT_UNDERSTOOD`, details kept); a flight + visa in one message: flight first, then the visa catalog (or «يرد عليك الموظف»).
- Tests: bot suites 84/84 (new: 5 conversation, 2 dialect groups + 11 dialect cases, visa regression). Related pricing/catalog/umrah suites 224/227 — the 3 failures (umrahActivationScript, umrahPassportMigration) fail identically without these changes (local environment; green in CI).
- NEXT: CI on the new SHA → owner approval to deploy it to staging; owner: admin recovery, FARE_INGEST_TOKEN, a real WhatsApp test; voice: STT provider choice (comparison in the report, nothing subscribed).

## Staging c8dae20 + voice, wording, loop guard, admin check — 2026-12-10 (branch `dev/naseem`)
- VERIFIED deploy c8dae20 → staging only (owner approved): every CI check completed success (15/15 incl. Playwright E2E on both runs), `staging-deploy-gate.sh` OK; staged patch = commitSha only on `adaptable-quietude` + `nasaem-website-staging`, non-destructive; backend `60cc3dc7` and website `dd0cb5ee` SUCCESS. Smoke: `/api/health` 200 (staging, DB connected), "No pending migrations", bot self-check ok (testMode, allow-list 1, graphAccess ok), webhook wrong token 403 / unsigned 401, ingest ping and admin status 401; website `/`, `/admin`, `/admin/whatsapp` 200 (redirects to staff login), login form reaches the API (401 for an unknown account). Production untouched.
- FIX loop guard: 6 bot replies in 10 min stopped any long real conversation (a customer asking flight, change, booking, Umrah, visa… in a few minutes was handed to staff as LOOP_GUARD). Now a loop needs repetition (≤2 distinct texts in our last 6 replies or the customer's last 6 messages), hard ceiling 20 replies/10 min. Tests: an 11-message real conversation is answered 9 times (auto-reply and staff-held message rightly silent), the ceiling still stops.
- NEW voice: OpenAI `gpt-transcribe` (verified on developers.openai.com 2026-12-10: $0.0045/min, `/v1/audio/transcriptions`, ogg ≤25 MB, `prompt`+`keywords[]`+`languages[]`; whisper-1/gpt-4o-transcribe deprecated, removed 2027-02-26; API data not used for training, abuse logs ≤30 days). Off unless `WHATSAPP_BOT_STT=openai` + `OPENAI_API_KEY` (NOT SET on staging — owner decision, paid). Tests with a fake OpenAI: model, Arabic hint, Sudanese keywords, key only on OpenAI's call, transcript stored for staff.
- NEW wording: the language model rewords replies; every line with a number (prices, dates, flights) and the test-data warning must come back verbatim and no new number may appear, else the template is sent (also on refusal/timeout/error). Off without `ANTHROPIC_API_KEY` (NOT SET on staging) or with `WHATSAPP_BOT_LLM_REPLIES=false`.
- NEW admin check: a non-production server logs `[admin-account] check {...}` once at start (exists/role/status/seed password set and matching — yes/no only, no secret); refused on production. Deploying it needs owner approval.
- VERIFIED local price rehearsal (disposable DB): 6 owner rates set; bridge dry run, token ping 200 / wrong 401; 11 fares stored, resend 0 (dedupe); AED outlier 3.58× quarantined; cheapest account TARCO-SAR 1,858,500 SDG before margin; newest Badr reading kept. Real Tarco/Badr import on staging: BLOCKED (office PC + token, owner).
- NEW dialect evaluation (24 real-style Sudanese sentences: cities, dates, names, intents): 21/24 → 24/24 after fixing «فيزة», «التذكرة ما وصلتني» (complaint), duals «شافعين/رضيعين» = 2, a full route without a date = flight; «عمره 6 شهور» (an age) is no longer Umrah.
- Tests: bot + admin suites 109/109 locally.
- NEXT: CI on the new SHA → owner approval to deploy it; owner: admin reset approval after the logged check, rates entry after login, margins, OpenAI/Anthropic keys (paid), real WhatsApp test.

## «معرفة نسيم» + integrated trial readiness — 2026-12-10 (branch `dev/naseem`, commit f2ea8fb)
- NEW knowledge base (`whatsapp-bot/knowledge.js`): Umrah, Hajj, hotels and tour programmes answered from the service catalog by category (`/admin/services`); visas and the Egypt security approval from `/admin/visas`; flights from supplier fares + rates + margins; the agency's information and policies (about, hours, address, contact, documents, booking/payment, cancellation/refund) from one setting edited in the new «معرفة نسيم» tab (managers edit, all staff read; logged as `WHATSAPP_KNOWLEDGE_UPDATE`). No code change needed to update any of it.
- «نسيم» quotes an information answer word for word (never reworded by the model); an empty topic → staff (`INFO_MISSING`); an empty Hajj/hotel/tour catalog → staff (`NO_CATALOG_ITEM`).
- Anti-fabrication: the wording model may not add a booking/issue/payment confirmation («تم الحجز», «حجزك مؤكد», «confirmed»…) or a service line the template did not say; catalog lines are locked like prices. Otherwise the template is sent.
- Tests: new `whatsappBotKnowledge.test.js` (23); bot + admin suites 132/132 locally; web typecheck + lint clean. CI on f2ea8fb: see GitHub. NOT deployed — needs owner approval (only c80282e was approved).

## «نسيم» as a full customer-service employee — 2026-12-10 (branch `dev/naseem`)
- FIX CI (Backend tests failed on f2ea8fb and 66d605f): `rbacMatrix` found the new knowledge routes missing from `tests/fixtures/rbac-baseline.json`; now listed (GET knowledge/history: staff; PUT knowledge: ADMIN/SUPER_ADMIN). Local rbacMatrix 5/5.
- DIAGNOSED Playwright E2E "hang" on c80282e: not a hang. The suite runs serially (`workers: 1`, 4 projects), past runs took 23–29 min, and the job had no time limit. Added `timeout-minutes: 45` to the e2e job. No test skipped, gate unchanged.
- NEW understanding: «شنو الخدمات البتقدموها» lists the enabled services; sea vs air («بالبابور/عبارة/بحري» = ferry, «طيارة/جوي» = flight, both = flight + ferry); honeymoon («شهر عسل/عرسان»); Tabby/Tamara/instalments, payment methods, branches/location, hours, offers. Ferries answered from `/admin-dashboard.html` sailings (port-filtered, availability confirmed by staff).
- NEW knowledge base v2 («معرفة نسيم» tab, no code needed): enable or disable each service (disabled = "not available now", no handoff); branches and contacts; offers with price, terms and start/end dates (expired, future and inactive offers never shown); FAQ (question, keywords, answer); instalment terms and payment methods; versioned saves (409 on a concurrent edit); history of who changed what (`WHATSAPP_KNOWLEDGE_UPDATE`); managers edit, all staff read.
- NEW AI layer (`whatsapp-bot/ai.js`): provider-neutral (Anthropic or OpenAI, chosen by `WHATSAPP_BOT_AI_PROVIDER`), model per tier (`WHATSAPP_BOT_MODEL` economy, `WHATSAPP_BOT_MODEL_STRONG` for long, unclear or multi-request messages), JSON schema output on both. Spending caps: daily (default $2), monthly ($30), calls per conversation per day (40), voice minutes per day (60); over a cap → rules only. Usage stored per model. Wording never on information/FAQ answers. Nothing enabled on staging (no keys, paid; owner decision).
- NEW pricing: margin type fixed (SDG) or percent in the admin form; rule specificity route > airline > passenger type. Cost basis = the supplier's net fare. No margin activated (owner approval). Not supported without a migration: margin per cabin class.
- Tests (local disposable DB): new `whatsappBotSudaneseE2E.test.js` (37: 33 Sudanese sentences with spelling mistakes across every service and info topic, sea vs air, then a real conversation of 14 messages — services, flight with a change of destination and travellers, ferry, Umrah with an offer, Hajj, visa, Egypt approval, honeymoon, Tamara, branch — a booking handed to staff, staff reply while «نسيم» stays silent, hand back, complaint → staff, "talk to a person" → staff; no reply shows a purchase price, account, margin or booking confirmation); `whatsappBotAiProviders.test.js` (10); `whatsappBotKnowledge.test.js` (30). Bot + rbac + admin suites 191/191. Full backend locally: the only non-bot failures need CI's isolated databases and env (CORS, startup guard, Umrah scripts/migrations) — CI is authoritative. The E2E test prices the seeded Egypt border variant and restores it afterwards (verified with `egyptClearanceVariants` run after it: 49/49).
- NOT deployed. Needs: full green CI on the new SHA + owner approval. BLOCKED (owner): AI/STT keys and budgets, margin approval, Fare Bridge token on the office PC (real Tarco/Badr import), knowledge content.

## Staging check + «مركز تعليم نسيم» — 2026-12-10 (branch `dev/naseem`)
- VERIFIED: CI on dcd6821 is green (14/14 checks, Playwright E2E and the staging release gate included).
- VERIFIED (finding): staging is NOT on dcd6821. The backend runs 66d605f, deployed 08:38 by an automatic deploy that nobody approved; its Backend tests had failed. The website runs c8dae20, redeployed 08:32 (not a Claude action). Pushes to the Railway trigger branch `dev/naseem` auto-deployed, and pinning commitSha did not stop that.
- Branch separation: `dev/naseem` (and its mirror `claude/naseem-whatsapp-bot-as5dn5`) is for development only. A new branch `staging/deploy` was created at 66d605f; it moves only on owner approval. VERIFIED 10:19Z: the Railway source change was applied outside this session (not by Claude). Both staging services now track `staging/deploy` @ 66d605f and redeployed from it (SUCCESS); nothing is staged. The push of b1b323e to `dev/naseem` created no deployment.
- VERIFIED locally: the learning centre (`backend/src/modules/whatsapp-bot/learning/`, admin tab «مركز التعليم»):
  - imports TXT, ZIP and JSON (multiple files, up to 100 files of 25 MB each); redacts phones, e-mails, links, passport and ID numbers, accounts, cards, birth dates and names before anything is stored;
  - tells staff from customers; extracts FAQs, examples, procedures, warnings (objected or contradictory answers) and the staff style, by service; keeps historical prices apart, flagged [سعر تاريخي];
  - nothing is used until a manager approves it; approving an answer that has a price, personal data or a booking confirmation is refused; approved FAQs go into «معرفة نسيم» (no second store); revoke and restore of knowledge versions;
  - staff ratings and corrections; corrections become examples after approval; the not-understood list and weekly quality;
  - before/after evaluation on held-out TEST chats, with leak and fabrication counts.
  - Everything runs locally (TF-IDF with Sudanese synonyms); no chat goes to an outside provider.
- Tests: whatsappBotLearning 15/15; all whatsappBot* tests with rbacMatrix, adminAccountScript and egyptClearanceVariants 218/218; web tsc and eslint clean.
- VERIFIED: CI on b1b323e is green (Backend, Frontend, Playwright E2E, backup drill, fare bridge, fares app, staging release gate).
- NOT TESTED: real exported chats from the agency; the learning centre on staging.
- BLOCKED on owner approval: advancing `staging/deploy` to b1b323e, which deploys it and runs migration `20261210120000_bot_learning_center` (new tables only) on staging.
- NEXT: owner decision on the staging deploy; then import real chats and review the suggestions.

## BE-01 — QUOTE self-checkout and retry safety — 2026-12-12
- Independent branch `fix/be-01-quote-checkout-20261212` from #216 `86ba0a1b439658a258abeb33e1834484718c0487`; original clean `main` checkout preserved. Backlog source: audit branch `a1c31b89c7e09e1ae5cd84033aa2b2e82fd774a8`. Narrow source from #215: `4ab206f7`; no full services expansion, HOTEL opening or deployment changes.
- IMPLEMENTED: locked service/visa FIXED price validation, explicit catalog subtotal/currency acceptance, customer-scoped durable submission key, one transaction for Order/history/coupon/notification; retries recover the original order and preserve the unchanged new-application scope policy. System actor lookup shares the transaction and never caches uncommitted IDs. Minimal website support preserves unresolved payload/key across reload and catalog changes.
- VERIFIED baseline regression on unchanged #216: QUOTE returned201 instead of409. Synthetic PostgreSQL16 only: checkout/coupon/IDOR27/27; actor single-connection/rollback2/2; affected orders/payments/finance/RBAC162/162; follow-up checkout+scope25/25 (overlaps earlier checkout selection). No failures/skips in final local selections. Payment roles, tenant isolation and existing confirmation locks remain unchanged.
- VERIFIED website checkout Playwright5/5 (including lost-response recovery after changed catalog), typecheck + targeted ESLint; Prisma schema validation. Local production build BLOCKED by Google Fonts fetch failure (Cairo/Inter); no production code changed to mask it. Browser and final-head CI results are recorded in the Draft PR.
- RELEASE NOT AUTHORIZED: no live data, real customers, agency price/bank/key change, QA/production deployment, live migration or main merge. Additive migration adds two nullable Order retry fields and an index; older self-checkout callers must refresh for the safe409 contract. See `docs/BE-01-QUOTE-CHECKOUT.md` for provenance, files, contract and remaining release considerations.
- FIX 2026-12-13: first CI run on `e3252675` was RED (2/1466). `activate-umrah-pricing.js` read only the first page of services (the server caps a page at 100); it now reads every page, with a regression test. Self-checkout now also applies the category feature-flag gate (HOTEL_SEARCH/SECURITY_APPROVAL, 403 before any effect), with a regression test. Both tests fail without their fix.
- NEXT: final-head CI/review of this isolated Draft PR, then BE-02 as a separate scope/feature-flag task.

## Umrah completion PR-1 — guarantors and the 7-pilgrims rule — 2026-12-13
- Branch `feat/umrah-guarantors-20261213`, stacked on BE-01 #217 (`01b7045`). Owner brief 2026-12-13 (12 phases); priority: payment safety, guarantors, lifecycle.
- IMPLEMENTED: several guarantors per Umrah request (`UmrahGuarantor`), each pilgrim linked to one, ≤ 7 per guarantor on every path (intake, draft, staff/customer edits under the request's row lock), iqama number unique within the request (+ DB unique), iqama expiry, one residence permit per guarantor (requirement scope GUARANTOR), edits locked after payment confirmation/execution, audit with masked iqama; passport issue/expiry and visa number/date columns on Traveler. Website form, staff panel, account, /track and app checklist updated. See `docs/UMRAH_GUARANTORS-PR1.md`.
- NOT ENABLED: automatic reading of Absher/residence images (`501 IQAMA_OCR_NOT_ENABLED`); manual entry only; needs agency sample images.
- VERIFIED (local, synthetic): backend umrahGuarantors 14/14, umrahGuarantorRequirement + umrahCorrectionTarget 9/9, RBAC baseline 5/5; full backend 1479/1482 before the last fixes (the 3: local rate-limit env, RBAC baseline and the requirement-scope expectation, both fixed and re-run green). Website Playwright: umrah-guarantors 1/1, umrah-payment-journey 3/3, umrah-recovery-journey, account-correction, umrah-acceptance 3/3; tsc + eslint clean; mobile unit 175/175.
- NOT TESTED: physical Android device; Android screens beyond the checklist (coordination with #210).
- NEXT: CI on the PR head; then PR-2 (payment reference numbers, duplicate detection, full-payment rule, refunds, Tabby/Tamara disabled).

## Umrah completion PR-2 — payment safety — 2026-12-13
- Branch `feat/umrah-payment-safety-20261213`, stacked on PR-1 (#219).
- IMPLEMENTED: transfer reference on receipts (normalized, with the account), duplicate detection across requests (flag at upload, block at confirmation under the lock), admin-only override with an audited reason, staff panel shows reference/duplicate; Tabby/Tamara prepared but never offered. See `docs/UMRAH_PAYMENT_SAFETY-PR2.md`.
- VERIFIED (local, synthetic): transferReference 5/5, installmentsDisabled 1/1, umrahGuarantors 14/14; Playwright umrah-payment-journey 3/3, website-payment-step, website-payment-settlement 3/3, payment-recovery, admin-workflow 3/3, umrah-guarantors 1/1; tsc + eslint clean.
- NOT ENABLED: partial payments (needs ledger + owner policy), mandatory reference (app does not send it yet), Tabby/Tamara (no agreement/integration).
- NEXT: PR-3 Umrah lifecycle (stages, transitions, cancel/refund).

## Umrah completion PR-3 — lifecycle and refunds — 2026-12-13
- Branch `feat/umrah-lifecycle-20261213`, stacked on PR-2 (#220).
- IMPLEMENTED: derived 13-stage Umrah lifecycle (no duplicate status), transition matrix over the existing guards, administrator-only refund ledger (≤ paid, same currency, idempotent, locked, audited, customer notified). See `docs/UMRAH_LIFECYCLE-PR3.md`.
- VERIFIED (local, synthetic): umrahLifecycle 3/3; Playwright umrah-acceptance 3/3 (stage labels), umrah-payment-journey 3/3, admin-workflow 3/3, umrah-guarantors, umrah-recovery-journey; tsc + eslint clean.
- NEXT: PR-4 document review history + visa number capture; PR-5 travel details; PR-6 departments/auto-assignment; PR-7 notifications outbox; PR-8 screens/APK.

## Umrah completion PR-4 — documents history, visa details — 2026-12-13
- Branch `feat/umrah-documents-visas-20261213`, stacked on PR-3 (#221). See `docs/UMRAH_DOCUMENTS_VISAS-PR4.md`.
- VERIFIED (local): umrahVisaDetails 2/2, RBAC + umrah visa-state/journey 22/22; Playwright admin-umrah-visa-state, admin-umrah-workspace, umrah-acceptance 11/11; tsc + eslint clean.

## Umrah completion PR-5 — package details, seats, travel plan — 2026-12-14
- Branch `feat/umrah-travel-details-20261213`, stacked on PR-4 (#222, includes its fix 1f43fb9). See `docs/UMRAH_TRAVEL-PR5.md`.
- Migration `20261213160000_umrah_package_details` (additive; NOT applied to any live DB).
- VERIFIED (local): umrahTravelPlan 4/4; full backend 1495/1497 (public-field allowlist then extended and re-run green; rate-limiter = known local dev.env limit); Playwright Umrah specs 16/16; mobile 176/176; tsc + eslint clean.
- NOT TESTED: a dedicated Playwright spec for the travel-plan editor (backend + mobile unit cover it; planned in PR-8).
- CI on 726c8dc (#225): all green (build-apk success, publish-qa-link skipped).

## Umrah completion PR-6 — departments and auto-assignment — 2026-12-14
- Branch `feat/umrah-departments-20261214`, stacked on PR-5 (#225). See `docs/UMRAH_DEPARTMENTS-PR6.md`.
- Migration `20261214090000_staff_departments` (two new tables; NOT applied to any live DB). Auto-assignment defaults OFF.
- VERIFIED (local): staffDepartments 6/6, RBAC 23/23, full backend 1502/1503 (rate-limiter = known local dev.env limit); Playwright admin-departments 1/1 + Umrah admin/acceptance 11/11; tsc + eslint clean.

## Umrah completion PR-7 — request WhatsApp messages, delivery truth, assistant boundaries — 2026-12-14
- Branch `feat/umrah-notifications-20261214`, stacked on PR-6 (#227). See `docs/UMRAH_NOTIFICATIONS-PR7.md`.
- Migration `20261214120000_customer_message_events` (nullable columns + index; NOT applied to any live DB).
- VERIFIED (local): requestEventMessages 4/4, whatsappBotBoundaries 6/6, full backend 1512/1513 (rate-limiter = known local dev.env limit); Playwright Umrah/admin 18/18; tsc + eslint clean.
- BLOCKED (owner): real WhatsApp sending needs Meta credentials + approved templates; until then every message is SKIPPED and shown as «واتساب غير مفعّل».
- CI on c2ae335 (#228): all green except Vercel (account blocked, external).

## Umrah completion PR-8 — app screens, end-to-end guide, QA APK, final report — 2026-12-14
- Branch `feat/umrah-screens-apk-20261214`, stacked on PR-7 (#228). Final report: `docs/UMRAH_COMPLETION_REPORT-2026-12-14-ar.md`; guide: `docs/UMRAH_E2E_GUIDE-AR.md`.
- App: several guarantors (name, iqama, expiry, residence permit each; ≤ 7 pilgrims each; pilgrim → guarantor), transfer reference on the receipt, package duration/dates/seats (sold-out not selectable). Older installed apps keep working (single guarantorPhone).
- VERIFIED (local): mobile unit 185/185, mobile syntax check; Playwright admin-umrah-travel-plan 1/1, mobile-app Umrah 4/5 + service-journeys Umrah 1/1 (the 1 = known local data pollution, line 808, passes in CI); tsc + eslint clean.
- QA APK: built by CI on this PR (artifact `Nasaem-AlHaramain-release-apk`, QA backend); NOT distributed (publish-qa-link not run).
- BLOCKED (owner): merge order and approvals, production backup/restore, Meta WhatsApp credentials, Tabby/Tamara, Absher samples, real-device checks.

## Umrah owner review fixes — 2026-12-14
- Branch `fix/umrah-review-20261214`, stacked on #229. See `docs/UMRAH_REVIEW_FIXES-2026-12-14-ar.md`.
- Seats: hold/deduct/refuse removed (columns kept unused); dates, travel plan, activate/deactivate kept.
- Guarantor ≤ 7 pilgrims across the organization's open requests (advisory lock per iqama; direct, draft, edits); migration `20261214160000_guarantor_iqama_index` (additive; NOT applied live).
- Transfer reference: exact (same account) → admin override; ambiguous (other account / order payment) → written review note; never across organizations. Umrah refund before execution blocks start (PAYMENT_NOT_FULL).
- APK: PR builds check out the PR head SHA; CI fails unless the APK's API is QA only; BUILD-INFO.txt with the source SHA. Not distributed.
- VERIFIED (local): backend 1517/1518 (rate limiter: env-only, proven by isolated run), targeted 18+6+4+3+129; mobile 187/187; Playwright web 16/16, app Umrah 5/6 (line 808: polluted local DB, passes twice on a fresh DB); tsc + eslint clean.
