# Remaining tasks

States: NOT_STARTED, IN_PROGRESS, IMPLEMENTED, TESTED, REVIEWED, MERGED, QA_DEPLOYED, BLOCKED.

| ID | Pri | Task | State | Files | Acceptance | Blocker / next |
|---|---|---|---|---|---|---|
| SEC-04 | P1 | Least-privilege reads for requests (phase 1) | IMPLEMENTED, TESTED | organization.middleware, staff-visibility.js, list/Egypt queue/ops board | `leastPrivilegeReads.test.js` 4/4; full backend 1817 with 3 tests updated to the new rule; 12 employee E2E files pass locally | PR pending CI |
| SEC-04b | P2 | Same model for catalog orders, customers, order documents, support chat, notifications; mask phone/e-mail in list rows of unassigned requests | NOT_STARTED | orders, customers, documents | — | — |
| SEC-05 | P1 | Outbox for Order/Payment WhatsApp + admin alert | MERGED, QA_DEPLOYED | payments.controller, orders.service, customer-messages | no direct `sendWhatsAppMessage` outside OTP; retry/dead-letter tests | #253; `outboundMessageOutbox.test.js` |
| OPS-01 | P1 | Refuse exact duplicate active request (org + normalized passport + service/variant + travel date); audited admin exception | MERGED, QA_DEPLOYED | case-intelligence, contact-requests intake | concurrent-submission test | #251; `duplicateActiveRequest.test.js` |
| OPS-02 | P1 | Claim required before sensitive actions in every service (today Umrah only for unassigned) | MERGED, QA_DEPLOYED | organization.middleware, workflow-lock | per-service tests; E2E adjusted | claim branch in #257; 24 test files now claim first |
| OPS-03 | P1 | Handoff: reject, overdue alert, deadline kept after acceptance, manager escalation | MERGED, QA_DEPLOYED | shift-handoff.js, operations center | tests for each transition | #252; `shiftHandoffLifecycle.test.js` |
| OPS-04 | P1 | Customer-confirmed receipt of approvals/visas/tickets/circulars, per document revision | MERGED, QA_DEPLOYED | customer-portal, tracking, mobile | staff cannot create a customer confirmation | #254; web tracking only — mobile app button NOT_STARTED |
| OPS-05 | P1 | Physical passport custody subsystem | MERGED, QA_DEPLOYED | new module + migration | concurrency, isolation, no PII in QR | #255; printing/scanning on real devices NOT TESTED |
| FIN-01 | P1 | Custody holder (incl. EMPLOYEE) records own remittance; never approves | MERGED, QA_DEPLOYED | finance.routes, external-intake | extend externalIntake test | #250; `externalIntake.test.js` |
| SVC-01 | P2 | Hotels, tourism, honeymoon, transfers, drivers as real request workflows | NOT_STARTED | services catalog, intake form schema | end-to-end test per service | — |
| UX-01 | P2 | Fix #247's 10 Playwright failures; motion/design system across services; Umrah package above the fold | IN_PROGRESS (Umrah first screen MERGED via #256; #247 and motion NOT_STARTED) | web, mobile | Playwright green; before/after screenshots | — |
| SEC-08 | P2 | Server-side pagination for finance queues with global totals | MERGED (#258, `33720c0`) | external-intake, finance-center | totals independent of page | response paged; DB query still reads all org rows — move filter to SQL next |
| REL-07 | P2 | Port #213's two commits or record why not | NOT_STARTED | whatsapp-bot learning | — | — |
| REL-08 | P3 | File-level review of Aug–Oct PRs (#53–#136) before closing | NOT_STARTED | — | register entry per PR | — |
| EXT-01 | — | Real Android device test | BLOCKED | — | owner's phone | owner |
| EXT-02 | — | Official WhatsApp number + Meta templates | BLOCKED | — | — | owner / Meta |
| EXT-03 | — | Airline credentials (Tarco/Badr/GNS) | BLOCKED | — | — | owner |
| EXT-04 | — | Real production backup + restore | BLOCKED | — | — | owner approval (production) |
| EXT-05 | — | Commercial prices B-01..B-03 | BLOCKED | — | — | owner |
| DAST-01 | P2 | OWASP ZAP baseline against QA; MobSF static scan of the QA APK | NOT_STARTED | — | report with findings triaged | — |

**Next task:** SEC-04b, then SVC-01.
