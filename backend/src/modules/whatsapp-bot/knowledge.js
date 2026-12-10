// «معرفة نسيم»: what «نسيم» knows, all of it edited by staff in the admin
// panel, none of it in the code.
// - Services and their prices: the existing catalog (Services for Umrah,
//   Hajj, hotels, honeymoon and tour programmes by category; VisaTypes for
//   visas and the Egypt security approval; ferry schedules; supplier fares,
//   margins and exchange rates for flights).
// - Everything else, in one versioned setting (`whatsapp_bot_knowledge`):
//   which services the agency offers now, the agency's information and
//   policies, branches, offers with their validity, and FAQs.
// «نسيم» sends staff text word for word (never reworded by a model), shows
// an offer only inside its validity, and hands an empty topic to staff.
import prisma from "../../config/database.js";
import { UMRAH_SERVICE_CATEGORIES } from "../requirements/umrah-guarantor.js";
import { normalizeArabic } from "./dialect.js";

export const KNOWLEDGE_KEY = "whatsapp_bot_knowledge";

// Service catalog categories read for each «نسيم» service. A staff member
// adds a Hajj package, a hotel or a tour by giving it one of these.
export const SERVICE_CATEGORIES = Object.freeze({
  UMRAH: [...UMRAH_SERVICE_CATEGORIES],
  HAJJ: ["hajj", "HAJJ", "hajj_package", "HAJJ_PACKAGE"],
  HOTEL: ["hotel", "hotels", "HOTEL", "hotel_booking"],
  HONEYMOON: ["honeymoon", "HONEYMOON", "honeymoon_package", "HONEYMOON_PACKAGE"],
  TOUR: ["tour", "tours", "TOUR", "tourism", "tour_package", "TOUR_PACKAGE"],
});
// A honeymoon package kept under the generic "package" category is found by
// its name.
export const SERVICE_NAME_MATCH = Object.freeze({ HONEYMOON: ["شهر العسل", "honeymoon"] });

// The services the agency offers (owner, 2026-12-10). Staff switch one off
// when it is not offered for a while; «نسيم» then says so instead of
// answering from the catalog.
export const SERVICES = Object.freeze([
  { key: "FLIGHT", title: "✈️ تذاكر الطيران" },
  { key: "FERRY", title: "🚢 تذاكر البواخر" },
  { key: "UMRAH", title: "🕋 العمرة" },
  { key: "HAJJ", title: "🕋 الحج" },
  { key: "VISA", title: "🛂 التأشيرات" },
  { key: "SECURITY_APPROVAL", title: "🇪🇬 الموافقة الأمنية لمصر" },
  { key: "HOTEL", title: "🏨 حجز الفنادق" },
  { key: "HONEYMOON", title: "💍 باقات شهر العسل" },
  { key: "TOUR", title: "🗺️ البرامج السياحية" },
]);
export const SERVICE_KEYS = SERVICES.map((s) => s.key);

// The information topics, in the order shown to staff.
export const INFO_TOPICS = Object.freeze([
  { key: "about", title: "🌿 عن الوكالة" },
  { key: "workingHours", title: "🕘 مواعيد العمل" },
  { key: "location", title: "📍 العنوان" },
  { key: "contact", title: "☎️ التواصل" },
  { key: "documents", title: "📄 المستندات المطلوبة" },
  { key: "bookingPolicy", title: "📝 طريقة الحجز" },
  { key: "paymentMethods", title: "💳 طرق الدفع" },
  { key: "installments", title: "🧾 التقسيط (تابي وتمارا)" },
  { key: "cancellationPolicy", title: "↩️ الإلغاء والتعديل والاسترداد" },
]);
export const INFO_KEYS = INFO_TOPICS.map((t) => t.key);
export const INFO_MAX_LENGTH = 1500;
export const LIMITS = Object.freeze({ branches: 20, offers: 50, faqs: 100 });

export class KnowledgeConflict extends Error {
  constructor(version) { super("knowledge changed"); this.version = version; }
}

const str = (value, max) => String(value ?? "").trim().slice(0, max);
const day = (value) => (/^\d{4}-\d{2}-\d{2}$/.test(String(value || "")) ? String(value) : null);
const id = (value) => (/^[a-z0-9-]{4,40}$/i.test(String(value || "")) ? String(value) : Math.random().toString(36).slice(2, 12));

function clean(stored = {}) {
  const info = {};
  for (const key of INFO_KEYS) info[key] = str(stored.info?.[key] ?? stored[key], INFO_MAX_LENGTH);
  const services = {};
  for (const key of SERVICE_KEYS) services[key] = stored.services?.[key] !== false;
  const branches = (Array.isArray(stored.branches) ? stored.branches : []).slice(0, LIMITS.branches).map((b) => ({
    id: id(b.id), name: str(b.name, 80), city: str(b.city, 60), address: str(b.address, 300), hours: str(b.hours, 200),
    phone: str(b.phone, 40), whatsapp: str(b.whatsapp, 40), mapUrl: /^https:\/\//.test(str(b.mapUrl, 500)) ? str(b.mapUrl, 500) : "", active: b.active !== false,
  })).filter((b) => b.name);
  const offers = (Array.isArray(stored.offers) ? stored.offers : []).slice(0, LIMITS.offers).map((o) => ({
    id: id(o.id), service: SERVICE_KEYS.includes(o.service) ? o.service : "OTHER", title: str(o.title, 120), details: str(o.details, 600),
    price: o.price === null || o.price === undefined || o.price === "" || !Number.isFinite(Number(o.price)) || Number(o.price) < 0 ? null : Number(o.price),
    currency: ["SDG", "SAR", "USD", "AED", "OMR", "EGP"].includes(o.currency) ? o.currency : "SDG",
    terms: str(o.terms, 600), validFrom: day(o.validFrom), validUntil: day(o.validUntil), active: o.active !== false,
  })).filter((o) => o.title);
  const faqs = (Array.isArray(stored.faqs) ? stored.faqs : []).slice(0, LIMITS.faqs).map((f) => ({
    id: id(f.id), question: str(f.question, 200), answer: str(f.answer, INFO_MAX_LENGTH),
    keywords: (Array.isArray(f.keywords) ? f.keywords : String(f.keywords || "").split(/[,،\n]/)).map((k) => str(k, 60)).filter(Boolean).slice(0, 10),
    active: f.active !== false,
  })).filter((f) => f.question && f.answer);
  return { info, services, branches, offers, faqs, version: Number.isInteger(stored.version) ? stored.version : 0 };
}

export async function getKnowledge(db = prisma) {
  const row = await db.setting.findUnique({ where: { key: KNOWLEDGE_KEY } });
  let stored = {};
  try { stored = row ? JSON.parse(row.value) : {}; } catch { stored = {}; }
  return { ...clean(stored), updatedAt: row?.updatedAt || null };
}

// Saves the parts given (info, services, branches, offers, faqs). With
// `expectedVersion`, a save made on an older copy is refused (two staff
// editing at once never overwrite each other silently).
export async function saveKnowledge(changes, { expectedVersion = null, userId = null, note = null, db = prisma } = {}) {
  return db.$transaction(async (tx) => {
    // Serialize the read/version check/write, including creation of the first
    // setting (there is no row to lock yet). A second writer must read the
    // committed version after the first finishes, not overwrite it silently.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('nasaem:whatsapp:knowledge'))`;
    const current = await getKnowledge(tx);
    if (expectedVersion !== null && expectedVersion !== current.version) throw new KnowledgeConflict(current.version);
    const merged = {
      info: { ...current.info, ...(changes.info || {}) },
      services: { ...current.services, ...(changes.services || {}) },
      branches: changes.branches ?? current.branches,
      offers: changes.offers ?? current.offers,
      faqs: changes.faqs ?? current.faqs,
      version: current.version + 1,
    };
    const value = JSON.stringify(clean(merged));
    await tx.setting.upsert({ where: { key: KNOWLEDGE_KEY }, update: { value }, create: { key: KNOWLEDGE_KEY, value } });
    const saved = await getKnowledge(tx);
    // Every version is kept, so any change can be undone (restoreKnowledge).
    // (Upsert: a knowledge setting deleted by hand starts again at version 1.)
    const revision = { value, userId, note: note ? String(note).slice(0, 200) : null };
    await tx.botKnowledgeRevision.upsert({ where: { version: saved.version }, update: revision, create: { version: saved.version, ...revision } });
    const changed = [
      ...INFO_KEYS.filter((k) => current.info[k] !== saved.info[k]),
      ...(JSON.stringify(current.services) !== JSON.stringify(saved.services) ? ["services"] : []),
      ...["branches", "offers", "faqs"].filter((k) => JSON.stringify(current[k]) !== JSON.stringify(saved[k])),
    ];
    return { knowledge: saved, changed };
  });
}

// Puts back what «معرفة نسيم» said at an earlier version (saved as a new
// version, so the restore itself can be undone too).
export async function restoreKnowledge(version, { userId = null, expectedVersion = null, db = prisma } = {}) {
  const revision = await db.botKnowledgeRevision.findUnique({ where: { version: Number(version) } });
  if (!revision) return null;
  let stored = {};
  try { stored = JSON.parse(revision.value); } catch { return null; }
  const { info, services, branches, offers, faqs } = clean(stored);
  return saveKnowledge({ info, services, branches, offers, faqs }, { expectedVersion, userId, note: `استرجاع النسخة ${revision.version}`, db });
}

const sudanToday = (now) => new Date(now.getTime() + 2 * 3600 * 1000).toISOString().slice(0, 10);
export function offerIsValid(offer, now = new Date()) {
  const today = sudanToday(now);
  return offer.active && (!offer.validFrom || offer.validFrom <= today) && (!offer.validUntil || offer.validUntil >= today);
}
function offerLine(offer) {
  const price = offer.price !== null ? `: ${Number(offer.price).toLocaleString("en-US")} ${offer.currency === "SDG" ? "ج.س" : offer.currency}` : "";
  const until = offer.validUntil ? ` (حتى ${offer.validUntil})` : "";
  const more = [offer.details, offer.terms ? `الشروط: ${offer.terms}` : ""].filter(Boolean).join(" — ");
  return `• ${offer.title}${price}${until}${more ? `\n  ${more}` : ""}`;
}
export async function validOffers(service = null, now = new Date(), db = prisma) {
  const { offers } = await getKnowledge(db);
  return offers.filter((o) => offerIsValid(o, now) && (!service || o.service === service));
}
export function offersText(offers) {
  return offers.length ? `🎁 عروض سارية:\n${offers.map(offerLine).join("\n")}` : "";
}

export async function serviceEnabled(service, db = prisma) {
  if (!SERVICE_KEYS.includes(service)) return true;
  return (await getKnowledge(db)).services[service] !== false;
}

// A FAQ whose key phrase is in the message («هل العمرة تشمل السكن» →
// keyword «تشمل السكن»). Longest key phrase wins.
export function matchFaq(knowledge, normalizedText) {
  let best = null;
  for (const faq of knowledge.faqs) {
    if (!faq.active) continue;
    for (const keyword of faq.keywords) {
      const k = normalizeArabic(keyword);
      if (k.length >= 3 && normalizedText.includes(k) && (!best || k.length > best.length)) best = { faq, length: k.length };
    }
  }
  return best?.faq || null;
}

// The answer for one topic, or null when staff have not written it.
export async function infoAnswer(topic, { now = new Date(), db = prisma } = {}) {
  const k = await getKnowledge(db);
  const branches = k.branches.filter((b) => b.active);
  if (topic === "offers") {
    const offers = k.offers.filter((o) => offerIsValid(o, now));
    return { title: "🎁 العروض", text: offers.length ? offers.map(offerLine).join("\n") : "ما في عروض سارية حالياً. لو عايز تعرف أسعار خدمة معيّنة اكتب اسمها." };
  }
  if (topic === "about") {
    const offered = SERVICES.filter((s) => k.services[s.key]).map((s) => s.title);
    const text = [k.info.about, offered.length ? `خدماتنا:\n${offered.join("\n")}` : ""].filter(Boolean).join("\n\n");
    return text ? { title: "🌿 نسائم الحرمين للسفر والسياحة", text: `${text}\n\nاكتب اسم الخدمة البتحتاجها وأرد عليك بالتفاصيل.` } : null;
  }
  const meta = INFO_TOPICS.find((t) => t.key === topic);
  if (!meta) return null;
  const extra = {
    location: branches.map((b) => `📍 ${b.name}${b.city ? ` (${b.city})` : ""}${b.address ? `: ${b.address}` : ""}${b.mapUrl ? `\n${b.mapUrl}` : ""}`),
    contact: branches.filter((b) => b.phone || b.whatsapp).map((b) => `☎️ ${b.name}: ${[b.phone, b.whatsapp && `واتساب ${b.whatsapp}`].filter(Boolean).join(" — ")}`),
    workingHours: branches.filter((b) => b.hours).map((b) => `🕘 ${b.name}: ${b.hours}`),
  }[topic] || [];
  const text = [k.info[topic], extra.join("\n")].filter(Boolean).join("\n");
  return text ? { title: meta.title, text } : null;
}
