// What «نسيم» could learn from redacted past chats. Everything returned here
// is a suggestion (status PENDING) for a manager; nothing is used until
// approved.
//
// - FAQ: questions customers asked in two or more chats, with the agency's
//   usual answer (prices removed and kept apart as historical).
// - EXAMPLE: a staff reply the customer accepted («تمام، شكراً», «احجز»).
// - PROCEDURE: the steps staff repeat for a service (documents, payment…).
// - STYLE: how the agency's staff write (greetings, closings, phrases,
//   Sudanese words, reply length and speed).
// - WARNING: a reply the customer corrected or complained about, answers
//   that contradict each other or «معرفة نسيم», and old information.
import { understandWithRules, normalizeArabic } from "../dialect.js";
import { SERVICE_KEYS } from "../knowledge.js";
import { buildIndex, search, similarity, tokens } from "./retrieval.js";

export const HISTORICAL_PRICE = "[سعر تاريخي]";
export const OLD_AFTER_DAYS = 180;
const CURRENCY = "(ج\\.?\\s?س|جنيه(?:\\s*(?:سوداني|مصري))?|الف|ألف|مليون|ريال(?:\\s*(?:سعودي|عماني))?|سعودي|درهم|دولار|sar|usd|aed|omr|egp|sdg|\\$)";
const PRICE_AFTER = new RegExp(`(\\d{1,3}(?:[,.]\\d{3})+|\\d+(?:\\.\\d+)?)\\s*${CURRENCY}`, "gi");
const PRICE_BEFORE = new RegExp(`${CURRENCY}\\s*(\\d{1,3}(?:[,.]\\d{3})+|\\d+(?:\\.\\d+)?)`, "gi");
const BIG_NUMBER = /(?<![\d/.:-])\d{1,3}(?:,\d{3}){1,3}(?![\d/:])/g;
const POSITIVE = /(^|\s)(تمام|شكرا|شكرًا|مشكور|مشكورين|تسلم|تسلمي|تسلمو|ممتاز|كويس|اوكي|اوك|ok|okay|جزاك|ربنا يخليك|الله يخليك|احجز|احجزي|احجزو|حجزلي|ابشر|خلاص اتفقنا|اتفقنا|مفهوم|فهمت|واضح)(\s|$|[!.,؟?])/i;
const CORRECTION = /(غلط|خطا|خطأ|ما صاح|ما صحيح|مش صحيح|ما كده|ما كدا|قلت لي|قلتو لي|قلتوا لي|كلامك|الكلام ده|الكلام دا|انتو قلتو|اختلف|مختلف عن|زاد السعر|السعر اتغير|ليه السعر|اتاخرتو|اتأخرتو|ما وصل|ما وصلت|ما وصلتني|نصب|شكوى|زعلان|مستاء)/;
const PROCEDURE = /(المطلوب|مطلوب|الاوراق|الأوراق|المستندات|مستندات|صوره|صورة|الجواز|جواز|ارسل|أرسل|رسل|ابعت|ابعث|الخطوات|خطوات|بعد كده|بعد كدا|بعدها|الدفع|ادفع|التحويل|حول|عربون|مقدم|الحجز بيكون|بنحجز|بنستخرج|التسليم|بتستلم|مده|مدة|بتاخد|بياخد|يوم عمل|ايام عمل|أيام عمل)/;
const DIALECT = ["داير", "دايرين", "عايز", "عاوز", "شنو", "كيفن", "هسي", "هسه", "ياخ", "زول", "ساي", "بكرة", "بكره", "عشان", "ياهو", "كدي", "قروش", "حقك", "حقنا", "بتاع", "ماشي", "تب", "يازول", "اها", "سمح", "طوالي", "شديد", "حبابك", "حبابكم", "مرحب", "الليله", "شفع", "شافع", "نفرين", "تلاته", "واطه", "باكر"];
const EMOJI = /\p{Extended_Pictographic}/u;

const words = (t) => normalizeArabic(t).replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter(Boolean);

// Prices out of a staff answer → kept apart as historical.
export function stripPrices(text, at = null) {
  const prices = [];
  const keep = (amount, currency) => { prices.push({ amount: String(amount), currency: normalizeArabic(currency || "").replace(/\s+/g, " "), at }); return HISTORICAL_PRICE; };
  let out = String(text || "").replace(PRICE_AFTER, (m, amount, currency) => keep(amount, currency));
  out = out.replace(PRICE_BEFORE, (m, currency, amount) => keep(amount, currency));
  out = out.replace(BIG_NUMBER, (m) => keep(m, ""));
  return { text: out.replace(new RegExp(`(${HISTORICAL_PRICE.replace(/[[\]]/g, "\\$&")}\\s*){2,}`, "g"), `${HISTORICAL_PRICE} `).trim(), prices };
}
export const hasPrice = (text) => {
  const t = String(text || "");
  return [PRICE_AFTER, PRICE_BEFORE, BIG_NUMBER].some((re) => { re.lastIndex = 0; const hit = re.test(t); re.lastIndex = 0; return hit; });
};

// A greeting or a thank-you alone is not a question to learn.
function smallTalk(text) {
  const u = understandWithRules(String(text || ""));
  return ["GREETING", "THANKS"].includes(u.intent) && !u.asksPrice && !Object.keys(u.slots || {}).length && tokens(text).length <= 4;
}

export function serviceOf(text) {
  const u = understandWithRules(String(text || ""));
  if (SERVICE_KEYS.includes(u.intent)) return u.intent;
  return null;
}

// Consecutive messages of one side → one turn.
export function turnsOf(messages) {
  const turns = [];
  for (const m of messages) {
    const last = turns[turns.length - 1];
    if (last && last.role === m.role) { last.text += `\n${m.text}`; last.end = m.at || last.end; } else turns.push({ role: m.role, text: m.text, at: m.at, end: m.at });
  }
  return turns;
}

// Customer question → the staff answer that followed (and what the customer
// said next).
export function pairsOf(conversation) {
  const turns = turnsOf(conversation.messages || []);
  const pairs = [];
  for (let i = 0; i + 1 < turns.length; i += 1) {
    if (turns[i].role !== "CUSTOMER" || turns[i + 1].role !== "STAFF") continue;
    pairs.push({ question: turns[i].text, answer: turns[i + 1].text, at: turns[i + 1].at || turns[i].at, next: turns[i + 2]?.role === "CUSTOMER" ? turns[i + 2].text : "", index: i, conversationId: conversation.id, firstGap: minutes(turns[i].end, turns[i + 1].at) });
  }
  return pairs;
}
function minutes(a, b) {
  if (!a || !b) return null;
  const d = (new Date(b) - new Date(a)) / 60000;
  return d >= 0 && d < 7 * 24 * 60 ? d : null;
}

export function conversationService(conversation) {
  const counts = new Map();
  for (const m of conversation.messages || []) {
    const s = serviceOf(m.text);
    if (s) counts.set(s, (counts.get(s) || 0) + (m.role === "CUSTOMER" ? 2 : 1));
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || null;
}

const cleanQuestion = (q) => q.split("\n").map((l) => l.trim()).filter(Boolean).sort((a, b) => (serviceOf(b) ? 1 : 0) - (serviceOf(a) ? 1 : 0) || b.length - a.length)[0]?.slice(0, 200) || q.slice(0, 200);
const usable = (t) => t && !/\[(رقم|بريد|رابط|اسم|تاريخ ميلاد)/.test(t);

function medoid(texts) {
  if (texts.length <= 2) return 0;
  const index = buildIndex(texts.map((text) => ({ text })));
  let best = 0; let bestScore = -1;
  texts.forEach((t, i) => {
    const score = search(index, t, { limit: texts.length }).reduce((n, r) => n + r.score, 0);
    if (score > bestScore) { best = i; bestScore = score; }
  });
  return best;
}

// Key phrases for «معرفة نسيم»'s FAQ matcher (a phrase found in a message
// answers it): two-word phrases shared by the questions first, then
// distinctive words of 4+ letters. Staff can edit them before approving.
const GENERIC = new Set(["عايز", "داير", "دايرين", "عاوز", "عايزين", "ممكن", "عندكم", "السلام", "عليكم", "سمحت", "شنو", "الله", "تمام", "بتاع", "كيفن", "عشان", "لوسمحت", "بالظبط", "بالضبط", "حاجه", "كده", "طيب", "يعني", "انتو"]);
function keywordsFor(questions) {
  const words2 = (q) => words(q).filter((w) => w.length >= 3 && !GENERIC.has(w));
  const need = Math.max(2, Math.ceil(questions.length / 2));
  const bigrams = new Map(); const singles = new Map();
  for (const q of questions) {
    const w = words2(q);
    for (const b of new Set(w.slice(0, -1).map((x, i) => `${x} ${w[i + 1]}`))) bigrams.set(b, (bigrams.get(b) || 0) + 1);
    for (const x of new Set(w.filter((y) => y.length >= 4))) singles.set(x, (singles.get(x) || 0) + 1);
  }
  const shared = (map, min) => [...map.entries()].filter(([, n]) => n >= min).sort((a, b) => b[1] - a[1] || b[0].length - a[0].length).map(([k]) => k);
  const out = [...shared(bigrams, need), ...shared(singles, need)];
  if (!out.length && questions.length === 1) out.push(...words2(questions[0]).filter((x) => x.length >= 4).slice(0, 2));
  return [...new Set(out)].slice(0, 5);
}

// conversations: redacted TRAIN conversations [{ id, messages }].
// knowledge: the current «معرفة نسيم» (to flag answers that contradict it).
export function extractCandidates(conversations, { knowledge = null, now = new Date(), maxExamples = 60 } = {}) {
  const pairs = conversations.flatMap((c) => {
    const service = conversationService(c);
    return pairsOf(c).map((p) => {
      const asked = serviceOf(p.question);
      return { ...p, asked, service: asked || serviceOf(p.answer) || service };
    });
  }).filter((p) => tokens(p.question).length >= 2 && p.answer.trim().length >= 4 && !smallTalk(p.question));
  const newest = conversations.flatMap((c) => c.messages.map((m) => m.at)).filter(Boolean).sort().pop();
  const reference = newest ? new Date(newest) : now;
  const items = [];

  // --- FAQ clusters: similar questions from different chats.
  const index = buildIndex(pairs.map((p) => ({ text: p.question })));
  const clusters = [];
  pairs.forEach((p, i) => {
    let home = null; let best = 0;
    for (const c of clusters) {
      // Group by what the customer asked about: two chats may answer the
      // same question in different words, so the answer must not split them.
      if (c.asked !== p.asked) continue;
      const score = cosineOf(index, i, c.rep);
      if (score > best) { best = score; home = c; }
    }
    if (home && best >= 0.45) home.members.push(i);
    else clusters.push({ rep: i, asked: p.asked, members: [i] });
  });
  for (const c of clusters) {
    const counts = new Map();
    for (const i of c.members) if (pairs[i].service) counts.set(pairs[i].service, (counts.get(pairs[i].service) || 0) + 1);
    c.service = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  }
  const inFaq = new Set();
  for (const cluster of clusters) {
    const members = cluster.members.map((i) => pairs[i]);
    const chats = new Set(members.map((m) => m.conversationId));
    if (chats.size < 2) continue;
    members.forEach((m) => inFaq.add(m));
    const answers = members.map((m) => ({ ...stripPrices(m.answer, m.at), at: m.at, next: m.next }));
    const pick = medoid(answers.map((a) => a.text));
    const questions = members.map((m) => cleanQuestion(m.question));
    const flags = [];
    const prices = answers.flatMap((a) => a.prices).slice(0, 20);
    if (prices.length) flags.push("HISTORICAL_PRICE");
    if (new Set(prices.map((p) => `${p.amount} ${p.currency}`)).size > 1) flags.push("PRICES_CHANGED");
    const latest = answers.map((a) => a.at).filter(Boolean).sort().pop();
    if (latest && (reference - new Date(latest)) / 86_400_000 > OLD_AFTER_DAYS) flags.push("OLD");
    if (answers.length >= 3) {
      const mean = answers.reduce((n, a) => n + similarity(a.text, answers[pick].text), 0) / answers.length;
      if (mean < 0.25) flags.push("CONFLICTING_ANSWERS");
    }
    const corrected = members.filter((m) => CORRECTION.test(normalizeArabic(m.next))).length;
    if (corrected) flags.push("CUSTOMER_OBJECTED");
    const topic = understandWithRules(questions[0]).infoTopic;
    if (topic && knowledge?.info?.[topic] && similarity(answers[pick].text, knowledge.info[topic]) < 0.15) flags.push("DIFFERS_FROM_KNOWLEDGE");
    if (cluster.service && knowledge?.services && knowledge.services[cluster.service] === false) flags.push("SERVICE_DISABLED");
    items.push({
      kind: "FAQ", service: cluster.service, frequency: chats.size,
      question: questions[medoid(questions)], answer: answers[pick].text.slice(0, 1500), keywords: keywordsFor(questions),
      flags, historicalPrices: prices.length ? prices : null,
      details: { askedAs: [...new Set(questions)].slice(0, 8), answers: answers.length, corrected, topic: topic || null, latestAnswerAt: latest || null },
    });
  }

  // --- Examples: replies the customer accepted.
  const examples = pairs.filter((p) => !inFaq.has(p) && POSITIVE.test(normalizeArabic(p.next)) && !CORRECTION.test(normalizeArabic(p.next))
    && !hasPrice(p.answer) && usable(p.answer) && usable(p.question) && p.answer.length >= 15 && p.answer.length <= 700);
  const chosen = [];
  for (const p of examples.sort((a, b) => b.answer.length - a.answer.length)) {
    if (chosen.length >= maxExamples) break;
    if (chosen.some((c) => similarity(c.question, p.question) >= 0.6)) continue;
    chosen.push(p);
  }
  for (const p of chosen) {
    items.push({ kind: "EXAMPLE", service: p.service, question: cleanQuestion(p.question), answer: p.answer.trim(), keywords: keywordsFor([p.question]), frequency: 1, flags: [], details: { acceptedWith: p.next.slice(0, 80), at: p.at } });
  }

  // --- Procedures: steps staff repeat per service.
  const byService = new Map();
  for (const c of conversations) {
    const service = conversationService(c);
    if (!service) continue;
    const seen = new Set();
    const staff = c.messages.filter((m) => m.role === "STAFF");
    staff.forEach((m, position) => {
      for (const line of m.text.split(/\n|(?<=[.!؟?])\s+|•|^-\s/)) {
        const l = line.replace(/^[\s\-*•\d.)]+/, "").trim();
        if (l.length < 8 || l.length > 220 || !PROCEDURE.test(normalizeArabic(l)) || !usable(l)) continue;
        const key = normalizeArabic(stripPrices(l).text);
        if (seen.has(key)) continue;
        seen.add(key);
        const list = byService.get(service) || new Map();
        const entry = list.get(key) || { text: stripPrices(l).text, chats: 0, position: 0 };
        entry.chats += 1; entry.position += position / Math.max(1, staff.length);
        list.set(key, entry);
        byService.set(service, list);
      }
    });
  }
  for (const [service, list] of byService) {
    const steps = [...list.values()].filter((s) => s.chats >= 2);
    const merged = [];
    for (const s of steps.sort((a, b) => b.chats - a.chats)) if (!merged.some((m) => similarity(m.text, s.text) >= 0.6)) merged.push(s);
    if (!merged.length) continue;
    const ordered = merged.slice(0, 10).sort((a, b) => a.position / a.chats - b.position / b.chats);
    items.push({ kind: "PROCEDURE", service, question: null, answer: ordered.map((s) => `- ${s.text}`).join("\n"), keywords: [], frequency: Math.max(...ordered.map((s) => s.chats)), flags: ordered.some((s) => s.text.includes(HISTORICAL_PRICE)) ? ["HISTORICAL_PRICE"] : [], details: { steps: ordered.map((s) => ({ text: s.text, chats: s.chats })) } });
  }

  // --- Warnings: replies the customer corrected (outside FAQ clusters).
  const objected = pairs.filter((p) => !inFaq.has(p) && CORRECTION.test(normalizeArabic(p.next))).slice(0, 30);
  for (const p of objected) {
    const { text, prices } = stripPrices(p.answer, p.at);
    items.push({ kind: "WARNING", service: p.service, question: cleanQuestion(p.question), answer: text.slice(0, 1000), keywords: [], frequency: 1, flags: ["CUSTOMER_OBJECTED"], historicalPrices: prices.length ? prices : null, details: { customerSaid: p.next.slice(0, 300), at: p.at } });
  }

  // --- Style of the agency's staff.
  items.push(styleOf(conversations));
  return { items, pairs: pairs.length, clusters: clusters.length };
}

function cosineOf(index, i, j) {
  const a = index.vectors[i]; const b = index.vectors[j];
  let dot = 0;
  for (const [k, x] of a.w) { const y = b.w.get(k); if (y) dot += x * y; }
  return dot / (a.norm * b.norm);
}

export function styleOf(conversations) {
  const staff = []; const customers = [];
  const openings = new Map(); const closings = new Map(); const phrases = new Map(); const dialect = new Map();
  const gaps = [];
  const bump = (map, key) => key && map.set(key, (map.get(key) || 0) + 1);
  for (const c of conversations) {
    const turns = turnsOf(c.messages);
    const staffTurns = turns.filter((t) => t.role === "STAFF");
    if (staffTurns[0]) bump(openings, staffTurns[0].text.split("\n")[0].replace(/\[[^\]]+\]/g, "").trim().slice(0, 60));
    if (staffTurns.length > 1) bump(closings, staffTurns[staffTurns.length - 1].text.split("\n").pop().replace(/\[[^\]]+\]/g, "").trim().slice(0, 60));
    pairsOf(c).forEach((p) => p.firstGap !== null && gaps.push(p.firstGap));
    for (const m of c.messages) {
      (m.role === "STAFF" ? staff : customers).push(m.text);
      const w = words(m.text);
      for (const d of DIALECT) if (w.includes(normalizeArabic(d))) bump(dialect, d);
      if (m.role === "STAFF") for (let i = 0; i + 2 <= w.length; i += 1) if (w[i].length > 2 && w[i + 1].length > 2) bump(phrases, `${w[i]} ${w[i + 1]}`);
    }
  }
  const top = (map, n, min = 2) => [...map.entries()].filter(([, c]) => c >= min).sort((a, b) => b[1] - a[1]).slice(0, n).map(([text, count]) => ({ text, count }));
  gaps.sort((a, b) => a - b);
  const details = {
    staffMessages: staff.length, customerMessages: customers.length,
    averageStaffLength: staff.length ? Math.round(staff.reduce((n, t) => n + t.length, 0) / staff.length) : 0,
    staffEmojiShare: staff.length ? Math.round((staff.filter((t) => EMOJI.test(t)).length / staff.length) * 100) : 0,
    medianReplyMinutes: gaps.length ? Math.round(gaps[Math.floor(gaps.length / 2)]) : null,
    openings: top(openings, 5), closings: top(closings, 5), phrases: top(phrases, 15, 3), dialect: top(dialect, 20, 1),
  };
  const summary = [
    `رسائل الموظفين: ${details.staffMessages} — العملاء: ${details.customerMessages}`,
    `متوسط طول رد الموظف: ${details.averageStaffLength} حرف، ردود فيها إيموجي: ${details.staffEmojiShare}%`,
    details.medianReplyMinutes !== null ? `زمن الرد الوسيط: ${details.medianReplyMinutes} دقيقة` : "",
    details.openings.length ? `افتتاحيات شائعة: ${details.openings.map((o) => `«${o.text}»`).join("، ")}` : "",
    details.dialect.length ? `كلمات سودانية متكررة: ${details.dialect.slice(0, 10).map((d) => d.text).join("، ")}` : "",
  ].filter(Boolean).join("\n");
  return { kind: "STYLE", service: null, question: "أسلوب موظفي الوكالة", answer: summary, keywords: [], frequency: conversations.length, flags: [], details };
}
