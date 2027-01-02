# PR-4 — Umrah documents history and per-pilgrim visa details

Stacked on PR-3 (#221). Owner brief 2026-12-13, phases 4 and 7. Synthetic data
only; no migration in this PR (the columns came with PR-1).

## Already in place (kept)
- Per-pilgrim and per-guarantor documents with their states: «بانتظار الرفع»
  (MISSING), «قيد المراجعة» (PENDING), «مقبول», «مرفوض» with the reason, and a
  rejected file waiting for its replacement («بانتظار التصحيح»). Staff can ask
  for one document again without the customer redoing the request; a
  replacement supersedes only that file (history kept).
- Visa files tied to the right pilgrims, publish confirmation, partial then
  complete issuance, the customer downloads only their own request's files
  (#211, #219).

## Added
- `GET /api/contact-requests/:id/documents/:documentId/history` (staff of the
  organization): every version of the same requirement for the same
  pilgrim/guarantor, with each review decision and re-upload request from the
  audit trail.
- `PATCH /api/contact-requests/:id/travelers/:travelerId/visa-details`
  (staff, after execution starts): the visa number (normalized) and issue date
  (not in the future), audited. Shown to the customer beside that pilgrim only
  once the visa file is published. Staff case panel has the form.
- No official visa-issuing or enquiry integration exists or is claimed.

## Tests
- Backend `umrahVisaDetails.test.js` (2): refused before execution, invalid
  number/future date, other organization refused, hidden until published and
  only beside the right pilgrim, lifecycle «إصدار جزئي»; document history keeps
  both versions and both decisions, other organization refused.
- RBAC baseline (2 routes); Playwright admin-umrah-visa-state,
  admin-umrah-workspace, umrah-acceptance pass.
