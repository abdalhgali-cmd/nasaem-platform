// Is the uploaded photo the kind of document that was asked for? Decided from
// the printed words of the page only; no personal detail is extracted or kept.
//
//   RECOGNIZED    the page says it is a passport / a residence permit
//   UNCERTAIN     a page of text that says neither: staff look at it
//   NOT_CHECKED   a PDF, or the reader was busy or off: staff look at it
//   refused       no page of text (a selfie, a scene, a page too blurred to
//                 read), or clearly the other document: the customer is asked
//                 for a replacement before anything is stored
import { createHash } from "crypto";
import fs from "fs/promises";
import { isFeatureEnabled } from "../feature-flags/feature-flags.service.js";
import { readImageDimensions } from "../passport-ocr/passport-ocr.service.js";
import { FEW_WORDS, readImageText } from "./text-reader.js";

export const DOCUMENT_NAMES = Object.freeze({ PASSPORT: "صفحة بيانات جواز السفر", RESIDENCE_PERMIT: "الإقامة (هوية مقيم)" });
const MIN_LONG_SIDE = 300;

/** What a requirement asks for, or null when any file will do. */
export function expectedDocument(requirement) {
  if (!requirement || (requirement.type || "DOCUMENT") !== "DOCUMENT") return null;
  const key = String(requirement.attachmentType || "");
  const text = `${key} ${requirement.name || ""}`;
  if (/photo|portrait|صورة شخصية|الصورة الشخصية/i.test(key) || /صورة شخصية|الصورة الشخصية/.test(text)) return null;
  const passport = /passport|جواز/i.test(text);
  const permit = /residence|iqama|إقامة|اقامة/i.test(text);
  if (passport === permit) return null; // neither, or «جواز أو إقامة»: both are fine
  return passport ? "PASSPORT" : "RESIDENCE_PERMIT";
}

const plain = (text) => String(text || "").replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "").replace(/[أإآ]/g, "ا").replace(/ـ/g, "").toUpperCase();

export function documentSigns(rawText) {
  const text = plain(rawText);
  const compact = text.replace(/[ \t]/g, "");
  return {
    PASSPORT: /\bPASS?E?PORTE?\b|PASAPORT|جواز/.test(text) || /^P[<KC][A-Z]{3}[A-Z<]{6,}/m.test(compact) || /^[A-Z0-9<]{9}[0-9O][A-Z]{3}[0-9O]{7}[MF<][0-9O]{7}/m.test(compact),
    RESIDENCE_PERMIT: /RESIDENT\s+IDENTITY|RESIDENCE\s+PERMIT|IQAMA|هوية\s*مقيم|رخصة\s*(ال)?اقامة|بطاقة\s*(ال)?اقامة/.test(text)
      || (/وزارة\s*الداخلية|MINISTRY\s+OF\s+INTERIOR/.test(text) && /(^|\D)2\d{9}(\D|$)/.test(text)),
  };
}

/** Pure verdict: "RECOGNIZED" | "UNCERTAIN" | "WRONG_DOCUMENT" | "NOT_A_DOCUMENT". */
export function judgeDocument(expected, { text, solidWords }) {
  const signs = documentSigns(text);
  if (signs[expected]) return "RECOGNIZED";
  if (Object.values(signs).some(Boolean)) return "WRONG_DOCUMENT";
  return solidWords < FEW_WORDS ? "NOT_A_DOCUMENT" : "UNCERTAIN";
}

const MESSAGES = {
  NOT_A_DOCUMENT: (name) => `لم نجد في الصورة ${name} بشكل مقروء. تأكد أنها الوثيقة نفسها وليست صورة شخصية، وأن الصورة واضحة وكاملة، ثم أعد تصويرها. ويمكنك رفعها ملف PDF لتراجعها الوكالة.`,
  WRONG_DOCUMENT: (name) => `الصورة لوثيقة أخرى. المطلوب هنا: ${name}.`,
  IMAGE_UNREADABLE: (name) => `تعذّر قراءة الصورة؛ قد تكون تالفة أو صغيرة جدًا. أعد تصوير ${name} بوضوح.`,
};

// A picture judged when the customer chose it is not read again when they send
// it. Only its fingerprint and the verdict are kept, in memory.
const VERDICTS = new Map();
const MAX_VERDICTS = 500;
async function verdictOf(expected, image, read) {
  const key = `${expected}:${createHash("sha256").update(image).digest("hex")}`;
  if (!VERDICTS.has(key)) {
    const verdict = judgeDocument(expected, await read(image));
    if (VERDICTS.size >= MAX_VERDICTS) VERDICTS.delete(VERDICTS.keys().next().value);
    VERDICTS.set(key, verdict);
  }
  return VERDICTS.get(key);
}

/**
 * { check } to store with the document, { refusal: { code, message } } when the
 * customer must send another file, or {} when this requirement is not checked.
 */
export async function checkDocumentType(requirement, file, { read = readImageText } = {}) {
  const expected = expectedDocument(requirement);
  if (!expected || !(await isFeatureEnabled("DOCUMENT_TYPE_CHECK"))) return {};
  const keep = (result) => ({ check: { expected, result } });
  if (!String(file.mimetype || "").startsWith("image/")) return keep("NOT_CHECKED");
  const refuse = (reason) => ({ refusal: { code: "DOCUMENT_NOT_ACCEPTED", reason, expected, message: MESSAGES[reason](DOCUMENT_NAMES[expected]) } });
  const image = file.buffer || (await fs.readFile(file.path));
  const size = readImageDimensions(image);
  if (!size || Math.max(size.width, size.height) < MIN_LONG_SIDE) return refuse("IMAGE_UNREADABLE");
  let verdict;
  try {
    verdict = await verdictOf(expected, image, read);
  } catch {
    return keep("NOT_CHECKED");
  }
  return ["RECOGNIZED", "UNCERTAIN"].includes(verdict) ? keep(verdict) : refuse(verdict);
}
