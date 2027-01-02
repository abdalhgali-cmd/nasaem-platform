import "./env.js";
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import prisma from "../src/config/database.js";
import { createStaffUser, staffClient } from "./helpers/staff.js";
import { testPhone } from "./helpers/workflow.js";
import { normalizePhone } from "../src/utils/phone.js";

// S-04 (owner decision 2027-01-02): an employee reads a request in full only
// when it is theirs or offered to them; an unassigned one shows a masked claim
// view; a colleague's is closed. Managers keep organization-wide reads.
// Synthetic data only (TEST-LPR).

const created = [];
let airVisa;
let mine; let colleague; let manager; let accountant;

async function request(assignedUserId, extra = {}) {
  const phone = testPhone();
  const row = await prisma.contactRequest.create({ data: {
    name: "TEST-LPR", phone, phoneNormalized: normalizePhone(phone), email: "lpr-test@example.invalid", message: "TEST-LPR",
    organizationId: "org_nasaem_default", visaTypeId: airVisa.id, requestKind: "SERVICE_APPLICATION", assignedUserId,
    intakeData: { egyptRoute: { entryMode: "AIR", departureCity: "بورتسودان", arrivalAirport: "القاهرة" } },
    travelers: { create: [{ fullName: "TEST-LPR مسافر", passportNo: "P9876543", sortOrder: 0, isPrimary: true }] },
    ...extra,
  } });
  created.push(row.id);
  return row;
}

before(async () => {
  airVisa = await prisma.visaType.findUnique({ where: { code: "VISA-EGYPT-CLEARANCE-AIR" } });
  mine = await createStaffUser({ role: "EMPLOYEE" });
  colleague = await createStaffUser({ role: "EMPLOYEE" });
  manager = await createStaffUser({ role: "ADMIN" });
  accountant = await createStaffUser({ role: "ACCOUNTANT" });
});

after(async () => {
  await prisma.shiftHandoff.deleteMany({ where: { requestId: { in: created } } });
  await prisma.contactRequest.deleteMany({ where: { id: { in: created } } });
});

test("a colleague's request is closed to an employee on every read; the assignee and managers read it", async () => {
  const row = await request(colleague.id);
  for (const path of ["", "/warnings", "/timeline", "/application", "/notes", "/tasks", "/egypt", "/changes"]) {
    const res = await staffClient(mine).get(`/api/contact-requests/${row.id}${path}`);
    assert.equal(res.status, 403, path);
    assert.equal(res.body.code, "ASSIGNED_TO_OTHER", path);
  }
  const own = await staffClient(colleague).get(`/api/contact-requests/${row.id}`);
  assert.equal(own.status, 200);
  assert.equal(own.body.data.travelers[0].passportNo, "P9876543");
  assert.equal(own.body.data.accessView, undefined);
  assert.equal((await staffClient(manager).get(`/api/contact-requests/${row.id}`)).body.data.travelers[0].passportNo, "P9876543");
  // The finance role keeps its read of the request for payment context.
  assert.equal((await staffClient(accountant).get(`/api/contact-requests/${row.id}`)).status, 200);
});

test("an unassigned request shows only a masked claim view until the employee claims it", async () => {
  const row = await request(null);
  const view = await staffClient(mine).get(`/api/contact-requests/${row.id}`);
  assert.equal(view.status, 200);
  assert.equal(view.body.data.accessView, "CLAIM");
  assert.equal(view.body.data.travelers[0].passportNo, "•••543");
  assert.notEqual(view.body.data.phone, row.phone);
  assert.match(view.body.data.phone, /^•••/);
  assert.match(view.body.data.email, /^•••/);
  assert.equal(view.body.data.phoneNormalized, undefined);
  assert.equal((await staffClient(mine).get(`/api/contact-requests/${row.id}/warnings`)).status, 200);
  for (const path of ["/timeline", "/application", "/egypt", "/notes"]) {
    const res = await staffClient(mine).get(`/api/contact-requests/${row.id}${path}`);
    assert.equal(res.status, 409, path);
    assert.equal(res.body.code, "CLAIM_REQUIRED", path);
  }
  assert.equal((await staffClient(mine).post(`/api/contact-requests/${row.id}/claim`)).status, 200);
  const full = await staffClient(mine).get(`/api/contact-requests/${row.id}`);
  assert.equal(full.body.data.travelers[0].passportNo, "P9876543");
  assert.equal(full.body.data.accessView, undefined);
  assert.equal((await staffClient(mine).get(`/api/contact-requests/${row.id}/application`)).status, 200);
  // Now it is the colleague who is locked out.
  assert.equal((await staffClient(colleague).get(`/api/contact-requests/${row.id}`)).status, 403);
});

test("a pending handoff opens the request to the employee it is offered to, and only while pending", async () => {
  const row = await request(colleague.id);
  const handoff = await prisma.shiftHandoff.create({ data: {
    organizationId: "org_nasaem_default", requestId: row.id, fromId: colleague.id, toId: mine.id, fromName: "A", toName: "B",
    lastAction: "TEST-LPR", nextAction: "TEST-LPR", dueAt: new Date(Date.now() + 3600_000),
  } });
  const offered = await staffClient(mine).get(`/api/contact-requests/${row.id}`);
  assert.equal(offered.status, 200);
  assert.equal(offered.body.data.travelers[0].passportNo, "P9876543");
  await prisma.shiftHandoff.update({ where: { id: handoff.id }, data: { outcome: "REJECTED", resolvedAt: new Date() } });
  assert.equal((await staffClient(mine).get(`/api/contact-requests/${row.id}`)).status, 403);
});

test("lists and queues hold only the employee's own, unassigned and offered requests; managers see all", async () => {
  const theirs = await request(colleague.id);
  const unassigned = await request(null);
  const own = await request(mine.id);
  const ids = (res) => new Set(res.body.data.map((r) => r.id));
  const list = ids(await staffClient(mine).get("/api/contact-requests").query({ search: "TEST-LPR", limit: 100 }));
  assert.ok(list.has(own.id) && list.has(unassigned.id));
  assert.ok(!list.has(theirs.id));
  // Asking for the colleague's queue by id returns nothing.
  assert.equal((await staffClient(mine).get("/api/contact-requests").query({ assignedUserId: colleague.id, search: "TEST-LPR" })).body.data.length, 0);
  const all = ids(await staffClient(manager).get("/api/contact-requests").query({ search: "TEST-LPR", limit: 100 }));
  assert.ok(all.has(theirs.id) && all.has(own.id) && all.has(unassigned.id));
  const egypt = await staffClient(mine).get("/api/contact-requests/egypt/queue").query({ search: "TEST-LPR" });
  assert.equal(egypt.status, 200);
  const egyptIds = new Set((egypt.body.data.rows || egypt.body.data).map((r) => r.id));
  assert.ok(!egyptIds.has(theirs.id));
  assert.ok(egyptIds.has(own.id));
  const board = await staffClient(mine).get("/api/operations-overview").query({ search: "TEST-LPR" });
  assert.equal(board.status, 200);
  assert.ok(!board.body.data.rows.some((r) => r.id === theirs.id));
});
