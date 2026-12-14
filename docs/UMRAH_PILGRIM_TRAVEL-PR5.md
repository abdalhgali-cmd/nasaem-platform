# PR-5 — Umrah: each pilgrim's confirmed travel (phase 8)

Stacked on PR-4 (#222). Synthetic data only.

## Added
- Additive migration `20261214090000_umrah_pilgrim_travel`: nullable
  `Traveler.trip*` columns (carrier, trip number, booking/ticket reference,
  from, to, departure, return, updated at/by). No backfill; older app code
  ignores them, so rolling back the code stays safe.
- `PUT /api/contact-requests/:id/umrah/pilgrim-travel` (SUPER_ADMIN, ADMIN,
  EMPLOYEE of the request's organization; not the accountant): one or several
  pilgrims at once (a group usually shares a trip). Only after execution has
  started and only for a package with flight or sea services; a visa-only
  package is refused (`TRAVEL_NOT_INCLUDED`), its optional ticket booking stays
  a separate request. Trip/booking numbers are normalized; a date-time without
  a zone is read as Saudi time; the return must be after the departure.
  Audited as `UMRAH_PILGRIM_TRAVEL_RECORDED` with old and new values.
- Customer («رحلتي إلى الحرمين», website and the account API the app reads):
  `pilgrims[].travel` appears beside a pilgrim only once that pilgrim's
  service documents (tickets) are published. A trip staff are still arranging
  is never shown as a confirmed booking.
- Staff case panel: «بيانات سفر المعتمرين» form (pilgrim checkboxes) and a
  one-line trip summary under each pilgrim.

## Not included
- No airline/ferry provider integration; this is the agency's own record.
- The Android screen shows `travel` once phase 11 renders it.

## Tests
- Backend `umrahPilgrimTravel.test.js` (3): validation (normalization, Saudi
  time, impossible date, return before departure); refused before execution,
  unknown pilgrim, other organization, accountant; recorded for two pilgrims
  then one changed; hidden until that pilgrim's ticket is published and only
  beside them; two audits; visa-only refused. RBAC baseline updated.
