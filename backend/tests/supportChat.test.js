// Support conversations inside the app and the website (owner brief
// 2026-12-22, section 21). The assistant runs on its rules and approved
// knowledge: no language model, transcription or WhatsApp service is called.
import "./env.js";
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import prisma from "../src/config/database.js";
import { registerCustomer, uniqueSuffix } from "./helpers/api.js";
import { createStaffUser, staffClient } from "./helpers/staff.js";
import { createTestVisa, submitRequest, testPhone, trackingClient } from "./helpers/workflow.js";
import { SUPPORT_FILE_DIR } from "../src/middleware/upload.middleware.js";
import { applyRetention, distributeWaiting } from "../src/modules/support-chat/support-chat.service.js";

const BASE = "/api/tracking/support/conversations";
const STAFF = "/api/support-chat/conversations";
const key = () => `k-${uniqueSuffix()}`;
const PDF = Buffer.from("%PDF-1.4\ntest\n%%EOF");
const VOICE = Buffer.concat([Buffer.from("OggS"), Buffer.alloc(200, 1)]);
const created = [];
let admin; let support; let colleague; let accountant; let users;

async function guest({ withRequest = false } = {}) {
  const phone = testPhone();
  const client = trackingClient(phone);
  let requestId = null;
  if (withRequest) {
    const { visaType, requirement } = await createTestVisa(admin);
    requestId = await submitRequest({ phone, visaType, requirement, travelers: 1 });
  }
  const opened = await client.post(BASE).send(requestId ? { requestId } : {});
  assert.equal(opened.status, 201, JSON.stringify(opened.body));
  const { id } = opened.body.data;
  created.push(id);
  return {
    phone, client, id, requestId,
    say: (body, clientKey = key()) => client.post(`${BASE}/${id}/messages`).send({ body, clientKey }),
    read: async () => (await client.get(`${BASE}/${id}`)).body.data,
  };
}
const row = (id) => prisma.supportConversation.findUnique({ where: { id } });
const last = (data) => data.messages.at(-1);

before(async () => {
  users = { admin: await createStaffUser({ role: "ADMIN" }), support: await createStaffUser({ role: "EMPLOYEE" }), colleague: await createStaffUser({ role: "EMPLOYEE" }), accountant: await createStaffUser({ role: "ACCOUNTANT" }) };
  [admin, support, colleague, accountant] = ["admin", "support", "colleague", "accountant"].map((k) => staffClient(users[k]));
  const saved = await admin.put("/api/staff-departments/SUPPORT").send({ autoAssign: true, members: [{ userId: users.support.id }] });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  await admin.put("/api/staff-departments/FINANCE").send({ autoAssign: true, members: [{ userId: users.accountant.id }] });
});
after(async () => {
  await admin.put("/api/support-chat/settings").send({ enabled: true, assistant: true, retentionDays: null, ratingAlertAt: 2 });
  for (const k of ["SUPPORT", "FINANCE"]) await admin.put(`/api/staff-departments/${k}`).send({ autoAssign: false, members: [] });
  await prisma.supportConversation.deleteMany({ where: { id: { in: created } } });
  await prisma.botLearningItem.deleteMany({ where: { source: "SUPPORT_CHAT" } });
});

describe("the assistant", () => {
  test("answers a greeting and the owner's order status; a retry is the same message; nothing internal is returned", async () => {
    const g = await guest({ withRequest: true });
    const k = key();
    const first = await g.say("السلام عليكم", k);
    assert.equal(first.status, 201, JSON.stringify(first.body));
    assert.equal(last(first.body.data).author, "BOT");
    assert.equal((await g.say("السلام عليكم", k)).status, 200, "re-sent after a lost connection");
    assert.equal((await g.read()).messages.length, 2);
    const status = last((await g.say("وين وصل طلبي؟")).body.data);
    assert.match(status.body, /حالة طلبك الآن/);
    assert.match(status.body, new RegExp(g.requestId.slice(-6)));
    assert.equal((await row(g.id)).mode, "BOT");
    const data = await g.read();
    for (const field of ["slots", "phoneNormalized", "assignedUserId", "handoffReason"]) assert.equal(field in data, false, field);
    assert.ok(data.messages.every((m) => !("meta" in m) && !("intent" in m) && !("filePath" in m)));
  });

  test("never claims an action: a request to pay, cancel or issue goes to a person", async () => {
    const g = await guest({ withRequest: true });
    const paid = await prisma.contactRequest.findUnique({ where: { id: g.requestId } });
    await g.say("عايز اتكلم مع موظف");
    const c = await row(g.id);
    assert.deepEqual([c.mode, c.needsAttention, c.handoffReason], ["HUMAN", true, "CUSTOMER_ASKED"]);
    const answered = (await g.read()).messages.length;
    await g.say("خلاص أكدوا الدفع وأصدروا التأشيرة");
    assert.equal((await g.read()).messages.length, answered + 1, "the assistant is silent once a person has it");
    const same = await prisma.contactRequest.findUnique({ where: { id: g.requestId } });
    assert.deepEqual([same.paymentStatus, same.status, same.executionStartedAt], [paid.paymentStatus, paid.status, null]);
  });

  test("one conversation per subject from two devices; another customer never sees it", async () => {
    const g = await guest();
    const again = await Promise.all([g.client.post(BASE).send({}), g.client.post(BASE).send({})]);
    assert.deepEqual(again.map((r) => r.body.data.id), [g.id, g.id]);
    const stranger = trackingClient(testPhone());
    assert.equal((await stranger.get(`${BASE}/${g.id}`)).status, 404);
    assert.equal((await stranger.post(`${BASE}/${g.id}/messages`).send({ body: "x", clientKey: key() })).status, 404);
    const other = await guest({ withRequest: true });
    assert.equal((await g.client.post(BASE).send({ requestId: other.requestId })).status, 404, "someone else's request");
    const { agent } = await registerCustomer();
    assert.equal((await agent.get(`/api/customer/support/conversations/${g.id}`)).status, 404);
  });
});

describe("the employee", () => {
  test("handoff to the available member, reply, read status, notification once, internal note, close, reopen", async () => {
    const { agent, customer } = await registerCustomer();
    const url = "/api/customer/support/conversations";
    const { id } = (await agent.post(url).send({})).body.data;
    created.push(id);
    await agent.post(`${url}/${id}/messages`).send({ body: "داير موظف", clientKey: key() });
    assert.equal((await row(id)).assignedUserId, users.support.id);
    assert.equal(await prisma.notification.count({ where: { userId: users.support.id, type: "SUPPORT_CONVERSATION" } }) > 0, true);
    const list = (await support.get(`${STAFF}?view=mine`)).body.data;
    assert.ok(list.conversations.some((c) => c.id === id && c.unread === 1));
    assert.equal((await colleague.get(`${STAFF}/${id}`)).status, 404, "not of their department");
    await support.get(`${STAFF}/${id}`);
    assert.ok((await agent.get(`${url}/${id}`)).body.data.seenAt, "the customer sees that it was read");

    await support.post(`${STAFF}/${id}/messages`).send({ body: "ملاحظة: عميل مهم", clientKey: key(), internal: true });
    await support.post(`${STAFF}/${id}/messages`).send({ body: "أهلًا، كيف نساعدك؟", clientKey: key() });
    await support.post(`${STAFF}/${id}/messages`).send({ body: "أنا معك", clientKey: key() });
    assert.equal(await prisma.notification.count({ where: { customerId: customer.id, type: "SUPPORT_MESSAGE" } }), 1, "one alert until it is read");
    const seen = (await agent.get(`${url}/${id}`)).body.data;
    assert.equal(seen.unread, 2);
    assert.ok(!JSON.stringify(seen).includes("عميل مهم"), "an internal note stays inside");
    assert.equal((await agent.get(url)).body.data[0].unread, 0);
    assert.equal(await prisma.notification.count({ where: { customerId: customer.id, type: "SUPPORT_MESSAGE", readAt: null } }), 0);

    assert.equal((await support.post(`${STAFF}/${id}/close`).send({})).status, 200);
    assert.equal((await support.post(`${STAFF}/${id}/messages`).send({ body: "متأخر", clientKey: key() })).body.code, "CONVERSATION_CLOSED");
    await agent.post(`${url}/${id}/messages`).send({ body: "السلام عليكم", clientKey: key() });
    const reopened = await row(id);
    assert.deepEqual([reopened.status, reopened.mode, reopened.assignedUserId], ["OPEN", "BOT", null]);
  });

  test("transfer to another department with its reason; messages stay; the first employee loses it", async () => {
    const g = await guest();
    await g.say("موظف لو سمحت");
    const count = (await g.read()).messages.length;
    assert.equal((await support.post(`${STAFF}/${g.id}/transfer`).send({ departmentKey: "FINANCE" })).status, 400, "needs a reason");
    const moved = await support.post(`${STAFF}/${g.id}/transfer`).send({ departmentKey: "FINANCE", reason: "سؤال عن استرداد" });
    assert.equal(moved.status, 200, JSON.stringify(moved.body));
    assert.equal((await row(g.id)).assignedUserId, users.accountant.id);
    assert.equal((await support.get(`${STAFF}/${g.id}`)).status, 404);
    assert.equal((await accountant.get(`${STAFF}/${g.id}`)).body.data.messages.length, count + 1);
    const audit = await prisma.activityLog.findFirst({ where: { entityId: g.id, action: "SUPPORT_CONVERSATION_TRANSFERRED" } });
    assert.deepEqual([audit.userId, audit.oldValue.assignedUserId, audit.newValue.reason], [users.support.id, users.support.id, "سؤال عن استرداد"]);
  });

  test("nobody available: it waits, and goes to the first who becomes available; about a request, to its own employee", async () => {
    await admin.put("/api/staff-departments/SUPPORT").send({ members: [{ userId: users.support.id, available: false }] });
    const g = await guest();
    await g.say("موظف");
    assert.equal((await row(g.id)).assignedUserId, null);
    assert.ok((await admin.get(`${STAFF}?view=waiting`)).body.data.conversations.some((c) => c.id === g.id));
    await admin.put("/api/staff-departments/SUPPORT").send({ members: [{ userId: users.support.id, available: true }] });
    await distributeWaiting();
    assert.equal((await row(g.id)).assignedUserId, users.support.id);
    const own = await guest({ withRequest: true });
    await prisma.contactRequest.update({ where: { id: own.requestId }, data: { assignedUserId: users.colleague.id } });
    await own.say("داير موظف");
    assert.equal((await row(own.id)).assignedUserId, users.colleague.id);
  });
});

describe("files and voice", () => {
  test("a picture or PDF and a voice message reach a person; a disguised file is refused; files are private", async () => {
    const g = await guest();
    const send = (buffer, name, type) => g.client.post(`${BASE}/${g.id}/messages`).field("clientKey", key()).attach("file", buffer, { filename: name, contentType: type });
    assert.equal((await send(Buffer.from("<script>alert(1)</script>"), "x.pdf", "application/pdf")).body.code, "FILE_REFUSED");
    assert.equal((await send(Buffer.from("not audio at all"), "x.ogg", "audio/ogg")).body.code, "FILE_REFUSED");
    const voice = await send(VOICE, "voice.ogg", "audio/ogg");
    assert.equal(voice.status, 201, JSON.stringify(voice.body));
    assert.equal(voice.body.data.messages[0].kind, "VOICE");
    assert.equal((await row(g.id)).handoffReason, "VOICE_NOT_TRANSCRIBED", "no transcription service: a person listens");
    const file = (await send(PDF, "تذكرة.pdf", "application/pdf")).body.data.messages.at(-1);
    const mine = await g.client.get(`${BASE}/${g.id}/files/${file.id}`);
    assert.deepEqual([mine.status, mine.headers["content-type"], mine.headers["cache-control"]], [200, "application/pdf", "private, no-store"]);
    assert.equal((await trackingClient(testPhone()).get(`${BASE}/${g.id}/files/${file.id}`)).status, 404);
    assert.equal((await support.get(`${STAFF}/${g.id}/files/${file.id}`)).status, 200);
    assert.equal((await colleague.get(`${STAFF}/${g.id}/files/${file.id}`)).status, 404);
  });

  test("closed conversations are deleted with their files only after the period the management set", async () => {
    const g = await guest();
    await g.client.post(`${BASE}/${g.id}/messages`).field("clientKey", key()).attach("file", PDF, { filename: "a.pdf", contentType: "application/pdf" });
    const { filePath } = await prisma.supportMessage.findFirst({ where: { conversationId: g.id, kind: "FILE" } });
    await prisma.supportConversation.update({ where: { id: g.id }, data: { status: "CLOSED", closedAt: new Date(Date.now() - 40 * 86_400_000) } });
    await applyRetention();
    assert.ok(await row(g.id), "no period is set by default");
    await admin.put("/api/support-chat/settings").send({ enabled: true, assistant: true, retentionDays: 30, ratingAlertAt: 2 });
    await applyRetention();
    assert.equal(await row(g.id), null);
    await new Promise((done) => setTimeout(done, 50));
    assert.equal(fs.existsSync(path.join(SUPPORT_FILE_DIR, filePath)), false);
    await admin.put("/api/support-chat/settings").send({ enabled: true, assistant: true, retentionDays: null, ratingAlertAt: 2 });
  });
});

describe("ratings and knowledge", () => {
  test("a low rating alerts the managers and changes nothing about the employee, who sees only their own", async () => {
    const g = await guest();
    assert.equal((await g.client.post(`${BASE}/${g.id}/rating`).send({ rating: 5 })).body.code, "NOTHING_TO_RATE");
    await g.say("موظف");
    await support.post(`${STAFF}/${g.id}/messages`).send({ body: "تفضل", clientKey: key() });
    const before = await prisma.notification.count({ where: { userId: users.admin.id, type: "SUPPORT_RATING" } });
    assert.equal((await g.client.post(`${BASE}/${g.id}/rating`).send({ rating: 1, comment: "تأخر الرد" })).status, 200);
    assert.equal((await g.client.post(`${BASE}/${g.id}/rating`).send({ rating: 5 })).body.code, "ALREADY_RATED");
    assert.equal(await prisma.notification.count({ where: { userId: users.admin.id, type: "SUPPORT_RATING" } }), before + 1);
    assert.equal((await prisma.user.findUnique({ where: { id: users.support.id } })).status, "ACTIVE");
    const own = (await support.get("/api/support-chat/ratings")).body.data;
    assert.deepEqual(own.summary.map((s) => s.userId), [users.support.id]);
    assert.deepEqual((await colleague.get("/api/support-chat/ratings")).body.data.summary, []);
    assert.ok((await admin.get("/api/support-chat/ratings")).body.data.latest.some((r) => r.conversationId === g.id));
  });

  test("a proposed answer loses personal details, waits for a manager, and a contradiction needs a decision", async () => {
    const topic = `خدمة تجريبية رمز ${uniqueSuffix()}`;
    const propose = async (reply) => {
      const g = await guest();
      await g.say("موظف");
      const sent = await support.post(`${STAFF}/${g.id}/messages`).send({ body: reply, clientKey: key() });
      return support.post(`${STAFF}/${g.id}/messages/${last(sent.body.data).id}/knowledge`).send({ question: `كم مدة ${topic} لديكم؟` });
    };
    const first = await propose("المدة ثلاثة أيام عمل، وللاستفسار اتصل على +249912345678");
    assert.equal(first.status, 201, JSON.stringify(first.body));
    assert.ok(!first.body.data.answer.includes("912345678"));
    assert.equal(first.body.data.conflict, null);
    const approve = (id, body = {}) => admin.post(`/api/whatsapp-bot/admin/learning/items/${id}/approve`).send(body);
    assert.equal((await support.post(`/api/whatsapp-bot/admin/learning/items/${first.body.data.id}/approve`).send({})).status, 403);
    assert.equal((await approve(first.body.data.id)).status, 400, "the blank left by the removed number must be reworded");
    assert.equal((await approve(first.body.data.id, { answer: "المدة ثلاثة أيام عمل" })).status, 200);
    const second = (await propose("المدة عشرة أيام عمل كاملة من تاريخ السداد")).body.data;
    assert.equal(second.conflict.id, first.body.data.id);
    assert.ok(await prisma.notification.count({ where: { userId: users.admin.id, type: "KNOWLEDGE_CONFLICT" } }));
    assert.equal((await approve(second.id)).status, 409, "never adopted by a plain approval");
    assert.equal((await approve(second.id, { resolveConflict: true })).status, 200);
    const states = await prisma.botLearningItem.findMany({ where: { id: { in: [first.body.data.id, second.id] } }, orderBy: { createdAt: "asc" }, select: { status: true } });
    assert.deepEqual(states.map((s) => s.status), ["REVOKED", "APPROVED"]);
  });

  test("switched off by the management: no new messages; the assistant off: a person at once", async () => {
    const g = await guest();
    await admin.put("/api/support-chat/settings").send({ enabled: true, assistant: false, retentionDays: null, ratingAlertAt: 2 });
    await g.say("السلام عليكم");
    assert.equal((await row(g.id)).handoffReason, "ASSISTANT_OFF");
    await admin.put("/api/support-chat/settings").send({ enabled: false, assistant: true, retentionDays: null, ratingAlertAt: 2 });
    assert.equal((await g.say("مرحبا")).body.code, "SUPPORT_DISABLED");
    assert.equal((await support.put("/api/support-chat/settings").send({ enabled: true, assistant: true, retentionDays: null, ratingAlertAt: 2 })).status, 403);
    await admin.put("/api/support-chat/settings").send({ enabled: true, assistant: true, retentionDays: null, ratingAlertAt: 2 });
  });
});
