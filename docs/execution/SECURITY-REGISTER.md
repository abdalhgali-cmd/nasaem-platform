# Security register

Severity: Critical / High / Medium / Low. Status: OPEN, FIXED-UNMERGED, FIXED-MERGED, ACCEPTED-RISK, NEEDS-DECISION.

| ID | Sev | Finding | Files | Evidence | Fix | Regression test | Status |
|---|---|---|---|---|---|---|---|
| S-01 | High | Employee could change a request assigned to a colleague in every service except Umrah | `middleware/organization.middleware.js`, `contact-request-workflow/workflow-lock.js` | `assignmentWriteGuard.test.js` test 1 returned 200 before the fix | 403 `ASSIGNED_TO_OTHER` before and under the row lock | `assignmentWriteGuard.test.js` | FIXED-UNMERGED (candidate) |
| S-02 | Medium | Shift handoff bypassed a members-only department | `contact-requests/shift-handoff.js` | test 3 returned 200 | eligibility checked in list, offer and accept | same file | FIXED-UNMERGED |
| S-03 | Medium | Handoff without notifications | same | test 4 found no notification | in-app notice after commit; decline, cancel and overdue escalation (#252) | same file + `shiftHandoffLifecycle.test.js` | FIXED-UNMERGED (candidate 2) |
| S-04 | Medium | Every employee reads every request of the agency incl. passports | `organization.middleware.js` ("Reading is open to all staff") | code | employee reads own/offered in full, unassigned as masked claim view, colleague's 403; lists, Egypt queue, ops board scoped (`docs/security/RBAC-MATRIX.md`) | `leastPrivilegeReads.test.js` | FIXED-UNMERGED (phase 1: requests; orders/customers/order documents = SEC-04b) |
| S-05 | Medium | Fire-and-forget WhatsApp in Orders/Payments/admin alert | `payments.controller.js:122,152`, `orders.service.js:277`, `contact-requests.service.js:560` | code | `OutboundMessage` outbox: dedupe, backoff, dead letter, manager resend (#253) | `outboundMessageOutbox.test.js` | FIXED-UNMERGED (candidate 2) |
| S-06 | Low | semver ReDoS GHSA-rfgr-cjwv-66j6 | `backend/package-lock.json` | `npm audit` | semver 7.8.6 | `npm audit --omit=dev` = 0 | FIXED-UNMERGED |
| S-07 | Low | `xlsx` tarball from cdn.sheetjs.com | `backend/package.json:45` | — | lockfile already pins sha512 integrity, so the build is reproducible and tamper-evident; residual risk = CDN availability. Vendoring needs the tarball (CDN blocked in this environment) | — | ACCEPTED-RISK (revisit) |
| S-08 | Low | `/finance/external` loads every row | `finance/external-intake.js` | code | SEC-08 | — | OPEN |


## Added in candidate 2 (`integration/nasaem-release-2-20270102`)
| ID | Sev | Change | PR | Test | Status |
|---|---|---|---|---|---|
| F-01 | High (finance) | Custody holder records own remittance only; approval stays independent (holder/enterer excluded) | #250 | `externalIntake.test.js` | FIXED-UNMERGED |
| OPS-01 | Medium | Exact duplicate active request refused; manager exception audited, single use, 48 h | #251 | `duplicateActiveRequest.test.js` | FIXED-UNMERGED |
| OPS-02 | Medium | Claim before change in every service | claim branch | `assignmentWriteGuard`, `umrahAssignment` + 24 updated files | FIXED-UNMERGED |
| OPS-04 | Low | Receipt stages: sent / downloaded / customer-confirmed kept separate | #254 | `deliverableReceipt.test.js` | FIXED-UNMERGED |
| OPS-05 | Medium | Passport custody: opaque QR, scoped reads, holder-only moves | #255 | `passportCustody.test.js` | FIXED-UNMERGED |

Not performed yet: DAST against QA, MobSF on the APK. This register does not claim the application is secure.
