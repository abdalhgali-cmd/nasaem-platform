// Phase 9: automatic assignment on submission. A new Umrah / Egypt request goes
// to the qualified, active EMPLOYEE of its organization with the fewest open
// requests (tie: longest since their last automatic assignment). Managers and
// accountants are never chosen; nobody qualified leaves it for the manual
// claim; a manager can still reassign; organizations never mix.
import "./env.js";
import "./helpers/journeyLimits.js";
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import prisma from "../src/config/database.js";
import { app, request, uniqueSuffix } from "./helpers/api.js";
import { createOrganization, createStaffUser, staffClient } from "./helpers/staff.js";
import { testPhone, PDF } from "./helpers/workflow.js";
import { autoAssignContactRequest, pickLeastLoaded } from "../src/modules/auto-assignment/auto-assignment.js";

let admin;
let adminUser;
let umrahService;
let egyptVisa;
const touchedUsers = [];

before(async () => {
  adminUser = await createStaffUser({ role: "ADMIN" });
  admin = staffClient(adminUser);
  const created = await admin.post("/api/services").send({ code: `TEST-AUTO-${uniqueSuffix()}`, name: "TEST-AUTO باقة", category: "UMRAH_PACKAGE", basePrice: 100, currency: "SAR", active: true, pricingMode: "FIXED", priceUnit: "PER_TRAVELER", features: ["KIND: VISA_ONLY"] });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  umrahService = created.body.data;
  egyptVisa = await prisma.visaType.findUnique({ where: { code: "VISA-EGYPT-CLEARANCE" } });
  assert.ok(egyptVisa, "seed must create VISA-EGYPT-CLEARANCE");
});

// Qualifications live in the shared test database: remove every row this
// file created so later files keep seeing unassigned submissions.
after(async () => {
  await prisma.staffServiceQualification.deleteMany({ where: { userId: { in: touchedUsers } } });
});

async function employeeIn(organizationId, { role = "EMPLOYEE", status = "ACTIVE", kinds = [] } = {}) {
  const user = await createStaffUser({ role, status, organizationId });
  touchedUsers.push(user.id);
  for (const serviceKind of kinds) {
    await prisma.staffServiceQualification.create({ data: { userId: user.id, organizationId, serviceKind } });
  }
  return user;
}

function rowRequest(organizationId, kind = "UMRAH") {
  const link = kind === "UMRAH" ? { serviceId: umrahService.id } : kind === "EGYPT_CLEARANCE" ? { visaTypeId: egyptVisa.id } : {};
  return prisma.contactRequest.create({ data: { organizationId, name: "TEST-AUTO", phone: testPhone(), message: "TEST-AUTO", ...link } });
}

async function assignedTo(id) {
  return (await prisma.contactRequest.findUnique({ where: { id }, select: { assignedUserId: true } })).assignedUserId;
}

describe("ordering", () => {
  test("fewest open first, then oldest last assignment (never = first), then id", () => {
    const old = new Date("2026-01-01");
    const recent = new Date("2026-12-01");
    assert.equal(pickLeastLoaded([{ userId: "a", openRequests: 2, lastAssignedAt: null }, { userId: "b", openRequests: 1, lastAssignedAt: recent }]).userId, "b");
    assert.equal(pickLeastLoaded([{ userId: "a", openRequests: 1, lastAssignedAt: recent }, { userId: "b", openRequests: 1, lastAssignedAt: old }]).userId, "b");
    assert.equal(pickLeastLoaded([{ userId: "a", openRequests: 1, lastAssignedAt: old }, { userId: "b", openRequests: 1, lastAssignedAt: null }]).userId, "b");
    assert.equal(pickLeastLoaded([{ userId: "b", openRequests: 0, lastAssignedAt: null }, { userId: "a", openRequests: 0, lastAssignedAt: null }]).userId, "a");
    assert.equal(pickLeastLoaded([]), null);
  });
});

describe("who can be chosen", () => {
  test("only an active, qualified EMPLOYEE of the same organization and kind", async () => {
    const org = await createOrganization("auto");
    const other = await createOrganization("auto-other");
    await employeeIn(org.id, { kinds: ["EGYPT_CLEARANCE"] });
    await employeeIn(org.id, { status: "SUSPENDED", kinds: ["UMRAH"] });
    await employeeIn(org.id, { status: "INACTIVE", kinds: ["UMRAH"] });
    await employeeIn(org.id, { role: "ADMIN", kinds: ["UMRAH"] });
    await employeeIn(org.id, { role: "ACCOUNTANT", kinds: ["UMRAH"] });
    await employeeIn(other.id, { kinds: ["UMRAH"] });
    const deactivated = await employeeIn(org.id, { kinds: ["UMRAH"] });
    await prisma.staffServiceQualification.updateMany({ where: { userId: deactivated.id }, data: { active: false } });

    const id = (await rowRequest(org.id, "UMRAH")).id;
    const result = await autoAssignContactRequest(id);
    assert.equal(result.assigned, false);
    assert.equal(result.reason, "NO_QUALIFIED_STAFF");
    assert.equal(await assignedTo(id), null, "nobody qualified: stays unassigned for the manual claim");

    const qualified = await employeeIn(org.id, { kinds: ["UMRAH"] });
    assert.equal((await autoAssignContactRequest(id)).userId, qualified.id);
    assert.equal(await assignedTo(id), qualified.id);
    const log = await prisma.activityLog.findFirst({ where: { entityId: id, action: "CONTACT_REQUEST_AUTO_ASSIGNED" } });
    assert.ok(log, "audited");
    assert.equal(log.newValue.serviceKind, "UMRAH");
    assert.ok(await prisma.notification.findFirst({ where: { userId: qualified.id, contactRequestId: id, type: "CASE_ASSIGNED" } }), "the employee is told");
  });

  test("Egypt requests go to Egypt-qualified staff; other requests are never auto-assigned", async () => {
    const org = await createOrganization("auto");
    const umrahOnly = await employeeIn(org.id, { kinds: ["UMRAH"] });
    const egypt = await employeeIn(org.id, { kinds: ["EGYPT_CLEARANCE"] });
    const egyptRequest = (await rowRequest(org.id, "EGYPT_CLEARANCE")).id;
    assert.equal((await autoAssignContactRequest(egyptRequest)).userId, egypt.id);
    const inquiry = (await rowRequest(org.id, "NONE")).id;
    assert.equal((await autoAssignContactRequest(inquiry)).reason, "KIND_NOT_AUTO_ASSIGNED");
    assert.equal(await assignedTo(inquiry), null);
    assert.notEqual(await assignedTo(egyptRequest), umrahOnly.id);
  });

  test("an already assigned or closed request is left alone", async () => {
    const org = await createOrganization("auto");
    const a = await employeeIn(org.id, { kinds: ["UMRAH"] });
    const b = await employeeIn(org.id, { kinds: ["UMRAH"] });
    const mine = await prisma.contactRequest.update({ where: { id: (await rowRequest(org.id)).id }, data: { assignedUserId: a.id } });
    assert.equal((await autoAssignContactRequest(mine.id)).assigned, false);
    assert.equal(await assignedTo(mine.id), a.id);
    const closed = await prisma.contactRequest.update({ where: { id: (await rowRequest(org.id)).id }, data: { status: "CLOSED" } });
    assert.equal((await autoAssignContactRequest(closed.id)).assigned, false);
    assert.equal(await assignedTo(closed.id), null);
    assert.ok(b);
  });
});

describe("balance", () => {
  test("counts open requests, not closed ones, then rotates by last assignment", async () => {
    const org = await createOrganization("auto");
    const busy = await employeeIn(org.id, { kinds: ["UMRAH"] });
    const free = await employeeIn(org.id, { kinds: ["UMRAH"] });
    for (const status of ["NEW", "CONTACTED"]) await prisma.contactRequest.update({ where: { id: (await rowRequest(org.id, "NONE")).id }, data: { assignedUserId: busy.id, status } });
    for (let i = 0; i < 3; i += 1) await prisma.contactRequest.update({ where: { id: (await rowRequest(org.id, "NONE")).id }, data: { assignedUserId: free.id, status: "CLOSED" } });
    // free has 0 open (3 closed), busy 2 open: free gets the next two, then they alternate.
    const order = [];
    for (let i = 0; i < 4; i += 1) order.push((await autoAssignContactRequest((await rowRequest(org.id)).id)).userId);
    assert.deepEqual(order.slice(0, 2), [free.id, free.id]);
    assert.deepEqual(new Set(order.slice(2)), new Set([free.id, busy.id]), "equal load: one each");
    // the tie went first to whoever waited longest
    const tie = order[2];
    assert.equal(tie, busy.id, "busy never received one automatically, so it goes first on the tie");
  });

  test("nine simultaneous submissions spread 3/3/3 and nothing is assigned twice", async () => {
    const org = await createOrganization("auto");
    const staff = [await employeeIn(org.id, { kinds: ["UMRAH"] }), await employeeIn(org.id, { kinds: ["UMRAH"] }), await employeeIn(org.id, { kinds: ["UMRAH", "EGYPT_CLEARANCE"] })];
    const ids = [];
    for (let i = 0; i < 9; i += 1) ids.push((await rowRequest(org.id)).id);
    const results = await Promise.all([...ids, ...ids.slice(0, 3)].map((id) => autoAssignContactRequest(id)));
    assert.equal(results.filter((r) => r.assigned).length, 9, "each request assigned exactly once");
    const counts = new Map(staff.map((u) => [u.id, 0]));
    for (const id of ids) counts.set(await assignedTo(id), (counts.get(await assignedTo(id)) || 0) + 1);
    assert.deepEqual([...counts.values()], [3, 3, 3]);
    const logs = await prisma.activityLog.count({ where: { entityId: { in: ids }, action: "CONTACT_REQUEST_AUTO_ASSIGNED" } });
    assert.equal(logs, 9);
  });
});

describe("manager screen API", () => {
  test("managers set and read qualifications; only employees; own organization; others are refused", async () => {
    const employee = await employeeIn("org_nasaem_default");
    const accountantUser = await employeeIn("org_nasaem_default", { role: "ACCOUNTANT" });
    const otherOrgEmployee = await employeeIn((await createOrganization("auto-other")).id);

    const set = await admin.put(`/api/staff-qualifications/${employee.id}`).send({ serviceKinds: ["UMRAH", "EGYPT_CLEARANCE"] });
    assert.equal(set.status, 200, JSON.stringify(set.body));
    assert.deepEqual(set.body.data.serviceKinds, ["EGYPT_CLEARANCE", "UMRAH"]);
    const off = await admin.put(`/api/staff-qualifications/${employee.id}`).send({ serviceKinds: ["UMRAH"] });
    assert.equal(off.status, 200);
    const rows = await prisma.staffServiceQualification.findMany({ where: { userId: employee.id } });
    assert.deepEqual(Object.fromEntries(rows.map((r) => [r.serviceKind, r.active])), { UMRAH: true, EGYPT_CLEARANCE: false });
    assert.ok(await prisma.activityLog.findFirst({ where: { entityId: employee.id, action: "STAFF_QUALIFICATIONS_UPDATED" } }));

    const list = await admin.get("/api/staff-qualifications");
    assert.equal(list.status, 200);
    const row = list.body.data.staff.find((s) => s.id === employee.id);
    assert.deepEqual(row.serviceKinds, ["UMRAH"]);
    assert.equal(typeof row.openRequests, "number");
    assert.equal(list.body.data.staff.some((s) => s.id === otherOrgEmployee.id), false, "another organization's staff never listed");
    assert.equal(list.body.data.staff.some((s) => s.id === accountantUser.id || s.id === adminUser.id), false, "only employees listed");

    assert.equal((await admin.put(`/api/staff-qualifications/${accountantUser.id}`).send({ serviceKinds: ["UMRAH"] })).body.code, "NOT_EMPLOYEE");
    assert.equal((await admin.put(`/api/staff-qualifications/${adminUser.id}`).send({ serviceKinds: ["UMRAH"] })).status, 400);
    assert.equal((await admin.put(`/api/staff-qualifications/${otherOrgEmployee.id}`).send({ serviceKinds: ["UMRAH"] })).status, 404);
    assert.equal((await admin.put(`/api/staff-qualifications/${employee.id}`).send({ serviceKinds: ["HOTEL"] })).status, 400);
    assert.equal((await staffClient(employee).get("/api/staff-qualifications")).status, 403);
    assert.equal((await staffClient(accountantUser).put(`/api/staff-qualifications/${employee.id}`).send({ serviceKinds: [] })).status, 403);
    await prisma.staffServiceQualification.updateMany({ where: { userId: employee.id }, data: { active: false } });
  });
});

describe("on submission", () => {
  test("a submitted Umrah request is assigned at once; the manager can still reassign", async () => {
    // Only this employee is qualified in the default organization.
    await prisma.staffServiceQualification.updateMany({ where: { organizationId: "org_nasaem_default" }, data: { active: false } });
    const employee = await employeeIn("org_nasaem_default", { kinds: ["UMRAH"] });
    const colleague = await employeeIn("org_nasaem_default");
    const passport = await prisma.visaRequirement.findFirst({ where: { serviceId: umrahService.id, attachmentType: "umrah_passport" } });
    const res = await request(app)
      .post("/api/contact-requests")
      .field("name", "TEST-AUTO عميل")
      .field("phone", testPhone())
      .field("service", umrahService.name)
      .field("serviceId", umrahService.id)
      .field("message", "TEST-AUTO")
      .field("travelerCount", "1")
      .field("travelers", JSON.stringify([{ fullName: "معتمر", isPrimary: true }]))
      .field("acceptedTotal", "100")
      .field("acceptedCurrency", "SAR")
      .field("guarantorPhone", "+966 50 333 4444")
      .field("documentLabels", JSON.stringify(["جواز المعتمر"]))
      .field("documentRequirementIds", JSON.stringify([passport.id]))
      .field("documentTravelerIndexes", JSON.stringify(["0"]))
      .attach("documents", PDF(), { filename: "passport.pdf", contentType: "application/pdf" });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const id = res.body.data.id;
    assert.equal(await assignedTo(id), employee.id);
    // the assignee works it without a claim; the manager reassigns
    assert.equal((await staffClient(employee).patch(`/api/contact-requests/${id}/status`).send({ status: "CONTACTED" })).status, 200);
    assert.equal((await admin.patch(`/api/contact-requests/${id}/assign`).send({ assignedUserId: colleague.id })).status, 200);
    assert.equal(await assignedTo(id), colleague.id);
    await prisma.staffServiceQualification.updateMany({ where: { userId: employee.id }, data: { active: false } });
  });
});
