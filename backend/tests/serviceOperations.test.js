// Service operations (owner brief 2026-12-22, sections 17–19 and 22): working
// hours, limits and pressure in the assignment, the waiting queue, reassignment
// with its reason, a department closed to its members, the independent
// financial authorization, the free «تسريع الطلب» and the operations overview.
import "./env.js";
import { before, describe, test } from "node:test";
import assert from "node:assert/strict";
import prisma from "../src/config/database.js";
import { uniqueSuffix } from "./helpers/api.js";
import { createOrganization, createStaffUser, staffClient } from "./helpers/staff.js";
import { createTestVisa, readyAndPaid, submitRequest, testPhone, trackingClient, uploadReceipt, priceAndApprove, acceptAllDocuments, claimFor } from "./helpers/workflow.js";
import { assignWaitingRequests, autoAssignRequest } from "../src/modules/staff-departments/auto-assign.js";
import { onDuty } from "../src/modules/staff-departments/work-schedule.js";
import { closePassedExpedites } from "../src/modules/request-expedite/request-expedite.service.js";
import { operationsOverview } from "../src/modules/operations-overview/operations-overview.routes.js";

const DEFAULT_ORG = "org_nasaem_default";
let umrah;
before(async () => { umrah = await prisma.service.findFirst({ where: { category: "UMRAH_PACKAGE" }, select: { id: true } }); });

async function org() {
  const organization = await createOrganization("ops");
  const client = async (role, extra = {}) => { const user = await createStaffUser({ role, organizationId: organization.id }); return { ...staffClient(user), user, ...extra }; };
  return { organization, client, admin: await client("ADMIN"), superAdmin: await client("SUPER_ADMIN") };
}
const newRequest = (organizationId, extra = {}) => prisma.contactRequest.create({ data: { name: `TEST-OPS ${uniqueSuffix()}`, phone: testPhone(), message: "TEST-OPS", organizationId, serviceId: umrah.id, ...extra } });
const assignee = async (id) => (await prisma.contactRequest.findUnique({ where: { id }, select: { assignedUserId: true } })).assignedUserId;
const saveUmrah = (admin, members, extra = {}) => admin.put("/api/staff-departments/UMRAH").send({ autoAssign: true, members, ...extra });

describe("working hours", () => {
  // 2026-12-21 is a Monday; Khartoum is UTC+2.
  const schedule = { 1: [{ from: "09:00", to: "12:00" }, { from: "14:00", to: "17:00" }] };
  test("inside, between and outside the periods; an official holiday; none recorded", () => {
    assert.equal(onDuty(schedule, new Date("2026-12-21T07:00:00Z")), true, "09:00 in Khartoum");
    assert.equal(onDuty(schedule, new Date("2026-12-21T06:59:00Z")), false);
    assert.equal(onDuty(schedule, new Date("2026-12-21T11:00:00Z")), false, "the break");
    assert.equal(onDuty(schedule, new Date("2026-12-21T15:00:00Z")), false, "17:00 is over");
    assert.equal(onDuty(schedule, new Date("2026-12-22T08:00:00Z")), false, "no hours on Tuesday");
    assert.equal(onDuty(schedule, new Date("2026-12-21T07:00:00Z"), { weeklyHolidays: [], holidays: [{ date: "2026-12-21", name: "عطلة" }] }), false);
    assert.equal(onDuty(null, new Date()), true);
    assert.equal(onDuty({}, new Date()), true);
  });
});

describe("assignment", () => {
  test("off-duty, full and other-role members are skipped; the lighter load wins; nobody → queue, then the highest priority first", async () => {
    const { organization, admin, client } = await org();
    const [off, full, free] = [await client("EMPLOYEE"), await client("EMPLOYEE"), await client("EMPLOYEE")];
    assert.equal((await saveUmrah(admin, [{ userId: off.user.id }, { userId: full.user.id, maxOpenCases: 1 }, { userId: free.user.id }])).status, 200);
    const monday = new Date("2026-12-21T08:00:00Z");
    assert.equal((await admin.put(`/api/staff-departments/staff/${off.user.id}/schedule`).send({ workSchedule: { 0: [{ from: "09:00", to: "17:00" }] } })).status, 200);
    assert.equal((await admin.put(`/api/staff-departments/staff/${off.user.id}/schedule`).send({ workSchedule: { 0: [{ from: "17:00", to: "09:00" }] } })).status, 400);
    await newRequest(organization.id, { assignedUserId: full.user.id });
    // `free` has two ordinary requests; `full` is at its limit of one.
    await newRequest(organization.id, { assignedUserId: free.user.id });
    await newRequest(organization.id, { assignedUserId: free.user.id });
    const first = await newRequest(organization.id);
    assert.equal((await autoAssignRequest(first.id, { now: monday })).userId, free.user.id);

    // Without a limit, one overdue urgent request weighs three: `free` (3) ties
    // with it and `full` was never auto-assigned, so it is next.
    await saveUmrah(admin, [{ userId: full.user.id, maxOpenCases: null }, { userId: free.user.id }]);
    await prisma.contactRequest.updateMany({ where: { assignedUserId: full.user.id }, data: { priority: "URGENT", dueAt: new Date("2026-12-01") } });
    assert.equal((await autoAssignRequest((await newRequest(organization.id)).id, { now: monday })).userId, full.user.id);
    assert.equal((await autoAssignRequest((await newRequest(organization.id)).id, { now: monday })).userId, free.user.id, "3 against 4");

    await saveUmrah(admin, [{ userId: free.user.id, available: false }]);
    const low = await newRequest(organization.id);
    const urgent = await newRequest(organization.id, { priority: "URGENT" });
    for (const r of [low, urgent]) assert.equal((await autoAssignRequest(r.id, { now: monday })).reason, "NO_CANDIDATE");
    assert.equal((await admin.get("/api/staff-departments")).body.data.waiting, 2);
    assert.equal((await assignWaitingRequests({ now: monday, organizationId: organization.id })).assigned, 0);
    // Room for exactly one more: the urgent request, although it came later.
    const open = await prisma.contactRequest.count({ where: { assignedUserId: free.user.id, status: { not: "CLOSED" } } });
    await saveUmrah(admin, [{ userId: free.user.id, available: true, maxOpenCases: open + 1 }]);
    assert.equal((await assignWaitingRequests({ now: monday, organizationId: organization.id })).assigned, 1);
    assert.equal(await assignee(urgent.id), free.user.id);
    assert.equal(await assignee(low.id), null, "still waiting, not lost");
  });

  test("finance and management take their own roles only, and never a request", async () => {
    const { admin, superAdmin, client } = await org();
    const [accountant, employee] = [await client("ACCOUNTANT"), await client("EMPLOYEE")];
    assert.equal((await admin.put("/api/staff-departments/FINANCE").send({ members: [{ userId: employee.user.id }] })).body.code, "INVALID_MEMBER");
    assert.equal((await admin.put("/api/staff-departments/FINANCE").send({ members: [{ userId: accountant.user.id }] })).status, 200);
    assert.equal((await superAdmin.patch(`/api/users/${employee.user.id}/finance-access`).send({ financeAccess: true })).status, 200);
    assert.equal((await admin.put("/api/staff-departments/FINANCE").send({ members: [{ userId: accountant.user.id }, { userId: employee.user.id }] })).status, 200);
    assert.equal((await admin.put("/api/staff-departments/MANAGEMENT").send({ members: [{ userId: employee.user.id }] })).body.code, "INVALID_MEMBER");
  });

  test("moving a request to another employee keeps everything and records from, to, why and who", async () => {
    const { organization, admin, client } = await org();
    const [a, b] = [await client("EMPLOYEE"), await client("EMPLOYEE")];
    const request = await newRequest(organization.id, { assignedUserId: a.user.id });
    assert.equal((await a.post(`/api/contact-requests/${request.id}/notes`).send({ body: "ملاحظة قبل النقل" })).status, 201);
    assert.equal((await admin.patch(`/api/contact-requests/${request.id}/assign`).send({ assignedUserId: b.user.id })).body.code, "REASON_REQUIRED");
    assert.equal(await assignee(request.id), a.user.id);
    assert.equal((await admin.patch(`/api/contact-requests/${request.id}/assign`).send({ assignedUserId: b.user.id, reason: "إجازة" })).status, 200);
    const row = await prisma.activityLog.findFirst({ where: { entityId: request.id, action: "CONTACT_REQUEST_ASSIGNED" } });
    assert.equal(row.userId, admin.user.id);
    assert.deepEqual([row.oldValue.assignedUserId, row.newValue.assignedUserId, row.newValue.reason], [a.user.id, b.user.id, "إجازة"]);
    assert.equal(await prisma.caseNote.count({ where: { contactRequestId: request.id } }), 1);
    assert.equal(await prisma.notification.count({ where: { userId: a.user.id, type: "CASE_REASSIGNED" } }), 1);
  });
});

describe("permissions", () => {
  test("a department closed to its members: others neither read, change nor claim, unless assigned", async () => {
    const { organization, admin, client } = await org();
    const [member, other] = [await client("EMPLOYEE"), await client("EMPLOYEE")];
    const { visaType } = await createTestVisa(staffClient(await createStaffUser({ role: "ADMIN" })));
    const request = await prisma.contactRequest.create({ data: { name: `TEST-OPS ${uniqueSuffix()}`, phone: testPhone(), message: "TEST-OPS", organizationId: organization.id, visaTypeId: visaType.id } });
    const note = (who) => who.post(`/api/contact-requests/${request.id}/notes`).send({ body: "ملاحظة اختبار" });
    // Open department: the only gate on an unassigned request is the claim (OPS-02).
    assert.equal((await note(other)).body.code, "CLAIM_REQUIRED", "open by default: claim first, no department gate");
    assert.equal((await admin.put("/api/staff-departments/VISA").send({ restrictToMembers: true, members: [{ userId: member.user.id }] })).status, 200);
    assert.equal((await note(member)).body.code, "CLAIM_REQUIRED", "a member passes the department gate and meets the claim");
    assert.equal((await note(other)).body.code, "DEPARTMENT_ONLY");
    assert.equal((await other.post(`/api/contact-requests/${request.id}/claim`).send({})).body.code, "DEPARTMENT_ONLY");
    // S-04: outside a closed department the request is not readable either.
    const read = await other.get(`/api/contact-requests/${request.id}`);
    assert.equal(read.status, 403);
    assert.equal(read.body.code, "DEPARTMENT_ONLY");
    assert.equal((await member.get(`/api/contact-requests/${request.id}`)).body.data.accessView, "CLAIM", "a member sees the claim view");
    assert.equal((await admin.patch(`/api/contact-requests/${request.id}/assign`).send({ assignedUserId: other.user.id })).status, 200);
    assert.equal((await note(other)).status, 201, "assigned to them by the manager");
  });

  test("an employee approves a payment only with the independent financial authorization", async () => {
    const admin = staffClient(await createStaffUser({ role: "ADMIN" }));
    const superAdmin = staffClient(await createStaffUser({ role: "SUPER_ADMIN" }));
    const user = await createStaffUser({ role: "EMPLOYEE" });
    const employee = staffClient(user);
    const { visaType, requirement } = await createTestVisa(admin);
    const phone = testPhone();
    const id = await submitRequest({ phone, visaType, requirement, travelers: 1 });
    const tracking = trackingClient(phone);
    await claimFor(employee, id);
    await acceptAllDocuments(employee, id);
    await priceAndApprove({ staff: employee, tracking, id });
    await uploadReceipt(tracking, id);
    const confirm = () => employee.post(`/api/contact-requests/${id}/confirm-payment`).send({});
    assert.equal((await confirm()).status, 403);
    assert.equal((await admin.patch(`/api/users/${user.id}/finance-access`).send({ financeAccess: true })).status, 403, "a super admin's decision");
    assert.equal((await superAdmin.patch(`/api/users/${user.id}/finance-access`).send({ financeAccess: true })).status, 200);
    const offered = (await employee.get(`/api/contact-requests/${id}`)).body.data.allowedActions;
    assert.ok(offered.includes("CONFIRM_PAYMENT"), JSON.stringify(offered));
    assert.equal((await employee.get("/api/staff-departments")).status, 403, "nothing else is granted");
    assert.equal((await employee.get("/api/users")).status, 403);
    const confirmed = await confirm();
    assert.equal(confirmed.status, 200, JSON.stringify(confirmed.body));
    assert.equal(await prisma.activityLog.count({ where: { entityId: user.id, action: "USER_FINANCE_ACCESS_CHANGED", newValue: { path: ["financeAccess"], equals: true } } }), 1);
    // It ends with a change of role, and only an employee can have it.
    assert.equal((await superAdmin.patch(`/api/users/${user.id}/role`).send({ role: "CONTENT_MANAGER" })).status, 200);
    assert.equal((await prisma.user.findUnique({ where: { id: user.id } })).financeAccess, false);
    assert.equal((await superAdmin.patch(`/api/users/${user.id}/finance-access`).send({ financeAccess: true })).body.code, "FINANCE_ACCESS_ROLE");
    assert.equal((await employee.get(`/api/contact-requests/${id}/payment-receipt/file`)).status, 403);
  });
});

describe("«تسريع الطلب»", () => {
  test("free, once per stage, raises the priority, tells the employee, ends with the stage; internal facts stay hidden", async () => {
    const admin = staffClient(await createStaffUser({ role: "ADMIN" }));
    const accountant = staffClient(await createStaffUser({ role: "ACCOUNTANT" }));
    const user = await createStaffUser({ role: "EMPLOYEE" });
    const employee = staffClient(user);
    const { visaType, requirement } = await createTestVisa(admin);
    const phone = testPhone();
    const id = await submitRequest({ phone, visaType, requirement, travelers: 1 });
    const tracking = trackingClient(phone);
    await prisma.contactRequest.update({ where: { id }, data: { assignedUserId: user.id } });
    const ask = () => tracking.post(`/api/tracking/requests/${id}/expedite`).send({});

    const before = await tracking.request(id);
    assert.equal(before.expedite.available, true);
    for (const key of ["priority", "assignedUserId", "dueAt", "assignmentQueuedAt", "expedites"]) assert.equal(key in before, false, key);
    const answers = await Promise.all([ask(), ask()]);
    assert.deepEqual(answers.map((r) => r.status).sort(), [201, 409], "two taps, one request");
    assert.equal((await ask()).body.code, "EXPEDITE_ALREADY_REQUESTED");
    assert.equal((await trackingClient(testPhone()).post(`/api/tracking/requests/${id}/expedite`).send({})).status, 404, "another customer");
    const row = await prisma.contactRequest.findUnique({ where: { id }, include: { expedites: true, invoice: true } });
    assert.deepEqual([row.priority, row.expedites.length, row.expedites[0].previousPriority], ["HIGH", 1, "NORMAL"]);
    assert.equal(row.invoice, null, "nothing is charged");
    assert.equal(await prisma.notification.count({ where: { userId: user.id, type: "REQUEST_EXPEDITE", contactRequestId: id } }), 1);
    const shown = await tracking.request(id);
    assert.equal(shown.expedite.available, false);
    assert.ok(shown.expedite.requestedAt);
    const mine = await operationsOverview({ organizationId: DEFAULT_ORG, bucket: "expedited", assignedUserId: user.id });
    assert.deepEqual(mine.rows.map((r) => r.id), [id]);

    // The staff's answer is recorded and the priority goes back.
    const handled = await employee.post(`/api/contact-requests/${id}/expedites/${row.expedites[0].id}/handle`).send({ note: "تمت المراجعة" });
    assert.equal(handled.status, 200, JSON.stringify(handled.body));
    assert.equal((await prisma.contactRequest.findUnique({ where: { id } })).priority, "NORMAL");

    // Waiting on the customer: nothing to speed up.
    await acceptAllDocuments(employee, id);
    await priceAndApprove({ staff: employee, tracking, id });
    assert.equal((await ask()).body.code, "EXPEDITE_WAITING_CUSTOMER");
    assert.equal((await tracking.request(id)).expedite.available, false);

    // A new stage of the agency's: once more, and it ends when payment is accepted.
    await uploadReceipt(tracking, id);
    assert.equal((await ask()).status, 201);
    assert.equal((await accountant.post(`/api/contact-requests/${id}/confirm-payment`).send({})).status, 200);
    await closePassedExpedites();
    const last = await prisma.requestExpedite.findUnique({ where: { contactRequestId_stage: { contactRequestId: id, stage: "PAYMENT_REVIEW" } } });
    assert.equal(last.status, "PASSED");
    assert.equal((await prisma.contactRequest.findUnique({ where: { id } })).priority, "NORMAL");
  });

  test("the manager can stop it", async () => {
    const admin = staffClient(await createStaffUser({ role: "ADMIN" }));
    const { visaType, requirement } = await createTestVisa(admin);
    const phone = testPhone();
    const id = await submitRequest({ phone, visaType, requirement, travelers: 1 });
    const tracking = trackingClient(phone);
    try {
      assert.equal((await admin.put("/api/request-expedite/settings").send({ enabled: false })).status, 200);
      assert.equal((await tracking.request(id)).expedite.available, false);
      assert.equal((await tracking.post(`/api/tracking/requests/${id}/expedite`).send({})).body.code, "EXPEDITE_DISABLED");
    } finally {
      await admin.put("/api/request-expedite/settings").send({ enabled: true });
    }
  });
});

describe("the operations overview", () => {
  test("counts the organization's own open requests by what they wait for; order number and passport search", async () => {
    const { organization, admin, client } = await org();
    const employee = await client("EMPLOYEE");
    const passport = `OPS${uniqueSuffix().slice(-7)}`;
    const late = await newRequest(organization.id, { dueAt: new Date(Date.now() - 86_400_000), assignedUserId: employee.user.id, travelers: { create: [{ fullName: "TEST مسافر", passportNo: passport }] } });
    await newRequest(organization.id, { paymentStatus: "AWAITING_TRANSFER", priority: "URGENT" });
    await newRequest(organization.id, { paymentStatus: "CONFIRMED", executionStartedAt: new Date() });
    await newRequest(organization.id, { status: "CLOSED" });
    const read = async (query = "") => (await employee.get(`/api/operations-overview${query}`)).body.data;
    const all = await read();
    assert.deepEqual([all.totals.open, all.totals.delayed, all.totals.awaitingPayment, all.totals.awaitingIssuance, all.totals.unassigned], [3, 1, 1, 1, 2], JSON.stringify(all.totals));
    assert.equal(all.rows[0].priority, "URGENT");
    assert.equal(all.departments.find((d) => d.key === "UMRAH").open, 3);
    assert.equal((await read("?department=FLIGHT")).totals.open, 0);
    assert.deepEqual((await read(`?bucket=delayed&assignedUserId=mine`)).rows.map((r) => r.id), [late.id]);
    assert.deepEqual((await read(`?search=${late.id}`)).rows.map((r) => r.id), [late.id]);
    const byPassport = await read(`?search=${passport}`);
    assert.deepEqual(byPassport.rows.map((r) => r.id), [late.id]);
    assert.ok(!JSON.stringify(byPassport.rows).includes(passport), "the number itself is not returned");
    const { admin: stranger } = await org();
    assert.equal((await stranger.get(`/api/operations-overview?search=${late.id}`)).body.data.total, 0);
    assert.equal((await (await client("CONTENT_MANAGER")).get("/api/operations-overview")).status, 403);
    assert.equal((await admin.get("/api/operations-overview")).body.data.totals.open, 3);
  });
});
