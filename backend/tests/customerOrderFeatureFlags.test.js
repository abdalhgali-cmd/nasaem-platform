import "./env.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import prisma from "../src/config/database.js";
import { registerCustomer, uniqueSuffix } from "./helpers/api.js";

test("customer hotel orders honor HOTEL_SEARCH as well as active records and explicit intake scope", async () => {
  // This file exercises fixed-price self-checkout. Quoted catalog services
  // use the service intake form, independently of the category feature gate.
  const hotel = await prisma.service.create({ data: {
    code: `TEST-FIXED-HOTEL-${uniqueSuffix()}`, name: "TEST حجز فندق", category: "hotel", basePrice: 150, currency: "SAR", pricingMode: "FIXED",
  } });
  const ferry = await prisma.service.create({ data: {
    code: `TEST-FIXED-FERRY-${uniqueSuffix()}`, name: "TEST حجز عبّارة", category: "ferry", basePrice: 70, currency: "SAR", pricingMode: "FIXED",
  } });
  const original = await prisma.featureFlag.findUnique({ where: { key: "HOTEL_SEARCH" } });
  assert.ok(hotel.active && ferry.active && original, "published fixed-price fixtures and the seeded feature flag exist");
  const { agent, customer } = await registerCustomer();
  const originalScope = process.env.PUBLIC_INTAKE_SCOPE;

  try {
    delete process.env.PUBLIC_INTAKE_SCOPE;
    await prisma.featureFlag.update({ where: { key: "HOTEL_SEARCH" }, data: { enabled: false } });
    const blocked = await agent.post("/api/customer/orders").send({ serviceId: hotel.id, quantity: 2 });
    assert.equal(blocked.status, 403, JSON.stringify(blocked.body));
    assert.equal(blocked.body.code, "FEATURE_DISABLED");
    assert.equal(await prisma.order.count({ where: { customerId: customer.id } }), 0);

    const unrelated = await agent.post("/api/customer/orders").send({ serviceId: ferry.id, submissionKey: randomUUID(), acceptedTotal: 70, acceptedCurrency: "SAR" });
    assert.equal(unrelated.status, 201, JSON.stringify(unrelated.body));
    assert.equal(unrelated.body.data.items[0].serviceId, ferry.id);

    await prisma.featureFlag.update({ where: { key: "HOTEL_SEARCH" }, data: { enabled: true } });
    process.env.PUBLIC_INTAKE_SCOPE = "UMRAH,EGYPT_CLEARANCE";
    const restricted = await agent.post("/api/customer/orders").send({ serviceId: hotel.id });
    assert.equal(restricted.status, 403, JSON.stringify(restricted.body));
    assert.equal(restricted.body.code, "SERVICE_NOT_OFFERED", "a feature flag does not override an explicit rollout restriction");

    delete process.env.PUBLIC_INTAKE_SCOPE;
    const inactive = await prisma.service.create({ data: {
      code: `TEST-INACTIVE-HOTEL-${uniqueSuffix()}`, name: "TEST فندق غير منشور", category: "hotel", basePrice: 100, pricingMode: "FIXED", active: false,
    } });
    const unpublished = await agent.post("/api/customer/orders").send({ serviceId: inactive.id });
    assert.equal(unpublished.status, 403, JSON.stringify(unpublished.body));
    assert.equal(unpublished.body.code, "SERVICE_NOT_OFFERED");
    assert.equal(await prisma.order.count({ where: { customerId: customer.id } }), 1, "refusals did not create orders");

    const accepted = await agent.post("/api/customer/orders").send({ serviceId: hotel.id, quantity: 2, submissionKey: randomUUID(), acceptedTotal: 300, acceptedCurrency: "SAR" });
    assert.equal(accepted.status, 201, JSON.stringify(accepted.body));
    assert.equal(accepted.body.data.customerId, customer.id);
    assert.equal(accepted.body.data.items[0].serviceId, hotel.id);
    assert.equal(accepted.body.data.items[0].quantity, 2);
    assert.equal(Number(accepted.body.data.totalAmount), Number(hotel.basePrice) * 2, "the published catalog price is unchanged");
    assert.equal(accepted.body.data.currency, hotel.currency);
    assert.equal(await prisma.order.count({ where: { customerId: customer.id } }), 2);
  } finally {
    await prisma.featureFlag.update({ where: { key: "HOTEL_SEARCH" }, data: { enabled: original.enabled } });
    if (originalScope === undefined) delete process.env.PUBLIC_INTAKE_SCOPE;
    else process.env.PUBLIC_INTAKE_SCOPE = originalScope;
  }
});
