import { flightFollowups } from "./inbox-offers.js";
import { inboxAlerts, alertFor } from "./inbox-priority.js";
import { unlink } from "node:fs/promises";
import { submitExternal } from "../finance/external-intake.js";
import { canLink, requestScope } from "./inbox-image.js";
import { downloadMedia } from "./transport.js";
import { requireFeatureEnabled } from "../feature-flags/feature-flags.middleware.js";
import { CONTACT_REQUEST_DOCUMENT_DIR, detectMimeTypeFromSignature, generateUniqueFilename, saveBufferToDirectory } from "../../middleware/upload.middleware.js";
// «نسيم» HTTP surface.
//
// PUBLIC (Meta only): GET/POST /webhook — verify token + X-Hub-Signature-256
//   (HMAC-SHA256 of the exact body with the app secret). Unsigned or wrongly
//   signed posts are refused; without an app secret configured every post is
//   refused (fail closed).
// INGEST (price monitors): POST /fares/ingest — Bearer FARE_INGEST_TOKEN,
//   compared in constant time. The office computer's Tarco / Badr monitors
//   push what they read; the cloud server answers customers from the stored
//   fares even when that computer is off.
// STAFF: everything under /admin, role-guarded.
import { Router } from "express";
import crypto from "node:crypto";
import rateLimit from "express-rate-limit";
import { z } from "zod";
import prisma from "../../config/database.js";
import { requireAuth, requireRole } from "../../middleware/auth.middleware.js";
import { logActivity } from "../../utils/activityLog.js";
import { isProductionDeployment } from "../../config/deployment.js";
import { normalizePhone } from "../../utils/phone.js";
import { getCurrencyRateStatuses, getCurrencyRates } from "../flights/flights.service.js";
import { botConfig, botStatus } from "./config.js";
import { tripSummary, botIdle, ingestWebhook, processConversation, reasonLabel, scheduleConversation, setMode, staffReply } from "./bot.service.js";
import { catalogFor, ferrySailings, quoteFlight } from "./pricing.service.js";
import { INFO_MAX_LENGTH, INFO_TOPICS, KnowledgeConflict, LIMITS, SERVICES, SERVICE_CATEGORIES, getKnowledge, offerIsValid, restoreKnowledge, saveKnowledge } from "./knowledge.js";
import { isKnownPlace } from "./dialect.js";
import { PASSENGER_TYPES, compareFares } from "./fare-quote.js";
import { recordPush } from "../flight-reservations/flight-sync.js";
import { INGEST_MAX_AGE_DAYS, ingestFares, reviewOutliers } from "./fare-store.js";
import { addLearningRoutes } from "./learning/learning.routes.js";
import { invalidateLearnedIndex } from "./learning/retrieval.js";
import { rateReply } from "./learning/learning.service.js";

// The six currencies the agency buys in (SDG per unit set in the admin rates).
const SUPPORTED_CURRENCIES = ["SDG", "SAR", "OMR", "AED", "USD", "EGP"];

const router = Router();
const STAFF = ["SUPER_ADMIN", "ADMIN", "EMPLOYEE"];
const MANAGERS = ["SUPER_ADMIN", "ADMIN"];

const safeEqual = (a, b) => {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

// ------------------------------------------------------------ Meta webhook

router.get("/webhook", (req, res) => {
  const config = botConfig();
  if (req.query["hub.mode"] === "subscribe" && config.verifyToken && safeEqual(req.query["hub.verify_token"] || "", config.verifyToken)) {
    return res.status(200).type("text/plain").send(String(req.query["hub.challenge"] || ""));
  }
  return res.sendStatus(403);
});

export function validSignature(rawBody, header, secret) {
  if (!secret || !rawBody || typeof header !== "string" || !header.startsWith("sha256=")) return false;
  const expected = `sha256=${crypto.createHmac("sha256", secret).update(rawBody).digest("hex")}`;
  return safeEqual(header, expected);
}

router.post("/webhook", async (req, res) => {
  const config = botConfig();
  if (!validSignature(req.rawBody, req.get("x-hub-signature-256"), config.appSecret)) return res.sendStatus(401);
  try {
    // Stored before acknowledging: if the database is down Meta gets a 500
    // and retries, so no message is lost.
    const conversations = await ingestWebhook(req.body, { config });
    res.sendStatus(200);
    for (const id of conversations) scheduleConversation(id, config);
  } catch (error) {
    console.error("[whatsapp-bot] webhook store failed:", error?.message);
    res.sendStatus(500);
  }
});

// ------------------------------------------------------------ fare ingest

const ingestLimiter = rateLimit({ windowMs: 60_000, limit: 120, standardHeaders: true, legacyHeaders: false });

function requireIngestToken(req, res, next) {
  const token = botConfig().ingestToken;
  const header = req.get("authorization") || "";
  const given = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (!token || token.length < 24 || !given || !safeEqual(given, token)) return res.status(401).json({ success: false, message: "Unauthorized" });
  next();
}

const money = z.union([z.number(), z.string().regex(/^\d+(\.\d+)?$/)]).transform(Number).refine((n) => Number.isFinite(n) && n >= 0);
const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const FareInput = z.object({
  source: z.enum(["TARCO", "BADR", "OTHER"]),
  passengerType: z.enum(PASSENGER_TYPES).default("ADULT"),
  account: z.string().trim().min(1).max(60),
  airlineCode: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{2,3}$/),
  origin: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/),
  destination: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/),
  departDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  flightNumber: z.string().trim().max(20).optional().nullable(),
  cabin: z.string().trim().max(30).optional().nullable(),
  baseAmount: money.optional().nullable(),
  taxAmount: money.optional().nullable(),
  totalAmount: money.refine((n) => n > 0, "totalAmount must be > 0"),
  netAmount: money.optional().nullable(),
  currency: z.string().trim().toUpperCase().refine((c) => SUPPORTED_CURRENCIES.includes(c), "unsupported currency"),
  seatsAvailable: z.number().int().min(0).max(999).optional().nullable(),
  available: z.boolean().optional(),
  observedAt: z.string().datetime({ offset: true }),
  // Flight details, sent only when the monitor really read them.
  departTime: clock.optional().nullable(), arriveTime: clock.optional().nullable(),
  durationMinutes: z.number().int().min(10).max(4320).optional().nullable(), stops: z.number().int().min(0).max(5).optional().nullable(), connectionMinutes: z.number().int().min(0).max(2880).optional().nullable(),
  baggage: z.string().trim().max(80).optional().nullable(), conditions: z.string().trim().max(500).optional().nullable(),
}).refine((f) => f.origin !== f.destination, "origin and destination must differ");
const IngestBody = z.object({ fares: z.array(FareInput).min(1).max(500) });

router.post("/fares/ingest", ingestLimiter, requireIngestToken, async (req, res, next) => {
  try {
    const parsed = IngestBody.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ success: false, message: "Invalid fares", issues: parsed.error.issues.slice(0, 10).map((i) => ({ path: i.path.join("."), message: i.message })) });
    const summary = await ingestFares(parsed.data.fares);
    await recordPush(parsed.data.fares);
    res.json({ success: true, data: summary });
  } catch (error) {
    next(error);
  }
});

// Token check for the monitors / bridge: 200 with a valid token, 401 without.
// Stores nothing.
router.get("/fares/ingest/ping", ingestLimiter, requireIngestToken, (req, res) => {
  res.json({ success: true, data: { ok: true, maxAgeDays: INGEST_MAX_AGE_DAYS, currencies: SUPPORTED_CURRENCIES } });
});

// ------------------------------------------------------------ staff admin

router.use("/admin", requireAuth);
// These legacy tables and settings belong to the agency's single configured
// WhatsApp sender and have no organization column. Until a scoped migration
// and sender-to-organization mapping exist, fail closed for other tenants,
// including their administrators. Never expose the agency's chats globally.
router.use("/admin", (req, res, next) => {
  if (req.user.organizationId !== "org_nasaem_default") {
    return res.status(403).json({ success: false, code: "WHATSAPP_ORGANIZATION_UNSUPPORTED", message: "خدمة نسيم غير مهيأة لهذه المؤسسة." });
  }
  next();
});

router.get("/admin/status", requireRole(...STAFF), async (req, res, next) => {
  try {
    const [rates, waiting, human, fares] = await Promise.all([
      getCurrencyRateStatuses(),
      prisma.waConversation.count({ where: { needsAttention: true } }),
      prisma.waConversation.count({ where: { mode: "HUMAN" } }),
      prisma.supplierFare.aggregate({ _max: { observedAt: true }, _count: { _all: true } }),
    ]);
    res.json({ success: true, data: { bot: botStatus(), rates, conversationsNeedingAttention: waiting, conversationsWithStaff: human, fares: { count: fares._count._all, lastObservedAt: fares._max.observedAt } } });
  } catch (error) { next(error); }
});

async function staffNames(ids) {
  const unique = [...new Set(ids.filter(Boolean))];
  if (!unique.length) return new Map();
  const users = await prisma.user.findMany({ where: { id: { in: unique } }, select: { id: true, fullName: true } });
  return new Map(users.map((u) => [u.id, u.fullName]));
}

router.get("/admin/flight-followups", requireRole(...STAFF), async (req, res, next) => {
  try {
    const data = await flightFollowups(prisma, new Date(), botConfig(), getCurrencyRates);
    const names = await staffNames(data.rows.map(row => row.assignedUserId));
    res.json({ success: true, data: { ...data, rows: data.rows.map(({ assignedUserId, ...row }) =>
      ({ ...row, assignedTo: names.get(assignedUserId) || null })) } });
  } catch (error) { next(error); }
});

router.get("/admin/conversations", requireRole(...STAFF), async (req, res, next) => {
  try {
    const filter = String(req.query.filter || "all");
    const where = filter === "attention" ? { needsAttention: true } : filter === "human" ? { mode: "HUMAN" } : filter === "bot" ? { mode: "BOT" } : {};
    const alerts = await inboxAlerts(prisma, Date.now(), where.mode);
    const manager = MANAGERS.includes(req.user.role);
    const include = { messages: { orderBy: { createdAt: "desc" }, take: 1, select: { body: true, transcript: true, author: true, createdAt: true, kind: true } } };
    const ids = [...alerts.keys()].sort((a, b) => {
      const x = alerts.get(a), y = alerts.get(b);
      return y.level - x.level || x.since - y.since;
    }).slice(0, 100);
    const urgent = ids.length ? await prisma.waConversation.findMany({
      where: { ...(!where.mode ? {} : { mode: where.mode }), id: { in: ids } }, include,
    }) : [];
    urgent.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
    const ordinary = urgent.length >= 100 ? [] : await prisma.waConversation.findMany({
      where: { ...where, id: { notIn: ids } }, orderBy: { lastMessageAt: "desc" }, take: 100 - urgent.length,
      include,
    });
    const rows = [...urgent, ...ordinary];
    const names = await staffNames(rows.map((r) => r.assignedUserId));
    res.json({
      success: true,
      data: rows.map((r) => ({
        alert: alertFor(alerts.get(r.id), manager, r.assignedUserId === req.user.id),
        id: r.id, waId: r.waId, displayName: r.displayName, mode: r.mode, needsAttention: r.needsAttention,
        handoffReason: r.handoffReason, handoffReasonLabel: reasonLabel(r.handoffReason), assignedTo: names.get(r.assignedUserId) || null,
        lastMessageAt: r.lastMessageAt, lastMessage: r.messages[0] || null, service: r.slots?.service || null, trip: tripSummary(r.slots || {}),
      })),
    });
  } catch (error) { next(error); }
});

router.get("/admin/conversations/:id", requireRole(...STAFF), async (req, res, next) => {
  try {
    const conversation = await prisma.waConversation.findUnique({ where: { id: req.params.id }, include: { messages: { orderBy: { createdAt: "desc" }, take: 300 } } });
    if (!conversation) return res.status(404).json({ success: false, message: "Conversation not found" });
    const names = await staffNames([conversation.assignedUserId, ...conversation.messages.map((m) => m.staffUserId)]);
    // Cost, account and margin are shown only to managers.
    const showCost = MANAGERS.includes(req.user.role);
    const { lockedUntil, ...rest } = conversation;
    res.json({
      success: true,
      data: {
        ...rest,
        handoffReasonLabel: reasonLabel(conversation.handoffReason),
        trip: tripSummary(conversation.slots || {}),
        assignedTo: names.get(conversation.assignedUserId) || null,
        windowOpen: Boolean(conversation.lastInboundAt && Date.now() - conversation.lastInboundAt.getTime() < 24 * 3600 * 1000),
        messages: conversation.messages.slice().reverse().map((m) => ({
          intake: Boolean(m.meta?.linkedIntake), linked: Boolean(m.meta?.linkedDocument), id: m.id, direction: m.direction, author: m.author, kind: m.kind, body: m.body, transcript: m.transcript, status: m.status,
          intent: m.intent, error: m.error, createdAt: m.createdAt, sentAt: m.sentAt, staffName: names.get(m.staffUserId) || null,
          quote: m.meta?.quote ? (showCost ? m.meta.quote : { kind: m.meta.quote.kind, sale: m.meta.quote.sale, reason: m.meta.quote.reason }) : null,
          parser: m.meta?.parser || null, simulated: Boolean(m.meta?.simulated), deliveryStatus: m.meta?.deliveryStatus || null,
        })),
      },
    });
  } catch (error) { next(error); }
});

const imagePath = "/admin/conversations/:id/images/:messageId";
async function inboxImage(req, res, next) {
  res.set("Cache-Control", "private, no-store");
  const row = await prisma.waMessage.findFirst({
    where: { id: req.params.messageId, conversationId: req.params.id, author: "CUSTOMER", direction: "INBOUND", kind: "IMAGE" },
    include: { conversation: true }
  });
  if (!row) return res.status(404).json({success:false,message:"الصورة غير متاحة"});
  const scope = requestScope(req.user, row.conversation);
  if (!scope || !row?.mediaId || row.meta?.simulated) return res.status(403).json({ success: false, message: "المعاينة للمدير أو الموظف المكلّف بالمحادثة فقط." });
  if (!canLink(row.meta)) return res.status(409).json({ success: false, message: "تم ربط الصورة مسبقاً." });
  if (req.user.role === "EMPLOYEE" && !await prisma.contactRequest.findFirst({where: scope, select: {id:true}})) {
    return res.status(403).json({ success:false, message:"يحتاج الموظف إلى طلب مفتوح مكلّف به لنفس الرقم. حوّل المراجعة للمدير." });
  }
  let media;
  try { media = await downloadMedia(row.mediaId); }
  catch { return res.status(422).json({ success: false, message: "تعذر تحميل الصورة. اطلب إعادة إرسالها." }); }
  const mime = detectMimeTypeFromSignature(media.bytes);
  if (!["image/jpeg", "image/png"].includes(mime) || mime !== media.mimeType.split(";")[0] || media.bytes.length > 5 * 1024 * 1024) {
    return res.status(422).json({ success: false, message: "اطلب صورة JPG أو PNG بحجم لا يتجاوز ٥ ميغابايت." });
  }
  res.locals.inbox = { row, scope, mime, bytes: media.bytes };
  next();
}
router.get(imagePath, requireRole(...STAFF), requireFeatureEnabled("DOCUMENTS"), inboxImage, async (req, res) => {
  const { row, scope, mime, bytes } = res.locals.inbox;
  const requests = await prisma.contactRequest.findMany({ where: scope, orderBy: { createdAt: "desc" },
    select: { id: true, service: true, createdAt: true, travelers: { select: { id: true, fullName: true } } } });
  await logActivity({ userId: req.user.id, action: "WHATSAPP_IMAGE_VIEW", entity: "WaMessage", entityId: row.id, req });
  res.json({ success: true, data: { requests, mime, image: bytes.toString("base64") } });
});

router.post(imagePath + "/collection", requireRole(...STAFF), requireFeatureEnabled("DOCUMENTS"), inboxImage, submitExternal);

router.post(imagePath + "/passport", requireRole(...STAFF), requireFeatureEnabled("DOCUMENTS"), inboxImage, async (req, res, next) => {
  const { row, mime, bytes } = res.locals.inbox;
  const parsed = z.object({ requestId: z.string().min(1), travelerId: z.string().min(1), verified: z.literal(true) }).strict().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, message: "طابق الصورة مع المسافر أولاً." });
  const { requestId, travelerId } = parsed.data;
  const fileName = mime === "image/jpeg" ? "passport.jpg" : "passport.png";
  const name = generateUniqueFilename(fileName);
  const id = "wa_" + row.id;
  let saved;
  try {
    const linked = await prisma.$transaction(async tx => {
      const current = await tx.waConversation.findUnique({ where: { id: row.conversationId } });
      const scope = requestScope(req.user, current);
      if (!scope || !await tx.contactRequest.findFirst({ where: { ...scope, id: requestId, travelers: { some: { id: travelerId } } }, select: { id: true } })) return false;
      const claim = await tx.waMessage.updateMany({ where: { id: row.id, meta: { equals: row.meta } },
        data: { meta: { ...row.meta, linkedDocument: id, linkedBy: req.user.id } } });
      if (!claim.count) return false;
      saved = saveBufferToDirectory(bytes, CONTACT_REQUEST_DOCUMENT_DIR, name);
      await tx.contactRequestDocument.create({ data: { id, contactRequestId: requestId, travelerId, fileName,
        storagePath: "contact-request-documents/" + name, label: "صورة الجواز من واتساب", sizeBytes: bytes.length,
        mimeType: mime, status: "PENDING", classification: "INTERNAL_DOCUMENT" } });
      return true;
    }, { isolationLevel: "Serializable" });
    if (!linked) return res.status(409).json({ success: false, message: "راجع الطلب والمسافر وحالة الربط." });
  } catch (error) {
    if (saved && !(await prisma.contactRequestDocument.findUnique({ where: { id } }))) await unlink(saved).catch(() => {});
    if (["P2002", "P2034"].includes(error.code)) return res.status(409).json({ success: false, message: "تغيّرت البيانات. حدّث المحادثة." });
    return next(error);
  }
  await logActivity({ userId: req.user.id, action: "WHATSAPP_PASSPORT_LINK", entity: "ContactRequestDocument", entityId: id, req });
  res.json({ success: true });
});

const ReplyBody = z.object({ text: z.string().trim().min(1).max(4000) });
router.post("/admin/conversations/:id/reply", requireRole(...STAFF), async (req, res, next) => {
  try {
    const parsed = ReplyBody.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ success: false, message: "النص مطلوب (حتى 4000 حرف)" });
    const result = await staffReply(req.params.id, req.user, parsed.data.text);
    if (result.error === "NOT_FOUND") return res.status(404).json({ success: false, message: "Conversation not found" });
    if (result.error === "WINDOW_CLOSED") return res.status(409).json({ success: false, code: "WINDOW_CLOSED", message: "مرّت 24 ساعة على آخر رسالة من العميل؛ واتساب يسمح فقط بقالب معتمد. تواصل مع العميل بطريقة أخرى أو انتظر رسالته." });
    if (result.error) return res.status(400).json({ success: false, message: "نص غير صالح" });
    await logActivity({ userId: req.user.id, action: "WHATSAPP_STAFF_REPLY", entity: "WaConversation", entityId: req.params.id, req });
    res.json({ success: true, data: { id: result.message.id, status: result.message.status, error: result.message.error || null } });
  } catch (error) { next(error); }
});

const ModeBody = z.object({ mode: z.enum(["BOT", "HUMAN"]) });
router.post("/admin/conversations/:id/mode", requireRole(...STAFF), async (req, res, next) => {
  try {
    const parsed = ModeBody.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ success: false, message: "mode must be BOT or HUMAN" });
    const updated = await setMode(req.params.id, req.user, parsed.data.mode);
    if (!updated) return res.status(404).json({ success: false, message: "Conversation not found" });
    await logActivity({ userId: req.user.id, action: parsed.data.mode === "HUMAN" ? "WHATSAPP_TAKE_OVER" : "WHATSAPP_RETURN_TO_BOT", entity: "WaConversation", entityId: updated.id, req });
    res.json({ success: true, data: { id: updated.id, mode: updated.mode } });
  } catch (error) { next(error); }
});

// Simulator: talk to «نسيم» from the admin panel without WhatsApp. Never
// sends anything to Meta (replies are SIMULATED). Refused on production.
const SimulateBody = z.object({ phone: z.string().trim().min(6).max(20), text: z.string().trim().min(1).max(2000) });
router.post("/admin/simulate", requireRole(...MANAGERS), async (req, res, next) => {
  try {
    if (isProductionDeployment()) return res.status(404).json({ success: false, message: "Not found" });
    const parsed = SimulateBody.safeParse(req.body);
    const waId = parsed.success ? normalizePhone(parsed.data.phone) : "";
    if (!parsed.success || !/^\d{8,15}$/.test(waId)) return res.status(400).json({ success: false, message: "رقم ونص صالحان مطلوبان" });
    const messageId = `sim.${crypto.randomUUID()}`;
    const payload = { entry: [{ changes: [{ value: { contacts: [{ wa_id: waId, profile: { name: "محاكاة" } }], messages: [{ from: waId, id: messageId, timestamp: String(Math.floor(Date.now() / 1000)), type: "text", text: { body: parsed.data.text } }] } }] }] };
    const [conversationId] = await ingestWebhook(payload, { simulated: true });
    if (conversationId) {
      await botIdle(2000);
      await processConversation(conversationId);
    }
    const reply = await prisma.waMessage.findFirst({ where: { botReplyForId: { not: null }, conversation: { waId } }, orderBy: { createdAt: "desc" } });
    const inbound = await prisma.waMessage.findUnique({ where: { waMessageId: messageId } });
    res.json({ success: true, data: { conversationId, inboundStatus: inbound?.status || null, reply: reply && reply.createdAt >= inbound.createdAt ? { body: reply.body, intent: reply.intent, status: reply.status, quote: reply.meta?.quote || null, parser: reply.meta?.parser || null } : null } });
  } catch (error) { next(error); }
});

// Fares (internal costs): managers only.
router.get("/admin/fares", requireRole(...MANAGERS), async (req, res, next) => {
  try {
    const where = {};
    if (req.query.origin) where.origin = String(req.query.origin).toUpperCase();
    if (req.query.destination) where.destination = String(req.query.destination).toUpperCase();
    if (/^\d{4}-\d{2}-\d{2}$/.test(String(req.query.date || ""))) where.departDate = new Date(`${req.query.date}T00:00:00.000Z`);
    if (["ACTIVE", "QUARANTINED", "APPROVED", "REJECTED"].includes(String(req.query.reviewStatus))) where.reviewStatus = String(req.query.reviewStatus);
    const fares = await prisma.supplierFare.findMany({ where, orderBy: [{ departDate: "asc" }, { observedAt: "desc" }], take: 200 });
    res.json({ success: true, data: fares });
  } catch (error) { next(error); }
});

// Same flight, every account side by side (cost in SDG at today's rates).
const CompareQuery = z.object({ origin: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/), destination: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() });
router.get("/admin/fares/compare", requireRole(...MANAGERS), async (req, res, next) => {
  try {
    const parsed = CompareQuery.safeParse(req.query);
    if (!parsed.success) return res.status(400).json({ success: false, message: "origin and destination (IATA) are required" });
    const { origin, destination, date } = parsed.data;
    const today = new Date(new Date().toISOString().slice(0, 10) + "T00:00:00.000Z");
    const where = { origin, destination, ...(date ? { departDate: new Date(`${date}T00:00:00.000Z`) } : { departDate: { gte: today } }) };
    const [fares, rates] = await Promise.all([prisma.supplierFare.findMany({ where, orderBy: [{ departDate: "asc" }], take: 1000 }), getCurrencyRates()]);
    res.json({ success: true, data: { rates, maxAgeHours: botConfig().fareMaxAgeHours, flights: compareFares(fares, rates, { maxAgeHours: botConfig().fareMaxAgeHours }) } });
  } catch (error) { next(error); }
});

// Review a held / suspicious fare. Nothing is deleted.
const ReviewBody = z.object({ status: z.enum(["APPROVED", "REJECTED", "ACTIVE"]), note: z.string().trim().max(300).optional() });
router.post("/admin/fares/:id/review", requireRole(...MANAGERS), async (req, res, next) => {
  try {
    const parsed = ReviewBody.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ success: false, message: "status must be APPROVED, REJECTED or ACTIVE" });
    const before = await prisma.supplierFare.findUnique({ where: { id: req.params.id } });
    if (!before) return res.status(404).json({ success: false, message: "Fare not found" });
    const fare = await prisma.supplierFare.update({ where: { id: before.id }, data: { reviewStatus: parsed.data.status, reviewReason: parsed.data.note || before.reviewReason, reviewedById: req.user.id, reviewedAt: new Date() } });
    await logActivity({ userId: req.user.id, action: "WHATSAPP_FARE_REVIEW", entity: "SupplierFare", entityId: fare.id, oldValue: { reviewStatus: before.reviewStatus }, newValue: { reviewStatus: fare.reviewStatus, note: parsed.data.note || null }, req });
    if (parsed.data.status === "ACTIVE") {
      const day = fare.departDate.toISOString().slice(0, 10);
      await reviewOutliers([`${fare.origin}|${fare.destination}|${day}`]);
    }
    res.json({ success: true, data: await prisma.supplierFare.findUnique({ where: { id: fare.id } }) });
  } catch (error) { next(error); }
});

// Sync feed for the staff prices app («نسائم-أسعار الطيران»): staff sign in
// with their own account (Bearer access token from /auth/login); no key is
// built into the app. Internal costs: managers only.
const FeedQuery = z.object({ since: z.string().datetime({ offset: true }).optional(), days: z.coerce.number().int().min(1).max(14).default(3) });
router.get("/admin/fares/feed", requireRole(...MANAGERS), async (req, res, next) => {
  try {
    const parsed = FeedQuery.safeParse(req.query);
    if (!parsed.success) return res.status(400).json({ success: false, message: "Invalid query" });
    const now = new Date();
    const today = new Date(now.toISOString().slice(0, 10) + "T00:00:00.000Z");
    const observedFrom = new Date(now.getTime() - parsed.data.days * 86400_000);
    const where = { departDate: { gte: today }, observedAt: { gte: observedFrom }, ...(parsed.data.since ? { updatedAt: { gt: new Date(parsed.data.since) } } : {}) };
    const [fares, rates, rules] = await Promise.all([
      prisma.supplierFare.findMany({ where, orderBy: [{ origin: "asc" }, { destination: "asc" }, { departDate: "asc" }], take: 5000,
        select: { id: true, source: true, account: true, airlineCode: true, origin: true, destination: true, departDate: true, flightNumber: true, cabin: true, passengerType: true, totalAmount: true, netAmount: true, currency: true, seatsAvailable: true, available: true, observedAt: true, reviewStatus: true, reviewReason: true, updatedAt: true } }),
      getCurrencyRates(),
      prisma.botMarginRule.findMany({ where: { active: true } }),
    ]);
    res.json({ success: true, data: { serverTime: now.toISOString(), maxAgeHours: botConfig().fareMaxAgeHours, currencies: SUPPORTED_CURRENCIES, rates, marginRules: rules, fares, truncated: fares.length === 5000 } });
  } catch (error) { next(error); }
});

const QuoteQuery = z.object({ origin: z.string().toUpperCase(), destination: z.string().toUpperCase(), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), travelers: z.coerce.number().int().min(1).max(9).default(1) });
router.get("/admin/quote-preview", requireRole(...MANAGERS), async (req, res, next) => {
  try {
    const parsed = QuoteQuery.safeParse(req.query);
    if (!parsed.success || !isKnownPlace(parsed.data.origin) || !isKnownPlace(parsed.data.destination)) return res.status(400).json({ success: false, message: "origin, destination (IATA) and date are required" });
    res.json({ success: true, data: await quoteFlight(parsed.data) });
  } catch (error) { next(error); }
});

// Margin rules.
const RuleBody = z.object({
  service: z.enum(["FLIGHT"]).default("FLIGHT"),
  airlineCode: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{2,3}$/).nullable().optional(),
  origin: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/).nullable().optional(),
  destination: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/).nullable().optional(),
  passengerType: z.enum(PASSENGER_TYPES).nullable().optional(),
  marginPercent: z.coerce.number().min(0).max(200),
  minMarginSdg: z.coerce.number().min(0).max(100_000_000).default(0),
  roundToSdg: z.coerce.number().int().min(1).max(1_000_000).default(1000),
  active: z.boolean().default(true),
});

router.get("/admin/margins", requireRole(...MANAGERS), async (req, res, next) => {
  try {
    res.json({ success: true, data: await prisma.botMarginRule.findMany({ orderBy: [{ active: "desc" }, { updatedAt: "desc" }] }) });
  } catch (error) { next(error); }
});

router.post("/admin/margins", requireRole(...MANAGERS), async (req, res, next) => {
  try {
    const parsed = RuleBody.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ success: false, message: "Invalid margin rule", issues: parsed.error.issues.map((i) => i.path.join(".")) });
    const rule = await prisma.botMarginRule.create({ data: { ...parsed.data, airlineCode: parsed.data.airlineCode || null, origin: parsed.data.origin || null, destination: parsed.data.destination || null, passengerType: parsed.data.passengerType || null, updatedById: req.user.id } });
    await logActivity({ userId: req.user.id, action: "WHATSAPP_MARGIN_CREATE", entity: "BotMarginRule", entityId: rule.id, newValue: parsed.data, req });
    res.status(201).json({ success: true, data: rule });
  } catch (error) { next(error); }
});

router.patch("/admin/margins/:id", requireRole(...MANAGERS), async (req, res, next) => {
  try {
    const before = await prisma.botMarginRule.findUnique({ where: { id: req.params.id } });
    if (!before) return res.status(404).json({ success: false, message: "Rule not found" });
    const parsed = RuleBody.partial().safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ success: false, message: "Invalid margin rule" });
    const rule = await prisma.botMarginRule.update({ where: { id: before.id }, data: { ...parsed.data, updatedById: req.user.id } });
    await logActivity({ userId: req.user.id, action: "WHATSAPP_MARGIN_UPDATE", entity: "BotMarginRule", entityId: rule.id, oldValue: before, newValue: parsed.data, req });
    res.json({ success: true, data: rule });
  } catch (error) { next(error); }
});

// Quoted margins (estimated profit of what «نسيم» quoted; not bookings).
router.get("/admin/profit-summary", requireRole(...MANAGERS), async (req, res, next) => {
  try {
    const days = Math.min(90, Math.max(1, Number(req.query.days) || 30));
    const since = new Date(Date.now() - days * 86400_000);
    const rows = await prisma.waMessage.findMany({ where: { direction: "OUTBOUND", author: "BOT", createdAt: { gte: since }, intent: "FLIGHT" }, select: { meta: true, createdAt: true } });
    const quotes = rows.map((r) => r.meta?.quote).filter((q) => q?.internal?.marginSdg !== undefined && q?.sale);
    const totalMargin = quotes.reduce((s, q) => s + Number(q.internal.marginSdg) * Number(q.sale.travelers || 1), 0);
    const totalSale = quotes.reduce((s, q) => s + Number(q.sale.totalSdg || 0), 0);
    const bookings = await prisma.waConversation.count({ where: { handoffReason: "BOOKING_REQUEST", handoffAt: { gte: since } } });
    res.json({ success: true, data: { days, quotes: quotes.length, quotedSaleSdg: totalSale, quotedMarginSdg: Math.round(totalMargin), averageMarginPercent: totalSale ? Math.round((totalMargin / totalSale) * 1000) / 10 : null, bookingRequests: bookings } });
  } catch (error) { next(error); }
});

// «معرفة نسيم»: everything «نسيم» may tell a customer, in one place. Prices
// and services stay in their own admin pages (services, visas, ferries,
// fares, rates, margins); this shows what «نسيم» reads from them and edits
// the rest (knowledge.js), which «نسيم» quotes word for word.
const KNOWLEDGE_SERVICES = [
  { key: "UMRAH", title: "العمرة", editPath: "/admin/services" },
  { key: "HAJJ", title: "الحج", editPath: "/admin/services" },
  { key: "VISA", title: "التأشيرات", editPath: "/admin/visas" },
  { key: "SECURITY_APPROVAL", title: "الموافقة الأمنية لمصر", editPath: "/admin/visas" },
  { key: "HOTEL", title: "الفنادق", editPath: "/admin/services" },
  { key: "HONEYMOON", title: "شهر العسل", editPath: "/admin/services" },
  { key: "TOUR", title: "البرامج السياحية", editPath: "/admin/services" },
];
router.get("/admin/knowledge", requireRole(...STAFF), async (req, res, next) => {
  try {
    const now = new Date();
    const freshSince = new Date(now.getTime() - botConfig().fareMaxAgeHours * 3600 * 1000);
    const [services, sailings, knowledge, rates, fares, freshFares, margins] = await Promise.all([
      Promise.all(KNOWLEDGE_SERVICES.map(async (service) => {
        const items = await catalogFor(service.key);
        return {
          ...service,
          categories: SERVICE_CATEGORIES[service.key] || [],
          items: items.map(({ id, code, name, mode, unitPrice, currency, unitPriceSdg, priceUnit }) => ({ id, code, name, mode, unitPrice, currency, unitPriceSdg, priceUnit })),
        };
      })),
      ferrySailings({ now }),
      getKnowledge(),
      getCurrencyRateStatuses(),
      prisma.supplierFare.aggregate({ _max: { observedAt: true }, _count: { _all: true } }),
      prisma.supplierFare.count({ where: { observedAt: { gte: freshSince }, available: true, reviewStatus: { in: ["ACTIVE", "APPROVED"] } } }),
      prisma.botMarginRule.count({ where: { active: true } }),
    ]);
    res.json({
      success: true,
      data: {
        services,
        ferries: { editPath: "/admin-dashboard.html", upcoming: sailings },
        flights: { faresTotal: fares._count._all, freshFares, lastObservedAt: fares._max.observedAt, activeMarginRules: margins, rates },
        offered: SERVICES.map((s) => ({ ...s, enabled: knowledge.services[s.key] })),
        info: { topics: INFO_TOPICS, values: knowledge.info, maxLength: INFO_MAX_LENGTH },
        branches: knowledge.branches,
        offers: knowledge.offers.map((o) => ({ ...o, validNow: offerIsValid(o, now) })),
        faqs: knowledge.faqs,
        limits: LIMITS,
        version: knowledge.version,
        updatedAt: knowledge.updatedAt,
        canEdit: MANAGERS.includes(req.user.role),
      },
    });
  } catch (error) { next(error); }
});

const shortText = (max) => z.string().trim().max(max);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional();
const KnowledgeBody = z.object({
  version: z.number().int().min(0),
  info: z.object(Object.fromEntries(INFO_TOPICS.map((t) => [t.key, shortText(INFO_MAX_LENGTH).optional()]))).strict().optional(),
  services: z.object(Object.fromEntries(SERVICES.map((s) => [s.key, z.boolean().optional()]))).strict().optional(),
  branches: z.array(z.object({
    id: z.string().max(40).optional(), name: shortText(80).min(1), city: shortText(60).optional(), address: shortText(300).optional(), hours: shortText(200).optional(),
    phone: shortText(40).optional(), whatsapp: shortText(40).optional(), mapUrl: z.union([z.literal(""), z.string().trim().url().startsWith("https://").max(500)]).optional(), active: z.boolean().optional(),
  }).strict()).max(LIMITS.branches).optional(),
  offers: z.array(z.object({
    id: z.string().max(40).optional(), service: z.enum([...SERVICES.map((s) => s.key), "OTHER"]), title: shortText(120).min(1), details: shortText(600).optional(),
    price: z.number().min(0).max(1_000_000_000).nullable().optional(), currency: z.enum(["SDG", "SAR", "USD", "AED", "OMR", "EGP"]).optional(),
    terms: shortText(600).optional(), validFrom: day, validUntil: day, active: z.boolean().optional(),
  }).strict().refine((o) => !o.validFrom || !o.validUntil || o.validFrom <= o.validUntil, { message: "validUntil before validFrom" })).max(LIMITS.offers).optional(),
  faqs: z.array(z.object({
    id: z.string().max(40).optional(), question: shortText(200).min(1), answer: shortText(INFO_MAX_LENGTH).min(1),
    keywords: z.array(shortText(60).min(3)).min(1).max(10), active: z.boolean().optional(),
  }).strict()).max(LIMITS.faqs).optional(),
}).strict();

router.put("/admin/knowledge", requireRole(...MANAGERS), async (req, res, next) => {
  try {
    const parsed = KnowledgeBody.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ success: false, message: "بيانات غير صالحة", errors: parsed.error.issues.slice(0, 5).map((i) => ({ path: i.path.join("."), message: i.message })) });
    const { version, ...changes } = parsed.data;
    let saved;
    try {
      saved = await saveKnowledge(changes, { expectedVersion: version, userId: req.user.id });
    } catch (error) {
      if (error instanceof KnowledgeConflict) return res.status(409).json({ success: false, message: "عدّل موظف آخر المعرفة قبلك. حدّث الصفحة وأعد التعديل.", version: error.version });
      throw error;
    }
    if (saved.changed.length) await logActivity({ userId: req.user.id, action: "WHATSAPP_KNOWLEDGE_UPDATE", entity: "Setting", entityId: "whatsapp_bot_knowledge", newValue: { changed: saved.changed, version: saved.knowledge.version }, req });
    res.json({ success: true, data: { version: saved.knowledge.version, changed: saved.changed, updatedAt: saved.knowledge.updatedAt } });
  } catch (error) { next(error); }
});

// Who changed what, newest first (the sections, not the text).
router.get("/admin/knowledge/history", requireRole(...STAFF), async (req, res, next) => {
  try {
    const logs = await prisma.activityLog.findMany({ where: { action: "WHATSAPP_KNOWLEDGE_UPDATE" }, orderBy: { createdAt: "desc" }, take: 30, select: { id: true, userId: true, createdAt: true, newValue: true } });
    const names = await staffNames(logs.map((l) => l.userId));
    res.json({ success: true, data: logs.map((l) => ({ id: l.id, at: l.createdAt, by: names.get(l.userId) || null, changed: l.newValue?.changed || [], version: l.newValue?.version ?? null })) });
  } catch (error) { next(error); }
});

// Every saved version of «معرفة نسيم» (newest first) and putting one back.
router.get("/admin/knowledge/revisions", requireRole(...STAFF), async (req, res, next) => {
  try {
    const rows = await prisma.botKnowledgeRevision.findMany({ orderBy: { version: "desc" }, take: 50, select: { version: true, userId: true, note: true, createdAt: true } });
    const names = await staffNames(rows.map((r) => r.userId));
    res.json({ success: true, data: rows.map((r) => ({ version: r.version, at: r.createdAt, by: names.get(r.userId) || null, note: r.note })) });
  } catch (error) { next(error); }
});

router.post("/admin/knowledge/restore", requireRole(...MANAGERS), async (req, res, next) => {
  try {
    const parsed = z.object({ version: z.number().int().min(1), expectedVersion: z.number().int().min(0) }).strict().safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ success: false, message: "بيانات غير صالحة" });
    let saved;
    try {
      saved = await restoreKnowledge(parsed.data.version, { userId: req.user.id, expectedVersion: parsed.data.expectedVersion });
    } catch (error) {
      if (error instanceof KnowledgeConflict) return res.status(409).json({ success: false, message: "عدّل موظف آخر المعرفة قبلك. حدّث الصفحة وأعد المحاولة.", version: error.version });
      throw error;
    }
    if (!saved) return res.status(404).json({ success: false, message: "النسخة غير موجودة" });
    invalidateLearnedIndex();
    await logActivity({ userId: req.user.id, action: "WHATSAPP_KNOWLEDGE_UPDATE", entity: "Setting", entityId: "whatsapp_bot_knowledge", newValue: { changed: saved.changed, version: saved.knowledge.version, restoredFrom: parsed.data.version }, req });
    res.json({ success: true, data: { version: saved.knowledge.version, changed: saved.changed } });
  } catch (error) { next(error); }
});

// A staff rating of a «نسيم» reply, with an optional corrected reply that a
// manager can approve as an example.
router.post("/admin/messages/:id/feedback", requireRole(...STAFF), async (req, res, next) => {
  try {
    const parsed = z.object({ rating: z.union([z.literal(1), z.literal(-1)]), correction: z.string().max(1500).optional() }).strict().safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ success: false, message: "بيانات غير صالحة" });
    const result = await rateReply(req.params.id, { ...parsed.data, userId: req.user.id });
    if (!result) return res.status(404).json({ success: false, message: "رد «نسيم» غير موجود" });
    res.json({ success: true, data: result });
  } catch (error) { next(error); }
});

addLearningRoutes(router);

export default router;
