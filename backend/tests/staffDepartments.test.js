// Staff departments and auto-assignment (owner brief 2026-12-13, phase 9).
// A new request goes to an available, active EMPLOYEE of its department with
// the fewest open cases (tie: assigned longest ago); simultaneous requests
// are spread, never doubled up; a claim is never overridden; with
// auto-assignment off (the default) nothing changes. Membership grants no
// permission: an employee of the Umrah department still cannot confirm
// payments, refund, manage bank accounts or change prices. Synthetic data.
import "./env.js";
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import prisma from "../src/config/database.js";
import { app, request, uniqueSuffix } from "./helpers/api.js";
import { createOrganization, createStaffUser, staffClient } from "./helpers/staff.js";
import { testPhone } from "./helpers/workflow.js";
import { autoAssignRequest, pickAssignee } from "../src/modules/staff-departments/auto-assign.js";

const DEFAULT_ORG = "org_nasaem_default";
let umrahService;

before(async () => {
  umrahService = await prisma.service.findFirst({ where: { category: "UMRAH_PACKAGE" }, select: { id: true } });
  assert.ok(umrahService, "seeded Umrah package");
});

async function org() {
  const organization = await createOrganization("dept");
  const admin = staffClient(await createStaffUser({ role: "ADMIN", organizationId: organization.id }));
  return { organization, admin };
}

const newRequest = (organizationId, extra = {}) => prisma.contactRequest.create({
  data: { name: `TEST-DEPT ${uniqueSuffix()}`, phone: testPhone(), message: "TEST-DEPT", organizationId, serviceId: umrahService.id, ...extra },
});

describe("choosing the assignee", () => {
  test("fewest open cases, then assigned longest ago (never first), then id", () => {
    const old = new Date("2026-01-01");
    const recent = new Date("2026-06-01");
    assert.equal(pickAssignee([{ userId: "b", open: 2, lastAssignedAt: null }, { userId: "a", open: 1, lastAssignedAt: recent }]).userId, "a");
    assert.equal(pickAssignee([{ userId: "a", open: 1, lastAssignedAt: recent }, { userId: "b", open: 1, lastAssignedAt: old }]).userId, "b");
    assert.equal(pickAssignee([{ userId: "a", open: 1, lastAssignedAt: old }, { userId: "b", open: 1, lastAssignedAt: null }]).userId, "b");
    assert.equal(pickAssignee([{ userId: "b", open: 0, lastAssignedAt: null }, { userId: "a", open: 0, lastAssignedAt: null }]).userId, "a");
    assert.equal(pickAssignee([]), null);
  });
});

describe("auto-assignment", () => {
  test("off by default; on: only available active employees of the organization; fewest open cases; audited and notified", async () => {
    const { organization, admin } = await org();
    const busy = await createStaffUser({ role: "EMPLOYEE", organizationId: organization.id });
    const free = await createStaffUser({ role: "EMPLOYEE", organizationId: organization.id });
    const away = await createStaffUser({ role: "EMPLOYEE", organizationId: organization.id });
    const accountant = await createStaffUser({ role: "ACCOUNTANT", organizationId: organization.id });
    const outsider = await createStaffUser({ role: "EMPLOYEE" });

    const offRequest = await newRequest(organization.id);
    assert.equal((await autoAssignRequest(offRequest.id)).reason, "AUTO_ASSIGN_OFF");

    const badMember = await admin.put("/api/staff-departments/UMRAH").send({ autoAssign: true, members: [{ userId: accountant.id }] });
    assert.equal(badMember.body.code, "INVALID_MEMBER", "an accountant is never a member");
    const foreign = await admin.put("/api/staff-departments/UMRAH").send({ autoAssign: true, members: [{ userId: outsider.id }] });
    assert.equal(foreign.body.code, "INVALID_MEMBER", "nor someone from another organization");
    assert.equal((await admin.put("/api/staff-departments/NOPE").send({})).status, 404);

    const saved = await admin.put("/api/staff-departments/UMRAH").send({
      autoAssign: true,
      members: [{ userId: busy.id }, { userId: free.id }, { userId: away.id, available: false }],
    });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    await newRequest(organization.id, { assignedUserId: busy.id });

    const r = await newRequest(organization.id);
    const outcome = await autoAssignRequest(r.id);
    assert.deepEqual(outcome, { assigned: true, userId: free.id });
    assert.equal((await prisma.contactRequest.findUnique({ where: { id: r.id } })).assignedUserId, free.id);
    const audit = await prisma.activityLog.findFirst({ where: { entityId: r.id, action: "CONTACT_REQUEST_AUTO_ASSIGNED" } });
    assert.equal(audit.newValue.department, "UMRAH");
    assert.ok(await prisma.notification.findFirst({ where: { userId: free.id, contactRequestId: r.id, type: "CASE_ASSIGNED" } }));

    // The list shows members, open cases and the eligible employees.
    const list = (await admin.get("/api/staff-departments")).body.data;
    const umrah = list.departments.find((d) => d.key === "UMRAH");
    assert.equal(umrah.autoAssign, true);
    assert.equal(umrah.members.find((m) => m.userId === free.id).openCases, 1);
    assert.ok(!list.employees.some((e) => e.id === accountant.id || e.id === outsider.id));

    // A deactivated or unavailable member is never chosen; no candidate → stays unassigned.
    await prisma.user.update({ where: { id: free.id }, data: { status: "INACTIVE" } });
    await prisma.user.update({ where: { id: busy.id }, data: { status: "INACTIVE" } });
    const none = await newRequest(organization.id);
    assert.equal((await autoAssignRequest(none.id)).reason, "NO_CANDIDATE");
    assert.equal((await prisma.contactRequest.findUnique({ where: { id: none.id } })).assignedUserId, null);
    assert.ok(await prisma.activityLog.findFirst({ where: { entityId: none.id, action: "AUTO_ASSIGN_NO_CANDIDATE" } }));
  });

  test("simultaneous requests are spread evenly; a claim that came first is never overridden", async () => {
    const { organization, admin } = await org();
    const a = await createStaffUser({ role: "EMPLOYEE", organizationId: organization.id });
    const b = await createStaffUser({ role: "EMPLOYEE", organizationId: organization.id });
    await admin.put("/api/staff-departments/UMRAH").send({ autoAssign: true, members: [{ userId: a.id }, { userId: b.id }] });

    const requests = await Promise.all([1, 2, 3, 4].map(() => newRequest(organization.id)));
    const outcomes = await Promise.all(requests.map((r) => autoAssignRequest(r.id)));
    const counts = outcomes.reduce((acc, o) => ({ ...acc, [o.userId]: (acc[o.userId] || 0) + 1 }), {});
    assert.deepEqual(Object.values(counts).sort(), [2, 2], JSON.stringify(counts));

    const claimed = await newRequest(organization.id, { assignedUserId: a.id });
    assert.equal((await autoAssignRequest(claimed.id)).reason, "NOT_APPLICABLE");
    assert.equal((await prisma.contactRequest.findUnique({ where: { id: claimed.id } })).assignedUserId, a.id);

    // The manager still reassigns, with a reason.
    const other = outcomes[0].userId === a.id ? b.id : a.id;
    const unexplained = await admin.patch(`/api/contact-requests/${requests[0].id}/assign`).send({ assignedUserId: other });
    assert.equal(unexplained.body.code, "REASON_REQUIRED");
    const moved = await admin.patch(`/api/contact-requests/${requests[0].id}/assign`).send({ assignedUserId: other, reason: "إجازة الموظف" });
    assert.equal(moved.status, 200, JSON.stringify(moved.body));
  });

  test("an employee changes only their own availability; another organization's department stays invisible", async () => {
    const { organization, admin } = await org();
    const employeeUser = await createStaffUser({ role: "EMPLOYEE", organizationId: organization.id });
    const employee = staffClient(employeeUser);
    assert.equal((await employee.patch("/api/staff-departments/me/availability").send({ available: false })).body.code, "NOT_A_MEMBER");
    await admin.put("/api/staff-departments/UMRAH").send({ members: [{ userId: employeeUser.id }] });
    assert.equal((await employee.patch("/api/staff-departments/me/availability").send({ available: false })).status, 200);
    const mine = (await employee.get("/api/staff-departments/me")).body.data;
    assert.deepEqual(mine.map((d) => [d.key, d.available]), [["UMRAH", false]]);
    assert.equal((await employee.get("/api/staff-departments")).status, 403, "only managers see the departments");
    assert.equal((await employee.put("/api/staff-departments/UMRAH").send({ autoAssign: true })).status, 403);

    const other = await org();
    const theirs = (await other.admin.get("/api/staff-departments")).body.data.departments.find((d) => d.key === "UMRAH");
    assert.deepEqual(theirs.members, [], "members of another organization are not visible");
    assert.equal(theirs.autoAssign, false);
  });
});

describe("a submitted request is auto-assigned (default organization, general department)", () => {
  let admin;
  let employeeUser;
  before(async () => {
    admin = staffClient(await createStaffUser({ role: "ADMIN" }));
    employeeUser = await createStaffUser({ role: "EMPLOYEE" });
  });
  after(async () => {
    await prisma.staffDepartment.deleteMany({ where: { organizationId: DEFAULT_ORG, key: "GENERAL" } });
  });

  test("the public form's new request lands with the department's employee", async () => {
    const saved = await admin.put("/api/staff-departments/GENERAL").send({ autoAssign: true, members: [{ userId: employeeUser.id }] });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    const res = await request(app).post("/api/contact-requests").send({ name: "TEST-DEPT عام", phone: testPhone(), message: "TEST-DEPT استفسار" });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const row = await prisma.contactRequest.findUnique({ where: { id: res.body.data.id } });
    assert.equal(row.assignedUserId, employeeUser.id);
  });
});

describe("membership grants no permission", () => {
  test("an Umrah-department employee is still refused payments, refunds, bank accounts and prices", async () => {
    const { organization } = await org();
    const employeeUser = await createStaffUser({ role: "EMPLOYEE", organizationId: organization.id });
    const orgAdmin = staffClient(await createStaffUser({ role: "ADMIN", organizationId: organization.id }));
    await orgAdmin.put("/api/staff-departments/UMRAH").send({ autoAssign: true, members: [{ userId: employeeUser.id }] });
    const employee = staffClient(employeeUser);
    const r = await newRequest(organization.id, { assignedUserId: employeeUser.id });

    assert.equal((await employee.post(`/api/contact-requests/${r.id}/confirm-payment`).send({})).status, 403);
    assert.equal((await employee.post(`/api/contact-requests/${r.id}/refunds`).send({ amount: 1, currency: "SAR", reason: "TEST" })).status, 403);
    assert.equal((await employee.post("/api/payment-accounts").send({ name: "TEST", bankName: "TEST", accountName: "TEST", accountNumber: "1", currency: "SAR" })).status, 403);
    assert.equal((await employee.patch(`/api/services/${umrahService.id}`).send({ basePrice: 1 })).status, 403);
    // And the price did not move.
    assert.notEqual(Number((await prisma.service.findUnique({ where: { id: umrahService.id } })).basePrice), 1);
  });
});
