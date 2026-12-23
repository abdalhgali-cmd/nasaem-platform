// «مركز تعليم نسيم» — routes added straight onto the «نسيم» router under
// /admin/learning (behind its requireAuth), so the RBAC baseline test sees
// each one. Managers import, approve, revoke and evaluate; every staff
// member can read the suggestions and the insights.
import multer from "multer";
import { z } from "zod";
import prisma from "../../../config/database.js";
import { requireRole } from "../../../middleware/auth.middleware.js";
import { logActivity } from "../../../utils/activityLog.js";
import { SERVICE_KEYS } from "../knowledge.js";
import { KINDS, LearningError, STATUSES, approveItem, compareBeforeAfter, deleteImport, evaluate, importChats, insights, refreshCandidates, rejectItem, revokeItem, updateItem } from "./learning.service.js";
import { learnedIndex, search } from "./retrieval.js";

const STAFF = ["SUPER_ADMIN", "ADMIN", "EMPLOYEE"];
const MANAGERS = ["SUPER_ADMIN", "ADMIN"];
export const MAX_FILES = 100;
export const MAX_FILE_BYTES = 25 * 1024 * 1024;
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_FILE_BYTES, files: MAX_FILES, fields: 10 },
  fileFilter: (req, file, done) => done(null, /\.(txt|zip|json)$/i.test(file.originalname)),
});

const fail = (res, error) => res.status(error.status || 400).json({ success: false, message: error.message });
const handle = (fn) => async (req, res, next) => {
  try { await fn(req, res); } catch (error) {
    if (error instanceof LearningError) return fail(res, error);
    next(error);
  }
};
const publicItem = (i) => ({ id: i.id, kind: i.kind, status: i.status, service: i.service, question: i.question, answer: i.answer, keywords: i.keywords || [], flags: i.flags || [], historicalPrices: i.historicalPrices || [], details: i.details || {}, frequency: i.frequency, source: i.source, importId: i.importId, appliedRef: i.appliedRef, reviewedAt: i.reviewedAt, reviewNote: i.reviewNote, createdAt: i.createdAt, updatedAt: i.updatedAt });

export function addLearningRoutes(router, base = "/admin/learning") {
  const receive = (req, res, next) => upload.array("files", MAX_FILES)(req, res, (error) => {
    if (!error) return next();
    if (error instanceof multer.MulterError) return res.status(400).json({ success: false, message: error.code === "LIMIT_FILE_SIZE" ? "ملف أكبر من 25 ميجابايت" : error.code === "LIMIT_FILE_COUNT" ? `الحد ${MAX_FILES} ملف في المرة` : "تعذّر رفع الملفات" });
    return next(error);
  });

  router.post(`${base}/imports`, requireRole(...MANAGERS), receive, handle(async (req, res) => {
    const files = req.files || [];
    if (!files.length) return res.status(400).json({ success: false, message: "اختر ملفاً واحداً على الأقل بصيغة TXT أو ZIP أو JSON" });
    const staffNames = String(req.body.staffNames || "").split(/[,،\n]/).map((s) => s.trim()).filter(Boolean).slice(0, 50);
    const share = Number(req.body.testShare ?? 20);
    const testShare = Number.isFinite(share) ? Math.min(50, Math.max(0, share)) / 100 : 0.2;
    const result = await importChats({ files, staffNames, testShare, userId: req.user.id });
    await logActivity({ userId: req.user.id, action: "WHATSAPP_LEARNING_IMPORT", entity: "BotLearningImport", entityId: result.id, newValue: { files: files.length, imported: result.stats.imported, test: result.stats.test, candidates: result.stats.candidates }, req });
    res.status(201).json({ success: true, data: result });
  }));

  router.get(`${base}/imports`, requireRole(...STAFF), handle(async (req, res) => {
    const imports = await prisma.botLearningImport.findMany({ orderBy: { createdAt: "desc" }, take: 50, select: { id: true, fileNames: true, stats: true, createdAt: true, _count: { select: { conversations: true } } } });
    res.json({ success: true, data: imports.map((i) => ({ id: i.id, fileNames: i.fileNames, stats: i.stats, createdAt: i.createdAt, conversations: i._count.conversations })) });
  }));

  router.delete(`${base}/imports/:id`, requireRole(...MANAGERS), handle(async (req, res) => {
    const result = await deleteImport(req.params.id);
    if (!result) return res.status(404).json({ success: false, message: "غير موجود" });
    await logActivity({ userId: req.user.id, action: "WHATSAPP_LEARNING_IMPORT_DELETE", entity: "BotLearningImport", entityId: req.params.id, newValue: result, req });
    res.json({ success: true, data: result });
  }));

  // A few redacted chats of one import, to check the redaction and the roles.
  router.get(`${base}/imports/:id/conversations`, requireRole(...MANAGERS), handle(async (req, res) => {
    const rows = await prisma.botLearningConversation.findMany({ where: { importId: req.params.id }, orderBy: { createdAt: "asc" }, take: Math.min(50, Number(req.query.take) || 10), select: { id: true, label: true, service: true, split: true, messages: true, redactions: true } });
    res.json({ success: true, data: rows });
  }));

  router.post(`${base}/refresh`, requireRole(...MANAGERS), handle(async (req, res) => {
    res.json({ success: true, data: await refreshCandidates({ userId: req.user.id }) });
  }));

  router.get(`${base}/items`, requireRole(...STAFF), handle(async (req, res) => {
    const where = {};
    if (STATUSES.includes(req.query.status)) where.status = req.query.status;
    if (KINDS.includes(req.query.kind)) where.kind = req.query.kind;
    if (SERVICE_KEYS.includes(req.query.service)) where.service = req.query.service;
    if (req.query.source === "CORRECTION" || req.query.source === "IMPORT") where.source = req.query.source;
    const take = Math.min(100, Math.max(1, Number(req.query.take) || 50));
    const skip = Math.max(0, Number(req.query.skip) || 0);
    const [rows, total] = await Promise.all([
      prisma.botLearningItem.findMany({ where, orderBy: [{ frequency: "desc" }, { updatedAt: "desc" }], take, skip }),
      prisma.botLearningItem.count({ where }),
    ]);
    res.json({ success: true, data: rows.map(publicItem), total, canReview: MANAGERS.includes(req.user.role) });
  }));

  const ItemChanges = z.object({
    question: z.string().max(200).optional(), answer: z.string().max(1500).optional(),
    keywords: z.union([z.array(z.string().max(60)).max(10), z.string().max(600)]).optional(),
    service: z.string().max(40).nullable().optional(), note: z.string().max(300).optional(), resolveConflict: z.boolean().optional(),
  }).strict();
  const parse = (req, res) => {
    const parsed = ItemChanges.safeParse(req.body || {});
    if (!parsed.success) { res.status(400).json({ success: false, message: "بيانات غير صالحة" }); return null; }
    return parsed.data;
  };

  router.patch(`${base}/items/:id`, requireRole(...MANAGERS), handle(async (req, res) => {
    const changes = parse(req, res); if (!changes) return;
    const item = await updateItem(req.params.id, changes);
    if (!item) return res.status(404).json({ success: false, message: "غير موجود" });
    res.json({ success: true, data: publicItem(item) });
  }));

  router.post(`${base}/items/:id/approve`, requireRole(...MANAGERS), handle(async (req, res) => {
    const changes = parse(req, res); if (!changes) return;
    const item = await approveItem(req.params.id, changes, { userId: req.user.id });
    if (!item) return res.status(404).json({ success: false, message: "غير موجود" });
    await logActivity({ userId: req.user.id, action: "WHATSAPP_LEARNING_APPROVE", entity: "BotLearningItem", entityId: item.id, newValue: { kind: item.kind, question: item.question, appliedRef: item.appliedRef }, req });
    res.json({ success: true, data: publicItem(item) });
  }));

  router.post(`${base}/items/:id/reject`, requireRole(...MANAGERS), handle(async (req, res) => {
    const changes = parse(req, res); if (!changes) return;
    const item = await rejectItem(req.params.id, { note: changes.note, userId: req.user.id });
    if (!item) return res.status(404).json({ success: false, message: "غير موجود" });
    await logActivity({ userId: req.user.id, action: "WHATSAPP_LEARNING_REJECT", entity: "BotLearningItem", entityId: item.id, newValue: { kind: item.kind }, req });
    res.json({ success: true, data: publicItem(item) });
  }));

  router.post(`${base}/items/:id/revoke`, requireRole(...MANAGERS), handle(async (req, res) => {
    const item = await revokeItem(req.params.id, { userId: req.user.id });
    if (!item) return res.status(404).json({ success: false, message: "غير موجود" });
    await logActivity({ userId: req.user.id, action: "WHATSAPP_LEARNING_REVOKE", entity: "BotLearningItem", entityId: item.id, newValue: { kind: item.kind, appliedRef: item.appliedRef }, req });
    res.json({ success: true, data: publicItem(item) });
  }));

  // What «نسيم» would answer from for a question (approved knowledge only).
  router.get(`${base}/search`, requireRole(...STAFF), handle(async (req, res) => {
    const q = String(req.query.q || "").slice(0, 500);
    const index = await learnedIndex();
    res.json({ success: true, data: q ? search(index, q, { limit: 5 }).map((r) => ({ id: r.doc.id, type: r.doc.type, question: r.doc.question, answer: r.doc.answer, score: Math.round(r.score * 100) / 100 })) : [] });
  }));

  router.get(`${base}/insights`, requireRole(...STAFF), handle(async (req, res) => {
    res.json({ success: true, data: await insights({ weeks: Math.min(26, Math.max(2, Number(req.query.weeks) || 8)) }) });
  }));

  router.post(`${base}/evaluate`, requireRole(...MANAGERS), handle(async (req, res) => {
    const importId = typeof req.body?.importId === "string" && req.body.importId ? req.body.importId : null;
    const result = req.body?.compare === false ? await evaluate({ importId, userId: req.user.id }) : await compareBeforeAfter({ importId, userId: req.user.id });
    res.json({ success: true, data: result });
  }));

  router.get(`${base}/evaluations/:id`, requireRole(...STAFF), handle(async (req, res) => {
    const run = await prisma.botEvalRun.findUnique({ where: { id: req.params.id } });
    if (!run) return res.status(404).json({ success: false, message: "غير موجود" });
    res.json({ success: true, data: run });
  }));
}
