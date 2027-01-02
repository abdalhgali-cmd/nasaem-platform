# PR-2 — Umrah payment safety: transfer reference, duplicates, confirmation

Stacked on PR-1 (#219, guarantors) and BE-01 (#217). Owner brief 2026-12-13,
phase 5. Synthetic data only; no deployment, no live migration, no merge; no
real money, bank account, price or key touched.

## What already existed (verified, kept)
- FIXED price accepted before payment; the receipt is uploaded against an
  agency account and the shown invoice version (`payment-access`); a changed
  invoice or account is refused (409).
- Receipt upload moves the request to «بانتظار مراجعة الدفع» only; it is never
  marked paid until a person confirms it.
- Confirmation is a finance action (`ACCOUNTANT`, `ADMIN`, `SUPER_ADMIN`;
  `EMPLOYEE` 403), runs under the request's row lock and issues one
  `PaymentReceipt` with the invoice amount and the frozen SDG rate.
- Rejection with a reason; the customer re-uploads; history kept.
- BE-01 (#217): a QUOTE service never creates an `Order`; locked prices and an
  idempotent self-checkout.

## What this PR adds
| Brief | Implementation |
| --- | --- |
| Customer enters the transfer's reference number | optional field on the website payment step; server normalizes it (case, spaces, dashes, Arabic digits) and stores it with the account paid into (`ContactRequestDocument.transferReference`, `settlementAccountId`); an unusable value is refused with nothing recorded |
| Accountant reviews amount, currency, reference | the staff payment panel shows each receipt's reference, or «بدون رقم مرجعي — طابقه مع كشف البنك» |
| Detect duplicate references | the same reference into the same account on another request's receipt (not rejected) is flagged to staff at upload and **blocks confirmation**, re-checked under the request's lock |
| Authorized override | only `ADMIN`/`SUPER_ADMIN` can confirm a duplicate, with a written reason (≥ 5 chars), audited with the other requests; `ACCOUNTANT` cannot |
| No duplicate confirmation on retry/concurrency | tested: two accountants confirming at once → one 200, one 409, one receipt, one audit row |
| Tabby / Tamara | prepared, **not enabled**: `payment-settlement/installments.js` lists both as unavailable and refuses to start, whatever the environment says |

## Deliberately not enabled
- **Partial payments**: confirmation always records the full accepted invoice
  amount (the accountant does not type an amount). A per-package partial
  policy needs a payment ledger and an owner decision; not built here.
- **The reference is optional** at the server and on the website, so the
  installed Android app and older pages keep working; staff see when it is
  missing. Making it mandatory is a one-line change once the app sends it.
- **Refunds** of contact-request payments are part of the lifecycle PR (PR-3).
- A receipt image is never treated as proof that money arrived.

## Migration (additive)
`20261213120000_receipt_transfer_reference`: two nullable columns and an index.
Not run on any live database; safe for older code.

## Tests
- Backend `transferReference.test.js` (5): normalization; invalid reference
  records nothing; stored with the account; duplicate flagged, accountant
  blocked, admin without reason blocked, admin with reason confirms (audited);
  another account / a rejected receipt is not a duplicate; employee 403, other
  organization refused, concurrent confirmation decided once, amount = invoice.
- Backend `installmentsDisabled.test.js` (1).
- Playwright `umrah-payment-journey` now types a reference and checks it is
  stored normalized; payment-step, settlement, recovery and admin-workflow
  specs pass unchanged.
