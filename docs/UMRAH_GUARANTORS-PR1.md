# PR-1 — Umrah guarantors and the 7-pilgrims rule

Stacked on BE-01 (#217, `fix/be-01-quote-checkout-20261212`). Part 1 of the
Umrah completion plan (owner brief 2026-12-13, phase 3 plus the passport fields
of phase 2). Synthetic data only; no deployment, no live migration, no merge.

## What already existed (kept as is)
- One guarantor phone per request (`intakeData.umrahContacts.guarantorPhone`), one
  «إقامة الضامن» file per request, pilgrims as `Traveler` rows with per-pilgrim
  passports, visa state and visa files (#211).

## What this PR adds
| Rule (brief) | Where it is enforced |
| --- | --- |
| Several guarantors per request | `UmrahGuarantor` table; `POST /contact-requests` and draft submit accept `guarantors[]` |
| Each pilgrim linked to one guarantor of the same request | `Traveler.guarantorId`; `travelers[].guarantorIndex`; server refuses a missing/foreign guarantor |
| ≤ 7 pilgrims per guarantor | `umrah/umrah-guarantors.js validateGuarantors` on every path; edits re-checked under the request's row lock (`FOR UPDATE`) so concurrent edits cannot exceed it (tested) |
| Iqama number unique within the request | validated (10 digits, starts with 2, Arabic digits accepted) + DB unique `(contactRequestId, iqamaNumber)` |
| Iqama number, expiry and the residence permit/Absher file stored | `iqamaNumber`, `iqamaExpiry`; requirement scope `GUARANTOR` → one file per guarantor (`ContactRequestDocument.guarantorId`), shown per guarantor in every checklist (account, /track, app) |
| Redistribute pilgrims before approval | `PUT /contact-requests/:id/umrah/guarantors` (staff) and `PUT /customer/requests/:id/umrah/guarantors` (owner only); refused with 409 `UMRAH_GUARANTORS_LOCKED` once payment is confirmed, execution started or the request is closed; audited (`UMRAH_GUARANTORS_UPDATED`, iqama masked) |
| Missing/unclear documents explained | a guarantor without iqama/expiry is listed as missing; staff review and per-guarantor rejection reuse the existing document review |
| Passport issue/expiry dates | `Traveler.passportIssueDate`, `passportExpiry` (expiry already collected by the form, now stored) |
| Visa number and issue date fields | `Traveler.visaNumber`, `visaIssuedAt` (columns only; filled by the visa-publish work in a later PR) |

Older clients (the installed Android app, older website builds) that send only
`guarantorPhone` still work: they get one guarantor without an iqama number,
which staff complete. The 7-pilgrim limit applies to them too (8+ pilgrims are
refused with an Arabic message).

## Absher / residence-permit reading — NOT ENABLED
`POST …/umrah/guarantors/:guarantorId/extract` answers `501 IQAMA_OCR_NOT_ENABLED`.
No reading engine is installed and no external provider is used; the guarantor's
name, iqama number and expiry are entered by hand. Enabling it needs synthetic or
redacted sample images from the agency; any future result is a suggestion for a
person to confirm, never an official verification of the permit.

## Migration (additive)
`20261213090000_requirement_scope_guarantor` (enum value) and
`20261213090100_umrah_guarantors` (table, nullable columns, backfill: each request
with a guarantor phone gets one guarantor holding that phone, its pilgrims and its
residence file linked; the catalog «إقامة الضامن» requirement becomes per
guarantor for new requests; submitted requests keep their frozen snapshot).
Not run on any live database. Rollback to older code is safe: the old code ignores
the new table and columns.

## UI
- Website form: guarantor cards (name, iqama, expiry, phone), «إضافة ضامن», a
  guarantor picker per pilgrim, a live «x من 7» counter, Arabic errors, one
  residence-permit slot per guarantor, review shows each guarantor.
- Staff case panel: guarantors with iqama/expiry and counts; edit form to change
  them and move pilgrims (server answer shown as is).
- Account, /track and the Android app checklist: one residence-permit row per
  guarantor, uploads carry the guarantor.

## Tests
- Backend `umrahGuarantors.test.js` (14): rules, 7/8, 7+7, duplicate/invalid/
  expired iqama, unselected guarantor, extra permit, legacy phone-only path,
  staff and customer edits, concurrent moves, other customer/other organization,
  lock after payment, removal with files, extraction not enabled, foreign
  guarantor upload, draft path.
- Updated: `umrahGuarantorRequirement.test.js` (scope `GUARANTOR`), RBAC baseline
  (4 new routes).
- Website Playwright `umrah-guarantors.spec.ts` (two guarantors, limit in the form,
  one permit each, staff move) + the existing Umrah journeys updated for the new
  required guarantor fields.

## Not done here (next PRs)
Payment reference numbers and duplicate detection (PR-2), the Umrah lifecycle
(PR-3), per-document review history and visa number capture (PR-4), travel
details (PR-5), departments and auto-assignment (PR-6), notifications outbox
(PR-7), remaining screens and the APK (PR-8). Android screens beyond the checklist
are untouched (coordination with #210); physical-device checks not done.
