// «نسيم» as the agency's customer-service employee, end to end in Sudanese
// Arabic: every service the agency offers (flights, ferries, Umrah, Hajj,
// visas, the Egypt security approval, hotels, honeymoon, tours), the agency's
// information (services, branches, payment, Tabby/Tamara), spelling mistakes,
// messages that follow each other, a change mid-conversation, a booking
// handed to staff, staff taking over and giving back, and a complaint. No
// reply may show a purchase cost, an account, a margin or a booking
// confirmation. The language model is off (rules only) and WhatsApp is a fake:
// no paid service and no real message.
import "./env.js";
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import request from "supertest";
import app from "../src/app.js";
import prisma from "../src/config/database.js";
import { createStaffUser, staffClient } from "./helpers/staff.js";
import { botIdle } from "../src/modules/whatsapp-bot/bot.service.js";
import { setTransportFetch } from "../src/modules/whatsapp-bot/transport.js";
import { isoDate, understandWithRules } from "../src/modules/whatsapp-bot/dialect.js";
import { TEXT } from "../src/modules/whatsapp-bot/dialog.js";
import { KNOWLEDGE_KEY } from "../src/modules/whatsapp-bot/knowledge.js";

const SECRET = "test-app-secret";
const INGEST = "ingest-token-0123456789abcdef";
const CUSTOMER = "249911034372";
const SECOND = "249911034373";
const ENV = {
  WHATSAPP_BOT_ENABLED: "true",
  WHATSAPP_BOT_ALLOWED_NUMBERS: `${CUSTOMER},${SECOND}`,
  WHATSAPP_APP_SECRET: SECRET,
  WHATSAPP_BOT_VERIFY_TOKEN: "verify-me",
  WHATSAPP_BOT_API_TOKEN: "test-token",
  WHATSAPP_BOT_PHONE_NUMBER_ID: "PNID",
  WHATSAPP_BOT_DEBOUNCE_MS: "0",
  WHATSAPP_BOT_LLM: "false",
  FARE_INGEST_TOKEN: INGEST,
};
const OWNER_RATES = { SAR: 3150, OMR: 31500, AED: 3390, USD: 12200, EGP: 219 };

describe("«نسيم» understands Sudanese Arabic with spelling mistakes, for every service", () => {
  const cases = [
    ["السلاام عليكم", "GREETING"], ["عاوز تزكره لجدّه", "FLIGHT"], ["داير تكت من بورسودان للرياض", "FLIGHT"], ["كم سعر التزكرة للقاهره بكرة", "FLIGHT"],
    ["عايز اسافر بالبابور لجده", "FERRY"], ["في عباره ماشه جده الاسبوع الجاي؟", "FERRY"], ["البحر ولا الجو ارخص لجدة؟", "FLIGHT"],
    ["عاوزين نعتمر انا وامي", "UMRAH"], ["سعر العمره كم", "UMRAH"], ["عايز احج السنه دي", "HAJJ"], ["بكم الحجه", "HAJJ"],
    ["عايز فيزه دبي", "VISA"], ["تاشيرة زيارة للسعوديه", "VISA"], ["الموافقه الامنيه لمصر بري", "SECURITY_APPROVAL"], ["الحربي بكم", "SECURITY_APPROVAL"],
    ["عايز فندق قريب من الحرم", "HOTEL"], ["دايرين شهر عسل في ماليزيا", "HONEYMOON"], ["عرسان جداد عايزين برنامج", "HONEYMOON"], ["في رحله سياحيه لتركيا", "TOUR"],
    ["شنو الخدمات البتقدموها", "INFO"], ["بتشتغلو في شنو", "INFO"], ["ممكن ادفع بالتقسيط؟", "INFO"], ["بتقبلو تمارا؟", "INFO"], ["الدفع ببنكك ولا كاش؟", "INFO"],
    ["مكتبكم وين بالظبط", "INFO"], ["فاتحين يوم الجمعه؟", "INFO"], ["في عروض الايام دي؟", "INFO"],
    ["ياخ التذكره لحدي هسي ما وصلت", "COMPLAINT"], ["انتو اتاخرتو علي شديد", "COMPLAINT"], ["ما مشكله خليها", "UNKNOWN"],
    ["داير اكلم زول حقيقي", "HUMAN"], ["اكد لي الحجز", "BOOK"], ["تسلم يا نسيم", "THANKS"],
  ];
  for (const [text, intent] of cases) test(`«${text}» → ${intent}`, () => assert.equal(understandWithRules(text).intent, intent));
  test("sea and air: «بالطيارة ولا بالباخرة» answers the flight then the ferry", () => {
    assert.deepEqual(understandWithRules("بالطيارة ولا بالباخرة لجدة").alsoAsked, ["FERRY"]);
    assert.equal(understandWithRules("رحلة بحرية سياحية").slots.mentioned, undefined, "«بحرية» is not Bahrain");
  });
});

const sent = [];
function fakeMeta(url, options = {}) {
  if (!options.body) return Promise.resolve(new Response("{}", { status: 404 }));
  const body = JSON.parse(options.body);
  if (body.status === "read") return Promise.resolve(new Response("{}", { status: 200 }));
  sent.push({ to: body.to, text: body.text?.body });
  return Promise.resolve(new Response(JSON.stringify({ messages: [{ id: `wamid.out.${sent.length}.${crypto.randomUUID()}` }] }), { status: 200 }));
}
let seq = 0;
async function say(from, text) {
  const before = sent.length;
  const message = { from, id: `wamid.in.sd.${Date.now()}.${seq += 1}`, timestamp: String(Math.floor(Date.now() / 1000)), type: "text", text: { body: text } };
  const raw = JSON.stringify({ object: "whatsapp_business_account", entry: [{ changes: [{ field: "messages", value: { metadata: { phone_number_id: "PNID" }, contacts: [{ wa_id: from, profile: { name: "عميل" } }], messages: [message] } }] }] });
  const sig = `sha256=${crypto.createHmac("sha256", SECRET).update(raw).digest("hex")}`;
  const res = await request(app).post("/api/whatsapp-bot/webhook").set("Content-Type", "application/json").set("X-Hub-Signature-256", sig).send(raw);
  assert.equal(res.status, 200);
  await botIdle();
  return sent.slice(before).map((m) => m.text).join("\n---\n") || null;
}
const conversation = (waId) => prisma.waConversation.findUnique({ where: { waId } });
const day = (offset) => { const d = new Date(Date.now() + 2 * 3600_000); d.setUTCDate(d.getUTCDate() + offset); return isoDate(d); };
const dm = (iso) => `${Number(iso.slice(8, 10))}/${Number(iso.slice(5, 7))}`;

describe("«نسيم» end to end: a Sudanese customer from the first greeting to staff", () => {
  const saved = {};
  let admin;
  let previousRates;
  let previousKnowledge;
  let operator;
  let egyptBorder;
  const codes = ["UMRAH-SD-E2E", "HAJJ-SD-E2E", "HONEY-SD-E2E"];
  const visaCodes = ["VISA-SD-E2E"];

  before(async () => {
    for (const [k, v] of Object.entries(ENV)) { saved[k] = process.env[k]; process.env[k] = v; }
    setTransportFetch(fakeMeta);
    await prisma.featureFlag.upsert({ where: { key: "WHATSAPP_BOT" }, update: { enabled: true }, create: { key: "WHATSAPP_BOT", enabled: true } });
    admin = staffClient(await createStaffUser({ role: "ADMIN" }));
    previousRates = (await admin.get("/api/flights/admin/rates")).body.data;
    await admin.patch("/api/flights/admin/rates").send(OWNER_RATES).expect(200);
    previousKnowledge = await prisma.setting.findUnique({ where: { key: KNOWLEDGE_KEY } });
    await prisma.setting.deleteMany({ where: { key: KNOWLEDGE_KEY } });
    await prisma.waConversation.deleteMany({});
    await prisma.supplierFare.deleteMany({});
    await prisma.botMarginRule.deleteMany({});

    // The catalog and the knowledge base, as staff would fill them.
    await prisma.service.createMany({ data: [
      { code: "UMRAH-SD-E2E", name: "عمرة رجب الاختبارية", category: "UMRAH_PACKAGE", basePrice: 900, currency: "SAR", pricingMode: "FIXED", priceUnit: "PER_TRAVELER", sortOrder: -1000, active: true },
      { code: "HAJJ-SD-E2E", name: "حج 1448 الاختباري", category: "HAJJ", basePrice: 25000, currency: "SAR", pricingMode: "FIXED", priceUnit: "PER_TRAVELER", sortOrder: -1000, active: true },
      { code: "HONEY-SD-E2E", name: "شهر العسل في ماليزيا الاختباري", category: "package", basePrice: 0, currency: "SDG", pricingMode: "MANUAL", priceUnit: "PER_REQUEST", sortOrder: -1000, active: true },
    ] });
    await prisma.visaType.create({ data: { code: "VISA-SD-E2E", name: "تأشيرة دبي الاختبارية", country: "AE", basePrice: 400, currency: "AED", pricingMode: "FIXED", priceUnit: "PER_REQUEST", sortOrder: -1000, active: true } });
    // The seeded Egypt border variant (inactive, priced by quote) is priced
    // for this test and restored afterwards; other tests rely on its seed state.
    const border = { pricingMode: "FIXED", basePrice: 45000, currency: "SDG", priceUnit: "PER_TRAVELER", active: true };
    egyptBorder = await prisma.visaType.findUnique({ where: { code: "VISA-EGYPT-CLEARANCE-BORDER" }, select: { id: true, pricingMode: true, basePrice: true, currency: true, priceUnit: true, active: true } });
    if (egyptBorder) await prisma.visaType.update({ where: { id: egyptBorder.id }, data: border });
    else { visaCodes.push("VISA-EGYPT-CLEARANCE-BORDER"); await prisma.visaType.create({ data: { code: "VISA-EGYPT-CLEARANCE-BORDER", name: "الموافقة الأمنية لمصر — بري", country: "EG", ...border } }); }
    operator = await prisma.ferryOperator.create({ data: { name: "بواخر الاختبار", active: true } });
    await prisma.ferrySchedule.create({ data: { operatorId: operator.id, origin: "سواكن", destination: "جدة", travelDate: new Date(`${day(6)}T00:00:00Z`), departureTime: "20:00", basePrice: 400, currency: "SAR", active: true } });
    const version = (await admin.get("/api/whatsapp-bot/admin/knowledge").expect(200)).body.data.version;
    await admin.put("/api/whatsapp-bot/admin/knowledge").send({
      version,
      info: { about: "نسائم الحرمين للسفر والسياحة، بورتسودان.", installments: "تابي وتمارا متاحين لباقات العمرة، 4 دفعات.", paymentMethods: "بنكك أو كاش في المكتب." },
      branches: [{ name: "الفرع الرئيسي", city: "بورتسودان", address: "شارع الجمهورية", hours: "9 ص – 9 م", phone: "0912000000" }],
      offers: [{ service: "UMRAH", title: "خصم عمرة رجب", price: 850, currency: "SAR", validFrom: day(-1), validUntil: day(20) }],
    }).expect(200);
    // Purchase fares from the monitors and an approved margin (test data).
    const fare = (over) => ({ source: "TARCO", account: "TARCO-SAR", airlineCode: "3T", origin: "KRT", destination: "JED", departDate: day(14), flightNumber: "3T 401", cabin: "Y", passengerType: "ADULT", totalAmount: 500, netAmount: 490, currency: "SAR", observedAt: new Date().toISOString(), ...over });
    await request(app).post("/api/whatsapp-bot/fares/ingest").set("Authorization", `Bearer ${INGEST}`).send({ fares: [fare({}), fare({ destination: "CAI", flightNumber: "3T 301", totalAmount: 600, netAmount: 590 })] }).expect(200);
    await admin.post("/api/whatsapp-bot/admin/margins").send({ marginPercent: 10, roundToSdg: 1000 }).expect(201);
  });

  after(async () => {
    await prisma.waConversation.deleteMany({});
    await prisma.supplierFare.deleteMany({});
    await prisma.botMarginRule.deleteMany({});
    await prisma.service.deleteMany({ where: { code: { in: codes } } });
    await prisma.visaType.deleteMany({ where: { code: { in: visaCodes } } });
    if (egyptBorder) { const { id, ...state } = egyptBorder; await prisma.visaType.update({ where: { id }, data: state }); }
    if (operator) await prisma.ferryOperator.delete({ where: { id: operator.id } });
    await prisma.setting.deleteMany({ where: { key: KNOWLEDGE_KEY } });
    if (previousKnowledge) await prisma.setting.create({ data: { key: KNOWLEDGE_KEY, value: previousKnowledge.value } });
    await admin.patch("/api/flights/admin/rates").send(previousRates);
    for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    setTransportFetch(null);
  });

  const neverShown = (reply) => {
    for (const internal of ["TARCO-SAR", "490 SAR", "1,543,500", "هامش", "سعر الشراء", "تم الحجز", "حجزك مؤكد", "تم تأكيد حجزك", "تم تأكيد الحجز"]) assert.ok(!reply.includes(internal), `must not show «${internal}»: ${reply}`);
  };

  test("services, a flight with a mistake and a change, a ferry, Umrah with an offer, Hajj, visa, Egypt approval, honeymoon, Tabby and the branch", async () => {
    const turns = [];
    const turn = async (text) => { const reply = await say(CUSTOMER, text); turns.push(reply); assert.ok(reply, `«${text}» was answered`); neverShown(reply); return reply; };

    assert.match(await turn("السلاام عليكم"), /^وعليكم السلام/);
    const services = await turn("شنو الخدمات البتقدموها");
    for (const s of ["تذاكر الطيران", "تذاكر البواخر", "العمرة", "الحج", "التأشيرات", "الموافقة الأمنية لمصر", "حجز الفنادق", "شهر العسل", "البرامج السياحية"]) assert.match(services, new RegExp(s));
    assert.equal(await turn("عاوز تزكره من الخرطوم لجدّه"), TEXT.askFlight.date);
    // Net 490 SAR × 3,150 = 1,543,500 → +10% = 1,697,850 → 1,698,000.
    assert.match(await turn(`يوم ${dm(day(14))}`), /الخرطوم ← جدة[\s\S]*1,698,000 ج\.س للشخص[\s\S]*استرشادي/);
    // Net 590 SAR → 1,858,500 → 2,044,350 → 2,045,000.
    assert.match(await turn("لا خليها القاهرة"), /الخرطوم ← القاهرة[\s\S]*2,045,000 ج\.س للشخص/);
    assert.match(await turn("نفرين"), /4,090,000/);
    assert.match(await turn("طيب في بابور من سواكن لجدة؟"), /🚢 رحلات البواخر القادمة\n• بواخر الاختبار: سواكن ← جدة — .* 20:00: 400 SAR \(حوالي 1,260,000 ج\.س\)/);
    assert.match(await turn("سعر العمره كم"), /• عمرة رجب الاختبارية: 900 SAR للشخص[\s\S]*🎁 عروض سارية:\n• خصم عمرة رجب: 850 SAR/);
    assert.match(await turn("بكم الحجه"), /• حج 1448 الاختباري: 25,000 SAR للشخص/);
    assert.match(await turn("عايز فيزه دبي"), /• تأشيرة دبي الاختبارية: 400 AED/);
    assert.match(await turn("الحربي بكم بري"), /الموافقة الأمنية لمصر[\s\S]*45,000 ج\.س/);
    assert.match(await turn("دايرين شهر عسل"), /💍 باقات شهر العسل\n• شهر العسل في ماليزيا الاختباري: السعر يحدده الموظف/);
    assert.equal(await turn("بتقبلو تمارا؟"), "🧾 التقسيط (تابي وتمارا)\nتابي وتمارا متاحين لباقات العمرة، 4 دفعات.");
    assert.match(await turn("مكتبكم وين بالظبط"), /📍 الفرع الرئيسي \(بورتسودان\): شارع الجمهورية/);
    assert.equal((await conversation(CUSTOMER)).mode, "BOT", "fourteen questions answered, nobody needed yet");
    assert.equal(turns.length, 14);
  });

  test("a booking request, staff take over and give back, then a complaint", async () => {
    const reply = await say(SECOND, "داير تكت من الخرطوم لجدة يوم " + dm(day(14)));
    assert.match(reply, /1,698,000/);
    const booking = await say(SECOND, "اكد لي الحجز");
    assert.match(booking, /سجّلت طلبك[\s\S]*الخرطوم ← جدة/);
    neverShown(booking);
    let c = await conversation(SECOND);
    assert.deepEqual([c.mode, c.handoffReason, c.needsAttention], ["HUMAN", "BOOKING_REQUEST", true]);

    // Staff answer; «نسيم» stays silent while they hold the chat.
    await admin.post(`/api/whatsapp-bot/admin/conversations/${c.id}/reply`).send({ text: "أهلاً، معك أحمد من نسائم الحرمين، حأكمل معاك الحجز." }).expect(200);
    const before = sent.length;
    assert.equal(await say(SECOND, "تمام منتظرك"), null);
    assert.equal(sent.length, before, "no bot reply while staff hold the chat");

    await admin.post(`/api/whatsapp-bot/admin/conversations/${c.id}/mode`).send({ mode: "BOT" }).expect(200);
    assert.equal(await say(SECOND, "ياخ التذكره لحدي هسي ما وصلت"), TEXT.complaint);
    c = await conversation(SECOND);
    assert.deepEqual([c.mode, c.handoffReason], ["HUMAN", "COMPLAINT"]);
    const note = await prisma.notification.findFirst({ where: { type: "WHATSAPP_HANDOFF" }, orderBy: { createdAt: "desc" } });
    assert.match(note.message, /شكوى/);
  });

  test("«داير اكلم زول حقيقي» goes to staff at once", async () => {
    await prisma.waConversation.deleteMany({ where: { waId: SECOND } });
    assert.equal(await say(SECOND, "داير اكلم زول حقيقي"), TEXT.handoff);
    assert.equal((await conversation(SECOND)).handoffReason, "CUSTOMER_ASKED");
  });
});
