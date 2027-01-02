// Meaning-based search over what «نسيم» may answer from: the FAQs in «معرفة
// نسيم» and the replies managers approved as examples. Runs entirely on the
// server (no outside embedding service: customer text never leaves it, and
// nothing is paid). Arabic is normalized, Sudanese words are mapped to one
// form (داير / عايز / عاوز / ابغى → «want»; تكت / تزكره → «ticket»…),
// prefixes and suffixes are trimmed, and both whole words and letter
// trigrams are weighted by TF-IDF, so «بكم الفيزه» finds «سعر التأشيرة كم».
import prisma from "../../../config/database.js";
import { normalizeArabic } from "../dialect.js";
import { getKnowledge } from "../knowledge.js";

const STOP = new Set(["في", "من", "على", "علي", "الى", "الي", "لي", "ليك", "ليكم", "لو", "يا", "و", "او", "ولا", "انا", "انت", "انتو", "انتم", "هو", "هي", "ده", "دي", "دا", "دى", "هل", "مع", "عن", "بس", "كده", "كدا", "ياخ", "يازول", "زول", "الله", "ان", "اني", "شي", "شيء", "حاجه", "هسي", "هسه", "مافي", "ما", "لا", "تمام", "طيب", "اخي", "اخوي", "استاذ", "لو سمحت", "سمحت", "ممكن", "عندكم", "عندك", "عندي", "بتاع", "حق", "حقت", "بيها", "بيهو", "فيها", "فيهو", "ليها", "ليهو", "رقمي", "ايميل", "الايميل", "جوازي", "the", "a", "is", "to", "of"]);

// Sudanese and common spellings → one word.
const SYNONYMS = [
  [/^(داير|دايره|دايرين|عايز|عايزه|عايزين|عاوز|عاوزه|عاوزين|ابغي|ابغا|ابغى|اريد|ودي|بدي|محتاج|محتاجين)$/, "want"],
  [/^(شنو|شنوه|ايش|ماذا|ماهو|ماهي|وشو)$/, "what"],
  [/^(بكم|كم|قداش|بكام|سعر|سعرها|سعره|اسعار|الاسعار|السعر|تكلفه|التكلفه|تكاليف|قيمه|القيمه|رسوم|الرسوم)$/, "price"],
  [/^(تذكره|تزكره|تذاكر|تزاكر|تكت|تكيت|تكتات|ticket|tickets|حجز طيران)$/, "ticket"],
  [/^(فيزه|فيزا|تاشيره|تاشيرات|visa)$/, "visa"],
  [/^(وين|اين|فين|عنوان|العنوان|عنوانكم|لوكيشن|location)$/, "where"],
  [/^(مكتب|مكان|محل|فرع|فروع|المكتب|المكان|الفرع|الفروع|موقع|branch|office)$/, "office"],
  [/^(متين|متي|امتي|وقت|موعد|مواعيد|دوام|الدوام)$/, "when"],
  [/^(بكره|غدا|بكرا)$/, "tomorrow"],
  [/^(الحين|هسي|هسه|الان|دلوقتي)$/, "now"],
  [/^(اوراق|مستندات|الاوراق|المستندات|اوراقي|مطلوبات|المطلوب|المطلوبات|متطلبات)$/, "documents"],
  [/^(جواز|جوازات|الجواز|باسبور|passport)$/, "passport"],
  [/^(طياره|طيران|رحله|رحلات|flight)$/, "flight"],
  [/^(باخره|بابور|عباره|سفينه|بواخر|بحر|بحري)$/, "ferry"],
  [/^(تقسيط|اقساط|قسط|تابي|تمارا|tabby|tamara)$/, "installment"],
  [/^(ادفع|دفع|الدفع|تحويل|حول|بنكك|كاش|نقدا|كاشي)$/, "pay"],
  [/^(الغاء|الغي|كنسل|استرداد|ارجاع|استرجاع|refund|cancel)$/, "cancel"],
  [/^(اطفال|طفل|شافع|شفع|عيال|صغار)$/, "child"],
  [/^(فندق|فنادق|سكن|اقامه)$/, "hotel"],
  [/^(عمره|العمره|معتمر|نعتمر)$/, "umrah"],
  [/^(حج|الحج|حجه|حاج)$/, "hajj"],
];
const PREFIX = /^(وال|بال|فال|كال|لل|ال|و|ف|ب)(?=..{2})/;
const SUFFIX = /(هما|كما|كم|هم|هن|ها|نا|ات|ين|ون|يه|ه|ي)$/;

export function tokens(text) {
  // Redaction placeholders («[رقم هاتف]») carry no meaning.
  const words = normalizeArabic(String(text ?? "").replace(/\[[^\]]{1,20}\]/g, " ")).replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter(Boolean);
  const out = [];
  for (const word of words) {
    if (STOP.has(word) || word.length < 2) continue;
    const mapped = SYNONYMS.find(([re]) => re.test(word))?.[1];
    if (mapped) { out.push(mapped); continue; }
    let stem = word.replace(PREFIX, "");
    if (stem.length > 4) stem = stem.replace(SUFFIX, "");
    const mappedStem = SYNONYMS.find(([re]) => re.test(stem))?.[1];
    out.push(mappedStem || stem);
  }
  return out;
}

function features(text) {
  const out = new Map();
  const add = (k, w) => out.set(k, (out.get(k) || 0) + w);
  for (const t of tokens(text)) {
    add(`w:${t}`, 1);
    if (/^[a-z]+$/.test(t) || t.length < 4) continue;
    const padded = ` ${t} `;
    for (let i = 0; i + 3 <= padded.length; i += 1) add(`c:${padded.slice(i, i + 3)}`, 0.35);
  }
  return out;
}

// docs: [{ id, text, ... }] → an index you can search with search(index, q).
export function buildIndex(docs) {
  const vectors = docs.map((d) => features(d.text));
  const df = new Map();
  for (const v of vectors) for (const k of v.keys()) df.set(k, (df.get(k) || 0) + 1);
  const n = docs.length + 1;
  const idf = (k) => Math.log(1 + n / (1 + (df.get(k) || 0)));
  const weigh = (v) => {
    const w = new Map();
    let norm = 0;
    for (const [k, tf] of v) { const x = tf * idf(k); w.set(k, x); norm += x * x; }
    return { w, norm: Math.sqrt(norm) || 1 };
  };
  return { docs, vectors: vectors.map(weigh), weigh };
}

export function similarity(a, b) {
  const ia = buildIndex([{ text: a }, { text: b }]);
  return cosine(ia.vectors[0], ia.vectors[1]);
}
function cosine(a, b) {
  let dot = 0;
  const [small, big] = a.w.size < b.w.size ? [a, b] : [b, a];
  for (const [k, x] of small.w) { const y = big.w.get(k); if (y) dot += x * y; }
  return dot / (a.norm * b.norm);
}

export function search(index, query, { limit = 5, min = 0 } = {}) {
  const q = index.weigh(features(query));
  return index.docs.map((doc, i) => ({ doc, score: cosine(q, index.vectors[i]) }))
    .filter((r) => r.score > min).sort((a, b) => b.score - a.score).slice(0, limit);
}

// The answerable knowledge: active FAQs and approved example replies.
export const ANSWER_THRESHOLD = 0.42;
// Rebuilt whenever «معرفة نسيم» or the approved examples change (the key is
// the knowledge version and the examples' count and last update).
let cache = null;
export function invalidateLearnedIndex() { cache = null; }
export async function learnedIndex({ db = prisma } = {}) {
  const knowledge = await getKnowledge(db);
  const stamp = await db.botLearningItem.aggregate({ where: { kind: "EXAMPLE", status: "APPROVED" }, _count: { _all: true }, _max: { updatedAt: true } });
  const key = `${knowledge.version}:${knowledge.updatedAt?.getTime?.() || 0}:${stamp._count._all}:${stamp._max.updatedAt?.getTime?.() || 0}`;
  if (cache?.key === key) return cache.index;
  const examples = stamp._count._all ? await db.botLearningItem.findMany({ where: { kind: "EXAMPLE", status: "APPROVED" }, select: { id: true, question: true, answer: true, service: true, keywords: true }, take: 2000, orderBy: { updatedAt: "desc" } }) : [];
  const docs = [
    ...knowledge.faqs.filter((f) => f.active).map((f) => ({ id: f.id, type: "FAQ", question: f.question, answer: f.answer, text: [f.question, ...f.keywords].join(" \n ") })),
    ...examples.filter((e) => e.question && e.answer).map((e) => ({ id: e.id, type: "EXAMPLE", service: e.service, question: e.question, answer: e.answer, text: [e.question, ...(Array.isArray(e.keywords) ? e.keywords : [])].join(" \n ") })),
  ];
  const index = buildIndex(docs);
  cache = { key, index };
  return index;
}

// The best approved answer for a customer message, or null.
export async function learnedAnswer(text, { db = prisma, threshold = ANSWER_THRESHOLD } = {}) {
  if (tokens(text).length < 2) return null;
  const index = await learnedIndex({ db });
  if (!index.docs.length) return null;
  const [best] = search(index, text, { limit: 1, min: threshold });
  return best ? { ...best.doc, score: Math.round(best.score * 100) / 100 } : null;
}
