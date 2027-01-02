import { hasUnreadVoice } from "./inbox-priority.js";
// «نسيم» message pipeline: store → understand → price → reply → deliver.
//
// Reliability rules (owner requirements: no duplicate replies, survive
// connection loss):
// - Every inbound message is stored before the webhook is acknowledged; a
//   webhook Meta delivers twice is stored once (unique waMessageId).
// - One worker at a time answers a conversation (WaConversation.lockedUntil
//   lease), and an inbound message gets at most one bot reply (unique
//   botReplyForId). Several quick messages are answered once, together.
// - Replies are stored PENDING before sending and retried with backoff when
//   the network or Meta fails; a reply that could not be sent within
//   replyExpiryMinutes is not sent late — staff are alerted instead.
// - After a restart the worker resumes stored, unanswered messages.
import { inboundImage, imageTurn } from "./inbox-image.js";
import prismaPackage from "@prisma/client";
import prisma from "../../config/database.js";
import { createNotification } from "../../utils/notifications.js";
import { normalizePhone } from "../../utils/phone.js";
import { isFeatureEnabled } from "../feature-flags/feature-flags.service.js";
import { botConfig, botStatus, mayAnswer, canSend, secretsReport } from "./config.js";
import { phraseReply, understand } from "./nlu.js";
import { aiAllowed, recordStt, sttAllowed } from "./ai.js";
import { normalizeArabic, placeName } from "./dialect.js";
import { decide, TEXT } from "./dialog.js";
import { checkSendingAccess, downloadMedia, markRead, sendText, transcribe } from "./transport.js";
import { recordDeliveryStatus } from "../customer-messages/request-events.js";

const { Prisma } = prismaPackage;
const LOCK_MS = 90_000;
const WINDOW_MS = 24 * 3600 * 1000;
const MAX_PROCESS_ATTEMPTS = 3;

const isUniqueViolation = (error) => error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
export const maskPhone = (waId) => (waId ? `${String(waId).slice(0, 5)}•••${String(waId).slice(-2)}` : "");

// ---------------------------------------------------------------- inbound

function messageText(message) {
  const image = inboundImage(message);
  if (image) return image;
  switch (message.type) {
    case "text": return { kind: "TEXT", body: message.text?.body || "" };
    case "audio": return { kind: "AUDIO", body: null, mediaId: message.audio?.id || null };
    case "interactive": return { kind: "TEXT", body: message.interactive?.button_reply?.title || message.interactive?.list_reply?.title || "" };
    case "button": return { kind: "TEXT", body: message.button?.text || "" };
    default: return { kind: "OTHER", body: null };
  }
}

// Stores the messages of one webhook payload. Returns the conversation ids
// that got a new message (to be answered). Status callbacks update the
// delivery state of messages already sent.
export async function ingestWebhook(payload, { config = botConfig(), simulated = false } = {}) {
  const touched = new Set();
  for (const entry of payload?.entry || []) {
    for (const change of entry?.changes || []) {
      const value = change?.value || {};
      if (!simulated && config.phoneNumberId && value.metadata?.phone_number_id && value.metadata.phone_number_id !== config.phoneNumberId) continue;
      const names = new Map((value.contacts || []).map((c) => [c.wa_id, c.profile?.name || null]));
      for (const message of value.messages || []) {
        const waId = normalizePhone(message.from);
        if (!waId || !message.id) continue;
        const id = await storeInbound({ waId, name: names.get(message.from) || null, message, simulated });
        if (id) touched.add(id);
      }
      for (const status of value.statuses || []) await recordStatus(status);
    }
  }
  return [...touched];
}

async function storeInbound({ waId, name, message, simulated }) {
  const sentAt = message.timestamp ? new Date(Number(message.timestamp) * 1000) : new Date();
  const now = new Date();
  const conversation = await prisma.waConversation.upsert({
    where: { waId },
    update: { ...(name ? { displayName: name.slice(0, 120) } : {}), lastInboundAt: now, lastMessageAt: now },
    create: { waId, displayName: name ? name.slice(0, 120) : null, lastInboundAt: now, lastMessageAt: now },
  });
  const { kind, body, mediaId } = messageText(message);
  // A message Meta re-delivers long after it was sent (our server was down
  // for a day) is kept for staff but not answered automatically.
  const stale = now.getTime() - sentAt.getTime() > 6 * 3600 * 1000;
  try {
    await prisma.waMessage.create({
      data: {
        conversationId: conversation.id, direction: "INBOUND", author: "CUSTOMER", kind,
        waMessageId: message.id, body: body ? String(body).slice(0, 4000) : null, mediaId: mediaId || null,
        status: stale ? "SKIPPED" : "RECEIVED", error: stale ? "LATE_DELIVERY" : null,
        // Ordered by arrival here (createdAt = now); the customer's own send
        // time is kept for reference.
        meta: { sentAt: sentAt.toISOString(), ...(simulated ? { simulated: true } : {}) },
      },
    });
  } catch (error) {
    if (isUniqueViolation(error)) return null; // duplicate webhook: already stored
    throw error;
  }
  if (stale) await prisma.waConversation.update({ where: { id: conversation.id }, data: { needsAttention: true } });
  if (!simulated && !stale) void markRead(message.id);
  return stale ? null : conversation.id;
}

async function recordStatus(status) {
  if (!status?.id) return;
  // Request messages (customer-messages): delivered/read only from here.
  const at = status.timestamp ? new Date(Number(status.timestamp) * 1000) : new Date();
  await recordDeliveryStatus(status.id, status.status, at).catch(() => 0);
  const message = await prisma.waMessage.findUnique({ where: { waMessageId: status.id }, select: { id: true, meta: true } });
  if (!message) return;
  const error = status.status === "failed" ? `DELIVERY_FAILED ${status.errors?.[0]?.code ?? ""}`.trim() : undefined;
  await prisma.waMessage.update({
    where: { id: message.id },
    data: { meta: { ...(message.meta || {}), deliveryStatus: status.status }, ...(error ? { error } : {}) },
  });
}

// ---------------------------------------------------------------- scheduling

const timers = new Map();
const inflight = new Set();

export function scheduleConversation(conversationId, config = botConfig()) {
  if (timers.has(conversationId)) clearTimeout(timers.get(conversationId));
  timers.set(conversationId, setTimeout(() => {
    timers.delete(conversationId);
    track(processConversation(conversationId));
  }, config.debounceMs));
}

function track(promise) {
  const p = promise.catch((error) => console.error("[whatsapp-bot] processing failed:", error?.message || error)).finally(() => inflight.delete(p));
  inflight.add(p);
  return p;
}

// For tests and graceful shutdown: resolves when nothing is scheduled or running.
export async function botIdle(timeoutMs = 10000) {
  const until = Date.now() + timeoutMs;
  while ((timers.size || inflight.size) && Date.now() < until) {
    await Promise.allSettled([...inflight]);
    if (timers.size) await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

// ---------------------------------------------------------------- processing

async function claim(conversationId) {
  const now = new Date();
  const { count } = await prisma.waConversation.updateMany({
    where: { id: conversationId, OR: [{ lockedUntil: null }, { lockedUntil: { lt: now } }] },
    data: { lockedUntil: new Date(now.getTime() + LOCK_MS) },
  });
  return count === 1;
}

async function release(conversationId) {
  await prisma.waConversation.update({ where: { id: conversationId }, data: { lockedUntil: null } }).catch(() => {});
}

async function maybeReturnToBot(conversation, config, now) {
  if (conversation.mode !== "HUMAN" || !config.handoffIdleMinutes) return conversation;
  const lastStaff = await prisma.waMessage.findFirst({ where: { conversationId: conversation.id, author: "STAFF" }, orderBy: { createdAt: "desc" }, select: { createdAt: true } });
  const since = Math.max(conversation.handoffAt?.getTime() || 0, lastStaff?.createdAt?.getTime() || 0);
  if (now.getTime() - since < config.handoffIdleMinutes * 60 * 1000) return conversation;
  return prisma.waConversation.update({ where: { id: conversation.id }, data: { mode: "BOT", assignedUserId: null, handoffReason: null } });
}

async function textOf(message, config) {
  if (message.kind !== "AUDIO") return message.body || "";
  if (message.transcript) return message.transcript;
  if (!message.mediaId || message.meta?.simulated) return "";
  try {
    const media = await downloadMedia(message.mediaId, config);
    // Voice minutes are capped per day (ai.js). Opus voice notes run about
    // 2 KB a second; counted generously so the cap errs on the safe side.
    const minutes = Math.max(0.25, media.bytes.length / 1500 / 60);
    if (!(await sttAllowed(config, { minutes }))) {
      console.warn("[whatsapp-bot] voice note not transcribed: daily voice cap reached");
      return "";
    }
    const transcript = await transcribe(media, config);
    if (transcript) await recordStt(config, minutes).catch(() => {});
    if (transcript) await prisma.waMessage.update({ where: { id: message.id }, data: { transcript: transcript.slice(0, 4000) } });
    return transcript || "";
  } catch (error) {
    console.warn("[whatsapp-bot] voice note not transcribed:", error?.message);
    return "";
  }
}

export async function processConversation(conversationId, { config = botConfig(), now: fixedNow = null } = {}) {
  if (!(await claim(conversationId))) return;
  try {
    for (let round = 0; round < 5; round += 1) {
      const pending = await prisma.waMessage.findMany({
        where: { conversationId, direction: "INBOUND", status: "RECEIVED" },
        orderBy: { createdAt: "asc" },
      });
      if (!pending.length) return;
      const now = fixedNow || new Date();
      let conversation = await prisma.waConversation.findUnique({ where: { id: conversationId } });
      conversation = await maybeReturnToBot(conversation, config, now);
      const simulated = pending.some((m) => m.meta?.simulated);
      const texts = [];
      for (const message of pending) texts.push(await textOf(message, config));
      const ids = pending.map((m) => m.id);

      // Admin kill switch (feature flag WHATSAPP_BOT) on top of the server
      // switch and the test allow-list; the simulator ignores both.
      const flagOn = simulated || (await isFeatureEnabled("WHATSAPP_BOT").catch(() => false));
      if (conversation.mode === "HUMAN" || (!simulated && (!flagOn || !mayAnswer(conversation.waId, config)))) {
        const reason = conversation.mode === "HUMAN" ? "HUMAN_MODE" : !config.enabled || !flagOn ? "BOT_DISABLED" : "NOT_IN_TEST_ALLOWLIST";
        await prisma.waMessage.updateMany({ where: { id: { in: ids } }, data: { status: "SKIPPED", error: reason } });
        if (conversation.mode === "HUMAN") await prisma.waConversation.update({ where: { id: conversationId }, data: { needsAttention: true } });
        continue;
      }

      const last = pending[pending.length - 1];
      try {
        const combined = texts.filter(Boolean).join("\n").trim();
        let result;
        let understanding = null;
        const review = imageTurn(pending, conversation.slots);
        if (review) {
          result = review;
        } else if (!combined) {
          const voice = pending.some((m) => m.kind === "AUDIO");
          result = { reply: voice ? TEXT.voiceNoTranscript : TEXT.unsupported, intent: voice ? "VOICE_UNREADABLE" : "UNSUPPORTED", slots: conversation.slots || {}, attention: voice ? "VOICE_NOT_TRANSCRIBED" : null };
        } else {
          const previousSlots = conversation.slots || {};
          const loop = await loopState(conversationId, now);
          const automatic = looksAutomatic(combined, loop.bodies);
          if (automatic) {
            // Stored for staff, never answered.
            result = { silent: automatic, intent: "AUTO_REPLY", slots: previousSlots };
          } else if (loop.looping) {
            // Repeated replies back and forth (an auto-responder on the other
            // side), or far too many in a few minutes: stop, a person looks.
            result = { silent: "LOOP_GUARD", intent: "LOOP_GUARD", slots: previousSlots, handoff: "LOOP_GUARD" };
          } else {
            // The language model within its caps (ai.js); past a cap the
            // rules answer alone.
            const aiDay = new Date(now.getTime() + 2 * 3600 * 1000).toISOString().slice(0, 10);
            const aiCalls = previousSlots._ai?.day === aiDay ? Number(previousSlots._ai.calls) || 0 : 0;
            const gate = config.llmEnabled ? await aiAllowed(config, { conversationCalls: aiCalls, now }) : { ok: false, reason: "OFF" };
            const turnConfig = gate.ok ? config : { ...config, llmEnabled: false };
            let used = 0;
            understanding = await understand(combined, { now, previousSlots: publicSlots(previousSlots), config: turnConfig, unknownStreak: previousSlots._unknown || 0 });
            result = await decide({ understanding, previousSlots, agencyName: config.agencyName, now, unknownStreak: previousSlots._unknown || 0, welcomedRecently: loop.welcomedRecently });
            result.slots._unknown = result.intent === "UNKNOWN" ? (previousSlots._unknown || 0) + 1 : 0;
            // A second bare greeting right after ours gets no new answer.
            if (result.intent === "GREETING" && loop.lastWasGreeting && !Object.keys(understanding.slots || {}).length) result.silent = "REPEAT_GREETING";
            // Natural wording by the model; prices, dates and numbers locked.
            // The agency's own information is sent exactly as staff wrote it.
            if (!result.silent && result.reply && !["INFO", "FAQ"].includes(result.intent)) {
              const worded = await phraseReply({ customerText: combined, draft: result.reply, config: turnConfig });
              result.reply = worded.reply;
              result.meta = { ...(result.meta || {}), wording: worded.source };
              if (["model", "template-guard", "template-fallback"].includes(worded.source) && turnConfig.llmEnabled && turnConfig.llmReplies) used += 1;
            }
            if (["model", "rules-fallback"].includes(understanding.source)) used += 1;
            if (used) result.slots._ai = { day: aiDay, calls: aiCalls + used };
            if (!gate.ok && gate.reason !== "OFF") result.meta = { ...(result.meta || {}), ai: gate.reason };
          }
        }
        if (hasUnreadVoice(pending, texts)) result.attention ||= "VOICE_NOT_TRANSCRIBED";
        await commitTurn({ conversation, pending, last, result, understanding, simulated, now });
      } catch (error) {
        await failTurn({ conversation, pending, last, error, simulated });
      }
    }
  } finally {
    await release(conversationId);
  }
  // Messages that arrived during the last round are answered in a new pass.
  const more = await prisma.waMessage.count({ where: { conversationId, direction: "INBOUND", status: "RECEIVED" } });
  if (more) scheduleConversation(conversationId, config);
}

// ---------------------------------------------------------------- loops
// A WhatsApp Business account answering «نسيم» with its own greeting or
// away message, or our reply echoed back, must not start a reply loop.
const AUTO_REPLY = /(رساله\s*تلقائيه|رد\s*تلقائي|رد\s*الي|automatic\s*reply|auto[\s-]?reply|out\s*of\s*office|away\s*message|شكرا\s*(لتواصلك|علي\s*تواصلك|لتواصلكم|لرسالتك)|thank\s*you\s*for\s*(contacting|your\s*message|reaching)|we\s*will\s*(get\s*back|reply|respond)|سنرد\s*عليك|سيتم\s*الرد|سنقوم\s*بالرد|سوف\s*نرد|خارج\s*اوقات\s*العمل|نحن\s*غير\s*متاحين)/;
const LOOP_WINDOW_MS = 10 * 60 * 1000;
// A loop repeats itself: 6+ bot replies in the window with only one or two
// different texts on either side. A real customer asking new things in a
// long chat is never stopped for the count alone, up to a hard ceiling.
const LOOP_MIN_REPLIES = 6;
const LOOP_HARD_CEILING = 20;
const WELCOME_MEMORY_MS = 6 * 3600 * 1000;

export function looksAutomatic(text, recentBotBodies = []) {
  const n = normalizeArabic(text);
  if (!n) return false;
  if (AUTO_REPLY.test(n)) return "AUTO_REPLY";
  // Our own words coming back (a forwarder, a bot on the other side).
  for (const body of recentBotBodies) {
    const ours = normalizeArabic(body);
    if (!ours) continue;
    if (n === ours) return "ECHO_OF_BOT";
    // Any long line of ours inside the message (a forwarded or quoted reply).
    const lines = String(body).split("\n").map(normalizeArabic).filter((line) => line.length >= 30);
    if (lines.some((line) => n.includes(line))) return "ECHO_OF_BOT";
  }
  return false;
}

async function loopState(conversationId, now) {
  const recent = await prisma.waMessage.findMany({
    where: { conversationId, direction: "OUTBOUND", author: "BOT", createdAt: { gte: new Date(now.getTime() - WELCOME_MEMORY_MS) } },
    orderBy: { createdAt: "desc" }, take: 30, select: { body: true, intent: true, createdAt: true },
  });
  const inWindow = recent.filter((m) => now.getTime() - m.createdAt.getTime() < LOOP_WINDOW_MS);
  let looping = inWindow.length >= LOOP_HARD_CEILING;
  if (!looping && inWindow.length >= LOOP_MIN_REPLIES) {
    const inbound = await prisma.waMessage.findMany({
      where: { conversationId, direction: "INBOUND", createdAt: { gte: new Date(now.getTime() - LOOP_WINDOW_MS) } },
      orderBy: { createdAt: "desc" }, take: LOOP_MIN_REPLIES, select: { body: true, transcript: true },
    });
    const distinct = (texts) => new Set(texts.map((t) => normalizeArabic(t || ""))).size;
    looping = distinct(inWindow.slice(0, LOOP_MIN_REPLIES).map((m) => m.body)) <= 2
      || (inbound.length >= LOOP_MIN_REPLIES && distinct(inbound.map((m) => m.body || m.transcript)) <= 2);
  }
  return {
    bodies: recent.slice(0, 5).map((m) => m.body || ""),
    burst: inWindow.length,
    looping,
    welcomedRecently: recent.some((m) => m.intent === "GREETING"),
    lastWasGreeting: Boolean(inWindow[0] && inWindow[0].intent === "GREETING"),
  };
}

// Slots without internal bookkeeping (sent to the language model).
function publicSlots(slots) {
  const { _unknown, _ai, lastQuote, asked, askedTimes, ...rest } = slots || {};
  return rest;
}

async function commitTurn({ conversation, pending, last, result, understanding, simulated, now }) {
  let reply = null;
  if (result.silent) {
    await prisma.waMessage.updateMany({ where: { id: { in: pending.map((m) => m.id) } }, data: { status: "SKIPPED", error: result.silent, intent: result.intent } });
    const handoff = result.handoff || null;
    await prisma.waConversation.update({
      where: { id: conversation.id },
      data: { slots: result.slots || {}, ...(result.attention ? { needsAttention: true } : {}), ...(handoff ? { mode: "HUMAN", handoffReason: handoff, handoffAt: now, needsAttention: true } : {}) },
    });
    if (handoff) void alertStaff(conversation, handoff, result.slots);
    return;
  }
  try {
    reply = await prisma.waMessage.create({
      data: {
        conversationId: conversation.id, direction: "OUTBOUND", author: "BOT", kind: "TEXT",
        body: result.reply, status: "PENDING", intent: result.intent, botReplyForId: last.id,
        meta: {
          ...(simulated ? { simulated: true } : {}),
          answered: pending.map((m) => m.id),
          parser: understanding?.source || null,
          ...(result.meta || {}),
        },
      },
    });
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    reply = null; // another worker already answered this message
  }
  await prisma.waMessage.updateMany({
    where: { id: { in: pending.map((m) => m.id) } },
    data: { status: "PROCESSED", intent: result.intent },
  });
  const handoff = result.handoff || null;
  await prisma.waConversation.update({
    where: { id: conversation.id },
    data: {
      slots: result.slots || {},
      lastMessageAt: now,
      ...(handoff ? { mode: "HUMAN", handoffReason: handoff, handoffAt: now, needsAttention: true } : {}),
      ...(result.attention ? { needsAttention: true } : {}),
    },
  });
  if (handoff) void alertStaff(conversation, handoff, result.slots);
  if (reply) await deliver(reply.id);
}

async function failTurn({ conversation, pending, last, error, simulated }) {
  console.error("[whatsapp-bot] turn failed:", error?.message || error);
  const attempts = Math.max(...pending.map((m) => m.attempts)) + 1;
  if (attempts < MAX_PROCESS_ATTEMPTS) {
    await prisma.waMessage.updateMany({ where: { id: { in: pending.map((m) => m.id) } }, data: { attempts } });
    return;
  }
  // Repeated failure: say a person will answer, and hand over.
  await prisma.waMessage.updateMany({ where: { id: { in: pending.map((m) => m.id) } }, data: { status: "FAILED", attempts, error: String(error?.message || "error").slice(0, 300) } });
  await prisma.waConversation.update({ where: { id: conversation.id }, data: { mode: "HUMAN", handoffReason: "BOT_ERROR", handoffAt: new Date(), needsAttention: true } });
  void alertStaff(conversation, "BOT_ERROR");
  const reply = await prisma.waMessage.create({
    data: { conversationId: conversation.id, direction: "OUTBOUND", author: "BOT", body: TEXT.handoff, status: "PENDING", intent: "HANDOFF", botReplyForId: last.id, meta: simulated ? { simulated: true } : undefined },
  }).catch((e) => (isUniqueViolation(e) ? null : Promise.reject(e)));
  if (reply) await deliver(reply.id);
}

const REASONS = {
  CUSTOMER_ASKED: "طلب العميل التحدث مع موظف",
  BOOKING_REQUEST: "طلب حجز يحتاج تأكيد موظف",
  NOT_UNDERSTOOD: "لم يفهم «نسيم» الطلب",
  NO_CATALOG_ITEM: "لا توجد خدمة مسعّرة للطلب",
  BOT_ERROR: "خلل في الرد الآلي",
  COMPLAINT: "شكوى من العميل — تحتاج متابعة موظف مسؤول",
  INFO_MISSING: "سؤال عن معلومات الوكالة لم تُكتب إجابته في «معرفة نسيم»",
  LOOP_GUARD: "توقف «نسيم» لتكرار الردود (رد آلي محتمل)",
  STAFF_TOOK_OVER: "استلمها موظف",
};

// One line for staff: what the customer asked so far.
export function tripSummary(slots = {}) {
  if (!slots || slots.service !== "FLIGHT") return slots?.service ? { FERRY: "باخرة", UMRAH: "عمرة", HAJJ: "حج", VISA: "تأشيرة", SECURITY_APPROVAL: "موافقة أمنية لمصر", HOTEL: "فندق", HONEYMOON: "شهر عسل", TOUR: "برنامج سياحي" }[slots.service] || "" : "";
  const parts = [];
  if (slots.origin || slots.destination) parts.push(`${slots.origin ? placeName(slots.origin) : "؟"} ← ${slots.destination ? placeName(slots.destination) : "؟"}`);
  if (slots.date) parts.push(slots.date);
  if (slots.returnDate) parts.push(`عودة ${slots.returnDate}`);
  const pax = [slots.adults || (!slots.children && !slots.infants ? slots.travelers : null), slots.children, slots.infants];
  if (pax[0] || pax[1] || pax[2]) parts.push([pax[0] ? `${pax[0]} بالغ` : null, pax[1] ? `${pax[1]} طفل` : null, pax[2] ? `${pax[2]} رضيع` : null].filter(Boolean).join(" + "));
  return parts.join(" · ");
}
export function reasonLabel(reason) {
  if (reason === "IMAGE_REVIEW") return "صورة واردة تحتاج مراجعة";
  if (!reason) return "";
  if (reason.startsWith("PRICE_")) return `لا يوجد سعر صالح للعرض (${reason.slice(6)})`;
  return REASONS[reason] || reason;
}

async function alertStaff(conversation, reason, slots = null) {
  try {
    const users = await prisma.user.findMany({ where: { status: "ACTIVE", role: { in: ["SUPER_ADMIN", "ADMIN", "EMPLOYEE"] } }, select: { id: true }, take: 50 });
    const who = conversation.displayName || maskPhone(conversation.waId);
    const trip = tripSummary(slots || conversation.slots || {});
    await Promise.all(users.map((user) => createNotification({
      userId: user.id,
      type: "WHATSAPP_HANDOFF",
      title: "محادثة واتساب تحتاج موظف",
      message: `${who}: ${reasonLabel(reason)}${trip ? ` — ${trip}` : ""}`,
    })));
  } catch (error) {
    console.error("[whatsapp-bot] staff alert failed:", error?.message);
  }
}

// ---------------------------------------------------------------- outbound

function backoffMs(attempts) {
  return Math.min(15_000 * 2 ** Math.max(0, attempts - 1), 10 * 60_000);
}

export async function deliver(messageId, { config = botConfig() } = {}) {
  const now = new Date();
  const { count } = await prisma.waMessage.updateMany({
    where: { id: messageId, direction: "OUTBOUND", status: "PENDING", OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }] },
    data: { attempts: { increment: 1 }, nextAttemptAt: new Date(now.getTime() + 60_000) },
  });
  if (!count) return null;
  const message = await prisma.waMessage.findUnique({ where: { id: messageId }, include: { conversation: true } });
  const conversation = message.conversation;

  if (message.meta?.simulated) {
    return prisma.waMessage.update({ where: { id: messageId }, data: { status: "SIMULATED", sentAt: now, nextAttemptAt: null } });
  }
  if (message.author === "BOT" && now.getTime() - message.createdAt.getTime() > config.replyExpiryMinutes * 60_000) {
    await prisma.waConversation.update({ where: { id: conversation.id }, data: { needsAttention: true } });
    return prisma.waMessage.update({ where: { id: messageId }, data: { status: "EXPIRED", error: "REPLY_TOO_LATE", nextAttemptAt: null } });
  }
  if (!conversation.lastInboundAt || now.getTime() - conversation.lastInboundAt.getTime() > WINDOW_MS) {
    return prisma.waMessage.update({ where: { id: messageId }, data: { status: "FAILED", error: "WINDOW_CLOSED", nextAttemptAt: null } });
  }
  if (!canSend(config)) {
    await prisma.waConversation.update({ where: { id: conversation.id }, data: { needsAttention: true } });
    return prisma.waMessage.update({ where: { id: messageId }, data: { status: "FAILED", error: "NOT_CONFIGURED", nextAttemptAt: null } });
  }
  const result = await sendText(conversation.waId, message.body, config);
  if (result.ok) {
    return prisma.waMessage.update({ where: { id: messageId }, data: { status: "SENT", sentAt: new Date(), waMessageId: result.providerMessageId, error: null, nextAttemptAt: null } });
  }
  if (result.retryable && message.attempts < config.maxSendAttempts) {
    return prisma.waMessage.update({ where: { id: messageId }, data: { error: result.error, nextAttemptAt: new Date(Date.now() + backoffMs(message.attempts)) } });
  }
  await prisma.waConversation.update({ where: { id: conversation.id }, data: { needsAttention: true } });
  return prisma.waMessage.update({ where: { id: messageId }, data: { status: "FAILED", error: result.error, nextAttemptAt: null } });
}

// One recovery pass: due retries, and stored messages nobody answered
// (process restarted mid-turn, or the debounce timer was lost).
export async function recoverOnce({ config = botConfig() } = {}) {
  const now = new Date();
  const due = await prisma.waMessage.findMany({
    where: { direction: "OUTBOUND", status: "PENDING", OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }] },
    select: { id: true }, take: 50, orderBy: { createdAt: "asc" },
  });
  for (const { id } of due) await deliver(id, { config });
  const waiting = await prisma.waMessage.findMany({
    where: { direction: "INBOUND", status: "RECEIVED", createdAt: { lt: new Date(now.getTime() - config.debounceMs - 30_000) } },
    select: { conversationId: true }, distinct: ["conversationId"], take: 20,
  });
  for (const { conversationId } of waiting) await processConversation(conversationId, { config });
}

let recoveryTimer = null;
// One log line at startup for operators: switches, secrets present or not
// (never their values) and whether Meta accepts the token.
export async function botSelfCheck(config = botConfig(), env = process.env) {
  const status = botStatus(config);
  const secrets = secretsReport(env);
  const graph = config.enabled ? await checkSendingAccess(config) : { ok: false, error: "BOT_DISABLED" };
  return {
    enabled: status.enabled,
    testMode: status.testMode,
    allowListCount: status.allowListCount,
    phoneNumberIdSet: Boolean(config.phoneNumberId),
    missing: secrets.missing,
    placeholder: secrets.placeholder,
    appSecretFormatOk: secrets.appSecretFormatOk,
    graphAccess: graph.ok ? "ok" : graph.error || `HTTP ${graph.status}`,
  };
}

export function startBotWorkers({ intervalMs = 15_000 } = {}) {
  if (recoveryTimer) return;
  if (botConfig().enabled) {
    botSelfCheck()
      .then((report) => console.log(`[whatsapp-bot] self-check ${JSON.stringify(report)}`))
      .catch(() => console.log("[whatsapp-bot] self-check failed"));
  }
  const run = () => track(recoverOnce());
  recoveryTimer = setInterval(run, intervalMs);
  recoveryTimer.unref?.();
  setTimeout(run, 2000).unref?.();
}

// ---------------------------------------------------------------- staff

export async function staffReply(conversationId, user, text) {
  const conversation = await prisma.waConversation.findUnique({ where: { id: conversationId } });
  if (!conversation) return { error: "NOT_FOUND" };
  const body = String(text || "").trim();
  if (!body || body.length > 4000) return { error: "INVALID_TEXT" };
  const simulated = await prisma.waMessage.findFirst({ where: { conversationId, direction: "INBOUND" }, orderBy: { createdAt: "desc" }, select: { meta: true } });
  if (!simulated?.meta?.simulated && (!conversation.lastInboundAt || Date.now() - conversation.lastInboundAt.getTime() > WINDOW_MS)) {
    // Outside Meta's 24-hour window only an approved template may be sent.
    return { error: "WINDOW_CLOSED" };
  }
  // A staff message takes the conversation over: «نسيم» stays silent.
  await prisma.waConversation.update({
    where: { id: conversationId },
    data: { mode: "HUMAN", assignedUserId: user.id, needsAttention: false, lastMessageAt: new Date(), ...(conversation.mode !== "HUMAN" ? { handoffAt: new Date(), handoffReason: "STAFF_TOOK_OVER" } : {}) },
  });
  const message = await prisma.waMessage.create({
    data: { conversationId, direction: "OUTBOUND", author: "STAFF", staffUserId: user.id, body, status: "PENDING", meta: simulated?.meta?.simulated ? { simulated: true } : undefined },
  });
  return { message: await deliver(message.id) || message };
}

export async function setMode(conversationId, user, mode) {
  const conversation = await prisma.waConversation.findUnique({ where: { id: conversationId } });
  if (!conversation) return null;
  if (mode === "HUMAN") {
    return prisma.waConversation.update({ where: { id: conversationId }, data: { mode: "HUMAN", assignedUserId: user.id, handoffAt: new Date(), handoffReason: conversation.mode === "HUMAN" ? conversation.handoffReason : "STAFF_TOOK_OVER" } });
  }
  // Back to «نسيم»: messages that arrived meanwhile stay with staff (SKIPPED);
  // only new ones are answered.
  return prisma.waConversation.update({ where: { id: conversationId }, data: { mode: "BOT", assignedUserId: null, handoffReason: null, needsAttention: false } });
}
