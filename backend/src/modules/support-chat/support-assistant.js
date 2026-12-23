// «نسيم» inside the app and the website: the same understanding, approved
// knowledge and published prices as on WhatsApp (whatsapp-bot/dialog.js), plus
// the status of the owner's own requests. It only writes text: it has no way
// to approve a payment, issue, confirm with a supplier, cancel or change data.
// Anything it cannot answer goes to a person.
import fs from "node:fs/promises";
import path from "node:path";
import prisma from "../../config/database.js";
import { SUPPORT_FILE_DIR } from "../../middleware/upload.middleware.js";
import { WORKFLOW_INCLUDE } from "../contact-request-workflow/workflow-lock.js";
import { deriveRequestProgress } from "../contact-request-progress/request-progress.js";
import { aiAllowed, recordStt, sttAllowed } from "../whatsapp-bot/ai.js";
import { botConfig } from "../whatsapp-bot/config.js";
import { normalizeArabic } from "../whatsapp-bot/dialect.js";
import { TEXT, decide } from "../whatsapp-bot/dialog.js";
import { phraseReply, understand } from "../whatsapp-bot/nlu.js";
import { transcribe } from "../whatsapp-bot/transport.js";

// «وين وصل طلبي؟», «حالة الطلب», «متين تطلع التأشيرة».
const STATUS_QUESTION = /(حال[هة]\s*(ال)?(طلب|معامل)|(وين|اين|وصل|شنو|متابع[هة]|اخبار|تفاصيل)\s*.{0,12}(طلبي|طلبنا|معاملتي)|(طلبي|معاملتي)\s*.{0,10}(وين|وصل|لسه|متي|متين)|(متين|متي)\s*.{0,12}(تطلع|تصدر|يطلع|تجهز)\s*.{0,8}(تاشيرتي|التاشيره|الموافقه|تذكرتي|التذكره))/;

const DEPARTMENT_OF_SERVICE = { FLIGHT: "FLIGHT", FERRY: "FERRY", UMRAH: "UMRAH", HAJJ: "UMRAH", VISA: "VISA", SECURITY_APPROVAL: "EGYPT_CLEARANCE", HOTEL: "HOTEL", HONEYMOON: "HOTEL", TOUR: "HOTEL" };
export const departmentOfService = (service) => DEPARTMENT_OF_SERVICE[service] || "SUPPORT";

export const HANDOFF_REASONS = Object.freeze({
  CUSTOMER_ASKED: "طلب العميل موظفًا",
  COMPLAINT: "شكوى",
  BOOKING_REQUEST: "يريد إكمال حجز",
  NOT_UNDERSTOOD: "لم يفهم المساعد الطلب",
  INFO_MISSING: "سؤال لا توجد له إجابة معتمدة",
  NO_CATALOG_ITEM: "لا يوجد سعر معتمد للخدمة",
  ATTACHMENT: "أرسل ملفًا",
  VOICE_NOT_TRANSCRIBED: "رسالة صوتية تحتاج من يسمعها",
  ASSISTANT_OFF: "المساعد الآلي متوقف",
  ASSISTANT_FAILED: "تعذر رد المساعد",
  STAFF_TAKEOVER: "استلمها موظف",
});
export const handoffReasonText = (reason) => (!reason ? null : HANDOFF_REASONS[reason] || (String(reason).startsWith("PRICE_") ? "لا يوجد سعر محدّث للعرض" : "تحتاج موظفًا"));

async function statusReply(conversation) {
  const owner = conversation.customerId ? { customerId: conversation.customerId } : { phoneNormalized: conversation.phoneNormalized };
  const requests = await prisma.contactRequest.findMany({
    where: { organizationId: conversation.organizationId, ...owner, ...(conversation.contactRequestId ? { id: conversation.contactRequestId } : { status: { not: "CLOSED" } }) },
    include: WORKFLOW_INCLUDE, orderBy: { createdAt: "desc" }, take: 5,
  });
  if (!requests.length) return "لا أجد طلبًا مفتوحًا باسمك الآن. إذا قدّمت طلبًا برقم آخر فاكتب «موظف» ليساعدك.";
  const lines = requests.map((r) => `• ${r.visaType?.name || r.serviceRef?.name || r.service || "طلب"} (${r.id.slice(-6)}): ${deriveRequestProgress(r).label}`);
  return `${requests.length > 1 ? "حالة طلباتك الآن:" : "حالة طلبك الآن:"}\n${lines.join("\n")}\n\nالتفاصيل والخطوة التالية في صفحة الطلب.`;
}

/** The text of a voice message, when transcription is configured and within its daily cap. */
export async function transcriptOf(message, config = botConfig()) {
  if (message.kind !== "VOICE" || !message.filePath) return null;
  try {
    const minutes = Math.max(0.25, message.sizeBytes / 1500 / 60);
    if (!(await sttAllowed(config, { minutes }))) return null;
    const bytes = await fs.readFile(path.join(SUPPORT_FILE_DIR, path.basename(message.filePath)));
    const text = await transcribe({ bytes, mimeType: message.mimeType }, config);
    if (text) await recordStt(config, minutes).catch(() => {});
    return text ? text.slice(0, 4000) : null;
  } catch (error) {
    console.warn("[support-chat] voice message not transcribed:", error?.message);
    return null;
  }
}

/** → { reply, intent, slots, handoff?, department?, meta? } */
export async function assistantTurn(conversation, message, { now = new Date(), config = botConfig() } = {}) {
  const previous = conversation.slots || {};
  if (message.kind === "FILE") return { reply: "وصلنا الملف 🙏 سيطّلع عليه موظف ويرد عليك هنا. مستندات الطلب نفسها ارفعها من صفحة الطلب حتى تُراجع في مكانها.", intent: "ATTACHMENT", slots: previous, handoff: "ATTACHMENT" };
  const text = String(message.transcript || message.body || "").trim();
  if (!text) return { reply: "وصلتنا رسالتك الصوتية 🎙️ سيسمعها موظف ويرد عليك هنا. وإذا كتبت سؤالك نصًا أستطيع مساعدتك الآن.", intent: "VOICE_UNREADABLE", slots: previous, handoff: "VOICE_NOT_TRANSCRIBED" };
  if (STATUS_QUESTION.test(normalizeArabic(text))) return { reply: await statusReply(conversation), intent: "ORDER_STATUS", slots: previous };

  // The language model within its caps (ai.js); otherwise the rules alone.
  const day = new Date(now.getTime() + 2 * 3600 * 1000).toISOString().slice(0, 10);
  const calls = previous._ai?.day === day ? Number(previous._ai.calls) || 0 : 0;
  const gate = config.llmEnabled ? await aiAllowed(config, { conversationCalls: calls, now }) : { ok: false };
  const turn = gate.ok ? config : { ...config, llmEnabled: false };
  const { _unknown = 0, _ai, lastQuote, asked, askedTimes, ...known } = previous;
  const understanding = await understand(text, { now, previousSlots: known, config: turn, unknownStreak: _unknown });
  const result = await decide({ understanding, previousSlots: previous, agencyName: config.agencyName, now, unknownStreak: _unknown, welcomedRecently: Boolean(previous._welcomed) });
  let { reply } = result;
  if (turn.llmEnabled && reply && !["INFO", "FAQ"].includes(result.intent)) ({ reply } = await phraseReply({ customerText: text, draft: reply, config: turn }));
  return {
    reply: reply || TEXT.notUnderstood, intent: result.intent, handoff: result.handoff || null,
    department: result.handoff === "COMPLAINT" ? "SUPPORT" : departmentOfService(result.slots?.service),
    slots: { ...result.slots, _welcomed: true, _unknown: result.intent === "UNKNOWN" ? _unknown + 1 : 0, ...(gate.ok ? { _ai: { day, calls: calls + 1 } } : _ai ? { _ai } : {}) },
    // Staff only: what the answer came from.
    meta: { intent: result.intent, ...(result.meta?.learned ? { learned: result.meta.learned } : {}), ...(result.meta?.faq ? { faq: result.meta.faq } : {}) },
  };
}
