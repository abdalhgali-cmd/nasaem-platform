# Repository consolidation register (2027-01-02)

Base: `main` at `7bef17c0`. Recovery reference: `recovery/main-20270102-7bef17c0`.
Integration branch: `integration/nasaem-consolidation-20270102`. No branch was deleted, nothing was force-pushed.

## How each branch was judged

1. Ancestry: is its last commit already in `main`?
2. Patch equivalence: is every commit's change in `main` under another commit id?
3. Source: for the rest, each added line was looked up in the current code, then the
   behaviour was read and compared. An old version of something `main` does better is
   superseded, not merged.

| Class | Branches | Meaning |
|---|---|---|
| CONTAINED | 173 | every commit is in `main` |
| PATCH_EQUIVALENT | 13 | every change is in `main` under other commits |
| UNIQUE | 234 | has commits of its own; they reduce to 76 distinct heads and **65 that no other head contains** |

The class of every branch is in [`branches.tsv`](branches.tsv). The same test on the 237 pull request
heads gave 171 contained, 13 equivalent and 53 unique (all covered by the heads below).

`ux/nasaem-customer-morning-20270102` (#247) is not in the table: it was merged here in full.

## Tags and releases

All 8 tags and the 8 releases built from them point to commits that are in `main`.

## Flights

| Earlier work | Where it is now |
|---|---|
| Manual inventory, import, FX (#8, #13, #14, #17, #18) | `flights/`, `/admin/flight-sources` |
| Booking, tickets, payment (#12, #66, `relaxed-brahmagupta`) | `flight-bookings/`: price, seats and passenger ages decided by the server; a client's amount or customer id is never trusted |
| Provider registry, price re-check, PNR gate (#122) | `flight-reservations/`: one reservation per operation key, unknown outcomes reconciled, tickets by staff |
| Fares read by the airline monitors | `flight-offers.js`: old or unreviewed fares are not shown, and a total is indicative until staff confirm |

Tarco, Badr, GNS and TripStack are declared and **not connected** (`connected: () => false`): they refuse to
search or book, so nothing of theirs can be shown as live availability. Connecting one needs a contract,
credentials and a test environment from the supplier.

## Re-checked by reading the code

The security and money heads were opened again and their test names compared with the current suite:
#42 (all present), #58 (file type from its own bytes), #66 and `relaxed-brahmagupta` (main never links a
public booking to an existing customer at all), `dreamy-wozniak` (all present), #223 (main locks the catalog
row and the accepted total), #213 (organization guard and knowledge lock present), #224 and #226 (one outbox
and one assignment engine, both newer).

## The 65 unique heads

| Decision | Heads |
|---|---|
| SUPERSEDED | 42 |
| DOCUMENT | 11 |
| TOOL | 8 |
| RECOVERED | 2 |
| OBSOLETE | 1 |
| REJECTED | 1 |

RECOVERED: taken into this branch. SUPERSEDED: `main` has a newer version of the same behaviour.
DOCUMENT / TOOL: no product code. OBSOLETE / REJECTED: must not be merged, with the reason.

| Last commit | Head | Branch | Commits | Decision | Why |
|---|---|---|---|---|---|
| 2026-08-16 | `c7b3bed9` | claude/extract-errors-development-proposal-59bc20 | 31 | SUPERSEDED | Aug 2026 admin and site rewrite; every module it touches was rebuilt since. Its staff password idea is recovered as the employee-file reset. |
| 2026-08-19 | `0bae3a0b` | diagnostic/hydration-418-sourcemaps, #4 | 1 | TOOL | One-off hydration diagnosis. |
| 2026-08-21 | `601b7ecb` | claude/nasaem-service-intake-phase1-f4jbk4 | 1 | SUPERSEDED | First intake wizard; replaced by the step engine and application forms. |
| 2026-08-22 | `585bd2d4` | feature/ferry-service-intake-v2, #20 | 3 | SUPERSEDED | Ferry request form; replaced by ferry sailings, fares and booking. |
| 2026-08-22 | `64fb39d2` | fix/db-flight-migration, #18 | 5 | SUPERSEDED | Flight inventory migration is in main under another name. |
| 2026-08-22 | `7b4e99bf` | feature/flight-results-validation, #17 | 4 | SUPERSEDED | Flight result validation is in flight-offers / flights.service. |
| 2026-08-22 | `7d6e0def` | #21 | 3 | SUPERSEDED | Six lines, replaced. |
| 2026-08-22 | `91bfa2da` | fix/flights-admin-complete, #14 | 5 | SUPERSEDED | FX refresh and flight admin exist in main with tests. |
| 2026-08-22 | `98c40295` | feature/flights-manual-trip-fx-phase1, #8 | 16 | SUPERSEDED | Manual flights + Trip.com reference + FX: in main (flights/, tests flightSearch, flightFxRefresh). |
| 2026-08-22 | `9a1b5b35` | fix/flights-manual-mode-ui, #13 | 4 | SUPERSEDED | Manual flight UI replaced. |
| 2026-08-22 | `9c5b3a10` | feature/operations-workflow-1-18, #25 | 12 | SUPERSEDED | Operations centre 1.18; replaced by the workflow policy and the inbox. |
| 2026-08-22 | `bc0540e0` | feature/ferry-service-intake | 2 | SUPERSEDED | Earlier copy of #20. |
| 2026-08-22 | `cccc0c28` | feat/operations-pricing-payment-flow, #26 | 12 | SUPERSEDED | Pricing/payment panel; replaced by case workflow and payment review. |
| 2026-08-22 | `cd50783c` | feature/admin-password-reset, #16 | 5 | RECOVERED | Admin password reset: rebuilt as POST /users/:id/reset-password (highest manager, ends sessions, audited). |
| 2026-08-22 | `cf67896c` | feature/flights-booking-phase2-final, #12 | 59 | SUPERSEDED | Flight booking phase 2: in main with server-side price, seats and organization checks. |
| 2026-08-24 | `9b68cba7` | claude/admin-login-credentials-urj1jn | 2 | SUPERSEDED | Staff change-password exists in main (auth/change-password). |
| 2026-08-29 | `b3eb87e9` | fix/public-catalog-visibility, #44 | 7 | SUPERSEDED | Catalog visibility rules in main. |
| 2026-08-29 | `cf56f457` | feature/launch-readiness-remediation, #42 | 33 | SUPERSEDED | Organization isolation and launch fixes in main (customerIsolation, organizationIsolation tests). |
| 2026-08-29 | `e5ae9c01` | feature/multi-currency-parallel-rates, #43 | 8 | SUPERSEDED | Parallel currencies replaced by one price plus the SDG equivalent at the agency rate. |
| 2026-08-31 | `203e6d4b` | feature/egypt-clearance-journey, #52 | 15 | SUPERSEDED | Egypt journey replaced by the approval workflow. |
| 2026-08-31 | `4cb78756` | fix/homepage-hydration, #51 | 7 | SUPERSEDED | Hydration fix in main (use-hydration-safe-reduced-motion). |
| 2026-08-31 | `cd6df21a` | claude/project-status-gtqvaa, #48 | 16 | SUPERSEDED | Saudi family visit and Egypt pages rebuilt in main. |
| 2026-09-02 | `4529e16b` | claude/project-status-mi3xpy, fix/egypt-clearance-passport-requirement, #53 | 12 | SUPERSEDED | Egypt passport requirement guaranteed by later migrations. |
| 2026-09-02 | `606c40ca` | feature/egypt-clearance-provider-workflow, #54 | 5 | SUPERSEDED | Provider workflow: 100% of its lines are in main. |
| 2026-09-03 | `82e2483b` | fix/persistent-upload-storage, #55 | 13 | SUPERSEDED | Persistent uploads: uploadRoot.js contract in main. |
| 2026-09-04 | `eaff88f1` | fix/egypt-passport-upload, #58 | 4 | SUPERSEDED | Magic-byte validation in main (detectMimeTypeFromSignature). |
| 2026-09-09 | `13bda77c` | claude/relaxed-brahmagupta-gqkgou | 1 | SUPERSEDED | Server-side flight price and owner check in main (priceFlights). |
| 2026-09-09 | `ecec1ca6` | ux/service-first-homepage-2026-09-08, #60 | 3 | SUPERSEDED | Service-first home replaced by the approved design. |
| 2026-09-13 | `54aab42a` | claude/project-status-7g6tsy, #66 | 3 | SUPERSEDED | Same protections in main; the OCR crash is prevented by the pixel limit and one-at-a-time reader. |
| 2026-09-17 | `c06ec77e` | claude/dreamy-wozniak-40c1d3 | 3 | SUPERSEDED | Fail-closed organization checks in main. |
| 2026-09-19 | `953ff1c6` | feature/mobile-app-v2, #67 | 56 | SUPERSEDED | App v2; the current app is its successor. |
| 2026-09-23 | `4464f73b` | claude/nasaem-harmayn-analysis-2nmuy0 | 1 | SUPERSEDED | Lint gate is in CI. |
| 2026-10-05 | `f9518995` | stabilize/production-readiness | 53 | OBSOLETE | A separate Expo app and backend copy; merging would duplicate the platform. |
| 2026-10-08 | `7f36b571` | claude/nasaem-customer-app-rebuild-ikzx56, #75 | 3 | SUPERSEDED | First customer app build; rebuilt since. |
| 2026-10-11 | `d1ff269b` | chore/claude-release-handoff-20261011, #90 | 2 | DOCUMENT | Handoff note. |
| 2026-10-12 | `27fd5e1b` | codex/continue-nasaem-20261012, #93 | 5 | SUPERSEDED | Each service once in the directory: in main (groupServiceDirectory). |
| 2026-10-17 | `7108c787` | claude/release-gate-97-110, #121 | 1 | DOCUMENT | Release-gate record. |
| 2026-10-17 | `bdec79f2` | test/combined-pr-20261017, #119 | 3 | TOOL | Dry-run workflows for a past combination. |
| 2026-10-17 | `d46f0a28` | claude/flight-providers-109, #122 | 2 | SUPERSEDED | Provider registry, price re-check and PNR gate exist in flight-reservations/ with more cases; no adapter uses its offer normalizer. |
| 2026-10-18 | `5b12679b` | fix/android-apk-version-update-20261018, #124 | 2 | SUPERSEDED | APK versioning in the current workflow. |
| 2026-10-18 | `d4d43803` | chore/claude-codex-bridge-20261018, #126 | 6 | TOOL | Local assistant bridge; not product code. |
| 2026-10-19 | `9f8b0e87` | claude/laughing-sagan-mkdmtw | 6 | DOCUMENT | Design review. |
| 2026-10-23 | `bac764d9` | codex/simplify-customer-experience-20261023, #135 | 1 | SUPERSEDED | Customer entry simplified again by the approved design. |
| 2026-10-26 | `988ca09e` | docs/umrah-egypt-claude-instructions-20261026 | 1 | DOCUMENT | Instructions. |
| 2026-10-31 | `ee120037` | claude/sleepy-gates-ta16m1 | 3 | TOOL | Design-system build scripts. |
| 2026-11-02 | `57d62213` | fix/health-no-raw-env-20261102, #158 | 1 | SUPERSEDED | 100% of its lines are in main. |
| 2026-11-02 | `eccf7835` | chore/production-readonly-health-20261102, #156 | 1 | TOOL | Read-only production probe; not run. |
| 2026-11-06 | `665ea1f3` | fix/umrah-show-admin-prices-20261106, #167 | 1 | REJECTED | Shows a price nobody approved for a package in quote mode; closed by the owner for that reason (#167). |
| 2026-11-07 | `5bad7123` | claude/charming-feynman-ql895e, #170 | 3 | DOCUMENT | Audit. |
| 2026-11-08 | `f93c832c` | qa/apk-umrah-qa-20261108 | 1 | SUPERSEDED | Present. |
| 2026-11-12 | `323767b4` | redesign/website-20261112 | 1 | SUPERSEDED | Earlier site redesign; replaced by the approved design. |
| 2026-11-16 | `ce7eb64c` | docs/launch-handoff-20261116, #207 | 1 | DOCUMENT | Launch handoff. |
| 2026-11-20 | `65954a74` | probe/production-cors-readonly-20261115 | 4 | TOOL | CORS probe. |
| 2026-11-21 | `59ee7575` | docs/qa-device-test-0.3.210 | 1 | DOCUMENT | Device test notes. |
| 2026-11-22 | `ff4fd91c` | ccr-20f680c1-7h0g0r | 1 | DOCUMENT | Notes. |
| 2026-11-24 | `0f8d2957` | claude/laughing-brahmagupta-avykkg | 1 | DOCUMENT | Audit of old PRs. |
| 2026-11-26 | `7f0a72f0` | probe/qa-umrah-acceptance-20261126 | 1 | TOOL | QA probe. |
| 2026-12-10 | `c097631b` | feature/naseem-learning-handover-20261210, #213 | 2 | SUPERSEDED | Knowledge lock and organization guard are in main; the preview parser was deliberately not duplicated (#216). |
| 2026-12-12 | `a1c31b89` | docs/project-audit-20261212 | 1 | DOCUMENT | Project audit. |
| 2026-12-13 | `8de87615` | docs/umrah-gap-report-20261213 | 1 | DOCUMENT | Umrah gap report; its gaps were closed. |
| 2026-12-14 | `444f32a3` | claude/project-thread-un3y0h, #226 | 4 | SUPERSEDED | Automatic assignment: main has staff-departments/auto-assign.js with limits, hours and queue. |
| 2026-12-14 | `d3ae3bf4` | fix/customer-checkout-safety-20261214, #223 | 1 | SUPERSEDED | Checkout safety: main has the stronger guard. |
| 2026-12-14 | `f4c84731` | claude/project-thread-ucba6c, #224 | 4 | RECOVERED | Per-pilgrim confirmed travel recovered (server, desk, website, app, tests); its status outbox is superseded by customer-messages/outbox.js. |
| 2026-12-15 | `4398f59b` | claude/ootto-ai-content-skills-plugin-vx6sna | 1 | TOOL | Writing skills for an assistant; not product code. |
| 2027-01-02 | `b81b0ecf` | claude/project-thread-njanog, #248 | 3 | SUPERSEDED | Assignment fix is in main (#249); audits kept in docs/audits. |
