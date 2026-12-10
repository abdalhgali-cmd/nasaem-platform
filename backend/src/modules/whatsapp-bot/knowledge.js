// What «نسيم» knows, all of it edited by staff in the admin panel, none of
// it in the code:
// - services and their prices: the existing catalog (Services for Umrah,
//   Hajj, hotels and tour programmes by category; VisaTypes for visas and
//   the Egypt security approval), supplier fares, margins and exchange rates;
// - the agency's information and service policies: one setting
//   (`whatsapp_bot_knowledge`) edited from «معرفة نسيم».
// «نسيم» answers an information question with the stored text only; a topic
// left empty goes to staff, never to a guess.
import prisma from "../../config/database.js";
import { UMRAH_SERVICE_CATEGORIES } from "../requirements/umrah-guarantor.js";

export const KNOWLEDGE_KEY = "whatsapp_bot_knowledge";

// Service catalog categories read for each «نسيم» service. A staff member
// adds a Hajj package, a hotel or a tour by giving it one of these.
export const SERVICE_CATEGORIES = Object.freeze({
  UMRAH: [...UMRAH_SERVICE_CATEGORIES],
  HAJJ: ["hajj", "HAJJ", "hajj_package", "HAJJ_PACKAGE"],
  HOTEL: ["hotel", "hotels", "HOTEL", "hotel_booking"],
  TOUR: ["tour", "tours", "TOUR", "tourism", "tour_package", "TOUR_PACKAGE"],
});

// The information topics, in the order shown to staff.
export const INFO_TOPICS = Object.freeze([
  { key: "about", title: "🌿 عن الوكالة وخدماتها" },
  { key: "workingHours", title: "🕘 مواعيد العمل" },
  { key: "location", title: "📍 العنوان" },
  { key: "contact", title: "☎️ التواصل" },
  { key: "documents", title: "📄 المستندات المطلوبة" },
  { key: "bookingPolicy", title: "📝 طريقة الحجز والدفع" },
  { key: "cancellationPolicy", title: "↩️ الإلغاء والتعديل والاسترداد" },
]);
export const INFO_KEYS = INFO_TOPICS.map((t) => t.key);
export const INFO_MAX_LENGTH = 1500;

export async function getKnowledge(db = prisma) {
  const row = await db.setting.findUnique({ where: { key: KNOWLEDGE_KEY } });
  let stored = {};
  try { stored = row ? JSON.parse(row.value) : {}; } catch { stored = {}; }
  const info = {};
  for (const key of INFO_KEYS) info[key] = typeof stored[key] === "string" ? stored[key] : "";
  return { info, updatedAt: row?.updatedAt || null };
}

export async function saveKnowledge(info, db = prisma) {
  const clean = {};
  for (const key of INFO_KEYS) clean[key] = String(info?.[key] ?? "").trim().slice(0, INFO_MAX_LENGTH);
  const value = JSON.stringify(clean);
  await db.setting.upsert({ where: { key: KNOWLEDGE_KEY }, update: { value }, create: { key: KNOWLEDGE_KEY, value } });
  return getKnowledge(db);
}

// The stored answer for one topic, or null when staff have not written it.
export async function infoAnswer(topic, db = prisma) {
  const meta = INFO_TOPICS.find((t) => t.key === topic);
  if (!meta) return null;
  const { info } = await getKnowledge(db);
  const text = info[topic]?.trim();
  return text ? { title: meta.title, text } : null;
}
