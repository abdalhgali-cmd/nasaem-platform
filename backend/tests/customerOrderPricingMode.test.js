import "./env.js";
import { before, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import prisma from "../src/config/database.js";
import { loginAsSuperAdmin, registerCustomer, uniqueSuffix } from "./helpers/api.js";

// Ported from #215 (4ab206f7), extended for BE-01. Every catalog row,
// customer and coupon below is a synthetic fixture in the test database.
let admin;
let account;
let otherAccount;
before(async () => {
  admin = await loginAsSuperAdmin();
  account = await registerCustomer();
  otherAccount = await registerCustomer();
});

function service(data = {}) {
  return prisma.service.create({ data: {
    code: `TEST-BE01-${uniqueSuffix()}`, name: "TEST BE-01 checkout", category: "package",
    pricingMode: "FIXED", basePrice: 125, currency: "SAR", active: true, ...data,
  } });
}

function visa(parent, data = {}) {
  return prisma.visaType.create({ data: {
    code: `TEST-BE01-VISA-${uniqueSuffix()}`, name: "TEST BE-01 visa", country: "TEST",
    serviceId: parent.id, pricingMode: "FIXED", basePrice: 60, currency: "USD", active: true, ...data,
  } });
}

async function coupon(item, data = {}) {
  const res = await admin.post("/api/coupons").send({
    code: `TEST-BE01-${uniqueSuffix()}`, serviceId: item.id, discountType: "FIXED",
    discountValue: 10, usageLimitPerCustomer: null, ...data,
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.data;
}

function payload(item, data = {}) {
  return { serviceId: item.id, submissionKey: randomUUID(), acceptedTotal: Number(item.basePrice), acceptedCurrency: item.currency, ...data };
}

function submit(data, customer = account) {
  return customer.agent.post("/api/customer/orders").send(data);
}

async function effects(customer = account) {
  const customerId = customer.customer.id;
  const [orders, usages, notifications] = await Promise.all([
    prisma.order.count({ where: { customerId } }),
    prisma.couponUsage.count({ where: { customerId } }),
    prisma.notification.count({ where: { customerId, type: "ORDER_CREATED" } }),
  ]);
  return { orders, usages, notifications };
}

function refusal(result, code, status = 409) {
  assert.equal(result.status, status, JSON.stringify(result.body));
  if (code) assert.equal(result.body.code, code, JSON.stringify(result.body));
}

// Observe the database wait graph, including a second checkout waiting on
// the first checkout's Customer lock. This proves the competing requests
// reached their locks; fixed sleeps alone would not reproduce the races.
async function waitForBlocked(blocker, expected = 1) {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    const [{ count }] = await prisma.$queryRaw`
      WITH RECURSIVE waiting(pid) AS (
        SELECT pid FROM pg_stat_activity WHERE ${blocker} = ANY(pg_blocking_pids(pid))
        UNION
        SELECT a.pid FROM pg_stat_activity a JOIN waiting w ON w.pid = ANY(pg_blocking_pids(a.pid))
      ) SELECT count(*)::int AS count FROM waiting`;
    if (count >= expected) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.fail(`Expected ${expected} checkout/writer transaction(s) behind the held database lock`);
}

async function changeWhileCheckoutWaits(item, data, change, kind = "service") {
  let pending;
  try {
    await prisma.$transaction(async (tx) => {
      if (kind === "visa") await tx.$queryRaw`SELECT id FROM "VisaType" WHERE id = ${item.id} FOR UPDATE`;
      else await tx.$queryRaw`SELECT id FROM "Service" WHERE id = ${item.id} FOR UPDATE`;
      const [{ pid }] = await tx.$queryRaw`SELECT pg_backend_pid() AS pid`;
      pending = Promise.resolve(submit(data));
      await waitForBlocked(pid);
      await tx[kind === "visa" ? "visaType" : "service"].update({ where: { id: item.id }, data: change });
    }, { timeout: 10000 });
    return await pending;
  } finally {
    if (pending) await pending;
  }
}

test("QUOTE refuses before Order, coupon or notification, including a positive catalog amount; FIXED still works", async () => {
  const item = await service({ pricingMode: "QUOTE", basePrice: 0 });
  const discount = await coupon(item);
  const beforeEffects = await effects();
  const beforeCoupon = await prisma.coupon.findUnique({ where: { id: discount.id } });
  for (const basePrice of [0, 125]) {
    await prisma.service.update({ where: { id: item.id }, data: { basePrice } });
    const result = await submit({ serviceId: item.id, couponCode: discount.code, pricingMode: "FIXED", unitPrice: 1 });
    refusal(result, "SERVICE_REQUIRES_INTAKE");
    assert.equal(result.body.errors.code, "SERVICE_REQUIRES_INTAKE");
    assert.equal(result.body.details.serviceId, item.id);
    assert.equal(result.body.details.pricingMode, "QUOTE");
    assert.deepEqual(await effects(), beforeEffects);
    assert.deepEqual(await prisma.coupon.findUnique({ where: { id: discount.id } }), beforeCoupon);
  }
  await prisma.service.update({ where: { id: item.id }, data: { pricingMode: "FIXED" } });
  const accepted = await submit(payload(item, { acceptedTotal: 125, couponCode: discount.code, unitPrice: 1, discount: 124 }));
  assert.equal(accepted.status, 201, JSON.stringify(accepted.body));
  assert.equal(Number(accepted.body.data.originalAmount), 125);
  assert.equal(Number(accepted.body.data.totalAmount), 115);
  assert.equal(Number(accepted.body.data.items[0].unitPrice), 125);
  assert.equal(accepted.body.data.paymentStatus, "UNPAID");
  assert.deepEqual(await effects(), { orders: beforeEffects.orders + 1, usages: beforeEffects.usages + 1, notifications: beforeEffects.notifications + 1 });
});

test("selected linked visa controls pricing; unrelated or inactive visas cannot price a service", async () => {
  const parent = await service();
  const item = await visa(parent, { pricingMode: "QUOTE" });
  const beforeEffects = await effects();
  const refused = await submit({ serviceId: parent.id, visaTypeId: item.id });
  refusal(refused, "SERVICE_REQUIRES_INTAKE");
  assert.equal(refused.body.details.visaTypeId, item.id);
  await prisma.visaType.update({ where: { id: item.id }, data: { pricingMode: "FIXED" } });
  const unrelated = await service({ pricingMode: "QUOTE", basePrice: 0 });
  refusal(await submit(payload(unrelated, { visaTypeId: item.id, acceptedTotal: 60, acceptedCurrency: "USD" })), null, 404);
  await prisma.visaType.update({ where: { id: item.id }, data: { active: false } });
  refusal(await submit(payload(parent, { visaTypeId: item.id, acceptedTotal: 60, acceptedCurrency: "USD" })), "SERVICE_NOT_OFFERED", 403);
  assert.deepEqual(await effects(), beforeEffects);
  await prisma.visaType.update({ where: { id: item.id }, data: { active: true } });
  await prisma.service.update({ where: { id: parent.id }, data: { pricingMode: "QUOTE", basePrice: 0 } });
  const accepted = await submit(payload(parent, { visaTypeId: item.id, quantity: 2, acceptedTotal: 120, acceptedCurrency: "USD" }));
  assert.equal(accepted.status, 201, JSON.stringify(accepted.body));
  assert.equal(Number(accepted.body.data.totalAmount), 120);
  assert.equal(accepted.body.data.currency, "USD");
});

test("legacy FIXED rows without a positive usable price fail closed", async () => {
  const item = await service({ basePrice: 0 });
  const beforeEffects = await effects();
  refusal(await submit(payload(item, { acceptedTotal: 1 })), "SERVICE_REQUIRES_INTAKE");
  assert.deepEqual(await effects(), beforeEffects);
});

test("FIXED requires a retry key and explicit total/currency confirmation before side effects", async () => {
  const item = await service();
  const beforeEffects = await effects();
  const missingKey = payload(item);
  delete missingKey.submissionKey;
  refusal(await submit(missingKey), "SUBMISSION_KEY_REQUIRED");
  for (const omitted of ["acceptedTotal", "acceptedCurrency"]) {
    const data = payload(item);
    delete data[omitted];
    refusal(await submit(data), "PRICE_CONFIRMATION_REQUIRED");
  }
  assert.deepEqual(await effects(), beforeEffects);
});

test("amount, currency and quantity are checked against the server catalog before coupon redemption", async () => {
  const item = await service();
  const discount = await coupon(item);
  const beforeEffects = await effects();
  for (const mismatch of [{ acceptedTotal: 1 }, { acceptedCurrency: "USD" }, { quantity: 2 }]) {
    const result = await submit(payload(item, { couponCode: discount.code, ...mismatch }));
    refusal(result, "PRICE_CHANGED");
    assert.equal(result.body.details.currency, "SAR");
    assert.equal(Number(result.body.details.total), mismatch.quantity ? 250 : 125);
  }
  assert.deepEqual(await effects(), beforeEffects);
});

for (const [label, change, code] of [
  ["QUOTE mode", { pricingMode: "QUOTE" }, "SERVICE_REQUIRES_INTAKE"],
  ["amount", { basePrice: 150 }, "PRICE_CHANGED"],
  ["currency", { currency: "USD" }, "PRICE_CHANGED"],
]) test(`service ${label} changed while checkout waits is revalidated before any financial write`, async () => {
  const item = await service();
  const discount = await coupon(item);
  const beforeEffects = await effects();
  const result = await changeWhileCheckoutWaits(item, payload(item, { couponCode: discount.code }), change);
  refusal(result, code);
  assert.deepEqual(await effects(), beforeEffects);
});

for (const [label, change, code] of [
  ["QUOTE mode", { pricingMode: "QUOTE" }, "SERVICE_REQUIRES_INTAKE"],
  ["amount", { basePrice: 90 }, "PRICE_CHANGED"],
  ["currency", { currency: "SAR" }, "PRICE_CHANGED"],
]) test(`selected visa ${label} changed while checkout waits is revalidated`, async () => {
  const parent = await service();
  const item = await visa(parent);
  const discount = await coupon(parent);
  const beforeEffects = await effects();
  const data = payload(parent, { visaTypeId: item.id, acceptedTotal: 60, acceptedCurrency: "USD", couponCode: discount.code });
  refusal(await changeWhileCheckoutWaits(item, data, change, "visa"), code);
  assert.deepEqual(await effects(), beforeEffects);
});

test("service deactivation or visa reassignment during checkout cannot bypass active/link checks", async () => {
  const parent = await service();
  const beforeEffects = await effects();
  refusal(await changeWhileCheckoutWaits(parent, payload(parent), { active: false }), "SERVICE_NOT_OFFERED", 403);
  const secondParent = await service();
  const item = await visa(secondParent);
  const data = payload(secondParent, { visaTypeId: item.id, acceptedTotal: 60, acceptedCurrency: "USD" });
  refusal(await changeWhileCheckoutWaits(item, data, { serviceId: parent.id }, "visa"), null, 404);
  assert.deepEqual(await effects(), beforeEffects);
});

test("concurrent same-key retries commit one Order, coupon use, history and notification", async () => {
  const item = await service();
  const discount = await coupon(item);
  const data = payload(item, { couponCode: discount.code });
  const beforeEffects = await effects();
  let pending = [];
  try {
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Service" WHERE id = ${item.id} FOR UPDATE`;
      const [{ pid }] = await tx.$queryRaw`SELECT pg_backend_pid() AS pid`;
      pending = [Promise.resolve(submit(data)), Promise.resolve(submit(data))];
      await waitForBlocked(pid, 2);
    }, { timeout: 10000 });
    const results = await Promise.all(pending);
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 201], JSON.stringify(results.map((r) => r.body)));
    assert.equal(results[0].body.data.id, results[1].body.data.id);
    assert.equal(results.find((r) => r.status === 200).body.replayed, true);
    const id = results[0].body.data.id;
    assert.equal(await prisma.orderStatusHistory.count({ where: { orderId: id } }), 1);
    assert.deepEqual(await effects(), { orders: beforeEffects.orders + 1, usages: beforeEffects.usages + 1, notifications: beforeEffects.notifications + 1 });
    const retried = await submit(data);
    assert.equal(retried.status, 200);
    assert.equal(retried.body.data.id, id);
    assert.deepEqual(await effects(), { orders: beforeEffects.orders + 1, usages: beforeEffects.usages + 1, notifications: beforeEffects.notifications + 1 });
  } finally {
    await Promise.all(pending);
  }
});

test("same key with changed payload conflicts, while the same key for a different customer is independent", async () => {
  const item = await service();
  const data = payload(item);
  const first = await submit(data);
  assert.equal(first.status, 201, JSON.stringify(first.body));
  const beforeEffects = await effects();
  for (const change of [{ quantity: 2, acceptedTotal: 250 }, { acceptedCurrency: "USD" }, { couponCode: "TEST-CHANGED" }]) {
    refusal(await submit({ ...data, ...change }), "IDEMPOTENCY_CONFLICT");
  }
  assert.deepEqual(await effects(), beforeEffects);
  const other = await submit(data, otherAccount);
  assert.equal(other.status, 201, JSON.stringify(other.body));
  assert.notEqual(other.body.data.id, first.body.data.id);
  assert.equal(other.body.data.customerId, otherAccount.customer.id);
});

test("retry returns the original charged snapshot after catalog changes without redeeming or notifying again", async () => {
  const item = await service();
  const discount = await coupon(item);
  const data = payload(item, { couponCode: discount.code });
  const first = await submit(data);
  assert.equal(first.status, 201, JSON.stringify(first.body));
  const beforeEffects = await effects();
  await prisma.service.update({ where: { id: item.id }, data: { pricingMode: "QUOTE", basePrice: 999, currency: "USD" } });
  const retried = await submit(data);
  assert.equal(retried.status, 200, JSON.stringify(retried.body));
  assert.equal(retried.body.data.id, first.body.data.id);
  assert.equal(Number(retried.body.data.totalAmount), 115);
  assert.equal(Number(retried.body.data.items[0].unitPrice), 125);
  assert.equal(retried.body.data.currency, "SAR");
  assert.deepEqual(await effects(), beforeEffects);
});

for (const restriction of ["disabled", "outside the current intake scope"]) {
  test(`committed checkout can be recovered when its service is ${restriction}, but a fresh key is refused`, async () => {
    const item = await service({ category: "flight" });
    const discount = await coupon(item);
    const data = payload(item, { couponCode: discount.code });
    const first = await submit(data);
    assert.equal(first.status, 201, JSON.stringify(first.body));
    const beforeEffects = await effects();
    const savedScope = process.env.PUBLIC_INTAKE_SCOPE;
    try {
      if (restriction === "disabled") {
        await prisma.service.update({ where: { id: item.id }, data: { active: false } });
      } else {
        process.env.PUBLIC_INTAKE_SCOPE = "UMRAH,EGYPT_CLEARANCE";
      }

      // Recovery does not create a new application. It must retain the
      // original order, discount and confirmation after a lost response.
      const retried = await submit(data);
      assert.equal(retried.status, 200, JSON.stringify(retried.body));
      assert.equal(retried.body.replayed, true);
      assert.equal(retried.body.data.id, first.body.data.id);
      assert.equal(Number(retried.body.data.totalAmount), 115);
      assert.equal(retried.body.data.currency, "SAR");
      assert.deepEqual(await effects(), beforeEffects);

      refusal(await submit({ ...data, submissionKey: randomUUID() }), "SERVICE_NOT_OFFERED", 403);
      assert.deepEqual(await effects(), beforeEffects);
      assert.equal(await prisma.orderStatusHistory.count({ where: { orderId: first.body.data.id } }), 1);
    } finally {
      if (savedScope === undefined) delete process.env.PUBLIC_INTAKE_SCOPE;
      else process.env.PUBLIC_INTAKE_SCOPE = savedScope;
    }
  });
}

test("invalid coupon rolls back the entire checkout, allowing the failed submission key to be retried", async () => {
  const item = await service();
  const discount = await coupon(item, { active: false });
  const data = payload(item, { couponCode: discount.code });
  const beforeEffects = await effects();
  refusal(await submit(data), null, 400);
  assert.deepEqual(await effects(), beforeEffects);
  await prisma.coupon.update({ where: { id: discount.id }, data: { active: true } });
  const retried = await submit(data);
  assert.equal(retried.status, 201, JSON.stringify(retried.body));
  assert.deepEqual(await effects(), { orders: beforeEffects.orders + 1, usages: beforeEffects.usages + 1, notifications: beforeEffects.notifications + 1 });
});

test("catalog remains locked through coupon redemption and Order commit", async () => {
  const item = await service();
  const discount = await coupon(item);
  const data = payload(item, { couponCode: discount.code });
  let checkout;
  let catalogWrite;
  try {
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Coupon" WHERE id = ${discount.id} FOR UPDATE`;
      const [{ pid }] = await tx.$queryRaw`SELECT pg_backend_pid() AS pid`;
      checkout = Promise.resolve(submit(data));
      await waitForBlocked(pid);
      catalogWrite = prisma.service.update({ where: { id: item.id }, data: { pricingMode: "QUOTE", basePrice: 999 } }).then((result) => result);
      await waitForBlocked(pid, 2);
    }, { timeout: 10000 });
    const accepted = await checkout;
    await catalogWrite;
    assert.equal(accepted.status, 201, JSON.stringify(accepted.body));
    assert.equal(Number(accepted.body.data.totalAmount), 115);
    assert.equal(Number(accepted.body.data.items[0].unitPrice), 125);
    assert.equal((await prisma.service.findUnique({ where: { id: item.id } })).pricingMode, "QUOTE");
    const retried = await submit(data);
    assert.equal(retried.status, 200, JSON.stringify(retried.body));
    assert.equal(retried.body.data.id, accepted.body.data.id);
  } finally {
    await Promise.all([checkout, catalogWrite].filter(Boolean));
  }
});

test("a switched-off category flag refuses checkout before any effect, even with every service kind in scope", async () => {
  const hotel = await service({ category: "hotel", basePrice: 150 });
  const discount = await coupon(hotel);
  const original = await prisma.featureFlag.findUnique({ where: { key: "HOTEL_SEARCH" } });
  const originalScope = process.env.PUBLIC_INTAKE_SCOPE;
  process.env.PUBLIC_INTAKE_SCOPE = "ALL";
  try {
    await prisma.featureFlag.upsert({ where: { key: "HOTEL_SEARCH" }, update: { enabled: false }, create: { key: "HOTEL_SEARCH", enabled: false } });
    const beforeEffects = await effects();
    const refused = await submit(payload(hotel, { couponCode: discount.code }));
    refusal(refused, "FEATURE_DISABLED", 403);
    assert.deepEqual(await effects(), beforeEffects, "no Order, coupon use or notification");

    await prisma.featureFlag.update({ where: { key: "HOTEL_SEARCH" }, data: { enabled: true } });
    const accepted = await submit(payload(hotel));
    assert.equal(accepted.status, 201, JSON.stringify(accepted.body));
  } finally {
    if (originalScope === undefined) delete process.env.PUBLIC_INTAKE_SCOPE;
    else process.env.PUBLIC_INTAKE_SCOPE = originalScope;
    if (original) await prisma.featureFlag.update({ where: { key: "HOTEL_SEARCH" }, data: { enabled: original.enabled } });
    else await prisma.featureFlag.deleteMany({ where: { key: "HOTEL_SEARCH" } });
    await prisma.service.update({ where: { id: hotel.id }, data: { active: false } });
  }
});
