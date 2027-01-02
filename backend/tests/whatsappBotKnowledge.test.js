// «معرفة نسيم»: what «نسيم» may tell a customer, kept by staff in the admin
// panel and never in the code. Hajj, hotels and tour programmes come from the
// service catalog by category; the agency's information and policies from
// one setting that managers edit and «نسيم» quotes word for word. An empty
// topic or an empty catalog goes to staff, never to a guess. The wording
// model may not add a booking confirmation or a service line.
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
import { understandWithRules } from "../src/modules/whatsapp-bot/dialect.js";
import { TEXT } from "../src/modules/whatsapp-bot/dialog.js";
import { KNOWLEDGE_KEY } from "../src/modules/whatsapp-bot/knowledge.js";
import { phrasingIsSafe } from "../src/modules/whatsapp-bot/nlu.js";

const SECRET = "test-app-secret";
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
};

const sent = [];
function fakeMeta(url, options = {}) {
  if (!options.body) return Promise.resolve(new Response("{}", { status: 404 }));
  const body = JSON.parse(options.body);
  if (body.status === "read") return Promise.resolve(new Response("{}", { status: 200 }));
  sent.push({ to: body.to, text: body.text?.body });
  return Promise.resolve(new Response(JSON.stringify({ messages: [{ id: `wamid.out.${sent.length}.${crypto.randomUUID()}` }] }), { status: 200 }));
}
let seq = 0;
async function say(text) {
  const message = { from: CUSTOMER, id: `wamid.in.k.${Date.now()}.${seq += 1}`, timestamp: String(Math.floor(Date.now() / 1000)), type: "text", text: { body: text } };
  const raw = JSON.stringify({ object: "whatsapp_business_account", entry: [{ changes: [{ field: "messages", value: { metadata: { phone_number_id: "PNID" }, contacts: [{ wa_id: CUSTOMER, profile: { name: "عميل تجريبي" } }], messages: [message] } }] }] });
  const sig = `sha256=${crypto.createHmac("sha256", SECRET).update(raw).digest("hex")}`;
  const res = await request(app).post("/api/whatsapp-bot/webhook").set("Content-Type", "application/json").set("X-Hub-Signature-256", sig).send(raw);
  assert.equal(res.status, 200);
  await botIdle();
  return sent.at(-1)?.text || null;
}
const conversation = () => prisma.waConversation.findUnique({ where: { waId: CUSTOMER } });

describe("«نسيم» understands the agency's other services and information questions", () => {
  const cases = [
    ["مواعيد العمل شنو؟", "INFO", "workingHours"],
    ["وين مكتبكم", "INFO", "location"],
    ["رقمكم كم", "INFO", "contact"],
    ["الأوراق المطلوبة للعمرة شنو", "INFO", "documents"],
    ["كيف أدفع", "INFO", "paymentMethods"],
    ["كيف احجز", "INFO", "bookingPolicy"],
    ["سياسة الاسترداد شنو", "INFO", "cancellationPolicy"],
    ["لو غيرت الحجز في رسوم؟", "INFO", "cancellationPolicy"],
    ["عندكم شنو؟", "INFO", "about"],
    ["عايز اعرف عن الحج", "HAJJ"],
    ["عايز حجز فندق في مكة", "HOTEL"],
    ["في رحلات سياحية لتركيا؟", "TOUR"],
    ["فيزا سياحية لمصر", "VISA"],
    ["عمرة مع فندق قريب", "UMRAH"],
    ["عندكم شنو في العمرة", "UMRAH"],
    ["عايز احجز", "BOOK"],
    ["التذكرة ما وصلت", "COMPLAINT"],
  ];
  for (const [text, intent, topic] of cases) {
    test(`«${text}» → ${intent}${topic ? ` (${topic})` : ""}`, () => {
      const r = understandWithRules(text);
      assert.equal(r.intent, intent);
      if (topic) assert.equal(r.infoTopic, topic);
    });
  }

  test("a ticket word keeps the flight first and the hotel follows; «حجز» alone is not Hajj", () => {
    assert.deepEqual([understandWithRules("تذاكر وفنادق").intent, understandWithRules("تذاكر وفنادق").alsoAsked], ["FLIGHT", ["HOTEL"]]);
    assert.deepEqual(understandWithRules("من الخرطوم للقاهرة يوم 20 وعايز فندق").alsoAsked, ["HOTEL"]);
    assert.equal(understandWithRules("عايز حجز لجدة").intent, "FLIGHT");
    assert.deepEqual(understandWithRules("عمرة مع فندق قريب").alsoAsked, [], "a hotel in an Umrah question is part of the package");
  });
});

describe("«معرفة نسيم» in conversations and in the admin panel", () => {
  const saved = {};
  let admin;
  let employee;
  let previousKnowledge;
  const codes = ["HAJJ-NASEEM-E2E", "HOTEL-NASEEM-E2E", "TOUR-NASEEM-E2E"];

  before(async () => {
    for (const [k, v] of Object.entries(ENV)) { saved[k] = process.env[k]; process.env[k] = v; }
    setTransportFetch(fakeMeta);
    await prisma.featureFlag.upsert({ where: { key: "WHATSAPP_BOT" }, update: { enabled: true }, create: { key: "WHATSAPP_BOT", enabled: true } });
    admin = staffClient(await createStaffUser({ role: "ADMIN" }));
    employee = staffClient(await createStaffUser({ role: "EMPLOYEE" }));
    previousKnowledge = await prisma.setting.findUnique({ where: { key: KNOWLEDGE_KEY } });
  });

  beforeEach(async () => {
    sent.length = 0;
    await prisma.waConversation.deleteMany({});
    await prisma.setting.deleteMany({ where: { key: KNOWLEDGE_KEY } });
    await prisma.service.deleteMany({ where: { code: { in: codes } } });
  });

  after(async () => {
    await prisma.waConversation.deleteMany({});
    await prisma.service.deleteMany({ where: { code: { in: codes } } });
    await prisma.setting.deleteMany({ where: { key: KNOWLEDGE_KEY } });
    if (previousKnowledge) await prisma.setting.create({ data: { key: KNOWLEDGE_KEY, value: previousKnowledge.value } });
    for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    setTransportFetch(null);
  });

  test("an information topic staff have not written goes to staff, not to a guess", async () => {
    assert.equal(await say("مواعيد العمل شنو؟"), TEXT.infoMissing);
    const c = await conversation();
    assert.equal(c.mode, "HUMAN");
    assert.equal(c.handoffReason, "INFO_MISSING");
    assert.equal(c.needsAttention, true);
  });

  const put = async (client, body) => {
    const version = (await admin.get("/api/whatsapp-bot/admin/knowledge").expect(200)).body.data.version;
    return client.put("/api/whatsapp-bot/admin/knowledge").send({ version, ...body });
  };

  test("a manager writes the working hours; «نسيم» answers with exactly that text; an employee may read but not edit", async () => {
    const hours = "السبت إلى الخميس: 9 صباحاً حتى 9 مساءً\nالجمعة: بعد الصلاة حتى 9 مساءً";
    (await put(employee, { info: { workingHours: "x" } })).status === 403 || assert.fail("employee may not edit");
    assert.equal((await put(admin, { info: { unknownTopic: "x" } })).status, 400);
    assert.equal((await put(admin, { info: { workingHours: "x".repeat(1501) } })).status, 400);
    const saved = await put(admin, { info: { workingHours: `  ${hours}  ` } });
    assert.equal(saved.status, 200);
    assert.deepEqual(saved.body.data.changed, ["workingHours"]);
    const log = await prisma.activityLog.findFirst({ where: { action: "WHATSAPP_KNOWLEDGE_UPDATE" }, orderBy: { createdAt: "desc" } });
    assert.deepEqual(log.newValue.changed, ["workingHours"], "the change is in the activity log");

    const reply = await say("متين فاتحين؟");
    assert.equal(reply, `🕘 مواعيد العمل\n${hours}`);
    assert.equal((await conversation()).mode, "BOT");

    const view = await employee.get("/api/whatsapp-bot/admin/knowledge").expect(200);
    assert.equal(view.body.data.canEdit, false);
    assert.equal(view.body.data.info.values.workingHours, hours);
    assert.equal(view.body.data.info.values.location, "", "topics not sent stay as they were");
    assert.equal((await admin.get("/api/whatsapp-bot/admin/knowledge").expect(200)).body.data.canEdit, true);
    const history = await employee.get("/api/whatsapp-bot/admin/knowledge/history").expect(200);
    assert.deepEqual(history.body.data[0].changed, ["workingHours"]);
    assert.ok(history.body.data[0].by, "who changed it");
  });

  test("two staff editing at once: the second save, made on an older copy, is refused", async () => {
    const { version } = (await admin.get("/api/whatsapp-bot/admin/knowledge").expect(200)).body.data;
    await admin.put("/api/whatsapp-bot/admin/knowledge").send({ version, info: { about: "أ" } }).expect(200);
    const late = await admin.put("/api/whatsapp-bot/admin/knowledge").send({ version, info: { about: "ب" } });
    assert.equal(late.status, 409);
    assert.equal((await admin.get("/api/whatsapp-bot/admin/knowledge")).body.data.info.values.about, "أ");
  });

  test("«شنو الخدمات البتقدموها»: the services staff left on, with their own words", async () => {
    await put(admin, { info: { about: "وكالة سفر وسياحة في بورتسودان منذ 2010." }, services: { HAJJ: false } }).then((r) => assert.equal(r.status, 200));
    const reply = await say("شنو الخدمات البتقدموها");
    assert.match(reply, /وكالة سفر وسياحة في بورتسودان منذ 2010\./);
    for (const s of ["تذاكر الطيران", "تذاكر البواخر", "العمرة", "التأشيرات", "الموافقة الأمنية لمصر", "حجز الفنادق", "شهر العسل", "البرامج السياحية"]) assert.match(reply, new RegExp(s));
    assert.doesNotMatch(reply, /الحج\n|🕋 الحج/, "a service switched off is not offered");
    assert.equal(await say("عايز اعرف عن الحج"), TEXT.serviceDisabled("🕋 الحج"));
    assert.equal((await conversation()).mode, "BOT");
  });

  test("branches, payment methods and Tabby/Tamara from the knowledge base; nothing written → staff", async () => {
    assert.equal(await say("في تابي ولا تمارا؟"), TEXT.infoMissing);
    await prisma.waConversation.deleteMany({});
    await put(admin, {
      info: { paymentMethods: "تحويل بنكك أو كاش في المكتب.", installments: "التقسيط عبر تابي وتمارا لحجوزات العمرة فوق 1,000 ريال، 4 دفعات بدون فوائد." },
      branches: [
        { name: "فرع بورتسودان", city: "بورتسودان", address: "السوق الكبير، جوار البنك الأهلي", hours: "9 ص – 9 م", phone: "0912000000", mapUrl: "https://maps.example.com/ps" },
        { name: "فرع مغلق", address: "قديم", active: false },
      ],
    }).then((r) => assert.equal(r.status, 200));
    assert.equal(await say("في تابي ولا تمارا؟"), "🧾 التقسيط (تابي وتمارا)\nالتقسيط عبر تابي وتمارا لحجوزات العمرة فوق 1,000 ريال، 4 دفعات بدون فوائد.");
    assert.equal(await say("كيف ادفع؟ بتقبلو بنكك؟"), "💳 طرق الدفع\nتحويل بنكك أو كاش في المكتب.");
    const where = await say("وين فروعكم");
    assert.match(where, /📍 فرع بورتسودان \(بورتسودان\): السوق الكبير، جوار البنك الأهلي\nhttps:\/\/maps\.example\.com\/ps/);
    assert.doesNotMatch(where, /فرع مغلق/, "an inactive branch is not shown");
    assert.match(await say("رقمكم كم"), /☎️ فرع بورتسودان: 0912000000/);
    assert.match(await say("مواعيد الدوام"), /🕘 فرع بورتسودان: 9 ص – 9 م/);
  });

  test("offers: shown only inside their validity, with the service and on «في عروض؟»", async () => {
    const day = (offset) => new Date(Date.now() + 2 * 3600_000 + offset * 86400_000).toISOString().slice(0, 10);
    await prisma.service.create({ data: { code: "HOTEL-NASEEM-E2E", name: "فندق مكة الاختباري", category: "hotel", basePrice: 300, currency: "SAR", pricingMode: "FIXED", priceUnit: "PER_REQUEST", sortOrder: -1000, active: true } });
    await put(admin, { offers: [
      { service: "HOTEL", title: "عرض الفنادق الشتوي", price: 250, currency: "SAR", terms: "لليلتين أو أكثر", validFrom: day(-1), validUntil: day(10) },
      { service: "HOTEL", title: "عرض انتهى", price: 100, currency: "SAR", validUntil: day(-1) },
      { service: "UMRAH", title: "عرض لم يبدأ", validFrom: day(5) },
      { service: "TOUR", title: "عرض موقوف", active: false },
    ] }).then((r) => assert.equal(r.status, 200));
    const hotel = await say("عايز فندق في مكة");
    assert.match(hotel, /• فندق مكة الاختباري: 300 SAR[\s\S]*🎁 عروض سارية:\n• عرض الفنادق الشتوي: 250 SAR \(حتى \d{4}-\d{2}-\d{2}\)\n  الشروط: لليلتين أو أكثر/);
    assert.doesNotMatch(hotel, /عرض انتهى/);
    const all = await say("في عروض الايام دي؟");
    assert.match(all, /عرض الفنادق الشتوي/);
    for (const hidden of ["عرض انتهى", "عرض لم يبدأ", "عرض موقوف"]) assert.doesNotMatch(all, new RegExp(hidden));
    const bad = await put(admin, { offers: [{ service: "HOTEL", title: "خطأ", validFrom: day(5), validUntil: day(1) }] });
    assert.equal(bad.status, 400, "an offer ending before it starts is refused");
  });

  test("FAQ: staff's answer for their key phrase, word for word", async () => {
    await put(admin, { faqs: [{ question: "هل العمرة تشمل السكن؟", answer: "نعم، كل باقات العمرة تشمل السكن والمواصلات.", keywords: ["تشمل السكن", "فيها سكن"] }] }).then((r) => assert.equal(r.status, 200));
    assert.equal(await say("العمرة دي فيها سكن ولا لا؟"), "❓ هل العمرة تشمل السكن؟\nنعم، كل باقات العمرة تشمل السكن والمواصلات.");
    assert.equal((await put(admin, { faqs: [{ question: "س", answer: "ج", keywords: ["ك"] }] })).status, 400, "a key phrase needs 3 letters");
  });

  test("ferries: sea, not air; sailings from the timetable; a honeymoon package found by its name", async () => {
    const operator = await prisma.ferryOperator.create({ data: { name: "باخرة نسيم الاختبارية", active: true } });
    const when = new Date(Date.now() + 5 * 86400_000);
    await prisma.ferrySchedule.create({ data: { operatorId: operator.id, origin: "سواكن", destination: "جدة", travelDate: new Date(`${when.toISOString().slice(0, 10)}T00:00:00Z`), departureTime: "18:00", basePrice: 450, currency: "SAR", active: true } });
    const honey = await prisma.service.upsert({ where: { code: "HONEY-NASEEM-E2E" }, update: { active: true }, create: { code: "HONEY-NASEEM-E2E", name: "باقة شهر العسل في ماليزيا", category: "package", basePrice: 0, currency: "SDG", pricingMode: "MANUAL", priceUnit: "PER_REQUEST", sortOrder: -1000, active: true } });
    try {
      const sea = await say("عايز اسافر من سواكن لجدة بالباخرة");
      assert.match(sea, /🚢 رحلات البواخر القادمة\n• باخرة نسيم الاختبارية: سواكن ← جدة — .* 18:00: 450 SAR/);
      assert.match(sea, /التوفر والمقاعد يؤكدها الموظف/);
      assert.doesNotMatch(sea, /تاركو|بدر|✈️/, "not a flight answer");
      assert.match(await say("عايز باقة شهر العسل"), /💍 باقات شهر العسل\n• باقة شهر العسل في ماليزيا: السعر يحدده الموظف/);
    } finally {
      await prisma.ferryOperator.delete({ where: { id: operator.id } });
      await prisma.service.delete({ where: { id: honey.id } });
    }
  });

  test("Hajj, hotels and tours come from the service catalog by category; an empty one goes to staff", async () => {
    assert.equal(await say("عايز اعرف اسعار الحج"), TEXT.serviceUnavailable("🕋 الحج"));
    assert.equal((await conversation()).handoffReason, "NO_CATALOG_ITEM");
    await prisma.waConversation.deleteMany({});

    await prisma.service.create({ data: { code: "HAJJ-NASEEM-E2E", name: "حج نسيم الاختباري", category: "HAJJ", basePrice: 25000, currency: "SAR", pricingMode: "FIXED", priceUnit: "PER_TRAVELER", sortOrder: -1000, active: true } });
    await prisma.service.create({ data: { code: "HOTEL-NASEEM-E2E", name: "فندق مكة الاختباري", category: "hotel", basePrice: 300, currency: "SAR", pricingMode: "FIXED", priceUnit: "PER_REQUEST", sortOrder: -1000, active: true } });
    await prisma.service.create({ data: { code: "TOUR-NASEEM-E2E", name: "برنامج إسطنبول الاختباري", category: "tour", basePrice: 0, currency: "SDG", pricingMode: "MANUAL", priceUnit: "PER_TRAVELER", sortOrder: -1000, active: true } });

    assert.match(await say("عايز اعرف اسعار الحج"), /🕋 باقات الحج[\s\S]*• حج نسيم الاختباري: 25,000 SAR للشخص/);
    assert.match(await say("عايز فندق في مكة"), /🏨 الفنادق[\s\S]*• فندق مكة الاختباري: 300 SAR/);
    assert.match(await say("في رحلات سياحية؟"), /🗺️ البرامج السياحية[\s\S]*• برنامج إسطنبول الاختباري: السعر يحدده الموظف/);
    assert.equal((await conversation()).mode, "BOT");

    const view = await employee.get("/api/whatsapp-bot/admin/knowledge").expect(200);
    const hajj = view.body.data.services.find((s) => s.key === "HAJJ");
    assert.equal(hajj.editPath, "/admin/services");
    assert.ok(hajj.categories.includes("HAJJ"));
    assert.ok(hajj.items.some((i) => i.code === "HAJJ-NASEEM-E2E"));
    assert.ok(view.body.data.services.find((s) => s.key === "VISA"), "visas are listed with their own page");
    assert.equal(typeof view.body.data.flights.freshFares, "number");
  });

  test("the knowledge page needs a staff login", async () => {
    await request(app).get("/api/whatsapp-bot/admin/knowledge").expect(401);
  });
});

describe("the wording model may not confirm a booking or add a service", () => {
  const draft = "🏨 الفنادق\n• فندق مكة الاختباري: 300 SAR\n\nلو عايز تقدّم الطلب اكتب «احجز» وحيتواصل معاك موظف لإكمال المستندات والدفع.";
  test("a booking, issue or payment confirmation the draft did not say is refused", () => {
    for (const fake of ["تم الحجز ✅", "تم تأكيد حجزك", "حجزك مؤكد", "تذكرتك صدرت", "أكدنا ليك المقعد", "Your booking is confirmed", "تم استلام المبلغ"]) {
      assert.equal(phrasingIsSafe(draft, `${draft}\n${fake}`), false, fake);
    }
  });
  test("a service line the draft did not have is refused; the draft's lines reworded around are fine", () => {
    assert.equal(phrasingIsSafe(draft, `${draft}\n• فندق المدينة: السعر يحدده الموظف`), false);
    assert.equal(phrasingIsSafe(draft, draft.replace("• فندق مكة الاختباري: 300 SAR", "فندق مكة: 300 SAR")), false, "a catalog line is locked");
    assert.equal(phrasingIsSafe(draft, `أهلاً بيك 🌿\n${draft}`), true);
  });
});
