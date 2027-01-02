# Staff access matrix — requests and passports (S-04)

Owner decision 2027-01-02: least privilege for staff reads, by organization, department, role, assignment and delegation. An unassigned queue shows only what is needed to claim. Managers keep organization-wide oversight. Finance sees what its reviews need.

Every row is scoped to the caller's organization first. Another organization's id returns **404**, the same as a missing one.

## Roles

| Role | Reads requests | Changes requests |
|---|---|---|
| SUPER_ADMIN, ADMIN (managers) | every request in the organization, in full | yes, including reassigning; not bound by claim or department |
| EMPLOYEE | see the table below | only requests assigned to them (OPS-02: claim first) |
| ACCOUNTANT (and an EMPLOYEE using financial authorization on finance routes) | list and detail for payment context, as before; no workflow changes | finance actions only, through their own guards |
| CONTENT_MANAGER | none | none |

## EMPLOYEE, one request (`/api/contact-requests/:id/...`, guarded by `requireContactRequestOrganization`)

Checks run in this order (`enforceEmployeeRead`, `backend/src/middleware/organization.middleware.js`):

| The request is… | GET `/:id` | GET `/:id/warnings` | Any other GET (application, documents, files, notes, tasks, timeline, Egypt workspace, travel plan, providers, customer messages, receipt file…) | Writes |
|---|---|---|---|---|
| assigned to me | full | yes | yes | yes |
| in a department closed to members (`restrictToMembers`) that I'm not in | 403 `DEPARTMENT_ONLY` | 403 | 403 | 403 |
| offered to me in a **pending** shift handoff (delegation) | full | yes | yes | 403 `ASSIGNED_TO_OTHER` until I accept |
| assigned to a colleague | 403 `ASSIGNED_TO_OTHER` | 403 | 403 | 403 |
| unassigned | **claim view**: `accessView: "CLAIM"`; passports `•••123`; phone and e-mail masked; no `phoneNormalized` | yes | 409 `CLAIM_REQUIRED` | 409 `CLAIM_REQUIRED` (claim with `POST /:id/claim`) |

## EMPLOYEE, lists and queues

| Endpoint | What an employee gets |
|---|---|
| `GET /api/contact-requests` (and its Umrah queue views) | own + unassigned + offered in a pending handoff; `assignedUserId=<colleague>` returns nothing; passports masked in every row (unchanged) |
| `GET /api/contact-requests/umrah-focus` | counts over the same rows |
| `GET /api/contact-requests/egypt/queue` | same rows |
| `GET /api/operations-overview` | same rows; orders unchanged |
| `GET /api/contact-requests/queue-summary` | organization counts only (no rows) — unchanged |
| `GET /api/passport-custody` | own custody + requests assigned to them (`visibleWhere`, OPS-05) |
| `GET /api/finance/external` | only personal custodies they hold (FIN-01) |

## Not yet covered (phase 2, tracked as SEC-04b)

Catalog **orders** (`/api/orders`), **customers** (`/api/customers`), order **documents** (`/api/documents`), **support chat** (has its own `staffScope`) and **notifications** still follow their earlier rules. Review each for the same model. Until then they are organization-scoped and role-gated, not assignment-scoped.

## Tests

- `backend/tests/leastPrivilegeReads.test.js`: colleague closed on 8 read paths; masked claim view and 409 until claim; handoff delegation only while pending; list, Egypt queue and operations board scoped; managers and finance unchanged.
- Updated to the new rule: `assignmentWriteGuard.test.js` (a colleague's request now 403 on read), `serviceOperations.test.js` (closed department: no read), `providerSubmissions.test.js` (claim before reading providers).
- `rbacMatrix.test.js` checks the roles each route allows.
