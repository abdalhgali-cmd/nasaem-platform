// «نسيم» conversation behaviour after the first real staging chat
// (2026-12-09): context kept across messages, the handoff visible to staff
// with the trip, the bot silent while staff hold the chat and back afterwards,
// no reply loops with auto-replies, Sudanese greetings, no Umrah catalog
// without an Umrah request, and prices for round trips, children, infants
// and nearby days at the owner's exchange rates with a margin rule.
import "./env.js";
import { after, before, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import request from "supertest";
import app from "../src/app.js";
import prisma from "../src/config/database.js";
import { createStaffUser, staffClient } from "./helpers/staff.js";
import { botIdle } from "../src/modules/whatsapp-bot/bot.service.js";
import { setTransportFetch } from "../src/modules/whatsapp-bot/transport.js";
import { isoDate } from "../src/modules/whatsapp-bot/dialect.js";
import { TEXT } from "../src/modules/whatsapp-bot/dialog.js";

const SECRET = "test-app-secret";
const INGEST = "ingest-token-0123456789abcdef";
const CUSTOMER = "249911034372";
const ENV = {
  WHATSAPP_BOT_ENABLED: "true",
  WHATSAPP_BOT_ALLOWED_NUMBERS: CUSTOMER,
  WHATSAPP_APP_SECRET: SECRET,
  WHATSAPP_BOT_VERIFY_TOKEN: "verify-me",
  WHATSAPP_BOT_API_TOKEN: "test-token",
  WHATSAPP_BOT_PHONE_NUMBER_ID: "PNID",
  WHATSAPP_BOT_DEBOUNCE_MS: "0",
  WHATSAPP_BOT_LLM: "false",
  FARE_INGEST_TOKEN: INGEST,
};
// Owner rates 2026-12-08 (SDG per unit).
const OWNER_RATES = { SAR: 3150, OMR: 31500, AED: 3390, USD: 12200, EGP: 219 };

const sent = [];
function fakeMeta(url, options = {}) {
  if (!options.body) return Promise.resolve(new Response("{}", { status: 404 }));
  const body = JSON.parse(options.body);
  if (body.status === "read") return Promise.resolve(new Response("{}", { status: 200 }));
  sent.push({ to: body.to, text: body.text?.body });
  return Promise.resolve(new Response(JSON.stringify({ messages: [{ id: `wamid.out.${sent.length}.${crypto.randomUUID()}` }] }), { status: 200 }));
}

let seq = 0;
function webhook(value) {
  const raw = JSON.stringify({ object: "whatsapp_business_account", entry: [{ changes: [{ field: "messages", value: { metadata: { phone_number_id: "PNID" }, ...value } }] }] });
  const sig = `sha256=${crypto.createHmac("sha256", SECRET).update(raw).digest("hex")}`;
  return request(app).post("/api/whatsapp-bot/webhook").set("Content-Type", "application/json").set("X-Hub-Signature-256", sig).send(raw);
}
async function say(text) {
  const message = { from: CUSTOMER, id: `wamid.in.${Date.now()}.${seq += 1}`, timestamp: String(Math.floor(Date.now() / 1000)), type: "text", text: { body: text } };
  const res = await webhook({ contacts: [{ wa_id: CUSTOMER, profile: { name: "عميل تجريبي" } }], messages: [message] });
  assert.equal(res.status, 200);
  await botIdle();
  return sent.at(-1)?.text || null;
}
const conversation = () => prisma.waConversation.findUnique({ where: { waId: CUSTOMER }, include: { messages: { orderBy: { createdAt: "asc" } } } });

const day = (offset) => {
  const d = new Date(Date.now() + 2 * 3600_000);
  d.setUTCDate(d.getUTCDate() + offset);
  return isoDate(d);
};
const dm = (iso) => `${Number(iso.slice(8, 10))}/${Number(iso.slice(5, 7))}`;

describe("«نسيم» conversations after the first real chat", () => {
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
    assert.equal((await admin.patch("/api/flights/admin/rates").send(OWNER_RATES)).status, 200);
  });

  beforeEach(async () => {
    sent.length = 0;
    await prisma.waConversation.deleteMany({});
    await prisma.supplierFare.deleteMany({});
    await prisma.botMarginRule.deleteMany({});
    await prisma.notification.deleteMany({ where: { type: "WHATSAPP_HANDOFF" } });
  });

  after(async () => {
    await prisma.waConversation.deleteMany({});
    await prisma.supplierFare.deleteMany({});
    await prisma.botMarginRule.deleteMany({});
    await prisma.notification.deleteMany({ where: { type: "WHATSAPP_HANDOFF" } });
    await admin.patch("/api/flights/admin/rates").send(previousRates);
    for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    setTransportFetch(null);
  });

  const ingest = (fares) => request(app).post("/api/whatsapp-bot/fares/ingest").set("Authorization", `Bearer ${INGEST}`).send({ fares });
  const fare = (over = {}) => ({ source: "TARCO", account: "TARCO-SAR", airlineCode: "3T", origin: "KRT", destination: "CAI", departDate: day(14), flightNumber: "3T 301", cabin: "Y", passengerType: "ADULT", totalAmount: 600, netAmount: 590, currency: "SAR", observedAt: new Date().toISOString(), ...over });

  test("the 2026-12-09 staging chat: route kept, date asked, no price → staff, visible in the panel with the trip", async () => {
    const first = await say("عايز تذكرة من الخرطوم للقاهرة لشخص بالغ");
    assert.equal(first, TEXT.askFlight.date);
    let c = await conversation();
    assert.deepEqual([c.slots.origin, c.slots.destination, c.slots.travelers, c.slots.service], ["KRT", "CAI", 1, "FLIGHT"]);

    const second = await say(dm(day(14)));
    assert.equal(second, TEXT.priceUnavailable);
    c = await conversation();
    assert.equal(c.slots.date, day(14), "the date joins the remembered route");
    assert.equal(c.mode, "HUMAN");
    assert.equal(c.handoffReason, "PRICE_NO_FARES");
    assert.equal(c.needsAttention, true);

    // Staff see it: attention list, with the trip, and a notification.
    await new Promise((r) => setTimeout(r, 100));
    const list = await employee.get("/api/whatsapp-bot/admin/conversations?filter=attention").expect(200);
    const row = list.body.data.find((x) => x.waId === CUSTOMER);
    assert.ok(row, "listed for staff");
    assert.match(row.trip, /الخرطوم ← القاهرة/);
    assert.match(row.trip, new RegExp(day(14)));
    assert.match(row.trip, /1 بالغ/);
    const note = await prisma.notification.findFirst({ where: { type: "WHATSAPP_HANDOFF" } });
    assert.match(note.message, /لا يوجد سعر صالح للعرض/);
    assert.match(note.message, /الخرطوم ← القاهرة/);
  });

  test("delivery receipts from Meta are stored and shown to staff", async () => {
    await say("السلام عليكم");
    const reply = (await conversation()).messages.find((m) => m.author === "BOT");
    assert.equal(reply.status, "SENT");
    for (const status of ["delivered", "read"]) {
      assert.equal((await webhook({ statuses: [{ id: reply.waMessageId, status, recipient_id: CUSTOMER, timestamp: String(Math.floor(Date.now() / 1000)) }] })).status, 200);
    }
    const detail = await employee.get(`/api/whatsapp-bot/admin/conversations/${reply.conversationId}`).expect(200);
    assert.equal(detail.body.data.messages.find((m) => m.id === reply.id).deliveryStatus, "read");
  });

  test("staff take over: «نسيم» stays silent; staff reply goes out; back to «نسيم» from the panel", async () => {
    await say("عايز تذكرة من الخرطوم للقاهرة");
    const id = (await conversation()).id;
    await employee.post(`/api/whatsapp-bot/admin/conversations/${id}/mode`).send({ mode: "HUMAN" }).expect(200);
    sent.length = 0;
    await say("يوم 23/12 بكم؟");
    assert.equal(sent.length, 0, "no bot reply while staff hold the chat");
    let c = await conversation();
    assert.equal(c.messages.at(-1).status, "SKIPPED");
    assert.equal(c.messages.at(-1).error, "HUMAN_MODE");
    assert.equal(c.needsAttention, true);

    await employee.post(`/api/whatsapp-bot/admin/conversations/${id}/reply`).send({ text: "أهلاً، بنراجع ليك السعر هسه" }).expect(200);
    assert.equal(sent.at(-1).text, "أهلاً، بنراجع ليك السعر هسه");

    await employee.post(`/api/whatsapp-bot/admin/conversations/${id}/mode`).send({ mode: "BOT" }).expect(200);
    sent.length = 0;
    await say("شكراً");
    assert.equal(sent.length, 1, "«نسيم» answers again after staff hand back");
    c = await conversation();
    assert.equal(c.mode, "BOT");
  });

  test("a chat left by staff returns to «نسيم» after the idle time", async () => {
    await say("موظف");
    const c = await conversation();
    assert.equal(c.mode, "HUMAN");
    await prisma.waConversation.update({ where: { id: c.id }, data: { handoffAt: new Date(Date.now() - 5 * 3600_000) } });
    sent.length = 0;
    await say("السلام عليكم");
    assert.equal(sent.length, 1);
    assert.equal((await conversation()).mode, "BOT");
  });

  test("no reply loops: auto-replies, our own words echoed, a repeated greeting, a burst of replies", async () => {
    await say("السلام عليكم");
    assert.equal(sent.length, 1);
    assert.match(sent[0].text, /^وعليكم السلام ورحمة الله وبركاته/);

    for (const auto of ["شكراً لتواصلك مع شركة النيل. سنرد عليك في أقرب وقت", "This is an automatic reply: we are out of office", TEXT.welcome("نسائم الحرمين للسفر والسياحة")]) {
      sent.length = 0;
      await say(auto);
      assert.equal(sent.length, 0, `no answer to: ${auto.slice(0, 30)}`);
    }
    let c = await conversation();
    assert.deepEqual(c.messages.filter((m) => m.direction === "INBOUND").slice(1).map((m) => m.error), ["AUTO_REPLY", "AUTO_REPLY", "ECHO_OF_BOT"]);

    sent.length = 0;
    await say("السلام عليكم");
    assert.equal(sent.length, 0, "a second bare greeting right after ours is not answered again");

    // Six identical bot replies in ten minutes (an auto-responder answering
    // each of ours): the next message stops «نسيم» and alerts staff.
    for (let i = 0; i < 6; i += 1) {
      await prisma.waMessage.create({ data: { conversationId: c.id, direction: "OUTBOUND", author: "BOT", kind: "TEXT", body: TEXT.notUnderstood, status: "SENT", intent: "UNKNOWN" } });
    }
    sent.length = 0;
    await say("مرحبا");
    assert.equal(sent.length, 0);
    c = await conversation();
    assert.equal(c.mode, "HUMAN");
    assert.equal(c.handoffReason, "LOOP_GUARD");
  });

  test("Sudanese greetings are answered in kind; a returning customer gets a short welcome, not the menu again", async () => {
    assert.match(await say("كيفنك يا نسيم"), /^الحمد لله تمام، إنت كيفنك/);
    assert.match(await say("عايز تذكرة من بورتسودان لجدة"), /متين داير تسافر/);
    const again = await say("السلام عليكم");
    assert.match(again, /^وعليكم السلام/);
    assert.ok(again.includes(TEXT.shortWelcome));
    assert.ok(!again.includes("1️⃣"), "no second menu");
    assert.match(await say("السلام عليكم، عايز تذكرة من الخرطوم للقاهرة"), /^وعليكم السلام ورحمة الله وبركاته 🌿\n/);
  });

  test("Umrah packages only when Umrah is asked: the agency's name «نسائم الحرمين» is not a request", async () => {
    for (const text of ["السلام عليكم نسائم الحرمين", "الحرمين"]) {
      const reply = await say(text);
      assert.ok(!reply.includes("🕋"), `no Umrah catalog for «${text}»: ${reply}`);
    }
    const flight = await say("نسائم الحرمين عايز تذكرة الخرطوم جدة");
    assert.ok(!flight.includes("🕋"));
    assert.equal((await conversation()).slots.service, "FLIGHT");
  });

  test("round trip with adults, a child and an infant: every leg and type priced at the owner's rates and margin", async () => {
    await admin.post("/api/whatsapp-bot/admin/margins").send({ marginPercent: 10, roundToSdg: 1000 }).expect(201);
    const back = day(28);
    const r = await ingest([
      fare(), fare({ passengerType: "CHILD", totalAmount: 480, netAmount: 470 }), fare({ passengerType: "INFANT", totalAmount: 90, netAmount: null }),
      fare({ account: "TARCO-EGP", origin: "CAI", destination: "KRT", departDate: back, flightNumber: "3T 302", totalAmount: 8000, netAmount: null, currency: "EGP" }),
      fare({ account: "TARCO-EGP", origin: "CAI", destination: "KRT", departDate: back, flightNumber: "3T 302", passengerType: "CHILD", totalAmount: 6000, netAmount: null, currency: "EGP" }),
      fare({ account: "TARCO-EGP", origin: "CAI", destination: "KRT", departDate: back, flightNumber: "3T 302", passengerType: "INFANT", totalAmount: 1000, netAmount: null, currency: "EGP" }),
    ]);
    assert.equal(r.body.data.stored, 6);
    const reply = await say(`تذكرة الخرطوم القاهرة ذهاب وعودة يوم ${dm(day(14))} والرجوع ${dm(back)} لاتنين كبار وطفل ورضيع`);
    // Out: SAR net 590×3150=1,858,500 +10% → 2,045,000; child 470 → 1,629,000; infant 90 → 312,000.
    // Back: EGP 8000×219=1,752,000 → 1,928,000; child 6000 → 1,446,000; infant 1000 → 241,000.
    for (const line of ["الذهاب ✈️ الخرطوم ← القاهرة", "💰 البالغ: 2,045,000 ج.س × 2 = 4,090,000 ج.س", "💰 الطفل: 1,629,000 ج.س", "💰 الرضيع: 312,000 ج.س",
      "العودة ✈️ القاهرة ← الخرطوم", "💰 البالغ: 1,928,000 ج.س × 2 = 3,856,000 ج.س", "💰 الطفل: 1,446,000 ج.س", "💰 الرضيع: 241,000 ج.س",
      "الإجمالي لـ4 مسافرين ذهاباً وعودة: 11,574,000 ج.س"]) {
      assert.ok(reply.includes(line), `missing «${line}» in:\n${reply}`);
    }
    for (const internal of ["590", "SAR", "EGP", "3150", "TARCO-", "هامش"]) assert.ok(!reply.includes(internal), `reply must not reveal ${internal}`);
    const c = await conversation();
    assert.deepEqual([c.slots.adults, c.slots.children, c.slots.infants, c.slots.returnDate], [2, 1, 1, back]);
    assert.equal(c.mode, "BOT");
  });

  test("a type or leg without its own fare is never guessed: «يؤكده الموظف», no total, staff flagged", async () => {
    await admin.post("/api/whatsapp-bot/admin/margins").send({ marginPercent: 10, roundToSdg: 1000 }).expect(201);
    await ingest([fare()]);
    const reply = await say(`الخرطوم القاهرة ${dm(day(14))} انا وشافع ورضيع ذهاب وعودة والرجوع ${dm(day(30))}`);
    assert.match(reply, /💰 البالغ: 2,045,000 ج\.س/);
    assert.match(reply, /سعر الطفل: يؤكده لك الموظف/);
    assert.match(reply, /سعر الرضيع: يؤكده لك الموظف/);
    assert.match(reply, /العودة يوم .*: ما عندي سعر محدّث لها، يؤكده لك الموظف/);
    assert.doesNotMatch(reply, /الإجمالي/);
    const c = await conversation();
    assert.equal(c.needsAttention, true);
    assert.equal(c.mode, "BOT");
  });

  test("a round trip without a return date asks for it before pricing", async () => {
    assert.equal(await say(`الخرطوم القاهرة ${dm(day(14))} ذهاب واياب`), TEXT.askReturn);
    assert.equal((await conversation()).slots.roundTrip, true);
  });

  test("no fare on the asked day: nearby days with their sale price", async () => {
    await admin.post("/api/whatsapp-bot/admin/margins").send({ marginPercent: 10, roundToSdg: 1000 }).expect(201);
    await ingest([fare({ departDate: day(15) })]);
    const reply = await say(`الخرطوم القاهرة يوم ${dm(day(14))} بكم`);
    assert.match(reply, /ما عندي سعر محدّث ليوم/);
    assert.match(reply, /2,045,000 ج\.س للشخص/);
    assert.equal((await conversation()).mode, "BOT");
  });

  test("changing the destination, then the date, mid-conversation: each change re-priced, nothing asked again", async () => {
    await admin.post("/api/whatsapp-bot/admin/margins").send({ marginPercent: 10, roundToSdg: 1000 }).expect(201);
    await ingest([
      fare(),
      fare({ destination: "JED", flightNumber: "3T 401", totalAmount: 500, netAmount: 490 }),
      fare({ destination: "JED", departDate: day(21), flightNumber: "3T 401", totalAmount: 700, netAmount: 690 }),
    ]);
    // Spelling mistakes on purpose: «تكت», «الخرطون», «القاهرا».
    const first = await say(`عايز تكت من الخرطون للقاهرا يوم ${dm(day(14))}`);
    assert.match(first, /الخرطوم ← القاهرة/);
    assert.match(first, /2,045,000 ج\.س للشخص/);
    // 490 SAR × 3150 = 1,543,500 + 10% → 1,698,000.
    const second = await say("لا خليها جدة");
    assert.match(second, /الخرطوم ← جدة/);
    assert.match(second, /1,698,000 ج\.س للشخص/);
    // 690 SAR × 3150 = 2,173,500 + 10% → 2,391,000.
    const third = await say(`غيّر التاريخ خليها يوم ${dm(day(21))}`);
    assert.match(third, /الخرطوم ← جدة/);
    assert.match(third, /2,391,000 ج\.س للشخص/);
    const c = await conversation();
    assert.deepEqual([c.slots.origin, c.slots.destination, c.slots.date], ["KRT", "JED", day(21)]);
    for (const q of Object.values(TEXT.askFlight)) assert.ok(!sent.some((m) => m.text === q), "no detail asked again");
  });

  test("several missing details are asked in one question, and the same question is never sent a third time", async () => {
    const first = await say("عايز تذكرة");
    assert.equal(first, TEXT.askFlightMany(["origin", "destination", "date"]));
    assert.equal(await say("لنفرين"), first, "asked a second time, same words");
    const third = await say("وطفل");
    assert.equal(third, TEXT.handoff);
    const c = await conversation();
    assert.equal(c.mode, "HUMAN");
    assert.equal(c.handoffReason, "NOT_UNDERSTOOD");
    assert.deepEqual([c.slots.adults, c.slots.children], [2, 1], "what was said is kept for staff");
  });

  test("an answered question resets the count: route then date, no handoff", async () => {
    assert.equal(await say("عايز تذكرة"), TEXT.askFlightMany(["origin", "destination", "date"]));
    assert.equal(await say("من الخرطوم للقاهرة"), TEXT.askFlight.date);
    const c = await conversation();
    assert.equal(c.mode, "BOT");
    assert.equal(c.slots.asked, "date");
    assert.equal(c.slots.askedTimes, 1);
  });

  test("a complaint goes to staff as a complaint, apart from «I want a person» and from «no problem»", async () => {
    const reply = await say("السلام عليكم، عندي شكوى التذكرة ما وصلتني لحدي هسه");
    assert.match(reply, /وعليكم السلام/);
    assert.ok(reply.includes(TEXT.complaint));
    const c = await conversation();
    assert.equal(c.mode, "HUMAN");
    assert.equal(c.handoffReason, "COMPLAINT");
    assert.equal(c.needsAttention, true);
    await new Promise((r) => setTimeout(r, 100));
    const note = await prisma.notification.findFirst({ where: { type: "WHATSAPP_HANDOFF" } });
    assert.match(note.message, /شكوى/);
    const list = await employee.get("/api/whatsapp-bot/admin/conversations?filter=attention").expect(200);
    assert.match(list.body.data.find((x) => x.waId === CUSTOMER).handoffReasonLabel, /شكوى/);

    await prisma.waConversation.deleteMany({});
    await say(`ما مشكلة، الخرطوم القاهرة ${dm(day(14))}`);
    assert.notEqual((await conversation()).handoffReason, "COMPLAINT");
  });

  test("two services in one message: the flight is answered, then the visa", async () => {
    await admin.post("/api/whatsapp-bot/admin/margins").send({ marginPercent: 10, roundToSdg: 1000 }).expect(201);
    await ingest([fare()]);
    const reply = await say(`سعر تذكرة الخرطوم القاهرة ${dm(day(14))} وكمان سعر الفيزا`);
    assert.match(reply, /2,045,000 ج\.س للشخص/);
    assert.match(reply, /🛂/);
    assert.ok(reply.indexOf("🛂") > reply.indexOf("2,045,000"), "flight first, then the visa");
    assert.ok(!reply.includes("🕋"), "no Umrah that was not asked for");
  });

  test("visa and Egypt security approval questions are answered from the catalog, not crashed to staff", async () => {
    for (const text of ["فيزا دبي كم", "الموافقة الامنية لمصر بري بكم"]) {
      await prisma.waConversation.deleteMany({});
      const reply = await say(text);
      const c = await conversation();
      assert.notEqual(c.handoffReason, "BOT_ERROR", `«${text}» must not fail: ${reply}`);
      assert.ok(c.messages.every((m) => m.status !== "FAILED"), `«${text}» stored without error`);
    }
  });

  test("one long real conversation: flight, change, auto-reply, booking, staff, Umrah, visa, Egypt approval, complaint — each answered once, nothing stopped for length", async () => {
    await admin.post("/api/whatsapp-bot/admin/margins").send({ marginPercent: 10, roundToSdg: 1000 }).expect(201);
    await ingest([fare(), fare({ destination: "JED", flightNumber: "3T 401", totalAmount: 500, netAmount: 490 })]);
    const umrah = await prisma.service.upsert({ where: { code: "UMRAH-NASEEM-E2E" }, update: { active: true, sortOrder: -1000 }, create: { code: "UMRAH-NASEEM-E2E", name: "عمرة نسيم الاختبارية", category: "UMRAH_PACKAGE", basePrice: 900, currency: "SAR", pricingMode: "FIXED", priceUnit: "PER_TRAVELER", sortOrder: -1000, active: true } });
    const visa = await prisma.visaType.upsert({ where: { code: "VISA-NASEEM-E2E" }, update: { active: true, sortOrder: -1000 }, create: { code: "VISA-NASEEM-E2E", name: "تأشيرة دبي الاختبارية", country: "AE", basePrice: 400, currency: "AED", pricingMode: "FIXED", priceUnit: "PER_REQUEST", sortOrder: -1000, active: true } });
    // Own the exact state used by this test, even when the seed deliberately
    // creates the variant inactive. Restore it afterwards; never depend on a
    // preceding test having activated a shared catalog row.
    const borderBefore = await prisma.visaType.findUnique({ where: { code: "VISA-EGYPT-CLEARANCE-BORDER" }, select: { name: true, active: true, basePrice: true, currency: true, pricingMode: true, priceUnit: true } });
    const borderData = { name: "الموافقة الأمنية لمصر — بري", basePrice: 45000, currency: "SDG", pricingMode: "FIXED", priceUnit: "PER_TRAVELER", active: true };
    const border = await prisma.visaType.upsert({ where: { code: "VISA-EGYPT-CLEARANCE-BORDER" }, update: borderData, create: { code: "VISA-EGYPT-CLEARANCE-BORDER", country: "EG", ...borderData } });
    try {
      const turns = [];
      const turn = async (text) => { const before = sent.length; await say(text); turns.push({ text, replies: sent.slice(before).map((m) => m.text) }); return sent.slice(before).map((m) => m.text); };

      assert.match((await turn("السلام عليكم"))[0], /^وعليكم السلام/);
      assert.equal((await turn("داير تكت من الخرطوم للقاهرة"))[0], TEXT.askFlight.date);
      assert.match((await turn(dm(day(14))))[0], /2,045,000 ج\.س للشخص/);
      assert.match((await turn("لا خليها جدة"))[0], /الخرطوم ← جدة[\s\S]*1,698,000 ج\.س/);
      assert.deepEqual(await turn("شكراً لتواصلك معنا، سنرد عليك في أقرب وقت"), [], "an auto-reply mid-chat is not answered");
      assert.match((await turn("تمام احجز لي"))[0], /سجّلت طلبك[\s\S]*جدة/);
      let c = await conversation();
      assert.equal(c.mode, "HUMAN");
      assert.equal(c.handoffReason, "BOOKING_REQUEST");
      assert.deepEqual(await turn("متين حتردوا علي؟"), [], "silent while staff hold the chat");
      await employee.post(`/api/whatsapp-bot/admin/conversations/${c.id}/reply`).send({ text: "أهلاً، الحجز قيد المراجعة" }).expect(200);
      await employee.post(`/api/whatsapp-bot/admin/conversations/${c.id}/mode`).send({ mode: "BOT" }).expect(200);

      const u = (await turn("طيب كم سعر العمرة لي نفرين"))[0];
      assert.match(u, /🕋/);
      assert.ok(u.includes(umrah.name), u);
      const v = (await turn("وفيزا دبي كم؟"))[0];
      assert.match(v, /🛂/);
      assert.ok(v.includes(visa.name), v);
      const e = (await turn("والموافقة الامنية لمصر بري بكم"))[0];
      assert.match(e, /🇪🇬/);
      assert.ok(e.includes(border.name), e);
      assert.ok((await turn("عندي شكوى، اتأخرتو علي في الرد"))[0].includes(TEXT.complaint));

      c = await conversation();
      assert.equal(c.handoffReason, "COMPLAINT");
      assert.ok(!c.messages.some((m) => m.status === "FAILED"), "no message failed");
      assert.ok(!turns.some((t) => t.replies.length > 1), "never two replies to one message");
      const answered = turns.filter((t) => t.replies.length === 1).length;
      assert.equal(answered, 9, "9 bot answers in a few minutes (11 messages, 2 rightly unanswered): not taken for a loop");
      assert.notEqual(c.handoffReason, "LOOP_GUARD");
    } finally {
      await prisma.service.delete({ where: { id: umrah.id } }).catch(() => {});
      await prisma.visaType.delete({ where: { id: visa.id } }).catch(() => {});
      if (borderBefore) await prisma.visaType.update({ where: { id: border.id }, data: borderBefore });
      else await prisma.visaType.delete({ where: { id: border.id } });
    }
  });

  test("the loop ceiling: 20 bot replies in ten minutes stop «نسيم» even when every message differs", async () => {
    await say("السلام عليكم");
    const c = await conversation();
    for (let i = 0; i < 20; i += 1) {
      await prisma.waMessage.create({ data: { conversationId: c.id, direction: "OUTBOUND", author: "BOT", kind: "TEXT", body: `رد مختلف رقم ${i}`, status: "SENT", intent: "UNKNOWN" } });
    }
    sent.length = 0;
    await say("سؤال جديد");
    assert.equal(sent.length, 0);
    assert.equal((await conversation()).handoffReason, "LOOP_GUARD");
  });
});
