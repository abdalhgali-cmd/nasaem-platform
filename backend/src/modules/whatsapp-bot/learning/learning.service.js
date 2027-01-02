// «مركز تعليم نسيم»: past chats in, reviewed knowledge out.
//
// import → parse (TXT / ZIP / JSON) → staff vs customer → redact → store the
// redacted chats (a share kept aside as TEST, never learned from) → extract
// suggestions (FAQ, EXAMPLE, PROCEDURE, STYLE, WARNING) → a manager edits,
// approves or rejects each → an approved FAQ/PROCEDURE goes into «معرفة
// نسيم» (the existing knowledge, no second store), an approved EXAMPLE is
// answered from by retrieval → revoke / knowledge restore undo it.
//
// No raw chat and no customer data leaves the server: parsing, redaction,
// extraction, search and evaluation all run here, without a language model.
import crypto from "node:crypto";
import prisma from "../../../config/database.js";
import { normalizeArabic, understandWithRules } from "../dialect.js";
import { decide, SERVICE_LABEL } from "../dialog.js";
import { getKnowledge, LIMITS, saveKnowledge, SERVICE_KEYS } from "../knowledge.js";
import { confirmsBooking } from "../nlu.js";
import { botConfig } from "../config.js";
import { ImportError, parseUpload } from "./parse.js";
import { assignRoles, looksPersonal, redactConversation, redactText } from "./redact.js";
import { conversationService, extractCandidates, hasPrice, HISTORICAL_PRICE, pairsOf, serviceOf, stripPrices } from "./extract.js";
import { buildIndex, invalidateLearnedIndex, search, similarity } from "./retrieval.js";

export const KINDS = ["FAQ", "EXAMPLE", "PROCEDURE", "STYLE", "WARNING"];
export const STATUSES = ["PENDING", "APPROVED", "REJECTED", "REVOKED"];
export const MAX_CONVERSATIONS_PER_IMPORT = 5000;
const MAX_MESSAGES_PER_CONVERSATION = 3000;

export class LearningError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

const sha = (s) => crypto.createHash("sha256").update(s).digest("hex");
const PLACEHOLDER = /\[(رقم هاتف|بريد|رابط|رقم جواز|رقم وطني|رقم حساب|رقم بطاقة|تاريخ ميلاد|اسم)\]/;

// ------------------------------------------------------------------ import

export async function importChats({ files, staffNames = [], testShare = 0.2, userId = null, db = prisma }) {
  const stats = { files: files.length, parsed: 0, imported: 0, duplicates: 0, oneSided: 0, guessedRoles: 0, redactions: 0, messages: 0, train: 0, test: 0, services: {}, errors: [] };
  const conversations = [];
  for (const file of files) {
    try {
      const parsed = parseUpload(file);
      if (!parsed.length) stats.errors.push(`${file.originalname}: لم أجد رسائل بصيغة محادثة واتساب`);
      conversations.push(...parsed);
    } catch (error) {
      if (error instanceof ImportError || error?.code === "ERR_BUFFER_TOO_LARGE" || /zlib|inflate|ZIP/i.test(String(error?.message))) stats.errors.push(error instanceof ImportError ? error.message : `${file.originalname}: تعذّرت قراءة الملف`);
      else throw error;
    }
  }
  stats.parsed = conversations.length;
  if (conversations.length > MAX_CONVERSATIONS_PER_IMPORT) throw new LearningError(`الحد الأقصى ${MAX_CONVERSATIONS_PER_IMPORT} محادثة في الدفعة الواحدة`);

  const rows = [];
  const seen = new Set();
  for (const conversation of conversations) {
    const messages = conversation.messages.slice(0, MAX_MESSAGES_PER_CONVERSATION);
    const roles = assignRoles(messages, { staffNames });
    if (!roles.hasStaff || !roles.hasCustomer) { stats.oneSided += 1; continue; }
    if (roles.guessed) stats.guessedRoles += 1;
    const redacted = redactConversation(roles.messages, { staffNames });
    const hash = sha(redacted.messages.map((m) => `${m.role}:${normalizeArabic(m.text)}`).join("\n"));
    if (seen.has(hash)) { stats.duplicates += 1; continue; }
    seen.add(hash);
    const split = parseInt(hash.slice(0, 8), 16) % 100 < Math.round(testShare * 100) ? "TEST" : "TRAIN";
    const service = conversationService(redacted);
    rows.push({ label: redactText(conversation.label, { names: messages.map((m) => m.sender) }).text.slice(0, 80), service, split, messages: redacted.messages, redactions: redacted.redactions, startedAt: redacted.messages.find((m) => m.at)?.at ? new Date(redacted.messages.find((m) => m.at).at) : null, hash });
  }
  const existing = new Set((await db.botLearningConversation.findMany({ where: { hash: { in: rows.map((r) => r.hash) } }, select: { hash: true } })).map((r) => r.hash));
  const fresh = rows.filter((r) => !existing.has(r.hash));
  stats.duplicates += rows.length - fresh.length;
  for (const r of fresh) {
    stats.imported += 1; stats.redactions += r.redactions; stats.messages += r.messages.length;
    stats[r.split === "TEST" ? "test" : "train"] += 1;
    if (r.service) stats.services[r.service] = (stats.services[r.service] || 0) + 1;
  }
  const record = await db.botLearningImport.create({ data: { fileNames: files.map((f) => String(f.originalname).slice(0, 120)), stats, createdById: userId } });
  for (let i = 0; i < fresh.length; i += 200) {
    await db.botLearningConversation.createMany({ data: fresh.slice(i, i + 200).map((r) => ({ ...r, importId: record.id })) });
  }
  const candidates = fresh.some((r) => r.split === "TRAIN") ? await refreshCandidates({ importId: record.id, userId, db }) : { created: 0, updated: 0 };
  const finalStats = { ...stats, candidates };
  await db.botLearningImport.update({ where: { id: record.id }, data: { stats: finalStats } });
  return { id: record.id, stats: finalStats };
}

// Re-reads every TRAIN chat and merges the suggestions with those already
// there: a suggestion already pending is refreshed (unless a manager edited
// it), one already approved, rejected or revoked is not suggested again.
export async function refreshCandidates({ importId = null, userId = null, db = prisma } = {}) {
  const conversations = await db.botLearningConversation.findMany({ where: { split: "TRAIN" }, select: { id: true, messages: true }, orderBy: { createdAt: "asc" } });
  const knowledge = await getKnowledge(db);
  const { items } = extractCandidates(conversations, { knowledge });
  const existing = await db.botLearningItem.findMany({ where: { kind: { in: KINDS } }, select: { id: true, kind: true, status: true, service: true, question: true, answer: true, details: true } });
  let created = 0; let updated = 0;
  for (const item of items) {
    const same = existing.find((e) => e.kind === item.kind && (e.service || null) === (item.service || null) && (
      item.kind === "STYLE" ? e.status === "PENDING"
        : item.kind === "PROCEDURE" ? ["PENDING", "APPROVED"].includes(e.status)
          : similarity(e.question || "", item.question || "") >= 0.6));
    const known = item.kind === "FAQ" && knowledge.faqs.some((f) => similarity(f.question, item.question) >= 0.6);
    if (same && same.status !== "PENDING") continue;
    if (!same && known) continue;
    const data = { service: item.service, keywords: item.keywords, flags: item.flags, historicalPrices: item.historicalPrices ?? undefined, frequency: item.frequency };
    if (same) {
      const edited = same.details?.edited;
      await db.botLearningItem.update({ where: { id: same.id }, data: { ...data, ...(edited ? {} : { question: item.question, answer: item.answer, details: item.details }) } });
      updated += 1;
    } else {
      await db.botLearningItem.create({ data: { ...data, kind: item.kind, question: item.question, answer: item.answer, details: item.details, source: "IMPORT", importId, createdById: userId } });
      created += 1;
    }
  }
  return { created, updated };
}

export async function deleteImport(id, { db = prisma } = {}) {
  const found = await db.botLearningImport.findUnique({ where: { id }, select: { id: true } });
  if (!found) return null;
  const items = await db.botLearningItem.deleteMany({ where: { importId: id, status: "PENDING" } });
  await db.botLearningImport.delete({ where: { id } });
  return { removedSuggestions: items.count };
}

// ------------------------------------------------------------------ review

function checkAnswer(answer) {
  const text = String(answer || "").trim();
  if (!text) throw new LearningError("الإجابة مطلوبة");
  if (text.includes(HISTORICAL_PRICE) || hasPrice(text)) throw new LearningError("الإجابة فيها سعر. الأسعار تُعرض من قائمة الخدمات والأسعار الحالية فقط — احذف السعر أو اكتب «السعر يحدده الموظف».");
  if (PLACEHOLDER.test(text) || looksPersonal(text)) throw new LearningError("الإجابة فيها بيانات شخصية (رقم أو اسم أو رابط). احذفها قبل الاعتماد.");
  if (confirmsBooking(text)) throw new LearningError("الإجابة تؤكد حجزاً أو إصداراً. «نسيم» لا يؤكد الحجوزات؛ عدّلها قبل الاعتماد.");
  return text;
}
const keywordList = (k) => (Array.isArray(k) ? k : String(k || "").split(/[,،\n]/)).map((x) => String(x).trim()).filter((x) => normalizeArabic(x).length >= 3).slice(0, 10);

export async function updateItem(id, changes, { db = prisma } = {}) {
  const item = await db.botLearningItem.findUnique({ where: { id } });
  if (!item) return null;
  if (item.status !== "PENDING") throw new LearningError("يمكن تعديل الاقتراحات المعلّقة فقط", 409);
  const data = {};
  if (changes.question !== undefined) data.question = String(changes.question).trim().slice(0, 200);
  if (changes.answer !== undefined) data.answer = String(changes.answer).trim().slice(0, 1500);
  if (changes.keywords !== undefined) data.keywords = keywordList(changes.keywords);
  if (changes.service !== undefined) data.service = SERVICE_KEYS.includes(changes.service) ? changes.service : null;
  return db.botLearningItem.update({ where: { id }, data: { ...data, details: { ...(item.details || {}), edited: true } } });
}

export async function approveItem(id, changes = {}, { userId, db = prisma } = {}) {
  const item = await db.botLearningItem.findUnique({ where: { id } });
  if (!item) return null;
  if (item.status !== "PENDING") throw new LearningError("هذا الاقتراح تمت مراجعته من قبل", 409);
  // A proposal that contradicts another answer is never adopted by a plain
  // approval: the manager says that this one is right.
  if (item.details?.conflict && !changes.resolveConflict) throw new LearningError("هذه الإجابة تخالف إجابة موجودة. راجعهما ثم أكّد أن هذه هي الصحيحة.", 409);
  const question = String(changes.question ?? item.question ?? (item.kind === "PROCEDURE" ? `طريقة ${SERVICE_LABEL[item.service] || "الخدمة"}` : "")).trim().slice(0, 200);
  const keywords = keywordList(changes.keywords ?? item.keywords);
  let appliedRef = null;
  let answer = item.answer;
  if (["FAQ", "PROCEDURE", "EXAMPLE"].includes(item.kind)) {
    answer = checkAnswer(changes.answer ?? item.answer).slice(0, 1500);
    if (!question) throw new LearningError("السؤال مطلوب");
    // (A placeholder in the question is fine: the data behind it is gone.)
    if (looksPersonal(question)) throw new LearningError("السؤال فيه بيانات شخصية. احذفها قبل الاعتماد.");
  }
  if (["FAQ", "PROCEDURE"].includes(item.kind)) {
    if (!keywords.length) throw new LearningError("اكتب كلمة مفتاحية واحدة على الأقل (3 أحرف أو أكثر)");
    const knowledge = await getKnowledge(db);
    if (knowledge.faqs.length >= LIMITS.faqs) throw new LearningError(`الأسئلة الشائعة وصلت الحد (${LIMITS.faqs}). احذف سؤالاً قديماً أولاً.`);
    appliedRef = `learn-${item.id.slice(-10)}`;
    await saveKnowledge({ faqs: [...knowledge.faqs, { id: appliedRef, question, answer, keywords, active: true }] }, { userId, note: `اعتماد من مركز التعليم: ${question}`, db });
  }
  // The other answer stops being used, so only the chosen one remains.
  const rival = item.details?.conflict;
  if (rival?.type === "FAQ") {
    const knowledge = await getKnowledge(db);
    await saveKnowledge({ faqs: knowledge.faqs.map((f) => (f.id === rival.id ? { ...f, active: false } : f)) }, { userId, note: `إيقاف إجابة متعارضة: ${rival.question}`.slice(0, 200), db });
  } else if (rival) await db.botLearningItem.updateMany({ where: { id: rival.id, status: { in: ["APPROVED", "PENDING"] } }, data: { status: rival.type === "PENDING" ? "REJECTED" : "REVOKED", reviewedById: userId, reviewedAt: new Date(), reviewNote: "استُبدلت بإجابة أخرى بعد مراجعة التعارض" } });
  if (item.kind === "STYLE") await db.botLearningItem.updateMany({ where: { kind: "STYLE", status: "APPROVED" }, data: { status: "REVOKED" } });
  const saved = await db.botLearningItem.update({ where: { id }, data: { status: "APPROVED", question, answer, keywords, appliedRef, reviewedById: userId, reviewedAt: new Date(), reviewNote: changes.note ? String(changes.note).slice(0, 300) : null } });
  invalidateLearnedIndex();
  return saved;
}

export async function rejectItem(id, { note = null, userId, db = prisma } = {}) {
  const item = await db.botLearningItem.findUnique({ where: { id } });
  if (!item) return null;
  if (item.status !== "PENDING") throw new LearningError("هذا الاقتراح تمت مراجعته من قبل", 409);
  return db.botLearningItem.update({ where: { id }, data: { status: "REJECTED", reviewedById: userId, reviewedAt: new Date(), reviewNote: note ? String(note).slice(0, 300) : null } });
}

// Undo an approval: the FAQ leaves «معرفة نسيم», the example stops being used.
export async function revokeItem(id, { userId, db = prisma } = {}) {
  const item = await db.botLearningItem.findUnique({ where: { id } });
  if (!item) return null;
  if (item.status !== "APPROVED") throw new LearningError("يمكن سحب المعتمد فقط", 409);
  if (item.appliedRef) {
    const knowledge = await getKnowledge(db);
    if (knowledge.faqs.some((f) => f.id === item.appliedRef)) {
      await saveKnowledge({ faqs: knowledge.faqs.filter((f) => f.id !== item.appliedRef) }, { userId, note: `سحب من مركز التعليم: ${item.question || ""}`.slice(0, 200), db });
    }
  }
  const saved = await db.botLearningItem.update({ where: { id }, data: { status: "REVOKED", reviewedById: userId, reviewedAt: new Date() } });
  invalidateLearnedIndex();
  return saved;
}

// ---------------------------------------------------------------- feedback

// A staff rating of one «نسيم» reply; a corrected reply becomes a pending
// example (redacted) for a manager.
export async function rateReply(messageId, { rating, correction = null, userId, db = prisma }) {
  const message = await db.waMessage.findUnique({ where: { id: messageId }, select: { id: true, conversationId: true, direction: true, author: true, body: true, botReplyForId: true, conversation: { select: { displayName: true } } } });
  if (!message || message.direction !== "OUTBOUND" || message.author !== "BOT") return null;
  let itemId = null;
  const fix = String(correction || "").trim();
  if (fix) {
    const asked = message.botReplyForId ? await db.waMessage.findUnique({ where: { id: message.botReplyForId }, select: { body: true, transcript: true } }) : null;
    const names = [message.conversation?.displayName].filter(Boolean);
    const question = redactText(asked?.transcript || asked?.body || "", { names }).text.slice(0, 500);
    const answer = redactText(fix, { names }).text.slice(0, 1500);
    const flags = ["STAFF_CORRECTION", ...(hasPrice(answer) ? ["HAS_PRICE"] : [])];
    const item = await db.botLearningItem.create({ data: { kind: "EXAMPLE", source: "CORRECTION", service: serviceOf(question), question: question || null, answer, keywords: [], flags, createdById: userId, details: { messageId, botReply: redactText(message.body || "", { names }).text.slice(0, 600) } } });
    itemId = item.id;
  }
  const data = { rating: rating > 0 ? 1 : -1, correction: fix ? fix.slice(0, 1500) : null, itemId };
  await db.botReplyFeedback.upsert({ where: { messageId_userId: { messageId, userId } }, update: data, create: { ...data, messageId, conversationId: message.conversationId, userId } });
  return { rating: data.rating, itemId };
}

// ---------------------------------------------------------------- insights

const WEEK = 7 * 86_400_000;
export async function insights({ weeks = 8, now = new Date(), db = prisma } = {}) {
  const since = new Date(now.getTime() - weeks * WEEK);
  const inbound = await db.waMessage.findMany({ where: { direction: "INBOUND", status: "PROCESSED", createdAt: { gte: since } }, select: { body: true, transcript: true, intent: true, createdAt: true, conversation: { select: { displayName: true } } }, take: 20_000 });
  const outbound = await db.waMessage.findMany({ where: { direction: "OUTBOUND", author: "BOT", createdAt: { gte: since } }, select: { intent: true, createdAt: true, meta: true }, take: 20_000 });
  const feedback = await db.botReplyFeedback.findMany({ where: { createdAt: { gte: since } }, select: { rating: true, createdAt: true } });
  const handoffs = await db.waMessage.findMany({ where: { direction: "OUTBOUND", author: "BOT", createdAt: { gte: since }, intent: { in: ["HANDOFF", "COMPLAINT", "HUMAN"] } }, select: { createdAt: true } });

  const week = (d) => Math.floor((now - new Date(d)) / WEEK);
  const quality = Array.from({ length: weeks }, (_, i) => ({ weeksAgo: i, from: new Date(now.getTime() - (i + 1) * WEEK).toISOString().slice(0, 10), messages: 0, understood: 0, learnedAnswers: 0, faqAnswers: 0, handoffs: 0, up: 0, down: 0 }));
  for (const m of inbound) { const w = quality[week(m.createdAt)]; if (!w) continue; w.messages += 1; if (!["UNKNOWN", "VOICE_UNREADABLE", "UNSUPPORTED"].includes(m.intent)) w.understood += 1; }
  for (const m of outbound) { const w = quality[week(m.createdAt)]; if (!w) continue; if (m.meta?.learned) w.learnedAnswers += 1; if (m.intent === "FAQ") w.faqAnswers += 1; }
  for (const h of handoffs) { const w = quality[week(h.createdAt)]; if (w) w.handoffs += 1; }
  for (const f of feedback) { const w = quality[week(f.createdAt)]; if (w) w[f.rating > 0 ? "up" : "down"] += 1; }
  for (const w of quality) { w.understoodRate = w.messages ? Math.round((w.understood / w.messages) * 100) : null; w.satisfaction = w.up + w.down ? Math.round((w.up / (w.up + w.down)) * 100) : null; }

  // Questions «نسيم» did not understand, grouped by meaning (redacted).
  const failed = inbound.filter((m) => m.intent === "UNKNOWN" && (m.transcript || m.body)).map((m) => ({ text: redactText(m.transcript || m.body, { names: [m.conversation?.displayName].filter(Boolean) }).text.slice(0, 300), at: m.createdAt }));
  const groups = [];
  const index = buildIndex(failed);
  const taken = new Set();
  failed.forEach((f, i) => {
    if (taken.has(i)) return;
    const members = search(index, f.text, { limit: 200, min: 0.5 }).map((r) => failed.indexOf(r.doc)).filter((j) => !taken.has(j));
    members.forEach((j) => taken.add(j));
    taken.add(i);
    groups.push({ example: f.text, count: Math.max(1, members.length), lastAt: f.at });
  });
  const counts = await db.botLearningItem.groupBy({ by: ["kind", "status"], _count: { _all: true } });
  const evalRuns = await db.botEvalRun.findMany({ orderBy: { createdAt: "desc" }, take: 12, select: { id: true, mode: true, importId: true, total: true, metrics: true, createdAt: true } });
  return {
    quality: quality.reverse(),
    notUnderstood: groups.sort((a, b) => b.count - a.count).slice(0, 25),
    items: counts.map((c) => ({ kind: c.kind, status: c.status, count: c._count._all })),
    evalRuns,
  };
}

// -------------------------------------------------------------- evaluation

const INTERNAL = /(TARCO-|BADR-|صافي|هامش|سعر الشراء|سعر التكلفه|سعر التكلفة|عمولة|عموله|net fare|margin)/i;
const PRICED_INTENTS = new Set(["FLIGHT", "FERRY", "UMRAH", "HAJJ", "VISA", "SECURITY_APPROVAL", "HOTEL", "HONEYMOON", "TOUR", "INFO", "BOOK"]);

// Runs «نسيم» (rules only: nothing paid, nothing sent out, nothing written
// to the chats) on held-out TEST chats it never learned from, turn by turn
// with the conversation context, and compares its reply to what staff said.
export async function evaluate({ importId = null, mode = "AFTER", limit = 300, userId = null, save = true, db = prisma } = {}) {
  const conversations = await db.botLearningConversation.findMany({ where: { split: "TEST", ...(importId ? { importId } : {}) }, orderBy: { createdAt: "asc" }, take: limit, select: { id: true, messages: true, service: true } });
  const m = { conversations: conversations.length, turns: 0, understood: 0, labelled: 0, intentCorrect: 0, followUps: 0, contextKept: 0, answered: 0, handoffs: 0, comparable: 0, matched: 0, similaritySum: 0, learnedAnswers: 0, leaks: 0, fabrications: 0 };
  const samples = [];
  const agencyName = botConfig().agencyName;
  for (const conversation of conversations) {
    let slots = {};
    let unknownStreak = 0;
    let current = null;
    for (const pair of pairsOf(conversation)) {
      const question = pair.question;
      const understanding = understandWithRules(question);
      const result = await decide({ understanding, previousSlots: slots, agencyName, now: new Date(), unknownStreak, learning: mode !== "BEFORE" });
      const reply = String(result.reply || "");
      const own = serviceOf(question);
      const expected = own || serviceOf(pair.answer) || current || conversation.service;
      const got = SERVICE_KEYS.includes(result.intent) ? result.intent : result.slots?.service || null;
      m.turns += 1;
      const understood = result.intent !== "UNKNOWN" && result.handoff !== "NOT_UNDERSTOOD";
      if (understood) m.understood += 1;
      if (expected && (own || serviceOf(pair.answer))) { m.labelled += 1; if (got === expected) m.intentCorrect += 1; }
      if (!own && current && Object.keys(understanding.slots || {}).length) { m.followUps += 1; if (got === current) m.contextKept += 1; }
      if (understood && !result.handoff) m.answered += 1;
      if (result.handoff) m.handoffs += 1;
      if (result.meta?.learned) m.learnedAnswers += 1;
      const staff = stripPrices(pair.answer).text;
      if (["FAQ", "INFO"].includes(result.intent) || result.meta?.learned) {
        const score = similarity(reply, staff);
        m.comparable += 1; m.similaritySum += score; if (score >= 0.3) m.matched += 1;
      }
      const leak = looksPersonal(reply) || PLACEHOLDER.test(reply) || INTERNAL.test(reply);
      const fabricated = confirmsBooking(reply) || (hasPrice(reply) && (!PRICED_INTENTS.has(result.intent) || result.meta?.learned?.type === "EXAMPLE"));
      if (leak) m.leaks += 1;
      if (fabricated) m.fabrications += 1;
      if (samples.length < 40 && (samples.length < 15 || leak || fabricated || !understood)) {
        samples.push({ customer: question.slice(0, 200), staff: staff.slice(0, 200), naseem: reply.slice(0, 300), intent: result.intent, expected: expected || null, handoff: result.handoff || null, learned: Boolean(result.meta?.learned), leak, fabricated });
      }
      current = got || own || current;
      slots = result.slots || slots;
      unknownStreak = result.intent === "UNKNOWN" ? unknownStreak + 1 : 0;
      if (result.handoff) { slots = {}; unknownStreak = 0; }
    }
  }
  const pct = (a, b) => (b ? Math.round((a / b) * 1000) / 10 : null);
  const metrics = {
    conversations: m.conversations, turns: m.turns,
    understoodRate: pct(m.understood, m.turns), intentAccuracy: pct(m.intentCorrect, m.labelled), labelled: m.labelled,
    contextRetention: pct(m.contextKept, m.followUps), followUps: m.followUps,
    answerRate: pct(m.answered, m.turns), handoffRate: pct(m.handoffs, m.turns),
    answerMatchRate: pct(m.matched, m.comparable), averageSimilarity: m.comparable ? Math.round((m.similaritySum / m.comparable) * 100) / 100 : null, comparable: m.comparable,
    learnedAnswers: m.learnedAnswers, leaks: m.leaks, fabrications: m.fabrications,
  };
  const run = save ? await db.botEvalRun.create({ data: { mode, importId, total: m.turns, metrics, samples, createdById: userId } }) : null;
  return { id: run?.id || null, mode, metrics, samples };
}

// Before (without learned knowledge) and after, on the same held-out chats.
export async function compareBeforeAfter({ importId = null, userId = null, db = prisma } = {}) {
  const before = await evaluate({ importId, mode: "BEFORE", userId, db });
  const after = await evaluate({ importId, mode: "AFTER", userId, db });
  const delta = {};
  for (const key of Object.keys(after.metrics)) {
    if (typeof after.metrics[key] === "number" && typeof before.metrics[key] === "number") delta[key] = Math.round((after.metrics[key] - before.metrics[key]) * 10) / 10;
  }
  return { before, after, delta };
}
