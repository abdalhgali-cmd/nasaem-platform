// Umrah groups: the shared program, «تحديث مواعيد الفوج», supplier
// confirmations, and what the customer sees (owner brief 2026-12-22,
// sections 10.4–10.8). Synthetic data only.
import "./env.js";
import "./helpers/journeyLimits.js";
import { before, describe, test } from "node:test";
import assert from "node:assert/strict";
import prisma from "../src/config/database.js";
import { normalizePhone } from "../src/utils/phone.js";
import { registerCustomer, uniqueSuffix } from "./helpers/api.js";
import { createOrganization, createStaffUser, staffClient } from "./helpers/staff.js";
import { testPhone, trackingClient } from "./helpers/workflow.js";

const at = (days, hour = 8) => new Date(Date.UTC(2027, 0, 10 + days, hour)).toISOString();
let admin, employee, services;

async function packageOf(kind) {
  return prisma.service.create({ data: { code: `TEST-GRP-${kind}-${uniqueSuffix()}`, name: `TEST ${kind}`, category: "UMRAH_PACKAGE", pricingMode: "FIXED", basePrice: 100, currency: "SAR", features: [`KIND: ${kind}`] } });
}
before(async () => {
  admin = staffClient(await createStaffUser({ role: "ADMIN" }));
  employee = staffClient(await createStaffUser({ role: "ADMIN" }));
  services = { AIR: await packageOf("AIR"), SEA: await packageOf("SEA"), VISA_ONLY: await packageOf("VISA_ONLY") };
});

async function booking(kind, { customerId = null, travelers = 2 } = {}) {
  const phone = testPhone();
  const row = await prisma.contactRequest.create({ data: {
    name: "TEST معتمر", phone, phoneNormalized: normalizePhone(phone), message: "TEST", serviceId: services[kind].id, service: services[kind].name, customerId, requestKind: "SERVICE_APPLICATION",
    intakeData: { umrahPackage: { kind } }, invoice: { create: { amount: 200, currency: "SAR", status: "APPROVED" } }, paymentStatus: "CONFIRMED",
    travelers: { create: Array.from({ length: travelers }, (_, i) => ({ fullName: `TEST معتمر ${i + 1}`, sortOrder: i })) },
  }, include: { travelers: true } });
  return { ...row, tracking: trackingClient(phone) };
}
async function group({ mode = "AIR", publish = true } = {}) {
  const created = await admin.post("/api/umrah-groups").send({ name: `TEST فوج ${uniqueSuffix()}`, mode, departureAt: at(0), returnAt: at(14), hotel: "TEST فندق" });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const id = created.body.data.id;
  const program = await admin.put(`/api/umrah-groups/${id}/program`).send({ events: [
    { kind: "GATHERING", title: "التجمع", startsAt: at(0, 5), place: "TEST المطار", mapUrl: "https://maps.app.goo.gl/test" },
    { kind: "UMRAH", title: "أداء العمرة", startsAt: at(1, 18) },
  ] });
  assert.equal(program.status, 200, JSON.stringify(program.body));
  if (publish) assert.equal((await admin.post(`/api/umrah-groups/${id}/publish`)).status, 200);
  return (await admin.get(`/api/umrah-groups/${id}`)).body.data;
}
const join = (g, r) => admin.post(`/api/umrah-groups/${g.id}/requests`).send({ requestId: r.id });
const journey = async (r) => (await r.tracking.get("/api/tracking/requests")).body.data.find((x) => x.id === r.id).progress.umrah;

describe("«تحديث مواعيد الفوج»", () => {
  test("moves dates only: orders, prices and package stay; both schedules kept; everyone told; suppliers must reconfirm", async () => {
    const { customer } = await registerCustomer();
    const g = await group();
    const [a, b] = [await booking("AIR", { customerId: customer.id }), await booking("AIR")];
    for (const r of [a, b]) assert.equal((await join(g, r)).status, 200);
    const supplier = (body) => admin.post(`/api/umrah-groups/${g.id}/suppliers`).send({ item: "TRANSPORT", supplier: "TEST ناقل", ...body });
    assert.equal((await supplier({ status: "CONFIRMED" })).body.code, "REFERENCE_REQUIRED");
    assert.equal((await supplier({ status: "CONFIRMED", reference: "TEST-REF" })).status, 200);

    const before = await prisma.contactRequest.findMany({ where: { id: { in: [a.id, b.id] } }, include: { invoice: true, travelers: true }, orderBy: { id: "asc" } });
    const requests = await prisma.contactRequest.count();
    const change = { departureAt: at(7), returnAt: at(21), events: g.events.map((e, i) => ({ id: e.id, startsAt: at(7 + i, 6) })), reason: "TEST تأخر الناقل", causedBy: "SUPPLIER", postponed: true };
    const moved = await admin.post(`/api/umrah-groups/${g.id}/schedule`).send(change);
    assert.equal(moved.status, 200, JSON.stringify(moved.body));
    assert.deepEqual([moved.body.data.status, moved.body.notified, moved.body.suppliersToReconfirm], ["POSTPONED", 2, 1]);
    assert.equal(moved.body.data.hotel, "TEST فندق");
    assert.equal(moved.body.data.suppliers[0].status, "RECONFIRM", "our calendar is not the supplier's reservation");
    const history = moved.body.data.changes[0];
    assert.deepEqual([history.previous.departureAt, history.updated.departureAt], [at(0), at(7)]);

    const after = await prisma.contactRequest.findMany({ where: { id: { in: [a.id, b.id] } }, include: { invoice: true, travelers: true }, orderBy: { id: "asc" } });
    assert.deepEqual(after, before, "no order, traveler or price changed");
    assert.equal(await prisma.contactRequest.count(), requests, "no replacement order");
    const inbox = await prisma.notification.findMany({ where: { contactRequestId: a.id, type: "UMRAH_GROUP_SCHEDULE" }, orderBy: { createdAt: "desc" } });
    assert.match(inbox[0].message, /لا رسوم إضافية/);
    const messages = await prisma.customerMessageDelivery.findMany({ where: { contactRequestId: b.id, kind: { startsWith: "EVENT:UMRAH_GROUP" } } });
    assert.ok(messages.length >= 1 && messages.every((m) => m.status !== "ACCEPTED"), "not shown as sent without a provider");

    const seen = (await journey(a)).group;
    assert.equal(seen.postponed, true);
    assert.equal(seen.lastChange.previousDepartureAt, at(0));
    assert.equal(seen.events[0].kindLabel, "التجمع");
    assert.doesNotMatch(JSON.stringify(seen), /TEST-REF|TEST ناقل/, "suppliers are internal");
  });

  test("only times are accepted, in order, with a reason; the same schedule twice is refused", async () => {
    const g = await group();
    const post = (body) => admin.post(`/api/umrah-groups/${g.id}/schedule`).send({ reason: "TEST سبب التغيير", causedBy: "AGENCY", ...body });
    for (const extra of [{ hotel: "TEST آخر" }, { amount: 5 }]) assert.equal((await post({ departureAt: at(3), ...extra })).status, 400);
    assert.equal((await admin.post(`/api/umrah-groups/${g.id}/schedule`).send({ departureAt: at(3), causedBy: "AGENCY" })).status, 400);
    assert.equal((await post({ departureAt: at(30) })).body.code, "RETURN_BEFORE_DEPARTURE");
    assert.equal((await post({ departureAt: at(0) })).body.code, "SCHEDULE_UNCHANGED");
    assert.equal((await post({ events: [{ id: "missing", startsAt: at(1) }] })).body.code, "EVENT_NOT_FOUND");
    const both = await Promise.all([post({ departureAt: at(2) }), post({ departureAt: at(3) })]);
    assert.deepEqual(both.map((r) => r.status), [200, 200]);
    assert.deepEqual((await prisma.umrahGroupScheduleChange.findMany({ where: { groupId: g.id }, orderBy: { version: "asc" } })).map((c) => c.version), [1, 2]);
    assert.equal((await admin.patch(`/api/umrah-groups/${g.id}`).send({ travelDate: "2027-05-01" })).body.code, "USE_SCHEDULE_UPDATE", "a published date cannot move silently");
    assert.equal((await admin.put(`/api/umrah-groups/${g.id}/program`).send({ events: [] })).body.code, "GROUP_PUBLISHED");
  });

  test("only managers publish and move; another agency sees nothing", async () => {
    const g = await group({ publish: false });
    const worker = staffClient(await createStaffUser({ role: "EMPLOYEE" }));
    assert.equal((await worker.post(`/api/umrah-groups/${g.id}/publish`)).status, 403);
    assert.equal((await worker.post(`/api/umrah-groups/${g.id}/schedule`).send({})).status, 403);
    const outsider = staffClient(await createStaffUser({ role: "ADMIN", organizationId: (await createOrganization("grp")).id }));
    assert.equal((await outsider.get(`/api/umrah-groups/${g.id}`)).status, 404);
    assert.equal((await outsider.patch(`/api/umrah-groups/${g.id}`).send({ name: "TEST x" })).status, 404);
    assert.equal((await outsider.post(`/api/umrah-groups/${g.id}/publish`)).status, 404);
    assert.ok(!(await outsider.get("/api/umrah-groups")).body.data.some((x) => x.id === g.id));
    void employee;
  });
});

describe("a package request and its group", () => {
  test("matching transport only; never a visa-only request; a draft program is not shown", async () => {
    const draft = await group({ publish: false });
    const air = await booking("AIR");
    assert.equal((await join(draft, air)).status, 200);
    assert.equal((await journey(air)).group, undefined);
    assert.equal((await join(draft, await booking("SEA"))).body.code, "GROUP_MODE_MISMATCH");
    assert.equal((await join(draft, await booking("VISA_ONLY"))).body.code, "GROUP_NOT_APPLICABLE");
    assert.equal((await admin.delete(`/api/umrah-groups/${draft.id}/requests/${air.id}`)).status, 200);
    assert.equal((await prisma.contactRequest.findUnique({ where: { id: air.id } })).umrahGroupId, null);
  });
  test("a group without dates, transport or program cannot be published", async () => {
    const id = (await admin.post("/api/umrah-groups").send({ name: "TEST ناقص" })).body.data.id;
    assert.equal((await admin.post(`/api/umrah-groups/${id}/publish`)).body.code, "PROGRAM_INCOMPLETE");
  });
});

describe("each pilgrim's file", () => {
  test("with the external authority or needing review: staff see the state, the customer sees progress in words", async () => {
    const r = await booking("VISA_ONLY");
    await prisma.contactRequest.update({ where: { id: r.id }, data: { executionStartedAt: new Date() } });
    const set = (i, state) => admin.patch(`/api/contact-requests/${r.id}/travelers/${r.travelers[i].id}/visa-state`).send({ state });
    assert.equal((await set(0, "EXTERNAL_AUTHORITY")).status, 200);
    assert.equal((await set(1, "NEEDS_REVIEW")).status, 200);
    const j = await journey(r);
    assert.equal(j.status, "في انتظار صدور التأشيرة");
    assert.deepEqual(j.pilgrims.map((p) => [p.visa, p.visaNote]), [["IN_PROGRESS", "التأشيرة لدى الجهة المختصة"], ["IN_PROGRESS", undefined]]);
  });
  test("a note on one pilgrim stays with the staff", async () => {
    const r = await booking("AIR");
    const url = `/api/contact-requests/${r.id}/travelers/${r.travelers[0].id}/note`;
    assert.equal((await admin.patch(url).send({ note: "TEST ملاحظة داخلية" })).status, 200);
    assert.doesNotMatch(JSON.stringify((await r.tracking.get("/api/tracking/requests")).body), /ملاحظة داخلية|staffNote/);
    assert.equal((await admin.patch(`/api/contact-requests/${r.id}/travelers/nope/note`).send({ note: "x" })).status, 404);
  });
});

test("after a visa-only issuance the customer may ask for a ferry or a flight, once; the visa download never waits for it", async () => {
  await prisma.service.updateMany({ where: { code: { in: ["SVC-FLIGHT", "SVC-FERRY"] } }, data: { active: true } });
  const r = await booking("VISA_ONLY", { travelers: 1 });
  await prisma.contactRequest.update({ where: { id: r.id }, data: { executionStartedAt: new Date() } });
  const ask = (mode) => r.tracking.post(`/api/tracking/requests/${r.id}/umrah/tickets`).send(mode ? { mode } : {});
  assert.equal((await ask("SEA")).body.code, "VISAS_NOT_ISSUED");
  const uploader = await createStaffUser();
  await prisma.contactRequestDeliverable.create({ data: { contactRequestId: r.id, kind: "VISA", label: "TEST تأشيرة", fileName: "v.pdf", storagePath: "test/none.pdf", mimeType: "application/pdf", sizeBytes: 1, uploadedByUserId: uploader.id, publishedAt: new Date(), travelerIds: [r.travelers[0].id] } });
  const j = await journey(r);
  assert.deepEqual([j.ticketBooking.available, j.ticketBooking.modes, j.pilgrims[0].visaFiles.length], [true, ["AIR", "SEA"], 1]);
  assert.equal((await ask("BUS")).status, 400);
  const both = await Promise.all([ask("SEA"), ask("SEA")]);
  assert.deepEqual(both.map((x) => x.status).sort(), [200, 201]);
  const inquiry = await prisma.contactRequest.findFirst({ where: { parentRequestId: r.id }, include: { serviceRef: true } });
  assert.deepEqual([inquiry.serviceRef.code, inquiry.pricingMode], ["SVC-FERRY", "QUOTE"]);
});
