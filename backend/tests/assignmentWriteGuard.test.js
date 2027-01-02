import "./env.js";
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import prisma from "../src/config/database.js";
import { createOrganization, createStaffUser, staffClient } from "./helpers/staff.js";
import { testPhone } from "./helpers/workflow.js";
import { normalizePhone } from "../src/utils/phone.js";
import { todayInKhartoum } from "../src/modules/egypt-clearance/egypt-approval-rules.js";

// Audit 2027-01-02: a request assigned to one employee must not be changed by
// another employee, for every service (it used to be enforced for Umrah only),
// and an employee cannot hand a case to a colleague outside a closed department.
// Synthetic data only (TEST-AWG).

const created = [];
const users = [];
let airVisa;
let owner; let other; let manager;

function addDays(days) {
  const [y, m, d] = todayInKhartoum().split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

async function egyptRequest(assignedUserId, organizationId = "org_nasaem_default") {
  const phone = testPhone();
  const row = await prisma.contactRequest.create({ data: {
    name: "TEST-AWG", phone, phoneNormalized: normalizePhone(phone), message: "TEST-AWG",
    organizationId, visaTypeId: airVisa.id, requestKind: "SERVICE_APPLICATION",
    pricingMode: "FIXED", paymentStatus: "CONFIRMED", paymentConfirmedAt: new Date(), assignedUserId,
    intakeData: { egyptRoute: { entryMode: "AIR", departureCity: "بورتسودان", arrivalAirport: "القاهرة" } },
    travelers: { create: [{ fullName: "TEST-AWG مسافر", sortOrder: 0, isPrimary: true }] },
  } });
  created.push(row.id);
  return row;
}

before(async () => {
  airVisa = await prisma.visaType.findUnique({ where: { code: "VISA-EGYPT-CLEARANCE-AIR" } });
  for (const role of ["EMPLOYEE", "EMPLOYEE", "ADMIN"]) users.push(await createStaffUser({ role }));
  [owner, other, manager] = users;
});

after(async () => {
  await prisma.shiftHandoff.deleteMany({ where: { requestId: { in: created } } });
  await prisma.contactRequest.deleteMany({ where: { id: { in: created } } });
});

test("another employee cannot change an Egypt request assigned to a colleague; the assignee and managers can", async () => {
  const row = await egyptRequest(owner.id);
  const body = { entryDate: addDays(20), reason: "TEST-AWG تغيير" };
  const refused = await staffClient(other).patch(`/api/contact-requests/${row.id}/egypt/travel-date`).send(body);
  assert.equal(refused.status, 403);
  assert.equal(refused.body.code, "ASSIGNED_TO_OTHER");
  const unchanged = await prisma.contactRequest.findUnique({ where: { id: row.id }, select: { travelEntryDate: true } });
  assert.equal(unchanged.travelEntryDate, null);
  assert.equal((await staffClient(owner).patch(`/api/contact-requests/${row.id}/egypt/travel-date`).send(body)).status, 200);
  assert.equal((await staffClient(manager).patch(`/api/contact-requests/${row.id}/egypt/travel-date`).send({ ...body, entryDate: addDays(21) })).status, 200);
  // S-04 (owner decision 2027-01-02): a colleague's request is closed to reading too.
  const read = await staffClient(other).get(`/api/contact-requests/${row.id}/egypt`);
  assert.equal(read.status, 403);
  assert.equal(read.body.code, "ASSIGNED_TO_OTHER");
  assert.equal((await staffClient(owner).get(`/api/contact-requests/${row.id}/egypt`)).status, 200);
});

// Owner decision 2027-01-02 (OPS-02) replaced "no claim outside Umrah":
// every service needs the claim first, then the change goes through.
test("an unassigned Egypt request is claimed before an employee changes it", async () => {
  const row = await egyptRequest(null);
  const change = () => staffClient(other).patch(`/api/contact-requests/${row.id}/egypt/travel-date`).send({ entryDate: addDays(20), reason: "TEST-AWG سفر" });
  const refused = await change();
  assert.equal(refused.status, 409);
  assert.equal(refused.body.code, "CLAIM_REQUIRED");
  assert.equal((await staffClient(other).post(`/api/contact-requests/${row.id}/claim`).send({})).status, 200);
  assert.equal((await change()).status, 200);
});

test("shift handoff: a closed department's outsider cannot receive the case", async () => {
  const org = await createOrganization("awg");
  const [a, b] = [await createStaffUser({ organizationId: org.id }), await createStaffUser({ organizationId: org.id })];
  await prisma.staffDepartment.create({ data: { organizationId: org.id, key: "EGYPT_CLEARANCE", name: "TEST-AWG مصر",
    restrictToMembers: true, members: { create: [{ userId: a.id }] } } });
  const row = await egyptRequest(a.id, org.id);
  const offer = () => staffClient(a).post(`/api/contact-requests/${row.id}/shift-handoffs`).send({ action: "offer", toId: b.id,
    lastAction: "TEST-AWG اتصلت بالعميل", nextAction: "TEST-AWG رفع الموافقة", dueAt: new Date(Date.now() + 3600_000).toISOString() });
  assert.equal((await offer()).status, 409);
  assert.equal(await prisma.shiftHandoff.count({ where: { requestId: row.id } }), 0);
  // The staff list offered to the owner leaves the outsider out.
  const listed = (await staffClient(a).get(`/api/contact-requests/${row.id}/shift-handoffs`).expect(200)).body.data.staff;
  assert.deepEqual(listed.map((u) => u.id), []);
  await prisma.staffDepartmentMember.create({ data: { departmentId: (await prisma.staffDepartment.findFirst({ where: { organizationId: org.id } })).id, userId: b.id } });
  assert.equal((await offer()).status, 200);
});

test("shift handoff: the recipient is told about the offer and the previous owner about the acceptance", async () => {
  const row = await egyptRequest(owner.id);
  const res = await staffClient(owner).post(`/api/contact-requests/${row.id}/shift-handoffs`).send({ action: "offer", toId: other.id,
    lastAction: "TEST-AWG اتصلت بالعميل", nextAction: "TEST-AWG رفع الموافقة", dueAt: new Date(Date.now() + 3600_000).toISOString() });
  assert.equal(res.status, 200);
  assert.ok(await prisma.notification.findFirst({ where: { userId: other.id, contactRequestId: row.id, type: "SHIFT_HANDOFF_OFFERED" } }));
  const pending = await prisma.shiftHandoff.findFirst({ where: { requestId: row.id, outcome: "PENDING" } });
  assert.equal((await staffClient(other).post(`/api/contact-requests/${row.id}/shift-handoffs`).send({ action: "accept", id: pending.id })).status, 200);
  assert.ok(await prisma.notification.findFirst({ where: { userId: owner.id, contactRequestId: row.id, type: "SHIFT_HANDOFF_ACCEPTED" } }));
  assert.equal((await prisma.contactRequest.findUnique({ where: { id: row.id } })).assignedUserId, other.id);
});
