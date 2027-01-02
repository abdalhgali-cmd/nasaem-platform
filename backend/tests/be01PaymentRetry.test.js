import "./env.js";
import { before, describe, test } from "node:test";
import assert from "node:assert/strict";
import prisma from "../src/config/database.js";
import { uniqueSuffix } from "./helpers/api.js";
import { createOrganization, createStaffUser, staffClient } from "./helpers/staff.js";

let organization;
let submitter;
let accountant;
let colleague;
let employee;
let otherAccountant;

before(async () => {
  organization = await createOrganization("be01-payment");
  submitter = await createStaffUser({ role: "ACCOUNTANT", organizationId: organization.id });
  accountant = await createStaffUser({ role: "ACCOUNTANT", organizationId: organization.id });
  colleague = await createStaffUser({ role: "ACCOUNTANT", organizationId: organization.id });
  employee = await createStaffUser({ role: "EMPLOYEE", organizationId: organization.id });
  otherAccountant = await createStaffUser({ role: "ACCOUNTANT", organizationId: (await createOrganization("be01-other")).id });
});

async function newOrder() {
  const suffix = uniqueSuffix();
  // Synthetic, phone-free customers cannot trigger a real notification.
  const customer = await prisma.customer.create({
    data: { customerNo: `BE01-${suffix}`, fullName: "BE01 synthetic payment customer", organizationId: organization.id },
  });
  return prisma.order.create({
    data: { orderNumber: `BE01-${suffix}`, customerId: customer.id, totalAmount: "100.00", currency: "USD", organizationId: organization.id },
  });
}

async function pendingPayment(orderId, amount = 100) {
  const response = await staffClient(submitter).post("/api/payments").send({
    orderId, amount, currency: "USD", paymentMethod: "bank_transfer", pendingReview: true,
    idempotencyKey: `be01-payment-${uniqueSuffix()}`,
  });
  assert.equal(response.status, 201, JSON.stringify(response.body));
  assert.equal(response.body.data.reviewStatus, "PENDING");
  return response.body.data;
}

function confirm(paymentId, actor = accountant) {
  return staffClient(actor).post(`/api/payments/${paymentId}/confirm`);
}

// A database barrier proves all HTTP requests reach the money lock before
// it is released. Counting recursive blockers also handles queued waiters
// that PostgreSQL reports as waiting on another waiter instead of our PID.
async function whileOrderLocked(orderId, requests, update = async () => {}) {
  let pending = [];
  try {
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${orderId} FOR UPDATE`;
      const [{ pid }] = await tx.$queryRaw`SELECT pg_backend_pid() AS pid`;
      pending = requests.map((send) => Promise.resolve(send()));
      const deadline = Date.now() + 3000;
      let blocked = 0;
      while (Date.now() < deadline) {
        const [row] = await prisma.$queryRaw`
          WITH RECURSIVE waiting AS (
            SELECT pid FROM pg_stat_activity WHERE ${pid} = ANY(pg_blocking_pids(pid))
            UNION
            SELECT activity.pid FROM pg_stat_activity activity
              JOIN waiting ON waiting.pid = ANY(pg_blocking_pids(activity.pid))
          ) SELECT count(*)::int AS count FROM waiting`;
        blocked = row.count;
        if (blocked >= requests.length) break;
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      assert.ok(blocked >= requests.length, `expected ${requests.length} lock waiters, saw ${blocked}`);
      await update(tx);
    }, { timeout: 10000 });
    return await Promise.all(pending);
  } finally {
    // Drain requests even if the barrier assertion fails, so no mutation
    // leaks into the next test after the transaction releases its lock.
    await Promise.allSettled(pending);
  }
}

async function confirmationAuditCount(paymentId) {
  // The existing controller writes audit events asynchronously.
  const deadline = Date.now() + 3000;
  let count = 0;
  while (Date.now() < deadline) {
    count = await prisma.activityLog.count({ where: { entityId: paymentId, action: "PAYMENT_CONFIRMED" } });
    if (count > 0) return count;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return count;
}

describe("BE-01 payment approval retry and authorization", () => {
  test("concurrent approval and later retry decide one payment once and preserve its reviewer", async () => {
    const order = await newOrder();
    const payment = await pendingPayment(order.id);
    const results = await whileOrderLocked(order.id, [() => confirm(payment.id), () => confirm(payment.id, colleague)]);
    assert.deepEqual(results.map((result) => result.status).sort(), [200, 409]);
    assert.equal(results.find((result) => result.status === 409).body.code, "NOT_PENDING");
    const accepted = results.find((result) => result.status === 200).body.data;

    const retry = await confirm(payment.id, accepted.reviewedByUserId === accountant.id ? colleague : accountant);
    assert.equal(retry.status, 409);
    assert.equal(retry.body.code, "NOT_PENDING");
    const stored = await prisma.payment.findUnique({ where: { id: payment.id } });
    assert.equal(stored.reviewStatus, "CONFIRMED");
    assert.equal(stored.reviewedByUserId, accepted.reviewedByUserId);
    assert.equal(stored.reviewedAt.toISOString(), accepted.reviewedAt);
    assert.equal(await prisma.payment.count({ where: { orderId: order.id } }), 1);
    assert.equal((await prisma.order.findUnique({ where: { id: order.id } })).paymentStatus, "PAID");
    assert.equal(await confirmationAuditCount(payment.id), 1);
  });

  test("competing pending payments recheck the balance under the lock and cannot overpay", async () => {
    const order = await newOrder();
    const first = await pendingPayment(order.id, 70);
    const second = await pendingPayment(order.id, 70);
    const results = await whileOrderLocked(order.id, [() => confirm(first.id), () => confirm(second.id, colleague)]);
    assert.deepEqual(results.map((result) => result.status).sort(), [200, 409]);
    assert.equal(results.find((result) => result.status === 409).body.code, "OVERPAYMENT");
    const stored = await prisma.payment.findMany({ where: { orderId: order.id } });
    assert.equal(stored.filter((payment) => payment.reviewStatus === "CONFIRMED").length, 1);
    assert.equal(stored.filter((payment) => payment.reviewStatus === "PENDING").length, 1);
    const response = await staffClient(accountant).get(`/api/orders/${order.id}`);
    assert.equal(response.status, 200);
    assert.equal(response.body.data.settlement.netPaid, "70.00");
    assert.equal(response.body.data.settlement.outstanding, "30.00");
  });

  test("a changed order total while approval waits is rechecked before accepting money", async () => {
    const order = await newOrder();
    const payment = await pendingPayment(order.id);
    const [result] = await whileOrderLocked(order.id, [() => confirm(payment.id)], async (tx) => {
      await tx.order.update({ where: { id: order.id }, data: { totalAmount: "50.00" } });
    });
    assert.equal(result.status, 409);
    assert.equal(result.body.code, "OVERPAYMENT");
    const stored = await prisma.payment.findUnique({ where: { id: payment.id } });
    assert.equal(stored.reviewStatus, "PENDING");
    assert.equal(stored.reviewedAt, null);
    assert.equal((await prisma.order.findUnique({ where: { id: order.id } })).paymentStatus, "UNPAID");
    assert.equal(await prisma.activityLog.count({ where: { entityId: payment.id, action: "PAYMENT_CONFIRMED" } }), 0);
  });

  test("an employee or another organization's accountant cannot confirm even on retry", async () => {
    const order = await newOrder();
    const payment = await pendingPayment(order.id);
    for (let attempt = 0; attempt < 2; attempt += 1) {
      assert.equal((await confirm(payment.id, employee)).status, 403);
      assert.equal((await confirm(payment.id, otherAccountant)).status, 404);
    }
    const stored = await prisma.payment.findUnique({ where: { id: payment.id } });
    assert.equal(stored.reviewStatus, "PENDING");
    assert.equal(stored.reviewedByUserId, null);
    assert.equal((await prisma.order.findUnique({ where: { id: order.id } })).paymentStatus, "UNPAID");
    assert.equal(await prisma.activityLog.count({ where: { entityId: payment.id, action: "PAYMENT_CONFIRMED" } }), 0);
  });
});
