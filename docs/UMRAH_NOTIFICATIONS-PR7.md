# PR-7 — Request WhatsApp messages with delivery truth; assistant boundaries

Stacked on PR-6 (#227). Owner brief 2026-12-13, phase 10. Synthetic data; the
WhatsApp provider is faked in every test — no real message is sent.

## Already in place (kept)
- In-app notifications to the customer for the request's events (payment
  open/confirmed/rejected, invoice, offer, execution, files and visas,
  refund, travel plan, Egypt approvals) — `notifyRequestCustomer`.
- `CustomerMessageDelivery`: the "request received" WhatsApp/e-mail and the
  receipt e-mail, with atomic claim, retries and a reconciler; ACCEPTED means
  "the provider accepted it", never "delivered".

## Changed
- The customer's WhatsApp messages about request events were
  fire-and-forget with no record. Each is now a `CustomerMessageDelivery` row
  (`kind = EVENT:<name>:<ref>`, text in `body`), recorded before the staff
  response (one insert) and sent right after it in the background — the
  provider never delays the action. Same states, claim, retries (up to 5,
  backoff) and reconciler as the confirmation; an event message expires after
  72 h. Events: payment open/confirmed/rejected, document requested/reviewed,
  file ready, execution started, status changed, completed, price set, offer,
  Egypt approval. Message texts are unchanged.
- WhatsApp not configured or switched off → `SKIPPED` (never shown as sent).
  A provider "OK" without a message id is **not** accepted (retried).
- **Delivery truth:** new `deliveryStatus` / `deliveredAt`. Only the
  provider's signed status webhook moves a message to sent → delivered →
  read (never backwards), or failed.
- Staff case panel «رسائل العميل (واتساب)»: each message with an honest state
  — «واتساب غير مفعّل — لم تُرسل», «قُبلت لدى المزوّد — لم يُؤكَّد الوصول»,
  «وصلت», «قُرئت», «فشلت», «غير مؤكدة».
- Not changed: tracking OTP (synchronous by design), staff alerts, Order
  messages.

## Assistant («نسيم») boundaries — tested
- No assistant module imports the payment, refund, visa-publishing, invoice
  or price modules, nor writes those tables (the only pricing helper it uses,
  `fixed-price.js`, computes totals and is checked write-free).
- At runtime, «أكد دفعي», «أصدر تأشيرتي», «غيّر السعر», «استرداد» through the
  simulator change no payment status, execution, deliverable, refund or price.

## Migration
`20261214120000_customer_message_events` — three nullable columns and an
index on `CustomerMessageDelivery`. Not applied to any live database.

## Not done (needs the owner)
- Real WhatsApp sending needs the agency's Meta credentials and approved
  templates (`WHATSAPP_TEMPLATE_NAME`); until configured every message is
  SKIPPED and visible as such.

## Tests
- `requestEventMessages.test.js` (4), `whatsappBotBoundaries.test.js` (6);
  `contactRequestAutoCompletion.test.js` now waits for the background send
  before counting messages (assertions unchanged).
