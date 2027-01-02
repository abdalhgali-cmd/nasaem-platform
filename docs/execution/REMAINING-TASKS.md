# Remaining tasks

States: NOT_STARTED, IN_PROGRESS, IMPLEMENTED, TESTED, REVIEWED, MERGED, QA_DEPLOYED, BLOCKED.

| ID | Pri | Task | State | Files | Acceptance | Blocker / next |
|---|---|---|---|---|---|---|
| SEC-04 | P1 | Least-privilege reads: employee sees full request/passports only when assigned, department member, or delegated; unassigned queue shows minimum fields to claim; managers org-wide; accountant finance fields only | NOT_STARTED | organization.middleware, contact-requests list/search, documents download, dashboards, exports | RBAC matrix doc + 403/404 tests per endpoint family | large; design first |
| SEC-05 | P1 | Outbox for Order/Payment WhatsApp + admin alert | NOT_STARTED | payments.controller, orders.service, customer-messages | no direct `sendWhatsAppMessage` outside OTP; retry/dead-letter tests | — |
| OPS-01 | P1 | Refuse exact duplicate active request (org + normalized passport + service/variant + travel date); audited admin exception | NOT_STARTED | case-intelligence, contact-requests intake | concurrent-submission test | — |
| OPS-02 | P1 | Claim required before sensitive actions in every service (today Umrah only for unassigned) | NOT_STARTED | organization.middleware, workflow-lock | per-service tests; E2E adjusted | E2E relies on unassigned Egypt work |
| OPS-03 | P1 | Handoff: reject, overdue alert, deadline kept after acceptance, manager escalation | NOT_STARTED | shift-handoff.js, operations center | tests for each transition | — |
| OPS-04 | P1 | Customer-confirmed receipt of approvals/visas/tickets/circulars, per document revision | NOT_STARTED | customer-portal, tracking, mobile | staff cannot create a customer confirmation | — |
| OPS-05 | P1 | Physical passport custody subsystem | NOT_STARTED | new module + migration | concurrency, isolation, no PII in QR | — |
| FIN-01 | P1 | Custody holder (incl. EMPLOYEE) records own remittance; never approves | NOT_STARTED | finance.routes, external-intake | extend externalIntake test | — |
| SVC-01 | P2 | Hotels, tourism, honeymoon, transfers, drivers as real request workflows | NOT_STARTED | services catalog, intake form schema | end-to-end test per service | — |
| UX-01 | P2 | Fix #247's 10 Playwright failures; motion/design system across services; Umrah package above the fold | NOT_STARTED | web, mobile | Playwright green; before/after screenshots | — |
| SEC-08 | P2 | Server-side pagination for finance queues with global totals | NOT_STARTED | external-intake, finance-center | totals independent of page | — |
| REL-07 | P2 | Port #213's two commits or record why not | NOT_STARTED | whatsapp-bot learning | — | — |
| REL-08 | P3 | File-level review of Aug–Oct PRs (#53–#136) before closing | NOT_STARTED | — | register entry per PR | — |
| EXT-01 | — | Real Android device test | BLOCKED | — | owner's phone | owner |
| EXT-02 | — | Official WhatsApp number + Meta templates | BLOCKED | — | — | owner / Meta |
| EXT-03 | — | Airline credentials (Tarco/Badr/GNS) | BLOCKED | — | — | owner |
| EXT-04 | — | Real production backup + restore | BLOCKED | — | — | owner approval (production) |
| EXT-05 | — | Commercial prices B-01..B-03 | BLOCKED | — | — | owner |
