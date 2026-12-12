// Reads WhatsApp chat exports into conversations: the «Export chat» text
// file (Android and iPhone, English or Arabic phone settings), the same file
// inside the exported ZIP, and JSON ([{from, text, time}], {messages: […]},
// {conversations: [{messages: […]}]}, or an array of those). Media lines
// («<Media omitted>», «image omitted», «تم استبعاد الوسائط») and WhatsApp's
// own notices are dropped. Nothing here is stored: the caller redacts first.
import zlib from "node:zlib";

export const MAX_ZIP_ENTRIES = 500;
export const MAX_UNZIPPED_BYTES = 60 * 1024 * 1024;

const ARABIC_DIGITS = "٠١٢٣٤٥٦٧٨٩";
const MARKS = /[‎‏‪-‮⁦-⁩﻿]/g;
const MEDIA = /^(<media omitted>|<.*(omitted|تم استبعاد|محذوف).*>|(image|video|audio|sticker|gif|document|contact card) omitted|.*\.(jpg|jpeg|png|webp|opus|mp4|pdf|vcf) \((file attached|ملف مرفق)\)|<attached: .*>|تم حذف هذه الرسالة|this message was deleted|you deleted this message|null)$/i;
const NOTICE = /^(messages and calls are end-to-end encrypted|الرسائل والمكالمات مشفرة|.*security code (with .* )?changed|تم تغيير رمز الأمان|missed (voice|video) call|مكالمة (صوتية|فيديو) (فائتة|لم يرد عليها)|.* created group|.* changed the subject|disappearing messages|this business uses a secure service|.* is a contact\.?)/i;

// «12/10/2026, 9:15 PM - Name: text», «[10/12/26, 21:15:03] Name: text»,
// «١٠‏/١٢‏/٢٠٢٦ ٩:١٥ م - أحمد: نص».
const LINE = /^\[?(\d{1,4})[/.-](\d{1,2})[/.-](\d{1,4}),?\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([ap]\.?\s?m\.?|ص|م)?\]?\s*(?:-\s*)?([^:]{1,80}?):\s?([\s\S]*)$/i;
const SYSTEM_LINE = /^\[?(\d{1,4})[/.-](\d{1,2})[/.-](\d{1,4}),?\s+\d{1,2}:\d{2}/;

const clean = (s) => String(s ?? "").replace(MARKS, "").replace(/[٠-٩]/g, (d) => ARABIC_DIGITS.indexOf(d)).replace(/\r/g, "");

function toDate(parts, order) {
  let [a, b, c] = parts.map(Number);
  let year; let month; let day;
  if (String(parts[0]).length === 4) [year, month, day] = [a, b, c];
  else { year = c < 100 ? 2000 + c : c; [day, month] = order === "MDY" ? [b, a] : [a, b]; }
  return { year, month, day };
}

export function parseWhatsAppText(text, { fileName = "chat.txt" } = {}) {
  const lines = clean(text).split("\n");
  const raw = [];
  for (const line of lines) {
    const m = line.match(LINE);
    if (m) {
      raw.push({ d: [m[1], m[2], m[3]], h: Number(m[4]), min: Number(m[5]), s: Number(m[6] || 0), ampm: (m[7] || "").toLowerCase().replace(/[.\s]/g, ""), sender: m[8].trim(), text: m[9] });
    } else if (SYSTEM_LINE.test(line)) {
      raw.push(null); // a WhatsApp notice: closes the previous message
    } else if (raw.length && raw[raw.length - 1]) {
      raw[raw.length - 1].text += `\n${line}`;
    }
  }
  const messages = raw.filter(Boolean);
  // Day/month order: a first number above 12 means day first; a second
  // above 12 means month first; otherwise day first (Sudan).
  const order = messages.some((m) => String(m.d[0]).length < 4 && Number(m.d[1]) > 12) && !messages.some((m) => Number(m.d[0]) > 12) ? "MDY" : "DMY";
  const out = [];
  for (const m of messages) {
    const body = m.text.trim();
    if (!body || MEDIA.test(body) || (NOTICE.test(body) && body.length < 200)) continue;
    const { year, month, day } = toDate(m.d, order);
    let hour = m.h;
    if ((m.ampm === "pm" || m.ampm === "م") && hour < 12) hour += 12;
    if ((m.ampm === "am" || m.ampm === "ص") && hour === 12) hour = 0;
    const at = new Date(Date.UTC(year, month - 1, day, hour, m.min, m.s));
    out.push({ sender: m.sender, text: body, at: Number.isNaN(at.getTime()) ? null : at.toISOString() });
  }
  return out.length ? [{ label: fileName.replace(/\.(txt|json)$/i, ""), messages: out }] : [];
}

const pick = (o, keys) => keys.map((k) => o?.[k]).find((v) => v !== undefined && v !== null && v !== "");
function jsonMessage(m) {
  if (typeof m !== "object" || !m) return null;
  const text = pick(m, ["text", "body", "message", "content"]);
  const textValue = typeof text === "object" ? text?.body : text;
  if (!textValue || typeof textValue !== "string") return null;
  const sender = String(pick(m, ["from", "sender", "author", "name", "senderName"]) ?? "").trim();
  const role = String(pick(m, ["role", "side", "direction"]) ?? "").toUpperCase();
  const time = pick(m, ["time", "timestamp", "date", "at", "createdAt"]);
  const at = time === undefined ? null : new Date(typeof time === "number" && time < 1e12 ? time * 1000 : /^\d+$/.test(String(time)) && Number(time) < 1e12 ? Number(time) * 1000 : time);
  return {
    sender, text: clean(textValue).trim(),
    role: ["STAFF", "AGENT", "AGENCY", "OUTBOUND", "EMPLOYEE"].includes(role) ? "STAFF" : ["CUSTOMER", "CLIENT", "USER", "INBOUND"].includes(role) ? "CUSTOMER" : null,
    at: at && !Number.isNaN(at.getTime()) ? at.toISOString() : null,
  };
}
export function parseJsonChats(text, { fileName = "chats.json" } = {}) {
  let data;
  try { data = JSON.parse(clean(text)); } catch { throw new ImportError(`${fileName}: ملف JSON غير صالح`); }
  const conversations = [];
  const add = (list, label) => {
    const messages = (Array.isArray(list) ? list : []).map(jsonMessage).filter((m) => m && m.text && !MEDIA.test(m.text));
    if (messages.length) conversations.push({ label: String(label || `${fileName.replace(/\.json$/i, "")} ${conversations.length + 1}`).slice(0, 80), messages });
  };
  const visit = (node, label) => {
    if (Array.isArray(node)) {
      if (node.some((x) => Array.isArray(x) || Array.isArray(x?.messages))) node.forEach((x, i) => visit(x, x?.label || x?.name || x?.title || `${label || fileName} ${i + 1}`));
      else add(node, label);
    } else if (node && typeof node === "object") {
      if (Array.isArray(node.conversations)) visit(node.conversations, label);
      else if (Array.isArray(node.chats)) visit(node.chats, label);
      else if (Array.isArray(node.messages)) add(node.messages, node.label || node.name || node.title || label);
    }
  };
  visit(data, null);
  return conversations;
}

export class ImportError extends Error {}

// A small ZIP reader (stored and deflated entries) for WhatsApp's export ZIP:
// only .txt and .json entries are read; images, audio and video are skipped
// without being unpacked. Size and entry limits guard against zip bombs.
export function unzipTextEntries(buffer) {
  const buf = Buffer.from(buffer);
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new ImportError("ملف ZIP غير صالح");
  const count = buf.readUInt16LE(eocd + 10);
  let offset = buf.readUInt32LE(eocd + 16);
  if (count > MAX_ZIP_ENTRIES) throw new ImportError(`ملف ZIP فيه أكثر من ${MAX_ZIP_ENTRIES} ملف`);
  const entries = [];
  let total = 0;
  for (let n = 0; n < count; n += 1) {
    if (offset + 46 > buf.length || buf.readUInt32LE(offset) !== 0x02014b50) throw new ImportError("ملف ZIP تالف");
    const method = buf.readUInt16LE(offset + 10);
    const compressed = buf.readUInt32LE(offset + 20);
    const size = buf.readUInt32LE(offset + 24);
    const nameLength = buf.readUInt16LE(offset + 28);
    const extraLength = buf.readUInt16LE(offset + 30);
    const commentLength = buf.readUInt16LE(offset + 32);
    const local = buf.readUInt32LE(offset + 42);
    const name = buf.subarray(offset + 46, offset + 46 + nameLength).toString("utf8");
    offset += 46 + nameLength + extraLength + commentLength;
    if (!/\.(txt|json)$/i.test(name) || name.includes("__MACOSX")) continue;
    total += size;
    if (total > MAX_UNZIPPED_BYTES) throw new ImportError("محتوى ZIP أكبر من المسموح");
    if (buf.readUInt32LE(local) !== 0x04034b50) throw new ImportError("ملف ZIP تالف");
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const data = buf.subarray(start, start + compressed);
    let content;
    if (method === 0) content = data;
    else if (method === 8) content = zlib.inflateRawSync(data, { maxOutputLength: Math.min(size + 1024, MAX_UNZIPPED_BYTES) });
    else continue;
    entries.push({ name: name.split("/").pop(), text: content.toString("utf8") });
  }
  return entries;
}

// Any uploaded file → conversations [{ label, messages: [{ sender, role?, text, at }] }].
export function parseUpload({ originalname = "chat.txt", buffer }) {
  const name = String(originalname);
  if (/\.zip$/i.test(name)) {
    return unzipTextEntries(buffer).flatMap((entry) => parseUpload({ originalname: /^_?chat\.txt$/i.test(entry.name) ? name.replace(/\.zip$/i, ".txt") : entry.name, buffer: Buffer.from(entry.text, "utf8") }));
  }
  const text = Buffer.from(buffer).toString("utf8");
  if (/\.json$/i.test(name)) return parseJsonChats(text, { fileName: name });
  if (/\.txt$/i.test(name)) return parseWhatsAppText(text, { fileName: name });
  throw new ImportError(`${name}: الصيغ المقبولة TXT وZIP وJSON`);
}
