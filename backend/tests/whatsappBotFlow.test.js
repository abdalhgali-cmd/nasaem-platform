import "./env.js";
import { after, before, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import request from "supertest";
import app from "../src/app.js";
import prisma from "../src/config/database.js";
import { createStaffUser, staffClient } from "./helpers/staff.js";
import { botIdle, deliver, processConversation, recoverOnce } from "../src/modules/whatsapp-bot/bot.service.js";
import { setTransportFetch } from "../src/modules/whatsapp-bot/transport.js";
import { setLanguageModelClient } from "../src/modules/whatsapp-bot/nlu.js";
import { isoDate } from "../src/modules/whatsapp-bot/dialect.js";

const SECRET = "test-app-secret";
const INGEST = "ingest-token-0123456789abcdef";
const ALLOWED = "249912345678";
const ENV = {
  WHATSAPP_BOT_ENABLED: "true",
  WHATSAPP_BOT_ALLOWED_NUMBERS: ALLOWED,
  WHATSAPP_APP_SECRET: SECRET,
  WHATSAPP_BOT_VERIFY_TOKEN: "verify-me",
  WHATSAPP_BOT_API_TOKEN: "test-token",
  WHATSAPP_BOT_PHONE_NUMBER_ID: "PNID",
  WHATSAPP_BOT_DEBOUNCE_MS: "0",
  WHATSAPP_BOT_LLM: "false",
  FARE_INGEST_TOKEN: INGEST,
};

// Fake Meta: records sends; `fail` makes the next N sends fail with 503.
const sent = [];
let failNext = 0;
function fakeMeta(url, options = {}) {
  if (!options.body) return Promise.resolve(new Response("{}", { status: 404 })); // media lookups
  const body = JSON.parse(options.body);
  if (body.status === "read") return Promise.resolve(new Response("{}", { status: 200 }));
  if (failNext > 0) {
    failNext -= 1;
    return Promise.resolve(new Response(JSON.stringify({ error: { code: 131000 } }), { status: 503 }));
  }
  sent.push({ to: body.to, text: body.text?.body });
  return Promise.resolve(new Response(JSON.stringify({ messages: [{ id: `wamid.out.${sent.length}.${crypto.randomUUID()}` }] }), { status: 200 }));
}

let seq = 0;
function payload(from, text, { id = `wamid.in.${Date.now()}.${seq += 1}`, type = "text", ts = Math.floor(Date.now() / 1000) } = {}) {
  const message = { from, id, timestamp: String(ts), type };
  if (type === "text") message.text = { body: text };
  if (type === "audio") message.audio = { id: "media-1", mime_type: "audio/ogg" };
  return { object: "whatsapp_business_account", entry: [{ changes: [{ field: "messages", value: { metadata: { phone_number_id: "PNID" }, contacts: [{ wa_id: from, profile: { name: "عميل" } }], messages: [message] } }] }] };
}
function post(body, secret = SECRET) {
  const raw = JSON.stringify(body);
  const sig = `sha256=${crypto.createHmac("sha256", secret).update(raw).digest("hex")}`;
  return request(app).post("/api/whatsapp-bot/webhook").set("Content-Type", "application/json").set("X-Hub-Signature-256", sig).send(raw);
}
async function say(from, text, opts) {
  const res = await post(payload(from, text, opts));
  assert.equal(res.status, 200);
  await botIdle();
}
const conversationOf = (waId) => prisma.waConversation.findUnique({ where: { waId }, include: { messages: { orderBy: { createdAt: "asc" } } } });
const botReplies = async (waId) => (await conversationOf(waId)).messages.filter((m) => m.author === "BOT");

const travelDay = () => {
  const d = new Date(Date.now() + 2 * 3600_000);
  d.setUTCDate(d.getUTCDate() + 5);
  return isoDate(d);
};
const dm = (iso) => `${Number(iso.slice(8, 10))}/${Number(iso.slice(5, 7))}`;

describe("«نسيم» WhatsApp flow", () => {
  const saved = {};
  let admin;
  let employee;
  let previousRates;

  before(async () => {
    for (const [k, v] of Object.entries(ENV)) { saved[k] = process.env[k]; process.env[k] = v; }
    setTransportFetch(fakeMeta);
    await prisma.featureFlag.upsert({ where: { key: "WHATSAPP_BOT" }, update: { enabled: true }, create: { key: "WHATSAPP_BOT", enabled: true } });
    admin = staffClient(await createStaffUser({ role: "ADMIN" }));
    employee = staffClient(await createStaffUser({ role: "EMPLOYEE" }));
    previousRates = (await admin.get("/api/flights/admin/rates")).body.data;
    assert.equal((await admin.patch("/api/flights/admin/rates").send({ USD: 2600, OMR: 6700, EGP: null })).status, 200);
  });

  beforeEach(async () => {
    sent.length = 0;
    failNext = 0;
    await prisma.waConversation.deleteMany({});
    await prisma.supplierFare.deleteMany({});
    await prisma.botMarginRule.deleteMany({});
  });

  after(async () => {
    await prisma.waConversation.deleteMany({});
    await prisma.supplierFare.deleteMany({});
    await prisma.botMarginRule.deleteMany({});
    await admin.patch("/api/flights/admin/rates").send(previousRates);
    for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    setTransportFetch(null);
  });

  function ingest(fares, token = INGEST) {
    return request(app).post("/api/whatsapp-bot/fares/ingest").set("Authorization", `Bearer ${token}`).send({ fares });
  }
  const tarco = (over = {}) => ({ source: "TARCO", account: "SUDAN", airlineCode: "3T", origin: "KSL", destination: "JED", departDate: travelDay(), flightNumber: "3T7202", totalAmount: 150, currency: "USD", observedAt: new Date().toISOString(), ...over });

  test("webhook: verify handshake, and unsigned / wrongly signed posts are refused", async () => {
    const ok = await request(app).get("/api/whatsapp-bot/webhook").query({ "hub.mode": "subscribe", "hub.verify_token": "verify-me", "hub.challenge": "42" });
    assert.equal(ok.status, 200);
    assert.equal(ok.text, "42");
    assert.equal((await request(app).get("/api/whatsapp-bot/webhook").query({ "hub.mode": "subscribe", "hub.verify_token": "nope", "hub.challenge": "42" })).status, 403);
    assert.equal((await post(payload(ALLOWED, "سلام"), "wrong-secret")).status, 401);
    assert.equal((await request(app).post("/api/whatsapp-bot/webhook").send(payload(ALLOWED, "سلام"))).status, 401);
    assert.equal(await prisma.waMessage.count(), 0, "nothing stored from a refused post");
  });

  test("a flight question is answered with the sale price only: cheapest account, margin added, cost never shown", async () => {
    const r = await ingest([tarco({ totalAmount: 150, currency: "USD" }), tarco({ account: "OMAN", totalAmount: 55, currency: "OMR" }), tarco({ account: "EGYPT", totalAmount: 7000, currency: "EGP" })]);
    assert.equal(r.status, 200);
    assert.equal(r.body.data.stored, 3);
    await admin.post("/api/whatsapp-bot/admin/margins").send({ marginPercent: 10, roundToSdg: 1000 }).expect(201);

    await say(ALLOWED, `عايز تذكرة من كسلا لجدة يوم ${dm(travelDay())} لنفرين بكم؟`);
    assert.equal(sent.length, 1);
    const text = sent[0].text;
    // OMR 55 × 6,700 = 368,500 → +10% = 405,350 → rounded up 406,000.
    assert.match(text, /406,000 ج\.س للشخص/);
    assert.match(text, /812,000/);
    assert.match(text, /استرشادي/);
    for (const internal of ["368,500", "OMR", "OMAN", "EGP", "هامش"]) assert.ok(!text.includes(internal), `reply must not reveal ${internal}`);
    // The 55 OMR cost, but not a clock time such as «10:55» in «آخر تحديث».
    assert.doesNotMatch(text, /(^|[^:\d])55(?!\d)/, "reply must not reveal the 55 OMR cost");
    const [reply] = await botReplies(ALLOWED);
    assert.equal(reply.status, "SENT");
    assert.equal(reply.meta.quote.internal.account, "OMAN");
    assert.ok(reply.meta.quote.internal.skipped.some((s) => s.reason === "NO_RATE"), "EGP without an active rate was skipped");
  });

  test("no fresh fare → no invented price: staff take over", async () => {
    await admin.post("/api/whatsapp-bot/admin/margins").send({ marginPercent: 10 }).expect(201);
    await ingest([tarco({ observedAt: new Date(Date.now() - 48 * 3600_000).toISOString() })]);
    await say(ALLOWED, `كسلا جدة ${dm(travelDay())} بكم`);
    assert.equal(sent.length, 1);
    assert.doesNotMatch(sent[0].text, /\d{3},\d{3}/);
    const conversation = await conversationOf(ALLOWED);
    assert.equal(conversation.mode, "HUMAN");
    assert.equal(conversation.handoffReason, "PRICE_STALE_FARES");
  });

  test("an unconfirmed price (held for review or rejected) is never sent: staff take over", async () => {
    await admin.post("/api/whatsapp-bot/admin/margins").send({ marginPercent: 10 }).expect(201);
    await ingest([tarco({ account: "HELD", totalAmount: 150 }), tarco({ account: "REJ", totalAmount: 140 })]);
    await prisma.supplierFare.updateMany({ where: { flightNumber: "3T7202", account: "HELD" }, data: { reviewStatus: "QUARANTINED" } });
    await prisma.supplierFare.updateMany({ where: { flightNumber: "3T7202", account: "REJ" }, data: { reviewStatus: "REJECTED" } });
    await say(ALLOWED, `كسلا جدة ${dm(travelDay())} بكم`);
    assert.equal(sent.length, 1);
    assert.doesNotMatch(sent[0].text, /\d{3},\d{3}/, "no price in the reply");
    const conversation = await conversationOf(ALLOWED);
    assert.equal(conversation.mode, "HUMAN");
    assert.match(conversation.handoffReason, /^PRICE_/);
  });

  test("missing details are asked one at a time and the trip is remembered across messages", async () => {
    await admin.post("/api/whatsapp-bot/admin/margins").send({ marginPercent: 5 }).expect(201);
    await ingest([tarco()]);
    await say(ALLOWED, "داير تذكرة لجدة");
    assert.match(sent.at(-1).text, /من وين/);
    await say(ALLOWED, "من كسلا");
    assert.match(sent.at(-1).text, /متين/);
    await say(ALLOWED, `يوم ${dm(travelDay())}`);
    assert.match(sent.at(-1).text, /410,000 ج\.س للشخص/); // 390,000 + 5% = 409,500 → 410,000
  });

  test("a webhook delivered twice is stored and answered once", async () => {
    const body = payload(ALLOWED, "السلام عليكم", { id: "wamid.dup.1" });
    await post(body).expect(200);
    await post(body).expect(200);
    await botIdle();
    const conversation = await conversationOf(ALLOWED);
    assert.equal(conversation.messages.filter((m) => m.direction === "INBOUND").length, 1);
    assert.equal(sent.length, 1);
  });

  test("several quick messages get one reply; two racing workers cannot answer twice", async () => {
    process.env.WHATSAPP_BOT_DEBOUNCE_MS = "400";
    try {
      await post(payload(ALLOWED, "السلام عليكم")).expect(200); // stored, debounced
      await post(payload(ALLOWED, "عايز اسأل عن العمرة")).expect(200);
      const conversation = await prisma.waConversation.findUnique({ where: { waId: ALLOWED } });
      await Promise.all([processConversation(conversation.id), processConversation(conversation.id), botIdle()]);
      await botIdle();
    } finally {
      process.env.WHATSAPP_BOT_DEBOUNCE_MS = "0";
    }
    const replies = await botReplies(ALLOWED);
    assert.equal(replies.length, 1);
    assert.equal(sent.length, 1);
    assert.match(sent[0].text, /العمرة/);
  });

  test("«موظف» hands over: staff alerted, «نسيم» silent until released; staff reply goes out", async () => {
    await say(ALLOWED, "عايز اتكلم مع موظف");
    assert.equal(sent.length, 1);
    let conversation = await conversationOf(ALLOWED);
    assert.equal(conversation.mode, "HUMAN");
    assert.ok(await prisma.notification.count({ where: { type: "WHATSAPP_HANDOFF" } }) > 0);

    await say(ALLOWED, "سعر العمرة كم؟");
    assert.equal(sent.length, 1, "no automatic reply while staff handle it");
    conversation = await conversationOf(ALLOWED);
    assert.equal(conversation.messages.at(-1).status, "SKIPPED");
    assert.equal(conversation.needsAttention, true);

    const reply = await employee.post(`/api/whatsapp-bot/admin/conversations/${conversation.id}/reply`).send({ text: "أهلاً، معاك أحمد من الوكالة" });
    assert.equal(reply.status, 200);
    assert.equal(sent.at(-1).text, "أهلاً، معاك أحمد من الوكالة");

    await employee.post(`/api/whatsapp-bot/admin/conversations/${conversation.id}/mode`).send({ mode: "BOT" }).expect(200);
    await say(ALLOWED, "شكرا");
    assert.match(sent.at(-1).text, /العفو/);
  });

  test("a booking request is never confirmed by «نسيم»: summary, then staff", async () => {
    await say(ALLOWED, "احجز لي");
    assert.match(sent[0].text, /لن يتم تأكيد أي حجز أو إصدار تذكرة إلا بعد مراجعة الموظف/);
    assert.equal((await conversationOf(ALLOWED)).handoffReason, "BOOKING_REQUEST");
  });

  test("connection loss: a failed send is retried with backoff and sent once", async () => {
    failNext = 1;
    await say(ALLOWED, "السلام عليكم");
    let [reply] = await botReplies(ALLOWED);
    assert.equal(reply.status, "PENDING");
    assert.equal(sent.length, 0);
    await prisma.waMessage.update({ where: { id: reply.id }, data: { nextAttemptAt: new Date(Date.now() - 1000) } });
    await recoverOnce();
    [reply] = await botReplies(ALLOWED);
    assert.equal(reply.status, "SENT");
    assert.equal(sent.length, 1);
    await recoverOnce();
    assert.equal(sent.length, 1, "not sent again");
  });

  test("a reply that could not go out in time is not sent late; staff are alerted", async () => {
    failNext = 1;
    await say(ALLOWED, "السلام عليكم");
    const [reply] = await botReplies(ALLOWED);
    await prisma.waMessage.update({ where: { id: reply.id }, data: { createdAt: new Date(Date.now() - 3 * 3600_000), nextAttemptAt: null } });
    await deliver(reply.id);
    assert.equal((await prisma.waMessage.findUnique({ where: { id: reply.id } })).status, "EXPIRED");
    assert.equal(sent.length, 0);
    assert.equal((await conversationOf(ALLOWED)).needsAttention, true);
  });

  test("test mode: numbers outside the allow-list are stored but not answered", async () => {
    await say("249900000001", "السلام عليكم");
    assert.equal(sent.length, 0);
    const conversation = await conversationOf("249900000001");
    assert.equal(conversation.messages[0].error, "NOT_IN_TEST_ALLOWLIST");
  });

  test("kill switch: the WHATSAPP_BOT flag off stops replies", async () => {
    await prisma.featureFlag.update({ where: { key: "WHATSAPP_BOT" }, data: { enabled: false } });
    try {
      await say(ALLOWED, "السلام عليكم");
      assert.equal(sent.length, 0);
    } finally {
      await prisma.featureFlag.update({ where: { key: "WHATSAPP_BOT" }, data: { enabled: true } });
    }
  });

  test("voice note without a transcription service: the customer is asked to type, staff flagged", async () => {
    await say(ALLOWED, null, { type: "audio" });
    assert.match(sent[0].text, /رسالتك الصوتية/);
    assert.equal((await conversationOf(ALLOWED)).needsAttention, true);
  });

  test("language model: its fields are validated; on failure the rules answer", async () => {
    process.env.WHATSAPP_BOT_LLM = "true";
    process.env.ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY || "test-key";
    const savedKey = process.env.ANTHROPIC_API_KEY;
    try {
      setLanguageModelClient({ messages: { create: async () => ({ stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify({ intent: "UMRAH", origin: null, destination: null, date: null, travelers: 2, airline: null, entryMode: null, roundTrip: false, asksPrice: true, unclearPlace: null }) }] }) } });
      await say(ALLOWED, "ناوين نعتمر انا وامي، القروش كم؟");
      assert.match(sent.at(-1).text, /العمرة/);
      assert.equal((await botReplies(ALLOWED)).at(-1).meta.parser, "model");

      setLanguageModelClient({ messages: { create: async () => { throw new Error("network down"); } } });
      await say(ALLOWED, "عايز اتكلم مع موظف");
      assert.equal((await botReplies(ALLOWED)).at(-1).meta.parser, "rules-fallback");
      assert.equal((await conversationOf(ALLOWED)).mode, "HUMAN");
    } finally {
      process.env.WHATSAPP_BOT_LLM = "false";
      if (savedKey === "test-key") delete process.env.ANTHROPIC_API_KEY;
      setLanguageModelClient(null);
    }
  });

  test("fare ingest: token required, bad rows refused, an older reading never overwrites a newer one", async () => {
    assert.equal((await ingest([tarco()], "wrong-token-0123456789abcdef")).status, 401);
    assert.equal((await ingest([tarco({ origin: "KSL", destination: "KSL" })])).status, 400);
    const newer = new Date().toISOString();
    const older = new Date(Date.now() - 3600_000).toISOString();
    await ingest([tarco({ totalAmount: 150, observedAt: newer })]).expect(200);
    const res = await ingest([tarco({ totalAmount: 999, observedAt: older })]);
    assert.equal(res.body.data.ignoredOlder, 1);
    const fares = await prisma.supplierFare.findMany();
    assert.equal(fares.length, 1);
    assert.equal(Number(fares[0].totalAmount), 150);
  });

  test("fare ingest: re-importing the same reading never duplicates; old exports and unknown currencies are refused", async () => {
    const reading = tarco();
    await ingest([reading]).expect(200);
    const again = await ingest([reading]);
    assert.equal(again.body.data.unchanged, 1);
    assert.equal(again.body.data.stored, 0);
    assert.equal(await prisma.supplierFare.count(), 1);
    const old = await ingest([tarco({ account: "APK", observedAt: new Date(Date.now() - 8 * 86400_000).toISOString() })]);
    assert.equal(old.body.data.rejectedStale, 1, "an APK / backup snapshot older than 7 days is not stored as a live price");
    assert.equal((await ingest([tarco({ currency: "QAR" })])).status, 400);
    const kept = await prisma.supplierFare.findFirst();
    assert.equal(kept.flightNumber, "3T7202");
    assert.equal(kept.currency, "USD");
    assert.equal(kept.passengerType, "ADULT");
    assert.equal((await request(app).get("/api/whatsapp-bot/fares/ingest/ping").set("Authorization", `Bearer ${INGEST}`)).status, 200);
    assert.equal((await request(app).get("/api/whatsapp-bot/fares/ingest/ping").set("Authorization", "Bearer wrong-token-0123456789abcdef")).status, 401);
  });

  test("duplicates in one batch collapse to one row (newest wins); different flight numbers are not compared together", async () => {
    const t1 = new Date(Date.now() - 60_000).toISOString();
    const t2 = new Date().toISOString();
    const r = await ingest([tarco({ totalAmount: 150, observedAt: t1 }), tarco({ totalAmount: 160, observedAt: t2 }), tarco({ totalAmount: 150, observedAt: t1 })]);
    assert.equal(r.body.data.stored, 2);
    assert.equal(r.body.data.ignoredOlder, 1);
    assert.equal(await prisma.supplierFare.count(), 1);
    assert.equal(Number((await prisma.supplierFare.findFirst()).totalAmount), 160);
    // Three accounts, but on three different flights: no outlier can be called.
    const q = await ingest([tarco({ account: "X", flightNumber: "3T1", totalAmount: 100 }), tarco({ account: "Y", flightNumber: "3T2", totalAmount: 400 }), tarco({ account: "Z", flightNumber: "3T3", totalAmount: 150 })]);
    assert.equal(q.body.data.quarantined, 0);
    const cmp = await admin.get("/api/whatsapp-bot/admin/fares/compare").query({ origin: "KSL", destination: "JED", date: travelDay() });
    assert.equal(cmp.body.data.flights.length, 4, "3T7202, 3T1, 3T2, 3T3 are separate flights");
  });

  test("an implausible price is held for review (not deleted, not quoted) until a manager approves it", async () => {
    await admin.post("/api/whatsapp-bot/admin/margins").send({ marginPercent: 10, roundToSdg: 1000 }).expect(201);
    const r = await ingest([tarco({ account: "A", totalAmount: 150 }), tarco({ account: "B", totalAmount: 155 }), tarco({ account: "C", totalAmount: 50 })]);
    assert.equal(r.body.data.quarantined, 1);
    const held = await prisma.supplierFare.findFirst({ where: { account: "C" } });
    assert.equal(held.reviewStatus, "QUARANTINED");
    assert.match(held.reviewReason, /OUTLIER/);

    const preview = await admin.get("/api/whatsapp-bot/admin/quote-preview").query({ origin: "KSL", destination: "JED", date: travelDay() });
    assert.equal(preview.body.data.internal.account, "A", "the held 50 USD fare is not quoted");

    const cmp = await admin.get("/api/whatsapp-bot/admin/fares/compare").query({ origin: "KSL", destination: "JED", date: travelDay() });
    assert.equal(cmp.status, 200);
    const [flight] = cmp.body.data.flights;
    assert.equal(flight.accounts.length, 3);
    assert.equal(flight.cheapestFareId, (await prisma.supplierFare.findFirst({ where: { account: "A" } })).id);
    assert.equal(flight.accounts.find((a) => a.account === "C").reason, "QUARANTINED");

    assert.equal((await employee.post(`/api/whatsapp-bot/admin/fares/${held.id}/review`).send({ status: "APPROVED" })).status, 403);
    await admin.post(`/api/whatsapp-bot/admin/fares/${held.id}/review`).send({ status: "APPROVED", note: "عرض حقيقي" }).expect(200);
    const after = await admin.get("/api/whatsapp-bot/admin/quote-preview").query({ origin: "KSL", destination: "JED", date: travelDay() });
    assert.equal(after.body.data.internal.account, "C");
    assert.equal(await prisma.supplierFare.count(), 3, "nothing deleted");
  });

  test("margin rules by passenger type; the app feed is managers only and carries rates and rules", async () => {
    await admin.post("/api/whatsapp-bot/admin/margins").send({ marginPercent: 10, roundToSdg: 1000 }).expect(201);
    await admin.post("/api/whatsapp-bot/admin/margins").send({ marginPercent: 5, roundToSdg: 1000, passengerType: "CHILD", airlineCode: "3T" }).expect(201);
    await ingest([tarco(), tarco({ passengerType: "CHILD", totalAmount: 100 })]).expect(200);
    assert.equal(await prisma.supplierFare.count(), 2, "a child fare is its own row");
    const feed = await admin.get("/api/whatsapp-bot/admin/fares/feed");
    assert.equal(feed.status, 200);
    assert.equal(feed.body.data.fares.length, 2);
    assert.equal(feed.body.data.marginRules.length, 2);
    assert.ok(feed.body.data.rates.USD);
    assert.deepEqual(feed.body.data.currencies, ["SDG", "SAR", "OMR", "AED", "USD", "EGP"]);
    assert.equal((await employee.get("/api/whatsapp-bot/admin/fares/feed")).status, 403);
    assert.equal((await request(app).get("/api/whatsapp-bot/admin/fares/feed")).status, 401);
  });

  test("RBAC: employees handle conversations; costs, margins and the simulator are managers only", async () => {
    await ingest([tarco()]);
    assert.equal((await employee.get("/api/whatsapp-bot/admin/conversations")).status, 200);
    assert.equal((await employee.get("/api/whatsapp-bot/admin/fares")).status, 403);
    assert.equal((await employee.post("/api/whatsapp-bot/admin/margins").send({ marginPercent: 1 })).status, 403);
    assert.equal((await employee.post("/api/whatsapp-bot/admin/simulate").send({ phone: ALLOWED, text: "سلام" })).status, 403);
    assert.equal((await request(app).get("/api/whatsapp-bot/admin/conversations")).status, 401);
    assert.equal((await admin.get("/api/whatsapp-bot/admin/fares")).status, 200);
  });

  test("simulator: answers without contacting WhatsApp", async () => {
    await admin.post("/api/whatsapp-bot/admin/margins").send({ marginPercent: 10 }).expect(201);
    await ingest([tarco()]);
    const res = await admin.post("/api/whatsapp-bot/admin/simulate").send({ phone: "0911111111", text: `كسلا جدة ${dm(travelDay())} كم` });
    assert.equal(res.status, 200);
    assert.match(res.body.data.reply.body, /429,000 ج\.س/);
    assert.equal(res.body.data.reply.status, "SIMULATED");
    assert.equal(sent.length, 0);
  });
});
