// WhatsApp status messages go through the outbox (customer-messages/
// status-outbox.js): stored with their text, one row per business event (a
// repeated event is a no-op), a provider failure is retried with back-off by
// the reconciler, an abandoned send becomes UNCERTAIN and is never re-sent
// automatically, an unavailable channel is SKIPPED, old rows expire.
import "./env.js";
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import prisma from "../src/config/database.js";
import { uniqueSuffix } from "./helpers/api.js";
import { createOrganization, createStaffUser, staffClient } from "./helpers/staff.js";
import { queueStatusWhatsApp, processPendingStatusMessages, statusKind } from "../src/modules/customer-messages/status-outbox.js";

const sent = [];
let respond;
const ok = () => ({ ok: true, status: 200, json: async () => ({ messages: [{ id: `wamid.${uniqueSuffix()}` }] }), text: async () => "" });
const realFetch = globalThis.fetch;
const saved = { ...process.env };

async function newRequest(phone = `24991${uniqueSuffix().slice(-7)}`) {
  return prisma.contactRequest.create({
    data: { name: "TEST outbox", phone, phoneNormalized: phone, service: "TEST", message: "TEST outbox" },
  });
}

before(() => {
  process.env.WHATSAPP_API_TOKEN = "test-token";
  process.env.WHATSAPP_PHONE_NUMBER_ID = "123";
  delete process.env.WHATSAPP_TEMPLATE_NAME;
  globalThis.fetch = async (url, init) => {
    if (String(url).startsWith("https://graph.facebook.com/")) {
      sent.push(JSON.parse(init.body));
      return respond();
    }
    return realFetch(url, init);
  };
});
after(() => {
  globalThis.fetch = realFetch;
  for (const key of ["WHATSAPP_API_TOKEN", "WHATSAPP_PHONE_NUMBER_ID", "WHATSAPP_TEMPLATE_NAME"]) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
});

describe("status message outbox", () => {
  test("sent once and stored with its text; the same event queued again is not sent twice", async () => {
    respond = ok;
    const request = await newRequest();
    const before = sent.length;
    const first = await queueStatusWhatsApp(request, { event: "FILE_READY", key: "file-1", text: "TEST ملفك جاهز" });
    assert.equal(first.status, "ACCEPTED");
    assert.equal(first.body, "TEST ملفك جاهز");
    assert.ok(first.providerMessageId);
    const again = await queueStatusWhatsApp(request, { event: "FILE_READY", key: "file-1", text: "TEST ملفك جاهز" });
    assert.equal(again.id, first.id);
    assert.equal(sent.length, before + 1, "one provider call");
    assert.equal(sent.at(-1).text.body, "TEST ملفك جاهز");
  });

  test("a provider failure is retried by the reconciler once due, then accepted", async () => {
    respond = () => ({ ok: false, status: 500, json: async () => ({}), text: async () => "boom" });
    const request = await newRequest();
    const failed = await queueStatusWhatsApp(request, { event: "PAYMENT_CONFIRMED", key: "p1", text: "TEST تم تأكيد الدفع" });
    assert.equal(failed.status, "PENDING");
    assert.equal(failed.attempts, 1);
    assert.ok(failed.nextAttemptAt > new Date(), "waits before retrying");
    respond = ok;
    // Not due yet: untouched.
    await processPendingStatusMessages({ limit: 500 });
    assert.equal((await prisma.customerMessageDelivery.findUnique({ where: { id: failed.id } })).status, "PENDING");
    await prisma.customerMessageDelivery.update({ where: { id: failed.id }, data: { nextAttemptAt: new Date(Date.now() - 1000) } });
    await processPendingStatusMessages({ limit: 500 });
    const row = await prisma.customerMessageDelivery.findUnique({ where: { id: failed.id } });
    assert.equal(row.status, "ACCEPTED");
    assert.equal(row.attempts, 2);
  });

  test("an abandoned send becomes UNCERTAIN and is not re-sent; old pending rows expire", async () => {
    respond = ok;
    const request = await newRequest();
    const stuck = await prisma.customerMessageDelivery.create({
      data: { contactRequestId: request.id, kind: statusKind("EXECUTION_STARTED", "x"), channel: "WHATSAPP", recipient: request.phoneNormalized, body: "TEST", status: "SENDING", attempts: 1, lastAttemptAt: new Date(Date.now() - 10 * 60_000) },
    });
    const old = await prisma.customerMessageDelivery.create({
      data: { contactRequestId: request.id, kind: statusKind("COMPLETED", "y"), channel: "WHATSAPP", recipient: request.phoneNormalized, body: "TEST", createdAt: new Date(Date.now() - 4 * 86_400_000) },
    });
    const before = sent.length;
    await processPendingStatusMessages({ limit: 500 });
    assert.equal((await prisma.customerMessageDelivery.findUnique({ where: { id: stuck.id } })).status, "UNCERTAIN");
    const expired = await prisma.customerMessageDelivery.findUnique({ where: { id: old.id } });
    assert.equal(expired.status, "FAILED");
    assert.equal(expired.lastError, "EXPIRED");
    assert.equal(sent.length, before, "neither is sent");
  });

  test("no phone or WhatsApp not configured: recorded as SKIPPED, nothing sent", async () => {
    const request = await newRequest();
    const noPhone = await queueStatusWhatsApp({ ...request, phoneNormalized: null }, { event: "DOCUMENT_REQUESTED", text: "TEST" });
    assert.equal(noPhone.status, "SKIPPED");
    assert.equal(noPhone.lastError, "NO_RECIPIENT");
    delete process.env.WHATSAPP_API_TOKEN;
    try {
      const off = await queueStatusWhatsApp(request, { event: "DOCUMENT_REQUESTED", text: "TEST" });
      assert.equal(off.status, "SKIPPED");
      assert.equal(off.lastError, "NOT_CONFIGURED");
    } finally {
      process.env.WHATSAPP_API_TOKEN = "test-token";
    }
  });

  test("staff re-send a failed message of their organization's request (audited); an accepted one is never re-sent", async () => {
    const request = await newRequest();
    const admin = staffClient(await createStaffUser({ role: "ADMIN", organizationId: request.organizationId }));
    respond = () => ({ ok: false, status: 500, json: async () => ({}), text: async () => "boom" });
    const failing = await queueStatusWhatsApp(request, { event: "DOCUMENT_REVIEWED", key: "d1-REJECTED", text: "TEST مستند مرفوض" });
    await prisma.customerMessageDelivery.update({ where: { id: failing.id }, data: { status: "FAILED", nextAttemptAt: null } });
    respond = ok;
    const list = await admin.get(`/api/contact-requests/${request.id}/customer-messages`);
    assert.equal(list.status, 200);
    assert.equal(list.body.data.find((m) => m.id === failing.id).body, "TEST مستند مرفوض");
    const otherOrg = await createOrganization("status-outbox-tenant");
    const outsider = staffClient(await createStaffUser({ role: "ADMIN", organizationId: otherOrg.id }));
    const cross = await outsider.post(`/api/contact-requests/${request.id}/customer-messages/${failing.id}/resend`).send({});
    assert.ok([403, 404].includes(cross.status), `cross-organization refused (${cross.status})`);
    const resent = await admin.post(`/api/contact-requests/${request.id}/customer-messages/${failing.id}/resend`).send({});
    assert.equal(resent.status, 200, JSON.stringify(resent.body));
    assert.equal(resent.body.data.status, "ACCEPTED");
    const twice = await admin.post(`/api/contact-requests/${request.id}/customer-messages/${failing.id}/resend`).send({});
    assert.equal(twice.status, 409);
    assert.equal(twice.body.code, "ALREADY_ACCEPTED");
    for (let i = 0; i < 20 && !(await prisma.activityLog.findFirst({ where: { entityId: request.id, action: "CUSTOMER_STATUS_MESSAGE_RESENT" } })); i += 1) await new Promise((r) => setTimeout(r, 25));
    assert.ok(await prisma.activityLog.findFirst({ where: { entityId: request.id, action: "CUSTOMER_STATUS_MESSAGE_RESENT" } }));
  });
});
