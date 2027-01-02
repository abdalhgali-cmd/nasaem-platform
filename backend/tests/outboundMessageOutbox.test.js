// S-05: WhatsApp messages without a ContactRequest (order status, payment
// confirmed/rejected, staff alert) are recorded in OutboundMessage, retried
// with backoff, dead-lettered after the limit and resendable by a manager of
// the same agency only. The provider is stubbed; nothing leaves the machine.
import "./env.js";
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import prisma from "../src/config/database.js";
import { uniqueSuffix } from "./helpers/api.js";
import { createOrganization, createStaffUser, staffClient } from "./helpers/staff.js";
import { queueOutbound, sendOutbound, processPendingOutbound } from "../src/modules/customer-messages/outbox.js";
import { MAX_AUTO_ATTEMPTS } from "../src/modules/customer-messages/customer-messages.service.js";

const realFetch = globalThis.fetch;
const saved = { ...process.env };
const sent = [];
let respond;
const ok = () => ({ ok: true, status: 200, json: async () => ({ messages: [{ id: `wamid.${uniqueSuffix()}` }] }), text: async () => "" });
const fail = () => ({ ok: false, status: 500, json: async () => ({ error: { message: "boom" } }), text: async () => "boom" });

before(() => {
  process.env.WHATSAPP_API_TOKEN = "test-token";
  process.env.WHATSAPP_PHONE_NUMBER_ID = "123";
  delete process.env.WHATSAPP_TEMPLATE_NAME;
  globalThis.fetch = async (url, init) => {
    if (String(url).startsWith("https://graph.facebook.com/")) { sent.push(JSON.parse(init.body)); return respond(); }
    return realFetch(url, init);
  };
});
after(() => {
  globalThis.fetch = realFetch;
  for (const key of ["WHATSAPP_API_TOKEN", "WHATSAPP_PHONE_NUMBER_ID", "WHATSAPP_TEMPLATE_NAME"]) {
    if (saved[key] === undefined) delete process.env[key]; else process.env[key] = saved[key];
  }
});

describe("outbound message outbox", () => {
  it("records once per dedupe key and keeps the provider's message id", async () => {
    respond = ok;
    const key = `TEST:${uniqueSuffix()}`;
    const first = await queueOutbound({ organizationId: "org_nasaem_default", dedupeKey: key, topic: "PAYMENT_CONFIRMED", recipient: "0912345678", body: "تم" });
    const row = await first.sent;
    assert.equal(row.status, "ACCEPTED");
    assert.match(row.providerMessageId, /^wamid\./);
    const before = sent.length;
    const again = await queueOutbound({ organizationId: "org_nasaem_default", dedupeKey: key, topic: "PAYMENT_CONFIRMED", recipient: "0912345678", body: "تم" });
    await again.sent;
    assert.equal(sent.length, before, "an accepted message is never sent twice");
    assert.equal(await prisma.outboundMessage.count({ where: { dedupeKey: key } }), 1);
  });

  it("retries a failing provider with backoff, then leaves it FAILED (dead letter)", async () => {
    respond = fail;
    const { row, sent: done } = await queueOutbound({ organizationId: "org_nasaem_default", dedupeKey: `TEST:${uniqueSuffix()}`, topic: "ORDER_STATUS", recipient: "0912345678", body: "x" });
    let current = await done;
    assert.equal(current.status, "PENDING");
    assert.ok(current.nextAttemptAt > new Date(), "the next attempt waits");
    for (let i = 1; i < MAX_AUTO_ATTEMPTS; i += 1) {
      await prisma.outboundMessage.update({ where: { id: row.id }, data: { nextAttemptAt: new Date(Date.now() - 1000) } });
      current = await sendOutbound(row.id);
    }
    assert.equal(current.status, "FAILED");
    assert.equal(current.attempts, MAX_AUTO_ATTEMPTS);
    const untouched = await sendOutbound(row.id);
    assert.equal(untouched.attempts, MAX_AUTO_ATTEMPTS, "the reconciler does not resend a dead letter");
  });

  it("marks an interrupted send UNCERTAIN and never resends it automatically", async () => {
    respond = ok;
    const row = await prisma.outboundMessage.create({ data: { organizationId: "org_nasaem_default", dedupeKey: `TEST:${uniqueSuffix()}`, topic: "ORDER_STATUS",
      recipient: "249912345678", body: "x", status: "SENDING", attempts: 1, lastAttemptAt: new Date(Date.now() - 10 * 60_000) } });
    const before = sent.length;
    await processPendingOutbound();
    const after = await prisma.outboundMessage.findUnique({ where: { id: row.id } });
    assert.equal(after.status, "UNCERTAIN");
    assert.equal(sent.length, before);
  });

  it("skips without sending when WhatsApp is not configured", async () => {
    delete process.env.WHATSAPP_API_TOKEN;
    try {
      const { sent: done } = await queueOutbound({ organizationId: "org_nasaem_default", dedupeKey: `TEST:${uniqueSuffix()}`, topic: "ORDER_STATUS", recipient: "0912345678", body: "x" });
      const row = await done;
      assert.equal(row.status, "SKIPPED");
      assert.equal(row.lastError, "NOT_CONFIGURED");
    } finally { process.env.WHATSAPP_API_TOKEN = "test-token"; }
  });

  it("lets a manager of the same agency list (masked) and resend; others are refused", async () => {
    respond = fail;
    const org = await createOrganization("outbox");
    const { row, sent: done } = await queueOutbound({ organizationId: org.id, dedupeKey: `TEST:${uniqueSuffix()}`, topic: "PAYMENT_REJECTED", recipient: "0912345678", body: "x" });
    await done;
    await prisma.outboundMessage.update({ where: { id: row.id }, data: { status: "FAILED" } });
    const manager = staffClient(await createStaffUser({ role: "ADMIN", organizationId: org.id }));
    const employee = staffClient(await createStaffUser({ role: "EMPLOYEE", organizationId: org.id }));
    const otherManager = staffClient(await createStaffUser({ role: "ADMIN" }));

    const list = await manager.get("/api/outbox?status=FAILED");
    assert.equal(list.status, 200);
    const item = list.body.data.find((m) => m.id === row.id);
    assert.ok(item);
    assert.equal(item.recipient, "…5678", "the number is masked");
    assert.equal((await employee.get("/api/outbox")).status, 403);
    assert.ok(!(await otherManager.get("/api/outbox?status=FAILED")).body.data.some((m) => m.id === row.id), "another agency does not see it");
    assert.equal((await otherManager.post(`/api/outbox/${row.id}/resend`)).status, 404);

    respond = ok;
    const resend = await manager.post(`/api/outbox/${row.id}/resend`);
    assert.equal(resend.status, 200);
    assert.equal(resend.body.data.status, "ACCEPTED");
    assert.equal((await manager.post(`/api/outbox/${row.id}/resend`)).status, 409, "an accepted message is not resent");
    const audit = await prisma.activityLog.findFirst({ where: { entity: "OutboundMessage", entityId: row.id, action: "OUTBOUND_MESSAGE_RESENT" } });
    assert.ok(audit);
  });
});
