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

## Verification

Local checks: 181/181 mobile tests, syntax for 62 mobile JavaScript files, web TypeScript, changed web ESLint checks and 2/2 route checks passed. Backend targeted groups passed 37/37, 7/7, 22/22 and 13/13; these groups overlap and are not a unique total. All 77 migrations applied on a fresh synthetic PostgreSQL database. The draft, customer-order and late-navigation regressions were demonstrated failing before their fixes.

Final workflow results must be read against this branch's exact commit; the passing results of PR #214 do not approve this later extension.

Browser regression coverage includes the public hotel entry, travel-package itinerary/documents reaching the correct request, disabled services, quote presentation, narrow layouts and the mobile guide.

Device checks and deployment/distribution remain release steps under the existing owner-approval policy. No live catalog data, price, account or infrastructure setting was changed while preparing this code.
