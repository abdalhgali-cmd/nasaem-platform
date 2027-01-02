import path from "node:path";
import { Router } from "express";
import { z } from "zod";
import { requireAuth, requireRole } from "../../middleware/auth.middleware.js";
import { SUPPORT_FILE_DIR, uploadSupportFile } from "../../middleware/upload.middleware.js";
import { jsonSettingHandlers } from "../../utils/json-setting.js";
import { sendRefusal } from "../contact-request-workflow/workflow-lock.js";
import { DEPARTMENT_KEYS } from "../staff-departments/departments.js";
import prisma from "../../config/database.js";
import {
  closeConversation, conversationFile, customerConversation, customerConversations, customerMessage, openConversation, ownerWhere, proposeKnowledge,
  rateConversation, ratings, returnToAssistant, staffConversation, staffConversations, staffMessage, staffScope, transferConversation,
} from "./support-chat.service.js";
import { supportSetting } from "./support-settings.js";

const clientKey = z.string().trim().regex(/^[A-Za-z0-9-]{8,64}$/);
const messageBody = z.object({ body: z.string().max(4000, "الرسالة طويلة (4000 حرف كحد أقصى).").optional(), clientKey }).strict();
const notFound = (res) => res.status(404).json({ success: false, message: "المحادثة غير موجودة" });

const handle = (work) => async (req, res, next) => { try { await work(req, res); } catch (error) { next(error); } };
function parse(res, schema, value) {
  const parsed = schema.safeParse(value || {});
  if (parsed.success) return parsed.data;
  res.status(400).json({ success: false, code: "VALIDATION_ERROR", message: parsed.error.issues[0]?.message?.match(/[\u0600-\u06FF]/) ? parsed.error.issues[0].message : "راجع البيانات المدخلة." });
  return null;
}
function failed(res, result) {
  if (result.refusal) { sendRefusal(res, result.refusal); return true; }
  if (result.error) { notFound(res); return true; }
  return false;
}
// Never cached or sniffed: a file is shown only to who may read its conversation.
const sendFile = (res, file) => (file
  ? res.sendFile(path.join(SUPPORT_FILE_DIR, path.basename(file.filePath)), { headers: { "Content-Type": file.mimeType, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } })
  : notFound(res));

/** /support/… for phone tracking and the account. */
export function mountCustomerSupport(router, { audience, guards = [] }) {
  const ownerOf = audience === "tracking" ? (req) => ({ phone: req.trackingPhone }) : (req) => ({ customerId: req.customer.id });
  router.get("/support/conversations", ...guards, handle(async (req, res) => res.json({ success: true, data: await customerConversations(ownerOf(req)) })));
  router.post("/support/conversations", ...guards, handle(async (req, res) => {
    const body = parse(res, z.object({ requestId: z.string().trim().min(1).max(60).nullable().optional() }).strict(), req.body);
    if (!body) return;
    const result = await openConversation(ownerOf(req), { requestId: body.requestId || null });
    if (failed(res, result)) return;
    res.status(result.created ? 201 : 200).json({ success: true, data: await customerConversation(ownerOf(req), result.conversation.id) });
  }));
  router.get("/support/conversations/:id", ...guards, handle(async (req, res) => {
    const data = await customerConversation(ownerOf(req), req.params.id);
    return data ? res.json({ success: true, data }) : notFound(res);
  }));
  router.post("/support/conversations/:id/messages", ...guards, uploadSupportFile, handle(async (req, res) => {
    const body = parse(res, messageBody, req.body);
    if (!body) return;
    const result = await customerMessage(ownerOf(req), req.params.id, { ...body, file: req.file });
    if (failed(res, result)) return;
    res.status(result.replayed ? 200 : 201).json({ success: true, data: await customerConversation(ownerOf(req), req.params.id) });
  }));
  router.post("/support/conversations/:id/rating", ...guards, handle(async (req, res) => {
    const body = parse(res, z.object({ rating: z.number().int().min(1).max(5), comment: z.string().trim().max(500).optional() }).strict(), req.body);
    if (!body) return;
    const result = await rateConversation(ownerOf(req), req.params.id, { rating: body.rating, comment: body.comment || null });
    if (failed(res, result)) return;
    res.json({ success: true, message: "شكرًا على تقييمك." });
  }));
  router.get("/support/conversations/:id/files/:messageId", ...guards, handle(async (req, res) => sendFile(res, await conversationFile({ AND: [ownerWhere(ownerOf(req))] }, req.params.id, req.params.messageId))));
}

const router = Router();
const MANAGERS = ["SUPER_ADMIN", "ADMIN"];
const STAFF = [...MANAGERS, "EMPLOYEE", "ACCOUNTANT"];
const { get, put } = jsonSettingHandlers(supportSetting);
router.use(requireAuth);

router.get("/settings", requireRole(...MANAGERS), get);
router.put("/settings", requireRole(...MANAGERS), put);
router.get("/ratings", requireRole(...STAFF), handle(async (req, res) => res.json({ success: true, data: await ratings(req.user, { days: Math.min(365, Math.max(1, Number(req.query.days) || 90)) }) })));
// Departments and colleagues a conversation can go to.
router.get("/targets", requireRole(...STAFF), handle(async (req, res) => {
  const users = await prisma.user.findMany({ where: { organizationId: req.user.organizationId, status: "ACTIVE", role: { not: "CONTENT_MANAGER" } }, select: { id: true, fullName: true }, orderBy: { fullName: "asc" } });
  res.json({ success: true, data: { departments: Object.entries(DEPARTMENT_KEYS).map(([key, name]) => ({ key, name })), users } });
}));
router.get("/conversations", requireRole(...STAFF), handle(async (req, res) => {
  const text = (value, max) => (typeof value === "string" && value.trim() ? value.trim().slice(0, max) : undefined);
  const page = Math.max(1, Number(req.query.page) || 1);
  res.json({ success: true, data: await staffConversations(req.user, { view: text(req.query.view, 20), departmentKey: text(req.query.department, 30), search: text(req.query.search, 60), limit: 50, skip: (page - 1) * 50 }) });
}));
router.get("/conversations/:id", requireRole(...STAFF), handle(async (req, res) => {
  const data = await staffConversation(req.user, req.params.id);
  return data ? res.json({ success: true, data }) : notFound(res);
}));
const answerWith = async (req, res, result, status = 200) => {
  if (failed(res, result)) return;
  // After a transfer the conversation may have left this employee's scope.
  res.status(status).json({ success: true, data: await staffConversation(req.user, req.params.id) });
};
router.post("/conversations/:id/messages", requireRole(...STAFF), uploadSupportFile, handle(async (req, res) => {
  const body = parse(res, messageBody.extend({ internal: z.enum(["true", "false"]).or(z.boolean()).optional() }), req.body);
  if (!body) return;
  await answerWith(req, res, await staffMessage(req.user, req.params.id, { ...body, internal: String(body.internal) === "true", file: req.file }), 201);
}));
router.post("/conversations/:id/transfer", requireRole(...STAFF), handle(async (req, res) => {
  const body = parse(res, z.object({ departmentKey: z.string().trim().max(30).optional(), userId: z.string().trim().max(60).nullable().optional(), reason: z.string().trim().min(3, "اكتب سبب التحويل.").max(300) }).strict(), req.body);
  if (!body) return;
  await answerWith(req, res, await transferConversation(req.user, req.params.id, body));
}));
router.post("/conversations/:id/close", requireRole(...STAFF), handle(async (req, res) => answerWith(req, res, await closeConversation(req.user, req.params.id))));
router.post("/conversations/:id/assistant", requireRole(...STAFF), handle(async (req, res) => answerWith(req, res, await returnToAssistant(req.user, req.params.id))));
router.post("/conversations/:id/messages/:messageId/knowledge", requireRole(...STAFF), handle(async (req, res) => {
  const body = parse(res, z.object({ question: z.string().trim().min(5, "اكتب السؤال الذي يجيب عنه هذا الرد.").max(200), answer: z.string().trim().min(5).max(1500).optional() }).strict(), req.body);
  if (!body) return;
  const result = await proposeKnowledge(req.user, req.params.id, req.params.messageId, body);
  if (failed(res, result)) return;
  res.status(201).json({ success: true, data: result.item });
}));
router.get("/conversations/:id/files/:messageId", requireRole(...STAFF), handle(async (req, res) => sendFile(res, await conversationFile({ AND: [await staffScope(req.user)] }, req.params.id, req.params.messageId))));

export default router;
