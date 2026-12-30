import { Router } from "express";
import { z } from "zod";
import prisma from "../../config/database.js";
import { requireAuth, requireRole } from "../../middleware/auth.middleware.js";
import { resolveStoredUploadPath } from "../../config/uploadRoot.js";
import { trackingScope } from "../../utils/publicOrganization.js";
import { WORKFLOW_INCLUDE, sendRefusal } from "../contact-request-workflow/workflow-lock.js";
import { discardUpload } from "../egypt-clearance/egypt-approval.service.js";
import { refundState } from "../umrah/umrah-lifecycle.js";
import { extrasBody, extrasSettings, extrasView, saveExtrasSettings } from "./after-booking.js";
import { ticketService } from "./ticket-case-kinds.js";
import { OPEN_CASE_STATUSES, answerBody, answerTicketCase, askBody, askTicketCase, completeBody, completeTicketCase, quoteBody, quoteTicketCase, refundEvidence, refundTicketCase, rejectTicketCase, ticketCaseView, ticketCasesView, withTicketCases, withdrawTicketCase } from "./ticket-cases.service.js";

const answer = (res, result, status = 200) => {
  if (result.refusal) return sendRefusal(res, result.refusal);
  if (result.error) return res.status(404).json({ success: false, message: "الطلب غير موجود" });
  return res.status(status).json({ success: true, data: { id: result.ticketCase.id, status: result.ticketCase.status, ...(result.addonId ? { addonRequestId: result.addonId } : {}) } });
};
const handle = (schema, run) => async (req, res, next) => {
  try {
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) { discardUpload(req.file); return res.status(400).json({ success: false, code: "VALIDATION_ERROR", message: parsed.error.issues[0]?.message || "راجع البيانات المدخلة." }); }
    return await run(req, res, parsed.data);
  } catch (error) {
    next(error);
  }
};
const none = z.object({}).passthrough();

/** The customer's side, for phone tracking and the account alike. */
export function mountCustomerTicketCases(target, { audience, guards = [] }) {
  const scope = audience === "tracking" ? (req) => trackingScope(req.trackingPhone) : (req) => ({ customerId: req.customer.id });
  const base = "/requests/:id/ticket-cases";
  target.post(base, ...guards, handle(askBody, async (req, res, body) => { const result = await askTicketCase(req.params.id, scope(req), body); return answer(res, result, result.replayed ? 200 : 201); }));
  target.post(`${base}/:caseId/answer`, ...guards, handle(answerBody, async (req, res, body) => answer(res, await answerTicketCase(req.params.id, req.params.caseId, scope(req), body))));
  target.post(`${base}/:caseId/withdraw`, ...guards, handle(none, async (req, res) => answer(res, await withdrawTicketCase(req.params.id, req.params.caseId, scope(req)))));
}

const org = (req) => ({ organizationId: req.user.organizationId });
/** The staff's side on /contact-requests/:id. Executing a refund is finance's. */
export function mountStaffTicketCases(target, { inOrganization, uploadTicket, uploadEvidence }) {
  const base = "/:id/ticket-cases";
  const work = [requireAuth, requireRole("SUPER_ADMIN", "ADMIN", "EMPLOYEE"), inOrganization];
  const read = [requireAuth, requireRole("SUPER_ADMIN", "ADMIN", "EMPLOYEE", "ACCOUNTANT"), inOrganization];
  const finance = [requireAuth, requireRole("SUPER_ADMIN", "ADMIN", "ACCOUNTANT"), inOrganization];
  target.get(base, ...read, handle(none, async (req, res) => {
    const request = await prisma.contactRequest.findFirst({ where: { id: req.params.id, ...org(req) }, include: WORKFLOW_INCLUDE });
    if (!request) return res.status(404).json({ success: false, message: "الطلب غير موجود" });
    const [own] = await withTicketCases([request]);
    const view = ticketCasesView(own, { staff: true, finance: req.user.role !== "EMPLOYEE" || req.user.financeAccess });
    if (view) {
      const row = own.ticketCaseRows.find((c) => ["REQUESTED", "QUOTED"].includes(c.status));
      view.suggestion = row ? (await ticketService(request).suggest?.({ request, ticketCase: row })) || null : null;
      view.services = extrasView(own.afterBooking);
      view.remaining = { amount: String(refundState(request).remaining), currency: request.paymentReceipt?.currency || request.invoice?.currency || null };
    }
    return res.json({ success: true, data: view });
  }));
  target.post(base, ...work, handle(askBody, async (req, res, body) => { const result = await askTicketCase(req.params.id, org(req), body, { userId: req.user.id }); return answer(res, result, result.replayed ? 200 : 201); }));
  target.post(`${base}/:caseId/quote`, ...work, handle(quoteBody, async (req, res, body) => answer(res, await quoteTicketCase(req.params.id, req.params.caseId, org(req), body, { userId: req.user.id }))));
  target.post(`${base}/:caseId/reject`, ...work, handle(z.object({ note: z.string().trim().min(5, "اكتب السبب (5 أحرف على الأقل)؛ يظهر للعميل.").max(500) }).strict(), async (req, res, body) => answer(res, await rejectTicketCase(req.params.id, req.params.caseId, org(req), body.note, { userId: req.user.id }))));
  target.post(`${base}/:caseId/complete`, ...work, uploadTicket, handle(completeBody, async (req, res, body) => answer(res, await completeTicketCase(req.params.id, req.params.caseId, org(req), body, req.file, { userId: req.user.id }))));
  target.post(`${base}/:caseId/refund`, ...finance, uploadEvidence, handle(none, async (req, res) => answer(res, await refundTicketCase(req.params.id, req.params.caseId, req.user.organizationId, req.file, { userId: req.user.id }))));
  target.get(`${base}/:caseId/refund/file`, ...finance, handle(none, async (req, res) => {
    const file = await refundEvidence(req.params.id, req.params.caseId, req.user.organizationId);
    if (!file) return res.status(404).json({ success: false, message: "الملف غير موجود" });
    return res.download(resolveStoredUploadPath(file.storagePath), file.fileName);
  }));
}

// The queue of open cases (staff), refunds due first for finance.
const router = Router();
router.get("/", requireAuth, requireRole("SUPER_ADMIN", "ADMIN", "EMPLOYEE", "ACCOUNTANT"), async (req, res, next) => {
  try {
    const rows = await prisma.ticketCase.findMany({
      where: { ...org(req), status: req.user.role === "ACCOUNTANT" ? "REFUND_DUE" : { in: [...OPEN_CASE_STATUSES] } }, orderBy: { createdAt: "asc" }, take: 100,
      include: { contactRequest: { include: { travelers: true, serviceRef: { select: { code: true, category: true } }, visaType: { select: { code: true, category: true } }, linkedRequests: { select: { id: true, linkKind: true, paymentStatus: true, createdAt: true } } } } },
    });
    return res.json({ success: true, data: rows.map(({ contactRequest, ...row }) => ({ ...ticketCaseView(row, { request: contactRequest, staff: true }), requestId: contactRequest.id, customer: contactRequest.name, service: contactRequest.service })) });
  } catch (error) {
    next(error);
  }
});
// The services after booking: seen by staff, switched by managers.
router.get("/services", requireAuth, requireRole("SUPER_ADMIN", "ADMIN", "EMPLOYEE", "ACCOUNTANT"), async (_req, res, next) => {
  try { res.json({ success: true, data: extrasView(await extrasSettings()) }); } catch (error) { next(error); }
});
router.put("/services", requireAuth, requireRole("SUPER_ADMIN", "ADMIN"), handle(extrasBody, async (req, res, body) => {
  await saveExtrasSettings(body, { userId: req.user.id, organizationId: req.user.organizationId });
  return res.json({ success: true, data: extrasView(await extrasSettings()) });
}));
export default router;
