import "./env.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import prisma from "../src/config/database.js";
import { loginAsSuperAdmin, registerCustomer, uniqueSuffix } from "./helpers/api.js";

test("QUOTE self-checkout creates no Order or coupon redemption, even with a positive catalog amount; FIXED still succeeds", async () => {
  const service = await prisma.service.create({ data: {
    code: `TEST-QUOTE-PACKAGE-${uniqueSuffix()}`, name: "TEST باقة بعرض سعر", category: "package",
    pricingMode: "QUOTE", basePrice: 0, currency: "SAR", active: true,
  } });
  const { agent, customer } = await registerCustomer();
  const admin = await loginAsSuperAdmin();
  const createdCoupon = await admin.post("/api/coupons").send({
    code: `TEST-QUOTE-${uniqueSuffix()}`, serviceId: service.id,
    discountType: "FIXED", discountValue: 10, usageLimit: 1,
  });
  assert.equal(createdCoupon.status, 201, JSON.stringify(createdCoupon.body));
  const couponId = createdCoupon.body.data.id;
  const beforeCoupon = await prisma.coupon.findUnique({ where: { id: couponId }, include: { _count: { select: { usages: true } } } });

  for (const amount of [0, 125]) {
    await prisma.service.update({ where: { id: service.id }, data: { basePrice: amount } });
    const refused = await agent.post("/api/customer/orders").send({
      serviceId: service.id, couponCode: beforeCoupon.code, pricingMode: "FIXED", unitPrice: 1,
    });
    assert.equal(refused.status, 409, JSON.stringify(refused.body));
    assert.equal(refused.body.code, "SERVICE_REQUIRES_INTAKE");
    assert.equal(refused.body.errors.code, "SERVICE_REQUIRES_INTAKE", "the current account API client retains the actionable error");
    assert.equal(refused.body.details.serviceId, service.id);
    assert.equal(refused.body.details.pricingMode, "QUOTE");
    assert.equal(await prisma.order.count({ where: { customerId: customer.id } }), 0);
    assert.equal(await prisma.couponUsage.count({ where: { couponId } }), 0);
    assert.deepEqual(await prisma.coupon.findUnique({ where: { id: couponId }, include: { _count: { select: { usages: true } } } }), beforeCoupon);
  }

  await prisma.service.update({ where: { id: service.id }, data: { pricingMode: "FIXED" } });
  const accepted = await agent.post("/api/customer/orders").send({ serviceId: service.id, couponCode: beforeCoupon.code });
  assert.equal(accepted.status, 201, JSON.stringify(accepted.body));
  assert.equal(Number(accepted.body.data.originalAmount), 125);
  assert.equal(Number(accepted.body.data.discountAmount), 10);
  assert.equal(Number(accepted.body.data.totalAmount), 115);
  assert.equal(accepted.body.data.status, "NEW");
  assert.equal(accepted.body.data.paymentStatus, "UNPAID");
  assert.equal(await prisma.order.count({ where: { customerId: customer.id } }), 1);
  const redemption = await prisma.couponUsage.findMany({ where: { couponId } });
  assert.equal(redemption.length, 1);
  assert.equal(redemption[0].orderId, accepted.body.data.id);
});

test("self-checkout uses the selected linked visa's pricing mode and refuses a FIXED visa from another service", async () => {
  const parent = await prisma.service.create({ data: {
    code: `TEST-ORDER-VISA-${uniqueSuffix()}`, name: "TEST خدمة التأشيرة", category: "visa", pricingMode: "FIXED", basePrice: 200, currency: "USD",
  } });
  const visa = await prisma.visaType.create({ data: {
    code: `TEST-ORDER-VISA-TYPE-${uniqueSuffix()}`, name: "TEST تأشيرة بعرض سعر", country: "TEST", serviceId: parent.id,
    pricingMode: "QUOTE", basePrice: 0, currency: "USD",
  } });
  const { agent, customer } = await registerCustomer();
  const refused = await agent.post("/api/customer/orders").send({ serviceId: parent.id, visaTypeId: visa.id });
  assert.equal(refused.status, 409, JSON.stringify(refused.body));
  assert.equal(refused.body.code, "SERVICE_REQUIRES_INTAKE");
  assert.equal(refused.body.details.visaTypeId, visa.id);
  assert.equal(await prisma.order.count({ where: { customerId: customer.id } }), 0);

  await prisma.visaType.update({ where: { id: visa.id }, data: { pricingMode: "FIXED", basePrice: 60 } });
  const unrelated = await prisma.service.create({ data: {
    code: `TEST-OTHER-QUOTE-${uniqueSuffix()}`, name: "TEST باقة أخرى", category: "package", pricingMode: "QUOTE", basePrice: 0,
  } });
  const mismatched = await agent.post("/api/customer/orders").send({ serviceId: unrelated.id, visaTypeId: visa.id });
  assert.equal(mismatched.status, 404, JSON.stringify(mismatched.body));
  assert.equal(await prisma.order.count({ where: { customerId: customer.id } }), 0, "a foreign FIXED visa cannot price an unrelated QUOTE package");

  await prisma.service.update({ where: { id: parent.id }, data: { pricingMode: "QUOTE", basePrice: 0 } });
  const accepted = await agent.post("/api/customer/orders").send({ serviceId: parent.id, visaTypeId: visa.id, quantity: 2 });
  assert.equal(accepted.status, 201, JSON.stringify(accepted.body));
  assert.equal(Number(accepted.body.data.totalAmount), 120);
  assert.equal(accepted.body.data.currency, "USD");
  assert.equal(await prisma.order.count({ where: { customerId: customer.id } }), 1);
});
