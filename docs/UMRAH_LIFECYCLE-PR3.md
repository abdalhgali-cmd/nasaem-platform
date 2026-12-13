# PR-3 — Umrah request lifecycle, transitions and refunds

Stacked on PR-2 (#220), PR-1 (#219) and BE-01 (#217). Owner brief 2026-12-13,
phase 6 (and the refund part of phase 5). Synthetic data only; nothing
deployed, merged or migrated live; no money moves.

## The stages (derived, never a second status column)
`umrah/umrah-lifecycle.js umrahLifecycleStage(request)` reads facts the system
already records — the document checklist, the pricing mode/invoice, the
payment status, the execution start, the published visa/service files per
pilgrim, the closed outcome and the refunds — and returns one of:

| Key | Label |
| --- | --- |
| DRAFT | مسودة (the saved intake draft, before submission) |
| AWAITING_DOCUMENTS | بانتظار المستندات |
| DOCUMENT_REVIEW | مراجعة المستندات |
| AWAITING_PRICE | بانتظار تحديد أو اعتماد السعر |
| AWAITING_PAYMENT | بانتظار الدفع |
| PAYMENT_REVIEW | مراجعة الدفع |
| PAID | مدفوع |
| IN_EXECUTION | جاري تنفيذ إجراءات العمرة |
| VISAS_PARTIAL | إصدار جزئي للتأشيرات |
| VISAS_COMPLETE | إصدار مكتمل (flight/sea: services still pending) |
| READY_FOR_DELIVERY | جاهز للتسليم |
| COMPLETED | مكتمل |
| CANCELLED / REJECTED / REFUNDED | ملغى / مرفوض / مسترد |

It is returned in the journey (`progress.umrah.lifecycle`) to the customer
(account, /track, app) and staff, and shown on the website journey card.

## Transitions and permissions
The moves between stages are the existing guarded actions
(`contact-request-workflow/workflow-policy.js`), documented as
`UMRAH_TRANSITIONS`: documents uploaded by the customer and reviewed by staff;
price issued by staff and approved by the customer; receipt uploaded by the
customer, confirmed/rejected by finance roles only; execution started by staff
only when every required document is accepted and the payment confirmed;
visas published only after execution; completion; closing as cancelled or
rejected; refunds by administrators. Skipping a financial or document step is
refused (tested: execution before payment, refund before confirmation).

## Refunds (new)
`POST /api/contact-requests/:id/refunds` — `ADMIN`/`SUPER_ADMIN` only (not the
accountant, not the employee), same organization, after the payment is
confirmed, in the receipt's currency, never above what remains of the
confirmed amount, with a reason; under the request's row lock (two at once:
one recorded); an idempotency key makes a retry return the same refund. It
records money returned by hand and moves none. Audited; the customer is told
in the app. When refunds reach the paid amount the stage is «مسترد».

## Migration (additive)
`20261213140000_contact_request_refunds` (new table). Not run live.

## Tests
- Backend `umrahLifecycle.test.js` (3): every stage from facts in order (unit);
  refunds — accountant/employee 403, other organization refused, wrong
  currency, above the paid amount, idempotent retry, customer notified,
  concurrent refunds never exceed the amount, full refund → «مسترد»;
  execution before payment refused; staff detail carries the stage.
- RBAC baseline: the refund route.
- Playwright `umrah-acceptance`: the customer sees «إصدار جزئي للتأشيرات»
  then «مكتمل» (visa only auto-completes).

## Not done here
A separate "delivered to the customer" confirmation (READY_FOR_DELIVERY →
COMPLETED is the existing completion); cancellation fees/policy (owner
decision); staff case-panel stage chip (the stage is in the API).
