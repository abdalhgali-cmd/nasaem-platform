// Removes personal and sensitive data from imported chats before anything is
// stored, and tells staff messages from customer messages.
//
// Removed: phone numbers, emails, links, passport / national ID / bank
// account / card numbers, dates of birth, the participants' names (replaced
// by their role) and a name the customer gives («اسمي …»). Prices, dates of
// travel and places stay: they are what «نسيم» learns from (prices only as
// historical, see extract.js).
import { normalizeArabic } from "../dialect.js";

export const PLACEHOLDERS = Object.freeze({
  phone: "[رقم هاتف]", email: "[بريد]", url: "[رابط]", passport: "[رقم جواز]", nationalId: "[رقم وطني]",
  account: "[رقم حساب]", card: "[رقم بطاقة]", birth: "[تاريخ ميلاد]", name: "[اسم]", staff: "[الموظف]", customer: "[العميل]",
});

const RULES = [
  ["email", /[\w.+-]+@[\w-]+(\.[\w-]+)+/g],
  ["url", /\b(https?:\/\/|www\.)\S+/gi],
  // A passport or ID number named as such, whatever its shape.
  ["passport", /((?:رقم\s*)?(?:ال)?جواز(?:\s*(?:السفر|سفر))?(?:\s*رقم)?|passport(?:\s*(?:no\.?|number|#))?)\s*[:：-]?\s*([A-Z]{0,2}\s?\d[\d\s]{4,12}\d)/gi, (m, label) => `${label} ${PLACEHOLDERS.passport}`],
  ["nationalId", /((?:ال)?رقم\s*(?:ال)?وطني|national\s*id|(?:ال)?بطاقه\s*(?:القوميه|الشخصيه)|(?:ال)?بطاقة\s*(?:القومية|الشخصية))\s*[:：-]?\s*(\d[\d\s-]{4,18}\d)/gi, (m, label) => `${label} ${PLACEHOLDERS.nationalId}`],
  ["account", /((?:رقم\s*)?(?:ال)?حساب(?:\s*بنكك)?|بنكك|iban|account(?:\s*(?:no\.?|number))?)\s*[:：-]?\s*([A-Z]{2}\d{2}[\dA-Z\s]{8,30}|\d[\d\s-]{5,24}\d)/gi, (m, label) => `${label} ${PLACEHOLDERS.account}`],
  ["birth", /((?:تاريخ\s*(?:ال)?ميلاد(?:ه|ي|ها)?|مواليد|date of birth|dob))\s*[:：-]?\s*(\d{1,4}[/.-]\d{1,2}[/.-]\d{1,4}|\d{4})/gi, (m, label) => `${label} ${PLACEHOLDERS.birth}`],
  // Passport-shaped tokens without a label (Sudan: P + 8 digits, A/B + 7…).
  ["passport", /\b[A-Z]{1,2}\d{7,9}\b/g],
  // Card numbers: 13–19 digits, maybe grouped.
  ["card", /\b(?:\d[ -]?){13,19}\b/g],
  // Phone numbers: 9+ digits (with +, spaces or dashes), never a price with
  // thousands separators.
  ["phone", /(?<![\d,.])\+?(?:\d[\s-]?){8,14}\d(?![\d,.])/g],
];

// The customer's own name when given: «اسمي محمد احمد», «معاك محمد».
const GIVEN_NAME = /((?:^|\s)(?:اسمي|إسمي|انا اسمي|الاسم|اسم المسافر|my name is)\s*[:：-]?\s*)([؀-ۿA-Za-z]+(?:\s+[؀-ۿA-Za-z]+){0,3})/gi;

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function redactText(text, { names = [] } = {}) {
  let out = String(text ?? "");
  let count = 0;
  for (const [key, re, replace] of RULES) {
    out = out.replace(re, (...args) => { count += 1; return replace ? replace(...args) : PLACEHOLDERS[key]; });
  }
  out = out.replace(GIVEN_NAME, (m, lead) => { count += 1; return `${lead}${PLACEHOLDERS.name}`; });
  // Participants' names (and their first names, 3+ letters) wherever they
  // appear in the text.
  const words = new Set();
  for (const name of names) {
    const n = String(name || "").replace(/[+\d\s-]{7,}/g, "").trim();
    if (n.length >= 3) words.add(n);
    for (const part of n.split(/\s+/)) if (part.length >= 3 && !/^(ال|عبد|ابو|أبو|بن|ود|نسائم|الحرمين|travel|agency)$/i.test(part)) words.add(part);
  }
  for (const word of [...words].sort((a, b) => b.length - a.length)) {
    const re = new RegExp(`(^|[^\\p{L}])${escape(word)}(?=$|[^\\p{L}])`, "giu");
    out = out.replace(re, (m, lead) => { count += 1; return `${lead}${PLACEHOLDERS.name}`; });
  }
  return { text: out, count };
}

// True when a text still holds something the redaction removes (used by the
// leak tests and as a last check before anything is shown or stored).
export function looksPersonal(text) {
  const t = String(text || "");
  return RULES.some(([, re]) => { re.lastIndex = 0; const hit = re.test(t); re.lastIndex = 0; return hit; });
}

const AGENCY_MARK = /(نسائم|نسايم|الحرمين للسفر|nasaem|travel|tours|سياحه|سياحة|للسفر|وكاله|وكالة|agency)/i;
// Lines only the agency writes.
const STAFF_STYLE = /(اهلا وسهلا بيك في|أهلاً بيك في|معاك .* من|معكم .* من|نسائم الحرمين|السعر (للشخص|بيكون)|المطلوب (صوره|صورة|الجواز)|الاوراق المطلوبه|الأوراق المطلوبة|حولي على|حوّل على|رقم الحساب|بتكون التكلفه|بتكون التكلفة|التذكره بتطلع|التذكرة بتطلع)/;

// Decides who is staff in one conversation. `staffNames`: names or numbers
// the manager typed (as they appear in the export). Then: a sender whose
// name looks like the agency, a sender who writes like the agency, and in a
// two-person chat the other one is the customer. JSON roles win.
export function assignRoles(messages, { staffNames = [] } = {}) {
  const wanted = staffNames.map((s) => normalizeArabic(s).replace(/[\s+-]/g, "")).filter((s) => s.length >= 2);
  const senders = [...new Set(messages.map((m) => m.sender))];
  const roleOf = new Map();
  let guessed = false;
  for (const sender of senders) {
    const key = normalizeArabic(sender).replace(/[\s+-]/g, "");
    if (wanted.some((w) => key.includes(w) || w.includes(key) && key.length >= 4)) roleOf.set(sender, "STAFF");
    else if (AGENCY_MARK.test(sender)) roleOf.set(sender, "STAFF");
  }
  if (![...roleOf.values()].includes("STAFF")) {
    const score = new Map(senders.map((s) => [s, 0]));
    for (const m of messages) if (STAFF_STYLE.test(m.text)) score.set(m.sender, score.get(m.sender) + 1);
    const best = [...score.entries()].sort((a, b) => b[1] - a[1])[0];
    if (best && best[1] > 0) { roleOf.set(best[0], "STAFF"); guessed = true; } else if (senders.length === 2) {
      // Customers usually write first.
      roleOf.set(senders.find((s) => s !== messages[0].sender), "STAFF");
      guessed = true;
    }
  }
  for (const sender of senders) if (!roleOf.has(sender)) roleOf.set(sender, "CUSTOMER");
  const out = messages.map((m) => ({ ...m, role: m.role || roleOf.get(m.sender) }));
  return { messages: out, guessed, hasStaff: out.some((m) => m.role === "STAFF"), hasCustomer: out.some((m) => m.role === "CUSTOMER") };
}

// One conversation → redacted messages [{ role, text, at }] (no sender).
export function redactConversation(messages, { staffNames = [] } = {}) {
  // Names the customer gave («اسمي محمد احمد») are removed wherever they
  // appear later in the chat too («حبابك يا محمد»).
  const given = messages.flatMap((m) => [...String(m.text).matchAll(GIVEN_NAME)].map((x) => x[2]));
  const names = [...new Set([...messages.map((m) => m.sender).filter(Boolean), ...given])].concat(staffNames);
  let redactions = 0;
  const out = messages.map((m) => {
    const { text, count } = redactText(m.text, { names });
    redactions += count;
    return { role: m.role, text: text.slice(0, 4000), at: m.at || null };
  });
  return { messages: out, redactions };
}
