// Pure, offline import preparation. Nothing here writes records, calls an AI
// provider, sends WhatsApp messages, or approves material for retrieval.
import { createHash } from "node:crypto";

export const IMPORT_LIMITS = Object.freeze({ bytes: 2 * 1024 * 1024, messages: 5000, messageChars: 8000 });
export class ImportRejected extends Error {
  constructor(code) { super(code); this.code = code; }
}
const digits = (text) => text.replace(/[٠-٩۰-۹]/g, c => String("٠١٢٣٤٥٦٧٨٩".includes(c) ? "٠١٢٣٤٥٦٧٨٩".indexOf(c) : "۰۱۲۳۴۵۶۷۸۹".indexOf(c)));
const controls = (text) => text.replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "");
const marker = /^(?:<Media omitted>|image omitted|video omitted|audio omitted|تم حذف هذه الرسالة|هذه الرسالة محذوفة|الوسائط غير مدرجة|This message was deleted)$/i;
const price = /(?:\b(?:SDG|SAR|USD|AED|OMR|EGP)\s*[\d][\d,.]*|[\d][\d,.]*\s*(?:SDG|SAR|USD|AED|OMR|EGP|جنيه|ريال|دولار|ج\.س))/gi;

export function sanitizeLearningText(input) {
  let text = digits(controls(String(input)).normalize("NFKC"));
  const flags = new Set();
  const replace = (pattern, value, flag) => { text = text.replace(pattern, () => { flags.add(flag); return value; }); };
  replace(/(?:Bearer\s+\S+|(?:api[_ -]?key|token|password|كلمة\s*المرور|رمز\s*التحقق|OTP)\s*[:=：]\s*\S+)/gi, "[SECRET]", "SECRET");
  replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[EMAIL]", "EMAIL");
  replace(/\b[A-Z]{2}\d{2}[A-Z0-9 ]{10,32}\b/gi, "[BANK_ACCOUNT]", "BANK_ACCOUNT");
  replace(/(?:جواز(?:\s*السفر)?|passport|PNR|booking\s*(?:ref(?:erence)?|code)|رقم\s*الحجز|رقم\s*الحساب|تاريخ\s*الميلاد|date\s*of\s*birth)\s*[:：#=]?\s*[A-Z0-9٠-٩۰-۹/.-]+/gi, "[PERSONAL_IDENTIFIER]", "IDENTIFIER");
  replace(price, "[CURRENT_APPROVED_PRICE]", "HISTORICAL_PRICE");
  // Broad numeric redaction deliberately sacrifices some useful dates and
  // numbers. Unlabelled names/addresses still need human review below.
  replace(/[+＋]?[0-9٠-٩۰-۹](?:[\s().-]*[0-9٠-٩۰-۹]){6,}/g, "[PHONE_OR_IDENTIFIER]", "NUMERIC_IDENTIFIER");
  if (/تجاهل.{0,30}(?:التعليمات|الأوامر)|ignore.{0,30}(?:instructions|previous)|(?:اعرض|أرسل|ارسل).{0,30}(?:مفاتيح|بيانات العملاء)|system\s*prompt/i.test(text)) flags.add("PROMPT_INJECTION");
  return { text, flags: [...flags], privacyStatus: "NEEDS_HUMAN_REVIEW" };
}

function timestamp(rawDate, rawTime, order) {
  const d = digits(rawDate).split(/[/.\-]/).map(Number);
  if (d.length !== 3 || d.some(n => !Number.isInteger(n))) throw new ImportRejected("INVALID_DATE");
  let year, month, day;
  if (d[0] >= 1000) [year, month, day] = d;
  else {
    if (!["DMY", "MDY"].includes(order)) throw new ImportRejected("DATE_ORDER_REQUIRED");
    year = d[2] < 100 ? 2000 + d[2] : d[2];
    [day, month] = order === "DMY" ? d : [d[1], d[0]];
  }
  const value = new Date(Date.UTC(year, month - 1, day));
  if (year < 2000 || year > 2100 || value.getUTCFullYear() !== year || value.getUTCMonth() !== month - 1 || value.getUTCDate() !== day) throw new ImportRejected("INVALID_DATE");
  const t = digits(rawTime).trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM|ص|م)?$/i);
  if (!t) throw new ImportRejected("INVALID_TIME");
  let hour = Number(t[1]);
  const minute = Number(t[2]);
  const second = Number(t[3] || 0);
  if (minute > 59 || second > 59 || hour > 23 || (t[4] && (hour < 1 || hour > 12))) throw new ImportRejected("INVALID_TIME");
  if (t[4]) hour = hour % 12 + (/PM|م/i.test(t[4]) ? 12 : 0);
  // Keep the export's civil timestamp. Do not silently guess its timezone.
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}T${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}:${String(second).padStart(2, "0")}`;
}

function parseText(text, dateOrder) {
  const rows = [];
  for (const line of controls(text).replace(/^\uFEFF/, "").split(/\r?\n/)) {
    const match = line.match(/^(?:\[([^,\]]+),\s*([^\]]+)\]\s*|([^,]+),\s*(.+?)\s+-\s+)(.*)$/);
    if (!match) {
      if (!rows.length && line.trim()) throw new ImportRejected("UNRECOGNIZED_EXPORT");
      if (rows.length) rows.at(-1).text += `\n${line}`;
      continue;
    }
    const at = timestamp(match[1] || match[3], match[2] || match[4], dateOrder);
    const content = match[5];
    const split = content.indexOf(": ");
    rows.push({ at, sender: split < 0 ? null : content.slice(0, split), text: split < 0 ? content : content.slice(split + 2), system: split < 0 });
    if (rows.length > IMPORT_LIMITS.messages) throw new ImportRejected("TOO_MANY_MESSAGES");
  }
  return rows;
}

export function previewConversationImport(buffer, { format = "txt", dateOrder, agencySenders = [] } = {}) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0 || buffer.length > IMPORT_LIMITS.bytes) throw new ImportRejected("INVALID_FILE_SIZE");
  // ZIP requires a separately bounded archive reader, never text decoding.
  if (!new Set(["txt", "json"]).has(format) || buffer.subarray(0, 2).toString() === "PK") throw new ImportRejected("UNSUPPORTED_FORMAT");
  let text;
  try { text = new TextDecoder("utf-8", { fatal: true }).decode(buffer); } catch { throw new ImportRejected("INVALID_ENCODING"); }
  if (text.includes("\0")) throw new ImportRejected("BINARY_CONTENT");
  if (!Array.isArray(agencySenders) || agencySenders.length > 20 || agencySenders.some(s => typeof s !== "string" || s.length > 200)) throw new ImportRejected("INVALID_AGENCY_SENDERS");
  let rows;
  if (format === "txt") rows = parseText(text, dateOrder);
  else {
    let data;
    try { data = JSON.parse(text); } catch { throw new ImportRejected("INVALID_JSON"); }
    // Narrow documented interchange format, not arbitrary provider objects.
    if (!Array.isArray(data?.messages) || data.messages.length > IMPORT_LIMITS.messages) throw new ImportRejected("INVALID_MESSAGES");
    rows = data.messages.map(m => {
      if (!m || typeof m.text !== "string" || typeof m.date !== "string" || typeof m.time !== "string" || (m.sender !== null && typeof m.sender !== "string")) throw new ImportRejected("INVALID_MESSAGE");
      return { at: timestamp(m.date, m.time, dateOrder), sender: m.sender, text: m.text, system: m.sender === null };
    });
  }
  if (!rows.length) throw new ImportRejected("EMPTY_EXPORT");
  const speakers = new Map();
  const confirmed = new Set(agencySenders.map(controls));
  const messages = rows.map((row, i) => {
    if (row.text.length > IMPORT_LIMITS.messageChars || (row.sender && row.sender.length > 200)) throw new ImportRejected("MESSAGE_TOO_LONG");
    if (row.sender && !speakers.has(row.sender)) speakers.set(row.sender, `SPEAKER_${speakers.size + 1}`);
    const safe = sanitizeLearningText(row.text);
    const omitted = marker.test(row.text.trim()) || /<attached:|\(file attached\)/i.test(row.text);
    return { index: i, at: row.at, speaker: row.sender ? speakers.get(row.sender) : "SYSTEM", role: row.system ? "SYSTEM" : confirmed.has(row.sender) ? "AGENCY_STAFF" : "UNCONFIRMED", ...safe, excluded: row.system || omitted, exclusionReason: row.system ? "SYSTEM_MESSAGE" : omitted ? "MEDIA_OR_DELETED" : null };
  });
  return {
    contentHash: createHash("sha256").update(buffer).digest("hex"),
    messages, speakerCount: speakers.size, status: "NEEDS_REVIEW", privacyStatus: "NEEDS_HUMAN_REVIEW",
    eligibleForRetrieval: false, timezone: null,
    warnings: ["UNLABELLED_NAMES_AND_ADDRESSES_REQUIRE_REVIEW", "NO_AUTOMATIC_APPROVAL", "EXPORT_TIMEZONE_UNCONFIRMED"],
  };
}
