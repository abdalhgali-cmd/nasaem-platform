# Security register

Severity: Critical / High / Medium / Low. Status: OPEN, FIXED-UNMERGED, FIXED-MERGED, ACCEPTED-RISK, NEEDS-DECISION.

| ID | Sev | Finding | Files | Evidence | Fix | Regression test | Status |
|---|---|---|---|---|---|---|---|
| S-01 | High | Employee could change a request assigned to a colleague in every service except Umrah | `middleware/organization.middleware.js`, `contact-request-workflow/workflow-lock.js` | `assignmentWriteGuard.test.js` test 1 returned 200 before the fix | 403 `ASSIGNED_TO_OTHER` before and under the row lock | `assignmentWriteGuard.test.js` | FIXED-UNMERGED (candidate) |
| S-02 | Medium | Shift handoff bypassed a members-only department | `contact-requests/shift-handoff.js` | test 3 returned 200 | eligibility checked in list, offer and accept | same file | FIXED-UNMERGED |
| S-03 | Medium | Handoff without notifications | same | test 4 found no notification | in-app notice after commit | same file | FIXED-UNMERGED (reject/cancel/overdue: OPS-03) |
| S-04 | Medium | Every employee reads every request of the agency incl. passports | `organization.middleware.js` ("Reading is open to all staff") | code | owner approved least privilege; SEC-04 | — | OPEN |
| S-05 | Medium | Fire-and-forget WhatsApp in Orders/Payments/admin alert | `payments.controller.js:122,152`, `orders.service.js:277`, `contact-requests.service.js:560` | code | SEC-05 | — | OPEN |
| S-06 | Low | semver ReDoS GHSA-rfgr-cjwv-66j6 | `backend/package-lock.json` | `npm audit` | semver 7.8.6 | `npm audit --omit=dev` = 0 | FIXED-UNMERGED |
| S-07 | Low | `xlsx` tarball from cdn.sheetjs.com | `backend/package.json:45` | — | lockfile already pins sha512 integrity, so the build is reproducible and tamper-evident; residual risk = CDN availability. Vendoring needs the tarball (CDN blocked in this environment) | — | ACCEPTED-RISK (revisit) |
| S-08 | Low | `/finance/external` loads every row | `finance/external-intake.js` | code | SEC-08 | — | OPEN |

Not performed yet: DAST against QA, MobSF on the APK. This register does not claim the application is secure.
