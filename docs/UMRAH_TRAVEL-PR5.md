# PR-5 — Umrah package details, seats and travel plan

Stacked on PR-4 (#222). Owner brief 2026-12-13, phases 1 and 8. Synthetic data
only. No price, bank account or key is changed; no carrier, hotel or booking
system is connected.

## Already in place (kept)
- Three package kinds (VISA_ONLY / AIR / SEA) as a `KIND:` feature, snapshotted
  on each request (`intakeData.umrahPackage`); included / excluded services,
  hotel, nights, transport as features; admin package manager.

## Added
- **Package facts** (`Service`, additive, nullable): `durationDays`,
  `departureDate`, `returnDate`, `terms`, `seatsTotal`, `seatsReserved`
  (default 0, DB CHECK `seatsReserved <= seatsTotal`). Public in the catalog.
  Admin create/update refuses a return before departure or a seat count
  below the seats already reserved (400 `INVALID_PACKAGE_DETAILS`).
- **Seats** (`umrah/umrah-packages.js`): a flight/sea submission holds one seat
  per pilgrim inside the request's creation transaction with a conditional
  `UPDATE … WHERE seatsReserved + n <= seatsTotal`, so the last seat goes to
  exactly one of two simultaneous submissions; the other gets 409
  `SEATS_UNAVAILABLE` and nothing is created. Direct and draft submissions
  both. A package without `seatsTotal` is unlimited; visa-only never holds
  seats. `ContactRequest.seatsHeld` records the hold.
- **Release**: closing a request as CANCELLED or REJECTED gives its seats back
  (audited `seatsReleased`). A reopened request does **not** take seats again
  automatically — staff re-check availability.
- **Travel plan** (`UmrahTravelPlan`, one per request, `umrah/umrah-travel-plan.js`):
  `GET` / `PUT /api/contact-requests/:id/umrah/travel-plan`, SUPER_ADMIN /
  ADMIN / EMPLOYEE of the request's organization (an employee only on a case
  assigned to them). Carrier, trip number, departure city/place/time, return
  time, Makkah and Madinah hotels, transport, meeting point, instructions,
  contact numbers. Unknown fields refused; return before departure refused;
  closed request refused; visa-only → 409 `TRAVEL_PLAN_NOT_APPLICABLE`.
  Audited `UMRAH_TRAVEL_PLAN_UPDATED`; the customer gets an in-app notice.
- **Customer view**: `progress.umrah.travelPlan` (flight/sea only; `null` until
  staff add it; who edited it is not exposed) on the website journey and in
  the Android app's journey view.
- **Web**: admin package fields (days, dates, seats, terms) and seats-left
  badge; package card shows duration, dates and seats left («اكتملت
  المقاعد» at 0); staff case panel «تفاصيل الرحلة» editor.

## Not done / limits
- Ticket attachments for the trip use the existing deliverables (services
  files); no separate upload here.
- Seats-left on the card is informational; the seat is held only on submit.
- No real carrier/hotel inventory: the plan is what the agency tells pilgrims.

## Migration
`20261213160000_umrah_package_details` — additive columns, a CHECK, a new
table. Not applied to any live database.

## Tests
- Backend `umrahTravelPlan.test.js` (4): package detail validation; seats held,
  concurrent last seat (one 201, one 409), never oversold, release on cancel
  and re-use; unlimited package and visa-only hold nothing; travel plan save,
  customer view, notification, audit, other organization refused, visa-only
  refused. `contactRequestIntake.test.js` public-field allowlist extended.
- Mobile `umrah-journey-view.test.mjs`: travel plan rendered, escaped,
  placeholder, absent for visa-only.

## Update after the owner's review (2026-12-14) — seats removed
The seat hold described above is **removed** (branch `fix/umrah-review-20261214`):
no seat is held, deducted or released, and no request is refused on a seat
count (`SEATS_UNAVAILABLE` no longer exists). The admin form, the public card
and the app no longer show or accept a seat count. Dates, duration, terms,
the travel plan (carrier, hotels, meeting point …) and activating /
deactivating a package are kept. The `Service.seatsTotal/seatsReserved` and
`ContactRequest.seatsHeld` columns stay in the schema, unused (no destructive
migration).
