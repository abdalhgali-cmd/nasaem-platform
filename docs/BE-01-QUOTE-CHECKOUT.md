# BE-01 — close QUOTE self-checkout

## Base and provenance

- Worktree inspection: the original checkout was clean on `main` at `af5467ca7cde55cb8e563893f8345e27b9cb6be1`. It remains untouched.
- Independent branch: `fix/be-01-quote-checkout-20261212`, based on PR #216, `feature/backend-services-integration-20261212` at `86ba0a1b439658a258abeb33e1834484718c0487`.
- The requested backlog is on the audit branch `docs/project-audit-20261212` at `a1c31b89c7e09e1ae5cd84033aa2b2e82fd774a8`, a documentation-only child of #216. Its BE-01 row requires rejecting QUOTE before financial effects and checking concurrent pricing changes.
- Narrow source from PR #215: commit `4ab206f7ba8ad0f177f6e2940539cffc8f27803c`, `fix: route quoted account services through intake`. The selected service/linked active visa must have usable FIXED pricing; otherwise return `409 SERVICE_REQUIRES_INTAKE` before Order/coupon/confirmation.
- No full cherry-pick or merge of #215. No service-scope expansion, HOTEL enablement, travel-package migration/setup, rollout or mobile changes.

## Financial behavior

The customer session supplies the owner ID. Each new self-checkout takes the customer's row lock, then shared locks on the Service and selected VisaType before reading their current active/link/pricing state. Ordinary catalog updates conflict with these locks. Order creation, history, coupon redemption, retry identity and the in-app confirmation commit in one transaction. A rejected request has none of those financial effects.

FIXED checkout requires a UUID `submissionKey`, `acceptedTotal` (the catalog subtotal before the coupon) and `acceptedCurrency`. The server computes the amount from its locked catalog rows and quantity; client `unitPrice`, `discount` and `pricingMode` never set the price. Missing acceptance or changed amount/currency returns a 409 requiring review. QUOTE, including a positive catalog amount, remains an intake flow. Staff quote approval and existing staff-created Orders are unchanged.

The `(customerId, selfSubmissionKey)` unique index stores the retry identity with a normalized payload fingerprint. The same key and payload return the existing order with HTTP 200 and `replayed: true`, even after its catalog price changes. A changed payload with the same key returns `409 IDEMPOTENCY_CONFLICT`. A fresh committed order returns HTTP 201. Replays create no new coupon usage, history, notification or creation audit event. Failed transactions do not consume the key.

The website sends the confirmed catalog amount/currency and preserves unresolved attempts for recovery. QUOTE directs the customer to intake; pricing conflicts require explicit review, never automatic resubmission. The installed mobile app has no POST caller of this self-checkout endpoint; its existing intake flows are unchanged.

Payment approval already locks the Order and rereads the Payment and balance. Its rules and role restrictions remain unchanged. Tests now exercise simultaneous approvals, overpayment, a changed balance while waiting, employee denial and cross-organization denial.

## Files

| Area | Files | Purpose |
| --- | --- | --- |
| Customer checkout | `customer-portal.service.js`, `.controller.js`, `.validators.js` | Locked pricing, retry contract and conflict responses |
| Shared creation helpers | `orders.service.js`, `utils/sequence.js`, `utils/systemActor.js` | Reuse the caller's transaction, including the sequence and inactive system actor |
| Storage | `prisma/schema.prisma`, migration `20261212140000_self_order_idempotency` | Two nullable Order fields and a customer-scoped unique index |
| Backend tests | `customerOrderPricingMode.test.js`, `be01PaymentRetry.test.js`, `selfOrderSystemActor.test.js` | Financial effects, real lock barriers, retries, payment RBAC and single-connection/rollback regression |
| Existing fixtures | `customerDataIsolation.test.js`, `orderCouponPricing.test.js` | Explicit synthetic FIXED fixtures and valid confirmation/retry inputs; existing assertions retained |
| Website | `account-dashboard.tsx`, `account-registration.spec.ts` | Minimal checkout contract/recovery and browser regressions |

## Verification

All local tests use synthetic fixtures in an isolated PostgreSQL 16 container with no published database port. No live database, customer records, real provider or agency configuration was used.

- Regression on unchanged #216 source: the new QUOTE test fails with actual HTTP 201 versus expected 409, proving the original defect.
- Checkout/pricing/concurrency + existing coupon/IDOR selection: **27/27 passed**, no failures or skips.
- Single-connection system-actor transaction and rollback: **2/2 passed**.
- Affected orders/payments/finance/RBAC/pricing selection: **162/162 passed**, no failures or skips.
- Follow-up checkout/scope selection after moving the unchanged scope guard behind replay: **25/25 passed** (19 checkout + 6 scope). This overlaps the earlier checkout selection and is not added to it.
- Website checkout Playwright regressions: **5/5 passed**, including a lost response followed by a changed catalog price/currency or QUOTE mode. Website typecheck and targeted ESLint passed. Local production build was blocked fetching Google Fonts (Cairo/Inter) through the environment network; no font/config workaround was committed. Browser results and CI production build are recorded in the PR.
- GitHub Actions results are recorded in the PR for its exact head; parent CI is not evidence for this change.

## Follow-up on the first CI run (2026-12-13)

- CI on `e3252675` failed 2 of 1466 backend tests, both in `umrahActivationScript.test.js`; the base `86ba0a1` passed 1441/1441. Cause: `activate-umrah-pricing.js` read `GET /services?limit=200`, but the server caps a page at 100. Once the new BE-01 fixtures put more than 100 services in the shared test database, the Umrah packages fell off page one and the script reported them as missing. It now reads every page. The same latent bug would hit any catalog with more than 100 services. A new regression test sorts 110 synthetic services ahead of the packages; it fails without the fix and passes with it.
- The category feature-flag gate from #215 (`HOTEL_SEARCH`, `SECURITY_APPROVAL`; the same gate contact-request intake applies) was missing from self-checkout. With `PUBLIC_INTAKE_SCOPE=ALL`, a FIXED hotel could be ordered while `HOTEL_SEARCH` was off. It is now checked inside the locked transaction before any effect and returns `403 FEATURE_DISABLED`. A new test covers it: it fails without the gate and passes with it.

## Remaining release considerations

- This is a Draft PR, not release approval. No main merge, QA/production deployment, live migration, bank account, agency price or system-key change was performed.
- The migration is additive and preserves all existing rows. Before any future release, apply it through the approved migration/recovery process. Do not drop retry identities on rollback; reverting the application would also reopen the old checkout vulnerability.
- Old self-checkout callers missing retry identity or price acceptance now fail closed with 409 and must refresh/update. This is intentional; silently accepting legacy writes cannot guarantee retry safety or price consent.
- Idempotency covers one stable submission key. A deliberately new key represents a new order; it is not a global ban on repeat purchases. Cross-device recovery and notification delivery beyond the persisted in-app event belong to the broader BE-09/BE-13 workflows.
- Existing service scope, feature flags, permissions and quote-review workflows are preserved. BE-02 scope/flag consistency and the remaining backlog are separate work; this PR does not certify them complete.
