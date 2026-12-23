// What «نسيم» says next, given what the customer asked and what is known.
// Every price in a reply comes from pricing.service.js; this file only words
// it. «نسيم» never books, issues or confirms anything: a booking request is
// handed to staff with a summary.
import { pricesAreTestData } from "../../config/deployment.js";
import { placeName } from "./dialect.js";
import { catalogFor, ferrySailings, quoteFlight, quotePassengerType } from "./pricing.service.js";
import { getKnowledge, infoAnswer, matchFaq, offersText, serviceEnabled, validOffers } from "./knowledge.js";
import { learnedAnswer } from "./learning/retrieval.js";

export const SERVICE_INTENTS = ["FLIGHT", "FERRY", "UMRAH", "HAJJ", "VISA", "SECURITY_APPROVAL", "HOTEL", "HONEYMOON", "TOUR"];
// Services priced from the catalog that staff keep in the admin panel.
const CATALOG_INTENTS = ["UMRAH", "HAJJ", "VISA", "SECURITY_APPROVAL", "HOTEL", "HONEYMOON", "TOUR"];
const CATALOG_TITLE = { UMRAH: "🕋 باقات العمرة", HAJJ: "🕋 باقات الحج", VISA: "🛂 التأشيرات", SECURITY_APPROVAL: "🇪🇬 الموافقة الأمنية لمصر", HOTEL: "🏨 الفنادق", HONEYMOON: "💍 باقات شهر العسل", TOUR: "🗺️ البرامج السياحية" };
export const SERVICE_LABEL = { FLIGHT: "✈️ تذكرة طيران", FERRY: "🚢 تذكرة باخرة", UMRAH: "🕋 عمرة", HAJJ: "🕋 حج", VISA: "🛂 تأشيرة", SECURITY_APPROVAL: "🇪🇬 موافقة أمنية لمصر", HOTEL: "🏨 فندق", HONEYMOON: "💍 شهر عسل", TOUR: "🗺️ برنامج سياحي" };
const TRIP_SLOTS = ["origin", "destination", "date", "returnDate", "travelers", "adults", "children", "infants", "airline", "entryMode", "roundTrip", "asked", "askedTimes"];

const DAYS = ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];
const MONTHS = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"];
const AIRLINES = { "3T": "تاركو", J4: "بدر" };

export function money(n) {
  return `${Math.round(Number(n)).toLocaleString("en-US")} ج.س`;
}
function foreign(amount, currency) {
  return `${Number(amount).toLocaleString("en-US", { maximumFractionDigits: 2 })} ${currency}`;
}
export function dayLabel(iso) {
  const d = new Date(`${String(iso).slice(0, 10)}T00:00:00Z`);
  return `${DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}
function timeLabel(date) {
  const d = new Date(new Date(date).getTime() + 2 * 3600 * 1000);
  const h = d.getUTCHours();
  const m = String(d.getUTCMinutes()).padStart(2, "0");
  const period = h < 12 ? "ص" : "م";
  return `${dayLabel(d.toISOString())} الساعة ${((h + 11) % 12) + 1}:${m} ${period}`;
}
const testNote = () => (pricesAreTestData() ? "\n\n⚠️ تنبيه: هذا سعر تجريبي من بيئة الاختبار وليس سعرًا معتمدًا." : "");

export const TEXT = {
  welcome: (agency) => `أهلاً وسهلاً بيك في ${agency} 🌿\nأنا «نسيم»، المساعد الآلي للوكالة. بقدر أساعدك في:\n1️⃣ أسعار تذاكر الطيران (تاركو، بدر وغيرها)\n2️⃣ باقات العمرة\n3️⃣ التأشيرات\n4️⃣ الموافقة الأمنية لمصر\n\nاكتب طلبك بالطريقة الطبيعية، مثلاً: «تذكرة من بورتسودان لجدة يوم 15/12 لنفرين».\nولو عايز تتكلم مع موظف اكتب «موظف».`,
  // Answer to the greeting itself, Sudanese style, before anything else.
  greetBack: {
    SALAM: "وعليكم السلام ورحمة الله وبركاته 🌿",
    MORNING: "صباح النور والسرور 🌿",
    EVENING: "مساء النور 🌿",
    HOW_ARE_YOU: "الحمد لله تمام، إنت كيفنك؟ إن شاء الله بخير 🌿",
    HELLO: "أهلين وسهلين 🌿",
  },
  // Welcomed recently: no second menu, just an open door.
  shortWelcome: "تفضّل، كيف أقدر أخدمك؟ ✈️ اكتب طلبك، مثلاً: «تذكرة الخرطوم القاهرة يوم 23/12»، أو اكتب «موظف».",
  umrahOrFlight: "داير باقات العمرة ولا تذكرة طيران؟ 🙏 اكتب «عمرة» أو اكتب المسار والتاريخ، مثلاً «الخرطوم جدة يوم 23/12».",
  askReturn: "تمام 👍 متين داير ترجع؟ اكتب تاريخ الرجوع، مثلاً 5/1.",
  thanks: "العفو، في الخدمة دايماً 🌿 لو احتجت أي حاجة تانية اكتب لي.",
  handoff: "حاضر 🙏 حوّلت محادثتك لموظف من فريق الوكالة، وحيرد عليك في أقرب وقت خلال ساعات العمل.",
  complaint: "متأسفين جداً على الإزعاج 🙏 سجّلت شكواك وحوّلتها لموظف مسؤول، وحيتواصل معاك هنا في أقرب وقت.",
  // Several details missing: one question, not three in a row.
  askFlightMany: (keys) => `تمام 👍 عشان أديك السعر محتاج ${keys.map((k) => ({ origin: "من وين", destination: "لوين", date: "تاريخ السفر" })[k]).join(" و")}. مثلاً: «الخرطوم القاهرة 23/12».`,
  booking: (summary) => `تمام 👍 سجّلت طلبك${summary ? `:\n${summary}` : "."}\n\nموظفنا حيتواصل معاك هنا لتأكيد التوفر وإكمال الحجز والدفع. لن يتم تأكيد أي حجز أو إصدار تذكرة إلا بعد مراجعة الموظف.`,
  voiceNoTranscript: "وصلتني رسالتك الصوتية 🎙️ لكن ما قدرت أسمعها بوضوح. ممكن تكتب طلبك نصاً؟ وحيطّلع عليها موظف كمان.",
  unsupported: "وصلتني رسالتك 🙏 حالياً بقدر أتعامل مع الرسائل النصية والصوتية. ممكن تكتب طلبك؟",
  notUnderstood: "معليش ما فهمت طلبك تماماً 🙏 ممكن توضح أكتر؟ مثلاً: «سعر تذكرة الخرطوم القاهرة يوم 20/12» أو «سعر العمرة» أو اكتب «موظف».",
  infoMissing: "سؤال مهم 🙏 حوّلته لموظف من فريق الوكالة عشان يرد عليك بالمعلومة الصحيحة هنا في أقرب وقت.",
  serviceDisabled: (name) => `${name}: الخدمة دي ما متاحة عندنا حالياً 🙏 لو عايز خدمة تانية اكتب اسمها، أو اكتب «موظف».`,
  serviceUnavailable: (name) => `${name}: ما عندي عروض وأسعار محدّثة هسه 🙏 حوّلت طلبك لموظف يرد عليك بالتفاصيل هنا قريباً.`,
  priceUnavailable: "ما عندي سعر محدّث للرحلة دي هسه. حوّلت طلبك لموظف يراجع السعر والتوفر ويرد عليك هنا قريباً 🙏",
  askFlight: {
    origin: "من وين حتسافر؟ (مثلاً: بورتسودان، كسلا، الخرطوم)",
    destination: "ماشي وين إن شاء الله؟ (مثلاً: جدة، الرياض، القاهرة)",
    date: "متين داير تسافر؟ اكتب التاريخ، مثلاً 15/12 أو «بكرة».",
  },
  unknownPlace: (name) => `ما لقيت «${name}» ضمن الوجهات المتاحة عندي. ممكن تكتب اسم المدينة أو المطار بطريقة تانية؟`,
};

// Merge this message's details into the conversation's. A new service
// starts a new trip; a new route keeps the date unless a new one is given.
export function mergeSlots(previous = {}, understanding) {
  const next = { ...previous };
  const service = SERVICE_INTENTS.includes(understanding.intent) ? understanding.intent : null;
  if (service && previous.service && service !== previous.service) {
    for (const key of TRIP_SLOTS) delete next[key];
    delete next.lastQuote;
  }
  if (service) next.service = service;
  else if (!next.service && (understanding.slots.origin || understanding.slots.destination)) next.service = "FLIGHT";
  for (const [key, value] of Object.entries(understanding.slots || {})) {
    if (key === "mentioned") continue;
    if (value !== null && value !== undefined) next[key] = value;
  }
  // «الرياض» alone after «من وين؟/لوين؟» fills the missing end.
  const mentioned = understanding.slots?.mentioned;
  if (mentioned && next.service === "FLIGHT") {
    if (!next.origin && next.destination !== mentioned) next.origin = mentioned;
    else if (!next.destination && next.origin !== mentioned) next.destination = mentioned;
  }
  // «لا، خليها الرياض» after a full route: the destination changes.
  if (mentioned && understanding.correction && previous.origin && previous.destination && mentioned !== next.origin) next.destination = mentioned;
  if (understanding.roundTrip) next.roundTrip = true;
  // Passenger mix: a total alone («نفرين») means adults; children and
  // infants are counted on top of the adults («وطفل» adds one child).
  const said = understanding.slots || {};
  if (said.travelers && !said.children && !said.infants && !said.adults) {
    next.adults = Math.max(1, said.travelers - (next.children || 0) - (next.infants || 0));
  }
  if (next.adults || next.children || next.infants) {
    next.adults = next.adults || Math.max(1, (previous.travelers || 1) - (previous.children || 0) - (previous.infants || 0));
    next.children = next.children || 0;
    next.infants = Math.min(next.infants || 0, next.adults); // one infant per adult lap
    next.travelers = Math.min(9, next.adults + next.children + next.infants);
  }
  if (next.returnDate && next.date && next.returnDate < next.date) delete next.returnDate;
  return next;
}

function flightSummary(slots) {
  const parts = [];
  if (slots.origin && slots.destination) parts.push(`✈️ ${placeName(slots.origin)} ← ${placeName(slots.destination)}`);
  if (slots.date) parts.push(`📅 ${dayLabel(slots.date)}`);
  if (slots.travelers) parts.push(`👥 ${slots.travelers} ${slots.travelers === 1 ? "مسافر" : "مسافرين"}`);
  if (slots.lastQuote?.perTravelerSdg) parts.push(`💰 ${money(slots.lastQuote.perTravelerSdg)} للشخص (سعر استرشادي)`);
  return parts.join("\n");
}

function catalogReply(intent, items, offers = []) {
  const title = CATALOG_TITLE[intent];
  const lines = items.map((item) => {
    if (item.mode !== "FIXED") return `• ${item.name}: السعر يحدده الموظف بعد مراجعة طلبك.`;
    const unit = item.priceUnit === "PER_TRAVELER" ? " للشخص" : "";
    const sdg = item.currency !== "SDG" && item.unitPriceSdg ? ` (حوالي ${money(item.unitPriceSdg)} بسعر صرف اليوم)` : "";
    const main = item.currency === "SDG" ? money(item.unitPrice) : foreign(item.unitPrice, item.currency);
    return `• ${item.name}: ${main}${unit}${sdg}`;
  });
  const deals = offersText(offers);
  return `${title}\n${[...lines, ...(deals ? ["", deals] : [])].join("\n")}\n\nلو عايز تقدّم الطلب اكتب «احجز» وحيتواصل معاك موظف لإكمال المستندات والدفع.${testNote()}`;
}

const SERVICE_NAME = { FLIGHT: "✈️ تذاكر الطيران", FERRY: "🚢 البواخر", UMRAH: "🕋 العمرة", HAJJ: "🕋 الحج", VISA: "🛂 التأشيرة", SECURITY_APPROVAL: "🇪🇬 الموافقة الأمنية لمصر", HOTEL: "🏨 الفنادق", HONEYMOON: "💍 باقات شهر العسل", TOUR: "🗺️ البرامج السياحية" };

// One catalog-priced service (or the ferry timetable): its items and valid
// offers, or staff when there is nothing to show.
async function serviceAnswer(service, { slots, understanding, now }) {
  if (!(await serviceEnabled(service))) return { reply: TEXT.serviceDisabled(SERVICE_NAME[service]), intent: service, slots };
  const offers = await validOffers(service, now);
  if (service === "FERRY") {
    const sailings = await ferrySailings({ text: understanding.normalized || "", now, from: slots.date || null });
    if (!sailings.length && !offers.length) return { reply: TEXT.serviceUnavailable(SERVICE_NAME.FERRY), intent: service, slots, handoff: "NO_CATALOG_ITEM" };
    const lines = sailings.map((r) => `• ${r.operator}: ${r.origin} ← ${r.destination} — ${dayLabel(r.date)}${r.time ? ` ${r.time}` : ""}: ${r.price === null ? "السعر عند الحجز" : r.currency === "SDG" ? money(r.price) : foreign(r.price, r.currency)}${r.price !== null && r.currency !== "SDG" && r.priceSdg ? ` (حوالي ${money(r.priceSdg)})` : ""}`);
    const deals = offersText(offers);
    return {
      reply: `🚢 رحلات البواخر${lines.length ? " القادمة" : ""}\n${[...lines, ...(deals ? ["", deals] : [])].join("\n")}\n\nالأسعار من جدول الرحلات، والتوفر والمقاعد يؤكدها الموظف. لو عايز تحجز اكتب «احجز» 👍${testNote()}`,
      intent: service, slots, meta: { ferry: sailings.map(({ id, price, currency }) => ({ id, price, currency })) },
    };
  }
  const items = await catalogFor(service, { entryMode: slots.entryMode || null });
  if (!items.length && !offers.length) return { reply: ["UMRAH", "VISA", "SECURITY_APPROVAL"].includes(service) ? TEXT.priceUnavailable : TEXT.serviceUnavailable(SERVICE_NAME[service]), intent: service, slots, handoff: "NO_CATALOG_ITEM" };
  return { reply: catalogReply(service, items, offers), intent: service, slots, meta: { catalog: items.map(({ id, code, mode, unitPrice, currency, unitPriceSdg }) => ({ id, code, mode, unitPrice, currency, unitPriceSdg })) } };
}
const PAX_LABEL = { ADULT: "البالغ", CHILD: "الطفل", INFANT: "الرضيع" };

// Prices for every passenger type of one leg. Adults come from quoteFlight
// (supplier fares, then the published price, then nearby days); children and
// infants only from their own fares, never guessed from the adult fare.
async function priceLeg({ origin, destination, date, slots, now }) {
  const adults = slots.adults || slots.travelers || 1;
  const adult = await quoteFlight({ origin, destination, date, travelers: adults, airlineCode: slots.airline || null }, { now });
  if (!adult.ok) return { ok: false, adult };
  const parts = [{ type: "ADULT", count: adults, per: adult.sale.perTravelerSdg, total: adult.sale.totalSdg }];
  const missing = [];
  for (const [type, count] of [["CHILD", slots.children || 0], ["INFANT", slots.infants || 0]]) {
    if (!count) continue;
    const q = adult.kind === "SUPPLIER"
      ? await quotePassengerType({ origin, destination, date, airlineCode: adult.sale.airlineCode || slots.airline || null, passengerType: type, count }, { now })
      : { ok: false, reason: "NO_FARES" };
    if (q.ok) parts.push({ type, count, per: q.sale.perTravelerSdg, total: q.sale.totalSdg });
    else missing.push(type);
  }
  return { ok: true, adult, parts, missing, complete: missing.length === 0 };
}

function legLines(label, leg) {
  const s = leg.adult.sale;
  const airline = s.airlineCode ? AIRLINES[s.airlineCode] || s.airlineCode : s.airlineName || "";
  const lines = [
    `${label}✈️ ${placeName(s.origin)} ← ${placeName(s.destination)}`,
    `📅 ${dayLabel(s.departDate instanceof Date ? s.departDate.toISOString() : s.departDate)}${airline ? ` — ${airline}${s.flightNumber ? ` (${s.flightNumber})` : ""}` : ""}`,
  ];
  for (const p of leg.parts) {
    lines.push(leg.parts.length === 1 && !leg.missing.length && p.type === "ADULT"
      ? `💰 السعر: ${money(p.per)} للشخص (اتجاه واحد)`
      : `💰 ${PAX_LABEL[p.type]}: ${money(p.per)}${p.count > 1 ? ` × ${p.count} = ${money(p.total)}` : ""}`);
  }
  for (const type of leg.missing) lines.push(`• سعر ${PAX_LABEL[type]}: يؤكده لك الموظف (ما عندي سعر محدّث له).`);
  return lines;
}

// Ask for what is missing. The same question is never sent a third time in
// a row: after two unanswered asks a person takes over.
function ask(missing, slots) {
  const key = missing.join(",");
  const repeats = slots.asked === key ? (slots.askedTimes || 1) + 1 : 1;
  const next = { ...slots, asked: key, askedTimes: repeats };
  if (repeats >= 3) return { reply: TEXT.handoff, intent: "FLIGHT", slots: next, handoff: "NOT_UNDERSTOOD" };
  const reply = missing[0] === "returnDate" ? TEXT.askReturn : missing.length > 1 ? TEXT.askFlightMany(missing) : TEXT.askFlight[missing[0]];
  return { reply, intent: "FLIGHT", slots: next };
}

// decide() returns { reply, intent, slots, handoff?: reason, attention?: reason, silent?: reason, meta }
// learning: false answers without what managers approved in the learning
// centre (the «before» side of an evaluation).
export async function decide({ understanding, previousSlots = {}, agencyName, now = new Date(), unknownStreak = 0, welcomedRecently = false, learning = true }) {
  const result = await decideTurn({ understanding, previousSlots, agencyName, now, unknownStreak, welcomedRecently, learning });
  // No question this turn (ask() always writes a new count): the counter
  // starts again.
  if (result.slots?.asked && result.slots.asked === previousSlots.asked && result.slots.askedTimes === previousSlots.askedTimes) {
    delete result.slots.asked;
    delete result.slots.askedTimes;
  }
  // «سعر التذكرة والفيزا»: the other services asked in the same message are
  // answered after the main one (their own catalog prices, or staff).
  const extra = (understanding.alsoAsked || []).filter((s) => s !== result.intent && (s !== "UMRAH" || understanding.explicitUmrah !== false));
  if (extra.length && !result.silent && SERVICE_INTENTS.includes(result.intent)) {
    for (const service of extra) {
      const answer = await serviceAnswer(service, { slots: result.slots || {}, understanding, now });
      if (answer.handoff) {
        result.reply += `\n\n${SERVICE_NAME[service]}: يرد عليك الموظف بالسعر 🙏`;
        result.attention = result.attention || "NO_CATALOG_ITEM";
      } else result.reply += `\n\n${answer.reply}`;
    }
  }
  // «السلام عليكم، عايز تذكرة…»: the greeting is answered first.
  const back = understanding.greeting && TEXT.greetBack[understanding.greeting];
  if (back && result.reply && result.intent !== "GREETING" && !result.silent) result.reply = `${back}\n${result.reply}`;
  return result;
}

// An approved answer (a FAQ or an example reply approved in the learning
// centre) found by meaning, for a message the rules could not place. Sent
// word for word; it never carries a price (approval refuses one).
async function learned(understanding, slots) {
  const hit = await learnedAnswer(understanding.text || understanding.normalized || "");
  if (!hit) return null;
  return { reply: hit.type === "FAQ" ? `❓ ${hit.question}\n${hit.answer}` : hit.answer, intent: "FAQ", slots, meta: { learned: { id: hit.id, type: hit.type, score: hit.score } } };
}

async function decideTurn({ understanding, previousSlots, agencyName, now, unknownStreak, welcomedRecently, learning = true }) {
  let intent = understanding.intent;
  // Umrah packages only when Umrah is actually asked for (the agency's name
  // «نسائم الحرمين» is not a request). A route then means a flight.
  if (intent === "UMRAH" && understanding.explicitUmrah === false) {
    if (understanding.slots?.origin || understanding.slots?.destination) intent = "FLIGHT";
    else return { reply: TEXT.umrahOrFlight, intent: "UNKNOWN", slots: mergeSlots(previousSlots, { ...understanding, intent: "UNKNOWN" }) };
  }
  understanding = { ...understanding, intent };
  const slots = mergeSlots(previousSlots, understanding);

  if (intent === "COMPLAINT") return { reply: TEXT.complaint, intent, slots, handoff: "COMPLAINT" };
  if (intent === "HUMAN") return { reply: TEXT.handoff, intent, slots, handoff: "CUSTOMER_ASKED" };
  // The agency's information: only what staff wrote in «معرفة نسيم»; an
  // empty topic goes to staff.
  // A question staff answered in the FAQs (their key phrase is in it).
  if (!["COMPLAINT", "HUMAN", "BOOK"].includes(intent) && !understanding.slots?.date && !(understanding.slots?.origin && understanding.slots?.destination)) {
    const knowledge = await getKnowledge();
    // FAQs added from the learning centre carry a «learn-» id: the «before
    // learning» side of an evaluation leaves them out.
    const faqs = learning ? knowledge : { ...knowledge, faqs: (knowledge.faqs || []).filter((f) => !String(f.id).startsWith("learn-")) };
    const faq = matchFaq(faqs, understanding.normalized || "");
    if (faq) {
      const fromLearning = String(faq.id).startsWith("learn-");
      return { reply: `❓ ${faq.question}\n${faq.answer}`, intent: "FAQ", slots, meta: { faq: faq.id, ...(fromLearning ? { learned: { id: faq.id, type: "FAQ", score: 1 } } : {}) } };
    }
  }
  if (intent === "INFO") {
    const answer = understanding.infoTopic ? await infoAnswer(understanding.infoTopic, { now }) : null;
    const known = !answer && learning ? await learned(understanding, slots) : null;
    if (known) return known;
    if (!answer) return { reply: TEXT.infoMissing, intent, slots, handoff: "INFO_MISSING", meta: { info: understanding.infoTopic || null } };
    return { reply: `${answer.title}\n${answer.text}`, intent, slots, meta: { info: understanding.infoTopic } };
  }
  if (intent === "BOOK") {
    const summary = slots.service === "FLIGHT" ? flightSummary(slots) : slots.service ? SERVICE_LABEL[slots.service] || "" : "";
    return { reply: TEXT.booking(summary), intent, slots, handoff: "BOOKING_REQUEST" };
  }
  if (intent === "THANKS" && !understanding.asksPrice) return { reply: TEXT.thanks, intent, slots };

  if (understanding.unclearPlace && slots.service === "FLIGHT") {
    return { reply: TEXT.unknownPlace(understanding.unclearPlace), intent, slots };
  }

  // Which service this message continues: the one it names, or — for a bare
  // detail like «بكرة» or «نفرين» — the one already under way.
  const newDetails = Object.keys(understanding.slots || {}).length > 0;
  const service = SERVICE_INTENTS.includes(intent)
    ? intent
    : ["UNKNOWN", "OTHER", "GREETING"].includes(intent) && newDetails ? slots.service || null : null;

  if (service === "FLIGHT" && !(await serviceEnabled("FLIGHT"))) return { reply: TEXT.serviceDisabled(SERVICE_NAME.FLIGHT), intent: service, slots };
  if (service === "FLIGHT") {
    const missing = ["origin", "destination", "date"].filter((key) => !slots[key]);
    if (slots.roundTrip && !missing.length && !slots.returnDate) missing.push("returnDate");
    if (missing.length) return ask(missing, slots);
    const out = await priceLeg({ origin: slots.origin, destination: slots.destination, date: slots.date, slots, now });
    const quote = out.adult;
    if (out.ok) {
      const back = slots.returnDate ? await priceLeg({ origin: slots.destination, destination: slots.origin, date: slots.returnDate, slots, now }) : null;
      const lines = legLines(back ? "الذهاب " : "", out);
      if (back?.ok) lines.push("", ...legLines("العودة ", back));
      else if (back) lines.push("", `↩️ العودة يوم ${dayLabel(slots.returnDate)}: ما عندي سعر محدّث لها، يؤكده لك الموظف.`);
      const complete = out.complete && (!back || (back.ok && back.complete));
      const total = out.parts.reduce((n, p) => n + p.total, 0) + (back?.ok ? back.parts.reduce((n, p) => n + p.total, 0) : 0);
      const travelers = slots.travelers || 1;
      if (complete && (travelers > 1 || back)) lines.push(`👥 الإجمالي لـ${travelers === 1 ? "مسافر واحد" : `${travelers} مسافرين`}${back ? " ذهاباً وعودة" : ""}: ${money(total)}`);
      const s = quote.sale;
      lines.push("", `السعر استرشادي حسب آخر تحديث (${timeLabel(s.observedAt)}) وقابل للتغيير حسب التوفر. التأكيد النهائي والحجز بواسطة موظفنا.`, "لو عايز تحجز اكتب «احجز» 👍");
      slots.lastQuote = { perTravelerSdg: s.perTravelerSdg, totalSdg: complete ? total : null, at: now.toISOString() };
      // A part we could not price (child, infant, return) is shown as «يؤكده
      // الموظف» and flagged for staff, without stopping «نسيم».
      return {
        reply: lines.join("\n") + testNote(), intent: "FLIGHT", slots,
        ...(complete ? {} : { attention: "PARTIAL_PRICE" }),
        meta: { quote: { kind: quote.kind, sale: s, internal: quote.internal, parts: out.parts, missing: out.missing, back: back ? { ok: back.ok, parts: back.parts || [], missing: back.missing || [], sale: back.adult?.sale || null, internal: back.adult?.internal || null } : null } },
      };
    }
    if (quote.alternatives?.length) {
      const alt = quote.alternatives.map((a) => `• ${dayLabel(a.date)}: ${money(a.perTravelerSdg)} للشخص`).join("\n");
      return {
        reply: `ما عندي سعر محدّث ليوم ${dayLabel(slots.date)} 🙏 لكن في أيام قريبة:\n${alt}\n\nلو يناسبك واحد منها اكتب التاريخ، أو اكتب «موظف» عشان يراجع ليك اليوم المطلوب.${testNote()}`,
        intent: "FLIGHT", slots, meta: { quote: { ok: false, reason: quote.reason, alternatives: quote.alternatives } },
      };
    }
    // No price we may give: staff answer. A configuration gap (no margin
    // rule, no exchange rate) is flagged for the admin as well.
    return { reply: TEXT.priceUnavailable, intent: "FLIGHT", slots, handoff: `PRICE_${quote.reason}`, meta: { quote: { ok: false, reason: quote.reason, internal: quote.internal } } };
  }

  if (CATALOG_INTENTS.includes(service) || service === "FERRY") return serviceAnswer(service, { slots, understanding, now });

  if (intent === "GREETING") {
    const back = TEXT.greetBack[understanding.greeting] || "";
    const body = welcomedRecently ? TEXT.shortWelcome : TEXT.welcome(agencyName);
    return { reply: back ? `${back}\n${body}` : body, intent, slots };
  }
  if (learning && ["UNKNOWN", "OTHER"].includes(intent)) {
    const known = await learned(understanding, slots);
    if (known) return known;
  }
  // Two messages in a row that «نسيم» could not place: a person answers.
  if (unknownStreak >= 1) return { reply: TEXT.handoff, intent: "UNKNOWN", slots, handoff: "NOT_UNDERSTOOD" };
  return { reply: TEXT.notUnderstood, intent: "UNKNOWN", slots };
}
