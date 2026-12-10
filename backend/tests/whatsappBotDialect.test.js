import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { normalizeArabic, understandWithRules } from "../src/modules/whatsapp-bot/dialect.js";

// Accuracy set for the rule-based Sudanese-dialect reader (the fallback when
// the language model is off or unreachable). "Today" is Monday 7 Dec 2026,
// 11:00 Sudan time.
const NOW = new Date("2026-12-07T09:00:00Z");
const read = (text) => understandWithRules(text, NOW);

describe("«نسيم» dialect: routes, dates, travelers, intents", () => {
  const cases = [
    ["السلام عليكم يا نسيم، عايز تذكرة من كسلا لجدة يوم 10/12 بكم؟", { intent: "FLIGHT", origin: "KSL", destination: "JED", date: "2026-12-10" }],
    ["بورتسودان جده بكرة كم", { intent: "FLIGHT", origin: "PZU", destination: "JED", date: "2026-12-08" }],
    ["داير اسافر القاهرة من بورت سودان الجمعه نفرين", { intent: "FLIGHT", origin: "PZU", destination: "CAI", date: "2026-12-11", travelers: 2 }],
    ["انا ومرتي وولدي ماشين الرياض من الخرطوم ١٥ ديسمبر", { intent: "FLIGHT", origin: "KRT", destination: "RUH", date: "2026-12-15", travelers: 3 }],
    ["تذكرتين البورت للدمام بعد بكرة", { intent: "FLIGHT", origin: "PZU", destination: "DMM", date: "2026-12-09", travelers: 2 }],
    ["كم سعر طيارة بدر من الخرطوم لي القاهره 3/1", { intent: "FLIGHT", origin: "KRT", destination: "CAI", date: "2027-01-03", airline: "J4" }],
    ["تاركو كسلا جدة", { intent: "FLIGHT", origin: "KSL", destination: "JED", airline: "3T" }],
    ["سعر العمرة كم للنفر", { intent: "UMRAH" }],
    ["الموافقة الامنية لمصر بري بكم", { intent: "SECURITY_APPROVAL", entryMode: "BORDER" }],
    ["عايز حربي بالطيارة", { intent: "SECURITY_APPROVAL", entryMode: "AIR" }],
    ["فيزا دبي كم", { intent: "VISA" }],
    ["عايز اتكلم مع موظف", { intent: "HUMAN" }],
    ["احجز لي طوالي", { intent: "BOOK" }],
    ["اقطع لي التذكرة", { intent: "BOOK" }],
    ["السلام عليكم", { intent: "GREETING" }],
    ["شكرا ليكم", { intent: "THANKS", asksPrice: false }],
    // Spelling mistakes and Sudanese words (2026-12-09 review).
    ["عايز تكت من الخرطون للقاهرا يوم 23/12", { intent: "FLIGHT", origin: "KRT", destination: "CAI", date: "2026-12-23" }],
    ["بكم التذكره من بورتسوان لجده", { intent: "FLIGHT", origin: "PZU", destination: "JED" }],
    ["عايز اسافر اسطمبول", { intent: "FLIGHT", destination: "IST" }],
    ["ماشي الرياض", { intent: "FLIGHT", destination: "RUH" }],
    // Complaint ≠ asking for a person ≠ «no problem».
    ["عندي شكوى التذكرة ما وصلتني", { intent: "COMPLAINT" }],
    ["اتأخرتو علي شديد وما في رد", { intent: "COMPLAINT" }],
    ["داير استرداد قروشي", { intent: "COMPLAINT" }],
    ["ما مشكلة خليها يوم 25", { intent: "UNKNOWN", date: "2026-12-25" }],
    ["السلام عليكم", { intent: "GREETING" }],
    ["الحرمين", { intent: "UNKNOWN" }],
    // 2026-12-10 dialect evaluation: the three misses, now fixed.
    ["فيزة دبي لي شهر بكم", { intent: "VISA" }],
    ["التذكره ما وصلتني لحدي هسي", { intent: "COMPLAINT" }],
    ["انا وشافعين ورضيع للدوحه من الخرطوم", { intent: "FLIGHT", origin: "KRT", destination: "DOH", children: 2, infants: 1 }],
    ["التذكره وصلت شكرا", { intent: "FLIGHT" }],
    // «عمره» = «his age» before a number or months/years: not Umrah.
    ["عمره 6 شهور", { intent: "UNKNOWN" }],
    ["عمرها سنتين", { intent: "UNKNOWN" }],
    ["عايز عمره لي نفرين", { intent: "UMRAH", travelers: 2 }],
    ["تاركو دنقله جده يوم 3 يناير", { intent: "FLIGHT", origin: "DOG", destination: "JED", date: "2027-01-03", airline: "3T" }],
    ["الخرطون جيده بكره", { intent: "FLIGHT", origin: "KRT", destination: "JED", date: "2026-12-08" }],
  ];
  for (const [text, expected] of cases) {
    test(text, () => {
      const result = read(text);
      const { intent, asksPrice, ...slots } = expected;
      assert.equal(result.intent, intent);
      if (asksPrice !== undefined) assert.equal(result.asksPrice, asksPrice);
      for (const [key, value] of Object.entries(slots)) assert.equal(result.slots[key], value, `${key} in «${text}»`);
    });
  }

  test("several services in one message: the flight first, the others after it", () => {
    const both = read("سعر تذكرة الخرطوم القاهرة 23/12 وكمان سعر الفيزا");
    assert.equal(both.intent, "FLIGHT");
    assert.deepEqual(both.alsoAsked, ["VISA"]);
    const two = read("سعر الفيزا والعمرة");
    assert.equal(two.intent, "UMRAH");
    assert.deepEqual(two.alsoAsked, ["VISA"]);
    assert.deepEqual(read("تذكرة الخرطوم جدة").alsoAsked, []);
  });

  test("a correction is recognized; common words are never read as places", () => {
    assert.equal(read("لا خليها الرياض").correction, true);
    assert.equal(read("الخرطوم القاهرة").correction, false);
    for (const word of ["السلام", "الكلام", "الدوام", "القادم", "الحرمين"]) assert.equal(read(word).slots.mentioned, undefined, word);
    assert.equal(read("البحرين").slots.mentioned, "BAH", "an exact name still counts");
  });

  test("normalization: hamza, taa marbuta, Arabic digits, stretched letters", () => {
    assert.equal(normalizeArabic("أبها ١٢/٣ جِدّة سلاااام"), "ابها 12/3 جده سلاام");
  });

  test("a date already passed this year means next year; invalid dates are not invented", () => {
    assert.equal(read("كسلا جدة 1/1").slots.date, "2027-01-01");
    assert.equal(read("كسلا جدة 31/2").slots.date, undefined);
  });

  test("an unknown place is not guessed", () => {
    const result = read("تذكرة من كسلا لواشنطن");
    assert.equal(result.slots.destination, undefined);
  });
});
