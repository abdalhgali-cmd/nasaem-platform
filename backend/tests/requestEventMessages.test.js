// Request-event WhatsApp messages (owner brief 2026-12-13, phase 10): each
// one is a recorded delivery with retries; unconfigured → SKIPPED, never
// "sent"; ACCEPTED needs a provider message id and still is not "delivered";
// only the provider's status webhook moves it to delivered/read. The provider
// is stubbed: no real message leaves the test. Synthetic data.
import "./env.js";
import { afterEach, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import prisma from "../src/config/database.js";
import { uniqueSuffix } from "./helpers/api.js";
import { createOrganization, createStaffUser, staffClient } from "./helpers/staff.js";
import { testPhone } from "./helpers/workflow.js";
import { processPendingEvents, queueRequestWhatsApp, recordDeliveryStatus } from "../src/modules/customer-messages/request-events.js";

const originalEnv = { ...process.env };
let originalFetch;
let fetchCalls;
let reply;

beforeEach(() => {
  delete process.env.WHATSAPP_API_TOKEN;
  delete process.env.WHATSAPP_PHONE_NUMBER_ID;
  delete process.env.WHATSAPP_TEMPLATE_NAME;
  fetchCalls = [];
  reply = () => ({ ok: true, json: async () => ({ messages: [{ id: `wamid.TEST${uniqueSuffix()}` }] }), text: async () => "" });
  originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    fetchCalls.push({ url, options });
    return reply();
  };
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  process.env = { ...originalEnv };
});

// Records the message and waits for its (background) attempt.
const queueAndSend = async (...args) => (await queueRequestWhatsApp(...args)).sent;

const configure = () => {
  process.env.WHATSAPP_API_TOKEN = "test-token";
  process.env.WHATSAPP_PHONE_NUMBER_ID = "12345";
};

async function newRequest(organizationId = "org_nasaem_default") {
  const phone = testPhone();
  return prisma.contactRequest.create({ data: { name: `TEST-MSG ${uniqueSuffix()}`, phone, phoneNormalized: phone.replace(/\D/g, ""), message: "TEST-MSG", organizationId } });
}

describe("request event messages", () => {
  test("not configured: recorded as SKIPPED, nothing sent, never shown as sent", async () => {
    const r = await newRequest();
    const row = await queueAndSend(r.id, "PAYMENT_CONFIRMED", "TEST تم تأكيد الدفع");
    assert.equal(row.status, "SKIPPED");
    assert.equal(row.lastError, "NOT_CONFIGURED");
    assert.equal(row.body, "TEST تم تأكيد الدفع");
    assert.match(row.kind, /^EVENT:PAYMENT_CONFIRMED:/);
    assert.equal(fetchCalls.length, 0);
  });

  test("configured: ACCEPTED with the provider id, not delivered until the status webhook says so; statuses only move forward", async () => {
    configure();
    const r = await newRequest();
    const row = await queueAndSend(r.id, "VISA_ISSUED", "TEST صدرت التأشيرة");
    assert.equal(row.status, "ACCEPTED");
    assert.match(row.providerMessageId, /^wamid\.TEST/);
    assert.equal(row.deliveryStatus, null, "accepted is not delivered");
    assert.equal(fetchCalls.length, 1);
    assert.ok(JSON.parse(fetchCalls[0].options.body).to.endsWith(r.phoneNormalized.replace(/^0/, "")), "sent to the request's phone");

    assert.equal(await recordDeliveryStatus(row.providerMessageId, "delivered"), 1);
    assert.equal(await recordDeliveryStatus(row.providerMessageId, "sent"), 0, "never moves back");
    assert.equal(await recordDeliveryStatus(row.providerMessageId, "read"), 1);
    assert.equal(await recordDeliveryStatus(row.providerMessageId, "bogus"), 0);
    const after = await prisma.customerMessageDelivery.findUnique({ where: { id: row.id } });
    assert.equal(after.deliveryStatus, "read");
    assert.ok(after.deliveredAt);
  });

  test("a provider failure is retried on the same row; an 'ok' without a message id is not accepted", async () => {
    configure();
    const r = await newRequest();
    reply = () => ({ ok: false, status: 500, text: async () => "boom" });
    let row = await queueAndSend(r.id, "PAYMENT_REJECTED", "TEST لم يُقبل الإيصال");
    assert.equal(row.status, "PENDING");
    assert.equal(row.lastError, "HTTP 500");
    assert.ok(row.nextAttemptAt);

    reply = () => ({ ok: true, json: async () => ({}), text: async () => "" });
    await prisma.customerMessageDelivery.update({ where: { id: row.id }, data: { nextAttemptAt: new Date(Date.now() - 1000) } });
    await processPendingEvents();
    row = await prisma.customerMessageDelivery.findUnique({ where: { id: row.id } });
    assert.equal(row.status, "PENDING", "no message id → not accepted");
    assert.equal(row.lastError, "NO_PROVIDER_MESSAGE_ID");

    reply = () => ({ ok: true, json: async () => ({ messages: [{ id: "wamid.RETRY" }] }), text: async () => "" });
    await prisma.customerMessageDelivery.update({ where: { id: row.id }, data: { nextAttemptAt: new Date(Date.now() - 1000) } });
    await processPendingEvents();
    row = await prisma.customerMessageDelivery.findUnique({ where: { id: row.id } });
    assert.equal(row.status, "ACCEPTED");
    assert.equal(row.attempts, 3);
    assert.equal(await prisma.customerMessageDelivery.count({ where: { contactRequestId: r.id } }), 1, "one row for the event");
  });

  test("a staff action records its message; staff of the organization see the delivery list, another organization does not", async () => {
    const admin = staffClient(await createStaffUser({ role: "ADMIN" }));
    const r = await newRequest();
    const closed = await admin.patch(`/api/contact-requests/${r.id}/status`).send({ status: "CLOSED", outcome: "CANCELLED", outcomeNote: "TEST" });
    assert.equal(closed.status, 200, JSON.stringify(closed.body));
    // Not awaited by the action: wait for the row.
    let rows = [];
    const settled = () => rows.length && !["PENDING", "SENDING"].includes(rows[0].status);
    for (let i = 0; i < 40 && !settled(); i += 1) {
      rows = await prisma.customerMessageDelivery.findMany({ where: { contactRequestId: r.id, kind: { startsWith: "EVENT:STATUS_CHANGED:" } } });
      if (!settled()) await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.equal(rows.length, 1);
    assert.equal(rows[0].status, "SKIPPED");

    const list = await admin.get(`/api/contact-requests/${r.id}/customer-messages`);
    assert.equal(list.status, 200);
    const event = list.body.data.find((m) => m.kind.startsWith("EVENT:STATUS_CHANGED:"));
    assert.equal(event.status, "SKIPPED");
    assert.ok("deliveryStatus" in event);

    const other = await createOrganization("msg-tenant");
    const outsider = staffClient(await createStaffUser({ role: "ADMIN", organizationId: other.id }));
    assert.equal((await outsider.get(`/api/contact-requests/${r.id}/customer-messages`)).status, 404);
  });
});
