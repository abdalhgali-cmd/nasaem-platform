import "./env.js";
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import prisma from "../src/config/database.js";
import { createOrganization, createStaffUser, staffClient } from "./helpers/staff.js";
import { testPhone } from "./helpers/workflow.js";
import { normalizePhone } from "../src/utils/phone.js";
import { escalateLateHandoffs } from "../src/modules/contact-requests/shift-handoff.js";

// Handoff lifecycle 2027-01-02: decline with a reason, cancel notice, the
// deadline survives acceptance, and a passed deadline is escalated exactly
// once to the right people. Synthetic data only (TEST-HOL), own agency.
let org; let a; let b; let boss; let visa;
const created = [];

before(async () => {
  org = await createOrganization("hol");
  [a, b, boss] = [await createStaffUser({ organizationId: org.id }), await createStaffUser({ organizationId: org.id }), await createStaffUser({ organizationId: org.id, role: "ADMIN" })];
  visa = await prisma.visaType.findUnique({ where: { code: "VISA-EGYPT-CLEARANCE-AIR" } });
});
after(async () => {
  await prisma.shiftHandoff.deleteMany({ where: { requestId: { in: created } } });
  await prisma.contactRequest.deleteMany({ where: { id: { in: created } } });
});

async function caseFor(ownerId) {
  const phone = testPhone();
  const row = await prisma.contactRequest.create({ data: { name: "TEST-HOL", phone, phoneNormalized: normalizePhone(phone), message: "TEST-HOL",
    organizationId: org.id, visaTypeId: visa.id, requestKind: "SERVICE_APPLICATION", assignedUserId: ownerId } });
  created.push(row.id);
  return row;
}
const url = (row) => `/api/contact-requests/${row.id}/shift-handoffs`;
const offer = (row, dueAt = new Date(Date.now() + 3600_000)) => staffClient(a).post(url(row)).send({ action: "offer", toId: b.id,
  lastAction: "TEST-HOL اتصال", nextAction: "TEST-HOL رفع الموافقة", dueAt: dueAt.toISOString() });
const pendingOf = (row) => prisma.shiftHandoff.findFirst({ where: { requestId: row.id, outcome: "PENDING" } });
const notices = (userId, row, type) => prisma.notification.count({ where: { userId, contactRequestId: row.id, type } });

test("the recipient declines with a reason: owner unchanged and told why; only the recipient may decline", async () => {
  const row = await caseFor(a.id);
  await offer(row).expect(200);
  const h = await pendingOf(row);
  await staffClient(a).post(url(row)).send({ action: "reject", id: h.id, reason: "TEST-HOL مشغول" }).expect(409);
  await staffClient(b).post(url(row)).send({ action: "reject", id: h.id }).expect(400);
  await staffClient(b).post(url(row)).send({ action: "reject", id: h.id, reason: "TEST-HOL مشغول بوردية أخرى" }).expect(200);
  const after = await prisma.shiftHandoff.findUnique({ where: { id: h.id } });
  assert.equal(after.outcome, "REJECTED");
  assert.equal(after.note, "TEST-HOL مشغول بوردية أخرى");
  assert.equal((await prisma.contactRequest.findUnique({ where: { id: row.id } })).assignedUserId, a.id);
  assert.equal(await notices(a.id, row, "SHIFT_HANDOFF_REJECTED"), 1);
  // A new offer is possible again.
  await offer(row).expect(200);
});

test("cancelling tells the recipient", async () => {
  const row = await caseFor(a.id);
  await offer(row).expect(200);
  await staffClient(a).post(url(row)).send({ action: "cancel", id: (await pendingOf(row)).id }).expect(200);
  assert.equal(await notices(b.id, row, "SHIFT_HANDOFF_CANCELLED"), 1);
});

test("the agreed deadline stays on the request after acceptance, and a passed deadline is escalated once", async () => {
  const row = await caseFor(a.id);
  const dueAt = new Date(Date.now() + 3600_000);
  await offer(row, dueAt).expect(200);
  await staffClient(b).post(url(row)).send({ action: "accept", id: (await pendingOf(row)).id }).expect(200);
  const accepted = await prisma.contactRequest.findUnique({ where: { id: row.id } });
  assert.equal(accepted.assignedUserId, b.id);
  assert.equal(accepted.dueAt.getTime(), new Date(dueAt.toISOString()).getTime());
  const later = new Date(dueAt.getTime() + 60_000);
  const runs = await Promise.all([escalateLateHandoffs({ now: later }), escalateLateHandoffs({ now: later })]);
  assert.equal(runs.reduce((n, r) => n + r.escalated, 0) >= 1, true);
  assert.equal(await notices(b.id, row, "SHIFT_HANDOFF_OVERDUE"), 1);
  assert.equal(await notices(boss.id, row, "SHIFT_HANDOFF_OVERDUE"), 1);
  await escalateLateHandoffs({ now: new Date(later.getTime() + 60_000) });
  assert.equal(await notices(boss.id, row, "SHIFT_HANDOFF_OVERDUE"), 1, "never twice");
});

test("a pending offer whose deadline passed is escalated to the sender and managers; a closed request is not", async () => {
  const row = await caseFor(a.id);
  const dueAt = new Date(Date.now() + 3600_000);
  await offer(row, dueAt).expect(200);
  const closed = await caseFor(a.id);
  await offer(closed, dueAt).expect(200);
  await prisma.contactRequest.update({ where: { id: closed.id }, data: { status: "CLOSED", closedAt: new Date() } });
  await escalateLateHandoffs({ now: new Date(dueAt.getTime() + 60_000) });
  assert.equal(await notices(a.id, row, "SHIFT_HANDOFF_OVERDUE"), 1);
  assert.equal(await notices(boss.id, row, "SHIFT_HANDOFF_OVERDUE"), 1);
  assert.equal(await notices(boss.id, closed, "SHIFT_HANDOFF_OVERDUE"), 0);
});
