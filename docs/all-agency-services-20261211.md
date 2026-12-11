# All published agency services — 2026-12-11

The owner requested all remaining agency services. This extends the integrated customer journey in PR #214 without changing existing catalog prices or publishing a release.

## Customer journeys

| Service | Intake |
| --- | --- |
| Umrah | Existing package choice, pilgrims, documents, fixed-price confirmation and tracking |
| Egypt security approval | Existing air/border variants and their document/payment journey |
| Flights | Route, dates and passengers; agency confirms availability and the price |
| Hotels | City, stay dates, rooms, guests and requested documents |
| Ferries | Published sea-travel request and passenger documents |
| Saudi family visit | Linked visa requirements and the existing dedicated intake |
| Work visas | Published visa checklist and request tracking |
| International visas | Destination and application country, then the published checklist |
| Tasheel appointments | Application country, center city, visa type and preferred appointment date |
| Family, honeymoon and business packages | Selected Service ID, destination, start/return dates, travelers and documents |

## Changes

- The default intake scope includes HOTEL. Explicit environment restrictions, inactive records and feature flags remain enforced.
- Website and app expose published hotels, travel packages and the other existing journeys through their directory and entry points.
- Travel packages use their own selector and draft namespace. Umrah packages stay in the Umrah journey.
- The mobile guide routes to all published service categories, with separate choices for visas and travel packages.
- Late screen loads cannot replace the current title, active tab or focus. A new render of the same history entry is protected as well.
- Hotel stay edits reuse the existing guest form, files and submission key. Repeated stay submissions cannot recreate intake, and editing is blocked while initializing or sending the request.
- Quoted services display that the price follows agency review. Fixed-price services retain the existing fresh-price confirmation guard.
- An additive migration creates only missing CASE questions on the three existing travel-package codes. Existing administrator customizations, prices and submitted snapshots are preserved.
- The return date must follow the start date. Dates and destination remain part of the request available to staff.
- Disabled hotel intake is checked before draft conversion or customer-order creation as well as direct contact requests; refusal must preserve drafts for resumption.
- The customer account's new-order entry directs quote-priced services to their service intake. The self-order API also rejects quote-priced selections before creating an order or consuming a coupon, including when a previously fixed selection has changed to quote pricing. An unknown package price must not become a zero-value financial order.

## QA release preparation

The current QA public catalog has nine main services and three Umrah packages, but none of the three general travel packages. Public reads cannot distinguish a missing record from an intentionally inactive one. Production-mode startup runs migrations without the demonstration seed, so deploying the code alone does not create missing travel packages.

A narrowly scoped, separately invoked QA setup is provided in `backend/src/scripts/setup-qa-travel-packages.js`. Its default mode previews the three codes without writing. `--apply` requires the existing staging-environment guard, creates only missing packages with quote pricing, and preserves every existing service's price, publication state and administrator settings. The setup adds the trip questions and traveler document requirements atomically, so a newly published package never has a partially configured form. Do not run the full demonstration seed.

After the final commit passes CI, obtain the existing required owner approval for QA deployment, missing-package setup and Android distribution. Pin backend and web to that exact commit. From the backend working directory, the explicit QA pre-deploy command can be:

```sh
node src/scripts/check-database-url.js && node src/scripts/setup-qa-travel-packages.js && npm run prisma:migrate && node src/scripts/setup-qa-travel-packages.js --apply
```

This validates the database target and staging guard before migrations, logs the read-only plan, applies migrations and creates only the missing QA setup. It runs through without a human pause; use it only with approval for the described bounded setup. If the plan itself needs review before applying, deploy a dry-run stage first and inspect its output before a later apply. The regular startup migration remains idempotent.

Verify migration/startup and health, the public catalog and the requirement lists; then distribute the Android QA build and check it on a real device. Existing inactive packages must be reported for a separate publication decision, not silently re-enabled.

The added migration only inserts missing requirement rows into existing tables. Reverting application code does not remove those rows or undo a later package setup. Use the setup result's before/after records to review its effects; do not delete catalog or request data as an automatic rollback. When reverting to an older commit that lacks the setup script, clear this QA pre-deploy command in the same release operation; otherwise that older image cannot run it.

## Verification

Local checks: 181/181 mobile tests, syntax for 62 mobile JavaScript files, web TypeScript, changed web ESLint checks and 2/2 route checks passed. Backend targeted groups passed 37/37, 7/7, 22/22 and 13/13; these groups overlap and are not a unique total. All 77 migrations applied on a fresh synthetic PostgreSQL database. The draft, customer-order and late-navigation regressions were demonstrated failing before their fixes.

The QA package setup passed 5/5 targeted tests: the default CLI dry-run, creation of only missing quote packages with five correctly scoped requirements, idempotence, preservation of every existing service field and customized/disabled requirements, and refusal of production or unproved environments without exposing credentials. This setup has not been run against QA or any live database.

The quote self-order regressions were demonstrated failing before the guard: the API returned 201 for quote-priced services or visas. After the fix, 19/19 targeted backend tests passed across quote/fixed selection, coupon accounting, customer isolation, feature flags and public scope. Existing financial fixtures now explicitly use FIXED pricing; their assertions were retained. The account-panel changes also passed TypeScript, changed-file ESLint and the 2/2 route checks. Three browser scenarios cover quote navigation, a fixed-to-quote change after loading and a normal fixed-price coupon order; these require the final CI run.

Final workflow results must be read against this branch's exact commit; the passing results of PR #214 do not approve this later extension.

Browser regression coverage includes the public hotel entry, travel-package itinerary/documents reaching the correct request, disabled services, quote presentation, narrow layouts and the mobile guide.

Device checks and deployment/distribution remain release steps under the existing owner-approval policy. No live catalog data, price, account or infrastructure setting was changed while preparing this code.
