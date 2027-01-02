// «مركز تعليم نسيم»: importing past chats (TXT, ZIP, JSON — many at once),
// redaction, staff vs customer, extraction (FAQ, examples, procedures, style,
// warnings), manager review, retrieval answers, staff corrections and ratings,
// undo (revoke, knowledge restore), insights, and the held-out evaluation
// before and after learning. Nothing here calls a language model or sends a
// message; customer data must never reach a stored chat, a suggestion or a
// reply.
import "./env.js";
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import zlib from "node:zlib";
import prisma from "../src/config/database.js";
import { createStaffUser, staffClient } from "./helpers/staff.js";
import { understandWithRules } from "../src/modules/whatsapp-bot/dialect.js";
import { decide, TEXT } from "../src/modules/whatsapp-bot/dialog.js";
import { KNOWLEDGE_KEY } from "../src/modules/whatsapp-bot/knowledge.js";
import { parseJsonChats, parseUpload, parseWhatsAppText, unzipTextEntries } from "../src/modules/whatsapp-bot/learning/parse.js";
import { assignRoles, looksPersonal, redactConversation, redactText } from "../src/modules/whatsapp-bot/learning/redact.js";
import { extractCandidates, stripPrices } from "../src/modules/whatsapp-bot/learning/extract.js";
import { buildIndex, search, similarity } from "../src/modules/whatsapp-bot/learning/retrieval.js";

// A ZIP as WhatsApp writes it (one deflated _chat.txt, one stored image).
function zip(entries) {
  const locals = []; const centrals = []; let offset = 0;
  for (const { name, data, store } of entries) {
    const raw = Buffer.from(data);
    const body = store ? raw : zlib.deflateRawSync(raw);
    const nameBuf = Buffer.from(name);
    const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(store ? 0 : 8, 8);
    local.writeUInt32LE(zlib.crc32(raw), 14); local.writeUInt32LE(body.length, 18); local.writeUInt32LE(raw.length, 22); local.writeUInt16LE(nameBuf.length, 26);
    const central = Buffer.alloc(46); central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(store ? 0 : 8, 10);
    central.writeUInt32LE(zlib.crc32(raw), 16); central.writeUInt32LE(body.length, 20); central.writeUInt32LE(raw.length, 24); central.writeUInt16LE(nameBuf.length, 28); central.writeUInt32LE(offset, 42);
    locals.push(local, nameBuf, body); centrals.push(central, nameBuf);
    offset += 30 + nameBuf.length + body.length;
  }
  const dir = Buffer.concat(centrals);
  const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, dir, end]);
}

// Chats as the agency's phone exports them (Sudanese Arabic, mistakes,
// personal data, prices of the time).
const ANDROID_VISA = `12/03/2026, 9:15 PM - +249 91 234 5601: السلام عليكم
12/03/2026, 9:16 PM - نسائم الحرمين: وعليكم السلام حبابك
12/03/2026, 9:17 PM - +249 91 234 5601: الفيزه السعوديه بتاخد كم يوم؟
12/03/2026, 9:20 PM - نسائم الحرمين: التأشيرة بتاخد من 5 الى 7 ايام عمل بعد ما ترسل صورة الجواز
12/03/2026, 9:21 PM - +249 91 234 5601: تمام مشكور
12/03/2026, 9:22 PM - نسائم الحرمين: <Media omitted>`;
const IOS_VISA = `[14/03/2026, 21:15:03] Ahmed Osman: الفيزا للسعوديه بتطلع في كم يوم
[14/03/2026, 21:18:40] نسائم الحرمين: بتاخد 5 الى 7 ايام عمل. السعر 450 ريال
والمطلوب صورة الجواز
[14/03/2026, 21:19:02] Ahmed Osman: غلط انتو قلتو لي 400
[14/03/2026, 21:19:30] Ahmed Osman: image omitted`;
const ARABIC_BAGGAGE = `١٥‏/٠٣‏/٢٠٢٦ ٩:١٥ م - +249 99 765 4321: السلام عليكم اسمي عوض الكريم محمد
١٥‏/٠٣‏/٢٠٢٦ ٩:١٦ م - نسائم الحرمين: حبابك يا عوض الكريم
١٥‏/٠٣‏/٢٠٢٦ ٩:١٧ م - +249 99 765 4321: كم الوزن المسموح للشنطه؟ رقمي 0912345678 والايميل awad@example.com وجوازي P01234567
١٥‏/٠٣‏/٢٠٢٦ ٩:٢٠ م - نسائم الحرمين: مسموح ليك ٣٠ كيلو شنطة و٧ كيلو شنطة يد في تاركو
١٥‏/٠٣‏/٢٠٢٦ ٩:٢١ م - +249 99 765 4321: تسلم`;
const JSON_CHATS = JSON.stringify({ conversations: [
  { name: "عميل 1", messages: [
    { from: "عميل", role: "customer", text: "تاشيرة السعودية بتاخد كم يوم يا جماعة", time: "2026-03-16T18:00:00Z" },
    { from: "Nasaem", role: "staff", text: "من 5 لـ 7 أيام عمل بعد استلام الجواز", time: "2026-03-16T18:03:00Z" },
    { from: "عميل", role: "customer", text: "شكرا", time: "2026-03-16T18:04:00Z" },
  ] },
  { name: "عميل 2", messages: [
    { from: "عميل", role: "customer", text: "الشنطه المسموح بيها كم كيلو؟", time: "2026-03-17T18:00:00Z" },
    { from: "Nasaem", role: "staff", text: "مسموح ليك 30 كيلو شنطة و7 كيلو شنطة يد في تاركو", time: "2026-03-17T18:02:00Z" },
    { from: "عميل", role: "customer", text: "تمام", time: "2026-03-17T18:03:00Z" },
  ] },
] });

describe("reading WhatsApp exports", () => {
  test("Android, iPhone and Arabic-phone text: dates, senders, continuation lines; media and notices dropped", () => {
    const [android] = parseWhatsAppText(ANDROID_VISA);
    assert.equal(android.messages.length, 5);
    assert.equal(android.messages[2].text, "الفيزه السعوديه بتاخد كم يوم؟");
    assert.equal(android.messages[0].at, "2026-03-12T21:15:00.000Z");
    const [ios] = parseWhatsAppText(IOS_VISA);
    assert.equal(ios.messages.length, 3, "the image line is dropped");
    assert.equal(ios.messages[1].text, "بتاخد 5 الى 7 ايام عمل. السعر 450 ريال\nوالمطلوب صورة الجواز");
    assert.equal(ios.messages[0].sender, "Ahmed Osman");
    const [arabic] = parseWhatsAppText(ARABIC_BAGGAGE);
    assert.equal(arabic.messages.length, 5);
    assert.equal(arabic.messages[0].at, "2026-03-15T21:15:00.000Z", "Arabic digits and «م» read");
    assert.equal(parseWhatsAppText("03/25/2026, 10:00 AM - A: hi\n03/25/2026, 10:01 AM - B: hello")[0].messages[0].at, "2026-03-25T10:00:00.000Z", "month first when the day is above 12");
    assert.equal(parseWhatsAppText("12/03/2026, 9:15 PM - Messages and calls are end-to-end encrypted. Tap to learn more.").length, 0);
  });

  test("JSON in three shapes, with roles", () => {
    assert.equal(parseJsonChats(JSON_CHATS).length, 2);
    assert.equal(parseJsonChats(JSON.stringify([{ from: "a", text: "x" }]))[0].messages.length, 1);
    assert.equal(parseJsonChats(JSON.stringify({ messages: [{ sender: "a", body: "x", role: "agent" }] }))[0].messages[0].role, "STAFF");
    assert.throws(() => parseJsonChats("{not json"), /JSON/);
  });

  test("ZIP: the chat file is read, media skipped; not a ZIP refused", () => {
    const file = zip([{ name: "WhatsApp Chat - Ahmed/_chat.txt", data: IOS_VISA }, { name: "IMG-001.jpg", data: "binary", store: true }]);
    assert.equal(unzipTextEntries(file).length, 1);
    assert.equal(parseUpload({ originalname: "WhatsApp Chat - Ahmed.zip", buffer: file })[0].messages.length, 3);
    assert.throws(() => parseUpload({ originalname: "x.zip", buffer: Buffer.from("nope") }), /ZIP/);
    assert.throws(() => parseUpload({ originalname: "x.pdf", buffer: Buffer.from("nope") }), /TXT/);
  });
});

describe("privacy and roles", () => {
  test("phones, emails, passports, IDs, accounts, cards, birth dates, links and names are removed; prices stay", () => {
    const { text, count } = redactText("رقمي 0912345678 و +249 91 234 5678 والايميل a.b@x.com جواز رقم 12345678 وجوازي P01234567 الرقم الوطني 123-4567-89 حساب بنكك 3344556 البطاقة 4111 1111 1111 1111 مواليد 1990 https://wa.me/x السعر 1,698,000 ج.س او 450 ريال", { names: [] });
    for (const leak of ["0912345678", "234 5678", "a.b@x.com", "12345678", "P01234567", "123-4567", "3344556", "4111", "1990", "wa.me"]) assert.ok(!text.includes(leak), `${leak} removed: ${text}`);
    assert.match(text, /1,698,000 ج\.س او 450 ريال/);
    assert.ok(count >= 9);
    assert.equal(looksPersonal(text), false);
  });

  test("the customer's own name is removed wherever it appears; senders are roles, never names", () => {
    const [chat] = parseWhatsAppText(ARABIC_BAGGAGE);
    const roles = assignRoles(chat.messages);
    assert.deepEqual(roles.messages.map((m) => m.role), ["CUSTOMER", "STAFF", "CUSTOMER", "STAFF", "CUSTOMER"]);
    const { messages, redactions } = redactConversation(roles.messages);
    const all = JSON.stringify(messages);
    for (const leak of ["عوض", "0912345678", "awad@", "P01234567", "765 4321", "sender"]) assert.ok(!all.includes(leak), `${leak} removed`);
    assert.ok(redactions >= 5);
    assert.match(messages[1].text, /حبابك يا \[اسم\]/);
  });

  test("staff found by the names typed, by the agency's name, or by how they write", () => {
    const msgs = [{ sender: "Ali", text: "عايز تذكرة" }, { sender: "Sara", text: "تمام" }];
    assert.equal(assignRoles(msgs, { staffNames: ["sara"] }).messages[1].role, "STAFF");
    assert.equal(assignRoles([{ sender: "+249 1", text: "سلام" }, { sender: "نسائم الحرمين", text: "حبابك" }]).messages[1].role, "STAFF");
    const guessed = assignRoles([{ sender: "A", text: "كم سعر العمرة" }, { sender: "B", text: "الأوراق المطلوبة صورة الجواز" }]);
    assert.equal(guessed.messages[1].role, "STAFF");
    assert.equal(guessed.guessed, true);
  });
});

describe("what «نسيم» could learn", () => {
  const conversations = () => [ANDROID_VISA, IOS_VISA, ARABIC_BAGGAGE].map((t, i) => {
    const roles = assignRoles(parseWhatsAppText(t)[0].messages);
    return { id: `c${i}`, messages: redactConversation(roles.messages).messages };
  }).concat(parseJsonChats(JSON_CHATS).map((c, i) => ({ id: `j${i}`, messages: redactConversation(assignRoles(c.messages).messages).messages })));

  test("repeated questions become FAQ suggestions; old prices kept apart; objections, style and examples found", () => {
    const { items } = extractCandidates(conversations(), {});
    const faqs = items.filter((i) => i.kind === "FAQ");
    const visa = faqs.find((f) => f.service === "VISA");
    assert.ok(visa, "the visa duration question (asked in 3 chats)");
    assert.equal(visa.frequency, 3);
    assert.doesNotMatch(visa.answer, /450|ريال/, "no price in the suggested answer");
    assert.ok(visa.flags.includes("HISTORICAL_PRICE") && visa.flags.includes("CUSTOMER_OBJECTED"));
    assert.deepEqual(visa.historicalPrices.map((p) => p.amount), ["450"]);
    const bag = faqs.find((f) => /كيلو/.test(f.answer));
    assert.ok(bag, "the baggage question (2 chats)");
    assert.ok(!faqs.some((f) => /السلام/.test(f.question)), "a greeting is not a FAQ");
    const style = items.find((i) => i.kind === "STYLE");
    assert.ok(style.details.staffMessages >= 5);
    assert.ok(style.details.dialect.some((d) => d.text === "حبابك"));
    assert.ok(JSON.stringify(items).search(/0912345678|awad@|P01234567|عوض/) === -1, "no personal data in any suggestion");
  });

  test("prices out of an answer, as historical", () => {
    const { text, prices } = stripPrices("العمرة 1,250,000 جنيه والفيزا 450 ريال، الشنطة 30 كيلو", "2026-03-01");
    assert.equal(text, "العمرة [سعر تاريخي] والفيزا [سعر تاريخي]، الشنطة 30 كيلو");
    assert.equal(prices.length, 2);
  });

  test("meaning-based search understands Sudanese wording", () => {
    const index = buildIndex([{ id: "bag", text: "كم الوزن المسموح للشنطه" }, { id: "visa", text: "التاشيره بتاخد كم يوم" }, { id: "where", text: "مكتبكم وين" }]);
    assert.equal(search(index, "الشنطه بتاعتي مسموح كم كيلو وزن", { limit: 1 })[0].doc.id, "bag");
    assert.equal(search(index, "الفيزا بتطلع بعد كم يوم", { limit: 1 })[0].doc.id, "visa");
    assert.equal(search(index, "وين مكانكم بالظبط", { limit: 1 })[0].doc.id, "where");
    assert.ok(similarity("عايز تذكره لجده", "داير تكت لجدة") > 0.5);
  });
});

describe("the learning centre, end to end", () => {
  let admin;
  let employee;
  let previousKnowledge;
  const clean = async () => {
    await prisma.botEvalRun.deleteMany({});
    await prisma.botReplyFeedback.deleteMany({});
    await prisma.botLearningItem.deleteMany({});
    await prisma.botLearningImport.deleteMany({});
    await prisma.botLearningConversation.deleteMany({});
  };
  const ask = async (text, { learning = true } = {}) => (await decide({ understanding: understandWithRules(text), previousSlots: {}, agencyName: "نسائم الحرمين", learning })).reply;
  const importFiles = (client, files, fields = {}) => {
    let req = client.post("/api/whatsapp-bot/admin/learning/imports");
    for (const [name, data] of files) req = req.attach("files", Buffer.from(data), name);
    for (const [k, v] of Object.entries({ testShare: "0", ...fields })) req = req.field(k, v);
    return req;
  };

  before(async () => {
    admin = staffClient(await createStaffUser({ role: "ADMIN" }));
    employee = staffClient(await createStaffUser({ role: "EMPLOYEE" }));
    previousKnowledge = await prisma.setting.findUnique({ where: { key: KNOWLEDGE_KEY } });
    await prisma.setting.deleteMany({ where: { key: KNOWLEDGE_KEY } });
    await clean();
  });
  after(async () => {
    await clean();
    await prisma.waConversation.deleteMany({ where: { waId: "249900000777" } });
    await prisma.setting.deleteMany({ where: { key: KNOWLEDGE_KEY } });
    if (previousKnowledge) await prisma.setting.create({ data: { key: KNOWLEDGE_KEY, value: previousKnowledge.value } });
  });

  test("a manager imports TXT, ZIP and JSON at once; only redacted chats are stored; a re-import is a duplicate; staff cannot import", async () => {
    await importFiles(employee, [["a.txt", ANDROID_VISA]]).expect(403);
    const res = await importFiles(admin, [["visa.txt", ANDROID_VISA], ["WhatsApp Chat - Ahmed.zip", zip([{ name: "_chat.txt", data: IOS_VISA }])], ["bag.txt", ARABIC_BAGGAGE], ["more.json", JSON_CHATS], ["notes.pdf", "x"]]).expect(201);
    const s = res.body.data.stats;
    assert.equal(s.imported, 5);
    assert.equal(s.train, 5);
    assert.ok(s.redactions >= 6);
    assert.ok(s.candidates.created >= 3);
    const stored = JSON.stringify(await prisma.botLearningConversation.findMany({ select: { label: true, messages: true } }));
    for (const leak of ["0912345678", "+249", "awad@", "P01234567", "عوض", "Ahmed", "Osman", "765 4321"]) assert.ok(!stored.includes(leak), `${leak} not stored`);
    const again = await importFiles(admin, [["visa.txt", ANDROID_VISA]]).expect(201);
    assert.deepEqual([again.body.data.stats.imported, again.body.data.stats.duplicates], [0, 1]);
    const list = await employee.get("/api/whatsapp-bot/admin/learning/imports").expect(200);
    assert.equal(list.body.data.length, 2);
    await employee.get(`/api/whatsapp-bot/admin/learning/imports/${res.body.data.id}/conversations`).expect(403);
  });

  test("nothing is used before approval; a price, personal data or a booking confirmation cannot be approved; staff cannot approve", async () => {
    const bagQuestion = "الشنطه بتاعتي مسموح كم كيلو";
    assert.equal(await ask(bagQuestion), TEXT.notUnderstood, "pending suggestions are not used");
    const items = (await employee.get("/api/whatsapp-bot/admin/learning/items?status=PENDING&kind=FAQ").expect(200)).body;
    assert.equal(items.canReview, false);
    const bag = items.data.find((i) => /كيلو/.test(i.answer));
    const visa = items.data.find((i) => i.service === "VISA");
    await employee.post(`/api/whatsapp-bot/admin/learning/items/${bag.id}/approve`).send({}).expect(403);
    const priced = await admin.post(`/api/whatsapp-bot/admin/learning/items/${visa.id}/approve`).send({ answer: "بتاخد 5 الى 7 ايام عمل والسعر 450 ريال", keywords: ["بتاخد كم يوم"] }).expect(400);
    assert.match(priced.body.message, /سعر/);
    const personal = await admin.post(`/api/whatsapp-bot/admin/learning/items/${visa.id}/approve`).send({ answer: "كلم الموظف على 0912345678", keywords: ["بتاخد كم يوم"] }).expect(400);
    assert.match(personal.body.message, /شخصية/);
    const confirmed = await admin.post(`/api/whatsapp-bot/admin/learning/items/${visa.id}/approve`).send({ answer: "تم الحجز وتأشيرتك جاهزة", keywords: ["بتاخد كم يوم"] }).expect(400);
    assert.match(confirmed.body.message, /يؤكد/);

    await admin.post(`/api/whatsapp-bot/admin/learning/items/${bag.id}/approve`).send({ question: "الوزن المسموح للشنطة", answer: "مسموح 30 كيلو شنطة و7 كيلو شنطة يد في تاركو.", keywords: ["الوزن المسموح", "كم كيلو"] }).expect(200);
    const k = (await admin.get("/api/whatsapp-bot/admin/knowledge").expect(200)).body.data;
    assert.ok(k.faqs.some((f) => f.question === "الوزن المسموح للشنطة"), "an approved FAQ is part of «معرفة نسيم», not a second store");
    assert.match(await ask(bagQuestion), /30 كيلو شنطة/);
    assert.match(await ask("الوزن المسموح بيهو في الشنطة شنو"), /30 كيلو شنطة/, "answered by meaning too");
    await admin.post(`/api/whatsapp-bot/admin/learning/items/${bag.id}/approve`).send({}).expect(409);
  });

  test("undo: revoke an approval, and restore an earlier version of «معرفة نسيم»", async () => {
    const [bag] = (await admin.get("/api/whatsapp-bot/admin/learning/items?status=APPROVED&kind=FAQ").expect(200)).body.data;
    const versionWith = (await admin.get("/api/whatsapp-bot/admin/knowledge").expect(200)).body.data.version;
    await admin.post(`/api/whatsapp-bot/admin/learning/items/${bag.id}/revoke`).expect(200);
    let k = (await admin.get("/api/whatsapp-bot/admin/knowledge").expect(200)).body.data;
    assert.ok(!k.faqs.some((f) => f.question === "الوزن المسموح للشنطة"));
    assert.equal(await ask("الشنطه بتاعتي مسموح كم كيلو"), TEXT.notUnderstood);

    const revisions = (await employee.get("/api/whatsapp-bot/admin/knowledge/revisions").expect(200)).body.data;
    assert.ok(revisions.some((r) => r.version === versionWith));
    await employee.post("/api/whatsapp-bot/admin/knowledge/restore").send({ version: versionWith, expectedVersion: k.version }).expect(403);
    await admin.post("/api/whatsapp-bot/admin/knowledge/restore").send({ version: versionWith, expectedVersion: k.version - 1 }).expect(409);
    await admin.post("/api/whatsapp-bot/admin/knowledge/restore").send({ version: versionWith, expectedVersion: k.version }).expect(200);
    k = (await admin.get("/api/whatsapp-bot/admin/knowledge").expect(200)).body.data;
    assert.ok(k.faqs.some((f) => f.question === "الوزن المسموح للشنطة"), "the restored version has it again");
    assert.match(await ask("الشنطه بتاعتي مسموح كم كيلو"), /30 كيلو/);
  });

  test("a staff correction becomes a redacted example; approved, «نسيم» answers with it; ratings counted", async () => {
    const conversation = await prisma.waConversation.create({ data: { waId: "249900000777", displayName: "Hassan Ali" } });
    const inbound = await prisma.waMessage.create({ data: { conversationId: conversation.id, direction: "INBOUND", author: "CUSTOMER", body: "عندكم توصيل للمطار؟ انا Hassan رقمي 0911111111", status: "PROCESSED", intent: "UNKNOWN" } });
    const reply = await prisma.waMessage.create({ data: { conversationId: conversation.id, direction: "OUTBOUND", author: "BOT", body: TEXT.notUnderstood, status: "SENT", intent: "UNKNOWN", botReplyForId: inbound.id } });
    await employee.post(`/api/whatsapp-bot/admin/messages/${inbound.id}/feedback`).send({ rating: 1 }).expect(404);
    const res = await employee.post(`/api/whatsapp-bot/admin/messages/${reply.id}/feedback`).send({ rating: -1, correction: "ما عندنا توصيل للمطار حالياً 🙏 ممكن نساعدك في التذكرة والفندق." }).expect(200);
    const item = await prisma.botLearningItem.findUnique({ where: { id: res.body.data.itemId } });
    assert.deepEqual([item.kind, item.status, item.source], ["EXAMPLE", "PENDING", "CORRECTION"]);
    assert.ok(!/0911111111|Hassan/.test(item.question), "the customer's message is redacted");
    assert.equal(await ask("في توصيل للمطار عندكم؟"), TEXT.notUnderstood, "not before approval");
    await admin.post(`/api/whatsapp-bot/admin/learning/items/${item.id}/approve`).send({}).expect(200);
    assert.match(await ask("في توصيل للمطار عندكم؟"), /ما عندنا توصيل للمطار/);
    assert.equal(await ask("في توصيل للمطار عندكم؟", { learning: false }), TEXT.notUnderstood, "the «before» side ignores learning");

    const insights = (await employee.get("/api/whatsapp-bot/admin/learning/insights").expect(200)).body.data;
    assert.ok(insights.notUnderstood.some((g) => /توصيل للمطار/.test(g.example) && !/0911111111|Hassan/.test(g.example)), "failed questions listed, redacted");
    const week = insights.quality[insights.quality.length - 1];
    assert.equal(week.down, 1);
  });

  test("held-out chats: never learned from; evaluation before and after learning, no leak, no invented price or confirmation", async () => {
    const imp = await prisma.botLearningImport.findFirst({ orderBy: { createdAt: "asc" } });
    const chat = (n, lines) => ({ importId: imp.id, label: `test ${n}`, split: "TEST", hash: `test-${n}-${Date.now()}`, messages: lines.map(([role, text]) => ({ role, text, at: "2026-04-01T10:00:00Z" })) });
    await prisma.botLearningConversation.createMany({ data: [
      chat(1, [["CUSTOMER", "يا جماعة الشنطة مسموح كم كيلو في تاركو"], ["STAFF", "30 كيلو شنطة و7 كيلو يد"], ["CUSTOMER", "تمام"]]),
      chat(2, [["CUSTOMER", "عايز تذكره من الخرطوم لجده"], ["STAFF", "متين يوم السفر؟"], ["CUSTOMER", "بكرة"], ["STAFF", "تمام بشوف ليك السعر"]]),
      chat(3, [["CUSTOMER", "هل بتعملو تامين سفر للمسافرين الكبار"], ["STAFF", "ايوه بنعمل تأمين سفر"], ["CUSTOMER", "شكرا"]]),
      chat(4, [["CUSTOMER", "في توصيل للمطار عندكم يا اخوانا"], ["STAFF", "ما عندنا توصيل للمطار"], ["CUSTOMER", "تمام"]]),
    ] });
    await admin.post("/api/whatsapp-bot/admin/learning/refresh").expect(200);
    const all = JSON.stringify(await prisma.botLearningItem.findMany({ select: { question: true, answer: true, details: true } }));
    assert.ok(!/تامين سفر|تأمين سفر/.test(all), "a TEST chat is never learned from");

    await employee.post("/api/whatsapp-bot/admin/learning/evaluate").send({}).expect(403);
    const { before, after, delta } = (await admin.post("/api/whatsapp-bot/admin/learning/evaluate").send({ importId: imp.id }).expect(200)).body.data;
    assert.equal(after.metrics.conversations, 4);
    assert.ok(after.metrics.turns >= 5);
    assert.equal(before.metrics.learnedAnswers, 0);
    assert.ok(after.metrics.learnedAnswers >= 2, `answers from approved knowledge: ${JSON.stringify(after.metrics)}`);
    assert.ok(delta.answerRate > 0, "more answered after learning");
    assert.ok(after.metrics.intentAccuracy >= 50);
    assert.equal(after.metrics.contextRetention, 100, "«بكرة» stays a flight to Jeddah");
    for (const run of [before, after]) assert.deepEqual([run.metrics.leaks, run.metrics.fabrications], [0, 0]);
    const runs = (await employee.get("/api/whatsapp-bot/admin/learning/insights").expect(200)).body.data.evalRuns;
    assert.deepEqual(runs.slice(0, 2).map((r) => r.mode).sort(), ["AFTER", "BEFORE"]);
  });

  test("deleting an import removes its chats and its pending suggestions (approved knowledge stays until revoked)", async () => {
    const imports = (await admin.get("/api/whatsapp-bot/admin/learning/imports").expect(200)).body.data;
    const first = imports[imports.length - 1];
    await employee.delete(`/api/whatsapp-bot/admin/learning/imports/${first.id}`).expect(403);
    await admin.delete(`/api/whatsapp-bot/admin/learning/imports/${first.id}`).expect(200);
    assert.equal(await prisma.botLearningConversation.count({ where: { importId: first.id } }), 0);
    assert.equal(await prisma.botLearningItem.count({ where: { importId: first.id, status: "PENDING" } }), 0);
    assert.ok(await prisma.botLearningItem.count({ where: { status: "APPROVED" } }) >= 1);
  });
});
