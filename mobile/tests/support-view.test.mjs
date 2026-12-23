import test from "node:test";
import assert from "node:assert/strict";
import { expediteHtml, messagesHtml, ratingHtml, supportBase, withText } from "../www/js/support-view.js";
import { notificationTarget } from "../www/js/notification-core.js";

const esc = (v) => String(v ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const at = "2026-12-23T10:00:00.000Z";
const chat = (over = {}) => ({ status: "OPEN", withPerson: false, department: "خدمة العملاء", seenAt: null, rating: null, canRate: true, messages: [], ...over });

test("each channel has its own API path", () => {
  assert.equal(supportBase("tracking"), "/tracking/support/conversations");
  assert.equal(supportBase("account"), "/customer/support/conversations");
});

test("messages are escaped, name their author, and only the last own one shows it was read", () => {
  const messages = [
    { id: "1", author: "CUSTOMER", kind: "TEXT", body: "<b>x</b>", createdAt: at },
    { id: "2", author: "BOT", kind: "TEXT", body: "أهلًا", createdAt: at },
    { id: "3", author: "CUSTOMER", kind: "VOICE", body: null, createdAt: at, file: { name: null, mimeType: "audio/webm" } },
    { id: "4", author: "STAFF", kind: "TEXT", body: "معك", staffName: "سارة", createdAt: at },
  ];
  const html = messagesHtml(chat({ messages, seenAt: "2026-12-23T10:05:00.000Z" }), esc);
  assert.ok(!html.includes("<b>x</b>"));
  assert.ok(html.includes("المساعد الآلي") && html.includes("سارة") && html.includes("رسالة صوتية: استماع"));
  assert.equal(html.split("قرأها الموظف").length - 1, 1);
});

test("who answers, and the rating only after a person or once closed", () => {
  assert.match(withText(chat()), /نسيم/);
  assert.equal(withText(chat({ withPerson: true })), "مع فريق خدمة العملاء");
  assert.equal(ratingHtml(chat(), esc), "");
  assert.match(ratingHtml(chat({ withPerson: true }), esc), /data-rate="5"/);
  assert.match(ratingHtml(chat({ rating: 4, canRate: false }), esc), /4 من 5/);
});

test("«تسريع الطلب»: a free button, then its state; nothing when it does not apply", () => {
  const note = "لا يعني ذلك صدوره في وقت محدد";
  assert.match(expediteHtml({ available: true, requestedAt: null, text: null, note }, esc), /expediteBtn[\s\S]*مجانًا[\s\S]*وقت محدد/);
  const asked = expediteHtml({ available: false, requestedAt: at, text: "وصل طلب التسريع", note }, esc);
  assert.ok(asked.includes("وصل طلب التسريع") && !asked.includes("expediteBtn"));
  assert.equal(expediteHtml({ available: false, requestedAt: null, note }, esc), "");
  assert.equal(expediteHtml(undefined, esc), "");
});

test("a new-reply notification opens its conversation, not the request", () => {
  assert.deepEqual(notificationTarget({ type: "SUPPORT_MESSAGE", contactRequestId: "r1" }), { screen: "support", params: { requestId: "r1" } });
  assert.deepEqual(notificationTarget({ type: "SUPPORT_MESSAGE" }), { screen: "support", params: { requestId: null } });
});
