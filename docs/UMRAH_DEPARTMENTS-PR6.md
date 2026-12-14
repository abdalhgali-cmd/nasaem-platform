# PR-6 — Staff departments and auto-assignment

Stacked on PR-5 (#225). Owner brief 2026-12-13, phase 9. Synthetic data only.

## Already in place (kept)
- Manual assignment by a manager (`PATCH /api/contact-requests/:id/assign`,
  notifies the employee) and the employee's concurrency-safe claim of an
  unassigned Umrah request (`POST /:id/claim`); an employee works an Umrah
  request only while it is assigned to them.
- Roles decide permissions: payments are confirmed by ACCOUNTANT/ADMIN,
  refunds and prices by ADMIN, bank accounts by managers.

## Added
- `StaffDepartment` (one per service kind and organization: UMRAH,
  EGYPT_CLEARANCE, VISA, FAMILY_VISIT, FLIGHT, FERRY, HOTEL, GENERAL) and
  `StaffDepartmentMember` (available, lastAssignedAt). Migration
  `20261214090000_staff_departments` — two new tables, nothing else changes.
- **Auto-assignment** of each new request (direct and draft submissions, one
  hook in `announceNewContactRequest`), only when the manager turned it on for
  that department (default **off** → behaviour unchanged):
  - candidates: members marked available, ACTIVE, role EMPLOYEE, same
    organization (an accountant or a manager is never a member);
  - choice: fewest open (not closed) assigned requests → assigned longest ago
    (never first) → id;
  - the department row is locked while choosing, so simultaneous requests are
    spread (4 requests, 2 employees → 2 each); the assignment is conditional,
    so a claim or a manager's assignment that came first is never overridden;
  - audited `CONTACT_REQUEST_AUTO_ASSIGNED` (department, open cases,
    candidates) and the employee is notified (`CASE_ASSIGNED`); no candidate →
    stays unassigned, audited `AUTO_ASSIGN_NO_CANDIDATE`;
  - best-effort: an error never fails the customer's submission.
- API `/api/staff-departments`: `GET /` and `PUT /:key` (ADMIN/SUPER_ADMIN:
  name, autoAssign, active, members); `GET /me` and `PATCH /me/availability`
  (an employee changes only their own availability).
- Web «الإسناد» page: managers see each department, its members with open
  cases, add/remove members, availability and the auto-assignment switch;
  an employee sees only their own availability.

## Permission split (tested)
Membership grants nothing: an employee of the Umrah department is still
refused confirm-payment, refunds, payment accounts and price changes (403),
and the price does not move.

## Tests
- Backend `staffDepartments.test.js` (6): choice order; off by default; only
  eligible members; audit + notification; no candidate; concurrent spread;
  claim not overridden; manager reassign; own availability only; other
  organization invisible; public-form request auto-assigned; permission split.
  RBAC baseline: 4 routes.
- Playwright `admin-departments.spec.ts`: manager adds a member and turns
  auto-assignment on (HOTEL department, restored after); employee sees only
  their availability and cannot change the department (403).
