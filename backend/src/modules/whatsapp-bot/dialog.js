// What «نسيم» says next, given what the customer asked and what is known.
// Every price in a reply comes from pricing.service.js; this file only words
// it. «نسيم» never books, issues or confirms anything: a booking request is
// handed to staff with a summary.
import { pricesAreTestData } from "../../config/deployment.js";
import { placeName } from "./dialect.js";
import { catalogFor, quoteFlight } from "./pricing.service.js";

export const SERVICE_INTENTS = ["FLIGHT", "UMRAH", "VISA", "SECURITY_APPROVAL"];
const TRIP_SLOTS = ["origin", "destination", "date", "travelers", "airline", "entryMode", "roundTrip"];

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
  thanks: "العفو، في الخدمة دايماً 🌿 لو احتجت أي حاجة تانية اكتب لي.",
  handoff: "حاضر 🙏 حوّلت محادثتك لموظف من فريق الوكالة، وحيرد عليك في أقرب وقت خلال ساعات العمل.",
  booking: (summary) => `تمام 👍 سجّلت طلبك${summary ? `:\n${summary}` : "."}\n\nموظفنا حيتواصل معاك هنا لتأكيد التوفر وإكمال الحجز والدفع. لن يتم تأكيد أي حجز أو إصدار تذكرة إلا بعد مراجعة الموظف.`,
  voiceNoTranscript: "وصلتني رسالتك الصوتية 🎙️ لكن ما قدرت أسمعها بوضوح. ممكن تكتب طلبك نصاً؟ وحيطّلع عليها موظف كمان.",
  unsupported: "وصلتني رسالتك 🙏 حالياً بقدر أتعامل مع الرسائل النصية والصوتية. ممكن تكتب طلبك؟",
  notUnderstood: "معليش ما فهمت طلبك تماماً 🙏 ممكن توضح أكتر؟ مثلاً: «سعر تذكرة الخرطوم القاهرة يوم 20/12» أو «سعر العمرة» أو اكتب «موظف».",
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
  if (understanding.roundTrip) next.roundTrip = true;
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

function catalogReply(intent, items) {
  const title = { UMRAH: "🕋 باقات العمرة", VISA: "🛂 التأشيرات", SECURITY_APPROVAL: "🇪🇬 الموافقة الأمنية لمصر" }[intent];
  const lines = items.map((item) => {
    if (item.mode !== "FIXED") return `• ${item.name}: السعر يحدده الموظف بعد مراجعة طلبك.`;
    const unit = item.priceUnit === "PER_TRAVELER" ? " للشخص" : "";
    const sdg = item.currency !== "SDG" && item.unitPriceSdg ? ` (حوالي ${money(item.unitPriceSdg)} بسعر صرف اليوم)` : "";
    const main = item.currency === "SDG" ? money(item.unitPrice) : foreign(item.unitPrice, item.currency);
    return `• ${item.name}: ${main}${unit}${sdg}`;
  });
  return `${title}\n${lines.join("\n")}\n\nلو عايز تقدّم الطلب اكتب «احجز» وحيتواصل معاك موظف لإكمال المستندات والدفع.${testNote()}`;
}

// decide() returns { reply, intent, slots, handoff?: reason, attention?: reason, meta }
export async function decide({ understanding, previousSlots = {}, agencyName, now = new Date(), unknownStreak = 0 }) {
  const intent = understanding.intent;
  const slots = mergeSlots(previousSlots, understanding);

  if (intent === "HUMAN") return { reply: TEXT.handoff, intent, slots, handoff: "CUSTOMER_ASKED" };
  if (intent === "BOOK") {
    const summary = slots.service === "FLIGHT" ? flightSummary(slots) : slots.service ? { UMRAH: "🕋 عمرة", VISA: "🛂 تأشيرة", SECURITY_APPROVAL: "🇪🇬 موافقة أمنية لمصر" }[slots.service] : "";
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

  if (service === "FLIGHT") {
    for (const key of ["origin", "destination", "date"]) {
      if (!slots[key]) return { reply: TEXT.askFlight[key], intent: "FLIGHT", slots };
    }
    const quote = await quoteFlight({ origin: slots.origin, destination: slots.destination, date: slots.date, travelers: slots.travelers || 1, airlineCode: slots.airline || null }, { now });
    if (quote.ok) {
      const s = quote.sale;
      const airline = s.airlineCode ? AIRLINES[s.airlineCode] || s.airlineCode : s.airlineName || "";
      const lines = [
        `✈️ ${placeName(s.origin)} ← ${placeName(s.destination)}`,
        `📅 ${dayLabel(s.departDate instanceof Date ? s.departDate.toISOString() : s.departDate)}${airline ? ` — ${airline}${s.flightNumber ? ` (${s.flightNumber})` : ""}` : ""}`,
        `💰 السعر: ${money(s.perTravelerSdg)} للشخص (اتجاه واحد)`,
      ];
      if (s.travelers > 1) lines.push(`👥 الإجمالي لـ${s.travelers} مسافرين: ${money(s.totalSdg)}`);
      if (slots.roundTrip) lines.push("↩️ سعر العودة يؤكده لك الموظف حسب تاريخ الرجوع.");
      lines.push("", `السعر استرشادي حسب آخر تحديث (${timeLabel(s.observedAt)}) وقابل للتغيير حسب التوفر. التأكيد النهائي والحجز بواسطة موظفنا.`, "لو عايز تحجز اكتب «احجز» 👍");
      slots.lastQuote = { perTravelerSdg: s.perTravelerSdg, totalSdg: s.totalSdg, at: now.toISOString() };
      return { reply: lines.join("\n") + testNote(), intent: "FLIGHT", slots, meta: { quote: { kind: quote.kind, sale: s, internal: quote.internal } } };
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

  if (service === "UMRAH" || service === "VISA" || service === "SECURITY_APPROVAL") {
    const items = await catalogFor(service, { entryMode: slots.entryMode || null });
    if (!items.length) return { reply: TEXT.priceUnavailable, intent: service, slots, handoff: "NO_CATALOG_ITEM" };
    return { reply: catalogReply(service, items), intent: service, slots, meta: { catalog: items.map(({ id, code, mode, unitPrice, currency, unitPriceSdg }) => ({ id, code, mode, unitPrice, currency, unitPriceSdg })) } };
  }

  if (intent === "GREETING") return { reply: TEXT.welcome(agencyName), intent, slots };
  // Two messages in a row that «نسيم» could not place: a person answers.
  if (unknownStreak >= 1) return { reply: TEXT.handoff, intent: "UNKNOWN", slots, handoff: "NOT_UNDERSTOOD" };
  return { reply: TEXT.notUnderstood, intent: "UNKNOWN", slots };
}
