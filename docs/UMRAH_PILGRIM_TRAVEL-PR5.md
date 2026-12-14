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

# Phase 10 — WhatsApp status messages through the outbox

## Before
Status messages to the customer (document reviewed or requested, payment
opened/confirmed/rejected, price set, offer added, execution started, file
ready, completion, Egypt approval steps) were fire-and-forget
`sendWhatsAppMessage` calls: a provider error or a restart lost them, nothing
was recorded, nothing retried (gap report §7, BE-13).

## Now
- Additive migration `20261214100000_customer_message_body`: nullable
  `CustomerMessageDelivery.body`.
- `customer-messages/status-outbox.js`: each message is a
  `CustomerMessageDelivery` row (`kind = STATUS:<event>:<key>`, channel
  WHATSAPP) with its text, claimed atomically, retried with back-off (1, 5, 15,
  60 min; at most 5 attempts) by the existing reconciler, expired after 72 h.
  A send interrupted mid-way becomes UNCERTAIN and is never re-sent
  automatically. WhatsApp not configured/switched off or no number: SKIPPED,
  visible to staff. The same business event queued twice is one message.
- Content unchanged: event and reference only — no passport/iqama numbers,
  codes or token links.
- `POST /api/contact-requests/:id/customer-messages/:messageId/resend` (staff of
  the organization): re-sends a FAILED, SKIPPED or UNCERTAIN status message,
  audited `CUSTOMER_STATUS_MESSAGE_RESENT`; an ACCEPTED one is refused.
- Staff Umrah case panel: «رسائل واتساب للعميل» — each message, its honest
  state («قبلها مزود واتساب» is never shown as delivered) and «إعادة الإرسال».
- Unchanged and out of scope: the admin-number alert, tracking OTP, Orders
  (older module) messages, provider delivery webhooks.

## Owner decisions still needed before real sending
Official WhatsApp number, approved Meta templates and spending limits. With
`WHATSAPP_TEMPLATE_NAME` set every message goes out as that template's single
parameter. Nothing was sent to a real number in this work.

# Phase 11 — Android: the pilgrim's visa number and trip

`www/js/umrah-journey-view.js` shows, beside each pilgrim, the visa number
(once the visa is published) and the confirmed trip with times in Saudi time
(once that pilgrim's tickets are published), exactly as the server sends them.
Test: `umrah-journey-view.test.mjs`. NOT TESTED on a physical phone.

## Tests (phases 10 and 11)
- Backend `statusOutbox.test.js` (5): sent once and stored; repeated event not
  re-sent; provider failure retried when due; abandoned send UNCERTAIN and not
  re-sent; old row expires; no phone / not configured SKIPPED; staff re-send,
  other organization refused, accepted not re-sent, audited.
- Mobile 176/176.
