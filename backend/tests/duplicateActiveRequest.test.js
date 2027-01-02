import "./env.js";
import "./helpers/journeyLimits.js";
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { app, request, uniqueSuffix } from "./helpers/api.js";
import prisma from "../src/config/database.js";
import { createStaffUser, staffClient } from "./helpers/staff.js";

// Owner decision 2027-01-02: an exact duplicate active request (same agency,
// normalized passport, service and travel date) is refused at submission,
// also under concurrency; a manager's written exception allows exactly one
// more. Synthetic data only (TEST-DUP).
let service;
let other;
const phones = [];

before(async () => {
  const suffix = uniqueSuffix();
  service = await prisma.service.create({ data: { code: `TEST-DUP-${suffix}`, name: `TEST-DUP ${suffix}`, category: "qa-duplicates", basePrice: 0, pricingMode: "QUOTE", active: true } });
  other = await prisma.service.create({ data: { code: `TEST-DUP2-${suffix}`, name: `TEST-DUP2 ${suffix}`, category: "qa-duplicates", basePrice: 0, pricingMode: "QUOTE", active: true } });
});

after(async () => {
  await prisma.contactRequest.deleteMany({ where: { serviceId: { in: [service.id, other.id] } } });
  await prisma.service.deleteMany({ where: { id: { in: [service.id, other.id] } } });
});

function submit(passportNo, { serviceId = service.id, fullName = "TEST-DUP مسافر" } = {}) {
  const phone = `0912${uniqueSuffix().slice(-6)}`;
  phones.push(phone);
  return request(app).post("/api/contact-requests")
    .field("name", "TEST-DUP").field("phone", phone).field("message", "TEST-DUP طلب")
    .field("serviceId", serviceId).field("travelerCount", "1")
    .field("travelers", JSON.stringify([{ fullName, passportNo, isPrimary: true }]));
}

test("the same passport and service is refused while the first request is open; a different service or a closed request is not", async () => {
  const passport = `P${uniqueSuffix().slice(-7)}`;
  const first = await submit(passport);
  assert.equal(first.status, 201, JSON.stringify(first.body));
  const again = await submit(` ${passport.toLowerCase().replace(/(.)/, "$1-")} `);
  assert.equal(again.status, 409, JSON.stringify(again.body));
  assert.equal(again.body.code, "DUPLICATE_ACTIVE_REQUEST");
  assert.ok(!JSON.stringify(again.body).includes(first.body.data.id), "the other request's id is not disclosed");
  assert.equal((await submit(passport, { serviceId: other.id })).status, 201);
  await prisma.contactRequest.update({ where: { id: first.body.data.id }, data: { status: "CLOSED", closedAt: new Date() } });
  assert.equal((await submit(passport)).status, 201);
});

test("two concurrent submissions for the same passport: exactly one is stored", async () => {
  const passport = `C${uniqueSuffix().slice(-7)}`;
  const results = await Promise.all([submit(passport), submit(passport), submit(passport)]);
  assert.deepEqual(results.map((r) => r.status).sort(), [201, 409, 409]);
  assert.equal(await prisma.traveler.count({ where: { passportNo: passport, contactRequest: { serviceId: service.id } } }), 1);
});

test("a manager's exception allows exactly one more request and is recorded", async () => {
  const passport = `E${uniqueSuffix().slice(-7)}`;
  assert.equal((await submit(passport)).status, 201);
  const employee = staffClient(await createStaffUser({ role: "EMPLOYEE" }));
  const manager = staffClient(await createStaffUser({ role: "ADMIN" }));
  const body = { passportNo: passport, serviceId: service.id, reason: "TEST-DUP طلب ثانٍ بطلب العميل" };
  await employee.post("/api/contact-requests/duplicate-exceptions").send(body).expect(403);
  await manager.post("/api/contact-requests/duplicate-exceptions").send({ ...body, reason: "قصير" }).expect(400);
  const granted = await manager.post("/api/contact-requests/duplicate-exceptions").send(body).expect(201);
  const second = await submit(passport);
  assert.equal(second.status, 201, JSON.stringify(second.body));
  assert.equal((await submit(passport)).status, 409);
  const row = await prisma.duplicateRequestException.findUnique({ where: { id: granted.body.data.id } });
  assert.ok(row.usedAt);
  assert.equal(row.usedByRequestId, second.body.data.id);
  assert.equal(await prisma.activityLog.count({ where: { entity: "DuplicateRequestException", entityId: row.id, action: "DUPLICATE_EXCEPTION_GRANTED" } }), 1);
});
