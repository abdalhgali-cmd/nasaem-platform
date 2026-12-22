import { Router } from "express";
import path from "path";
import { z } from "zod";
import { requireAuth, requireRole } from "../../middleware/auth.middleware.js";
import { jsonSettingHandlers } from "../../utils/json-setting.js";
import { trackingScope } from "../../utils/publicOrganization.js";
import { notifyRequestCustomer } from "../../utils/notifications.js";
import { auditInTransaction, refuseWith, sendRefusal, withLockedRequest } from "../contact-request-workflow/workflow-lock.js";
import { evaluatePayment } from "../contact-request-workflow/workflow-policy.js";
import { discardUpload, verifyStoredUpload } from "../egypt-clearance/egypt-approval.service.js";
import { acceptNoShowFee, answerProposal, handleAppointment, isFamilyVisit, requestAppointment, requestBody, staffBody } from "./biometric-appointments.js";
import { centersSetting } from "./biometric-centers.js";
import { familyVisitSetting } from "./family-visit-rules.js";
import { addSupportingDocument, requestAssistance, reviewBody, reviewSupportingDocument, uploadSupportingDocument } from "./supporting-documents.js";

// Settings: the relationship rules and the biometric centers.
const router = Router();
const rules = jsonSettingHandlers(familyVisitSetting);
const centers = jsonSettingHandlers(centersSetting);
router.get("/rules", requireAuth, requireRole("SUPER_ADMIN", "ADMIN", "EMPLOYEE"), rules.get);
router.put("/rules", requireAuth, requireRole("SUPER_ADMIN", "ADMIN"), rules.put);
router.get("/centers", requireAuth, requireRole("SUPER_ADMIN", "ADMIN", "EMPLOYEE"), centers.get);
router.put("/centers", requireAuth, requireRole("SUPER_ADMIN", "ADMIN"), centers.put);
export default router;

const answer = (res, result, data, status = 200) => {
  if (result.refusal) return sendRefusal(res, result.refusal);
  if (result.error === "NOT_FOUND") return res.status(404).json({ success: false, message: "الطلب غير موجود" });
  if (result.error) return res.status(400).json({ success: false, code: result.error, message: "تعذّر حفظ الملف. تأكد من نوعه وحجمه." });
  return res.status(status).json({ success: true, data });
};
const handle = (schema, run) => async (req, res, next) => {
  try {
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) { discardUpload(req.file); return res.status(400).json({ success: false, code: "VALIDATION_ERROR", message: "راجع البيانات المدخلة.", errors: parsed.error.flatten() }); }
    return await run(req, res, parsed.data);
  } catch (error) {
    next(error);
  }
};
const none = z.object({}).passthrough();
const accepted = { acceptedTotal: z.union([z.string().max(20), z.number()]), acceptedCurrency: z.string().trim().length(3) };

/** The customer's actions, for phone tracking and the account alike. */
export function mountCustomerFamilyVisit(target, { audience, upload, guards = [] }) {
  const scope = audience === "tracking" ? (req) => trackingScope(req.trackingPhone) : (req) => ({ customerId: req.customer.id });
  const base = "/requests/:id/family-visit";
  target.post(`${base}/documents/:documentId`, ...guards, ...upload, handle(none, async (req, res) => {
    if (!req.file) return res.status(400).json({ success: false, code: "FILE_REQUIRED", message: "اختر الملف أولًا." });
    return answer(res, await uploadSupportingDocument(req.params.id, scope(req), req.params.documentId, req.file), { saved: true }, 201);
  }));
  target.post(`${base}/documents/:documentId/assistance`, ...guards, handle(z.object({ type: z.enum(["OBTAIN", "ATTEST"]), acceptedTotal: accepted.acceptedTotal.optional(), acceptedCurrency: accepted.acceptedCurrency.optional() }).strict(), async (req, res, body) => {
    const result = await requestAssistance(req.params.id, scope(req), req.params.documentId, body);
    return answer(res, result, { addonRequestId: result.addonId }, result.created ? 201 : 200);
  }));
  target.post(`${base}/appointment`, ...guards, handle(requestBody, async (req, res, body) => answer(res, await requestAppointment(req.params.id, scope(req), body), { saved: true }, 201)));
  target.post(`${base}/appointment/answer`, ...guards, handle(z.object({ accept: z.boolean() }).strict(), async (req, res, body) => answer(res, await answerProposal(req.params.id, scope(req), body.accept), { saved: true })));
  target.post(`${base}/no-show-fee`, ...guards, handle(z.object({ ...accepted, acceptFee: z.literal(true) }).strict(), async (req, res, body) => {
    const result = await acceptNoShowFee(req.params.id, scope(req), body);
    return answer(res, result, { addonRequestId: result.addonId }, result.created ? 201 : 200);
  }));
  target.post(`${base}/yellow-card`, ...guards, handle(z.object({ available: z.boolean() }).strict(), async (req, res, body) => answer(res, await recordYellowCard(req.params.id, scope(req), body.available), { saved: true })));
}

// Whether the visitors hold a yellow-fever card. No card: staff are told, so
// the customer is contacted; no extraction service is created.
async function recordYellowCard(id, scope, available) {
  const result = await withLockedRequest(id, scope, async (tx, request) => {
    if (!isFamilyVisit(request)) refuseWith({ status: 409, code: "WRONG_SERVICE", message: "هذا الإجراء خاص بالزيارة العائلية." });
    await tx.contactRequest.update({ where: { id }, data: { intakeData: { ...request.intakeData, application: { ...request.intakeData.application, yellowCard: available ? "HAVE" : "NONE" } } } });
    await auditInTransaction(tx, { action: "YELLOW_CARD_ANSWERED", entityId: id, organizationId: request.organizationId, newValue: { available } });
    return { request };
  });
  if (result.request && !available) {
    const { notifyAdmins } = await import("../contact-requests/contact-requests.service.js");
    await notifyAdmins({ organizationId: result.request.organizationId, contactRequestId: id, alsoRoles: ["EMPLOYEE"], type: "YELLOW_CARD", title: "عميل بلا كرت الحمى الصفراء", message: `${result.request.name} لا يملك كرت الحمى الصفراء ويحتاج تواصلًا.` });
  }
  return result;
}

/** Staff actions on one case. */
export function mountStaffFamilyVisit(target, { guard, uploadDeliverable }) {
  target.patch("/:id/family-visit/documents/:documentId", ...guard, handle(reviewBody, async (req, res, body) => {
    const result = await reviewSupportingDocument(req.params.id, req.user.organizationId, req.params.documentId, body, { userId: req.user.id });
    return answer(res, result, { saved: true });
  }));
  target.post("/:id/family-visit/documents", ...guard, handle(z.object({ key: z.string().max(40), travelerId: z.string().max(60).nullish(), reason: z.string().trim().min(5, "اكتب السبب").max(300) }).strict(), async (req, res, body) =>
    answer(res, await addSupportingDocument(req.params.id, req.user.organizationId, { ...body, travelerId: body.travelerId || null }, { userId: req.user.id }), { saved: true }, 201)));
  target.post("/:id/family-visit/appointment", ...guard, handle(staffBody, async (req, res, body) => {
    const result = await handleAppointment(req.params.id, req.user.organizationId, body, { userId: req.user.id });
    return answer(res, result, { status: result.appointment?.status, documentsNotReady: result.notReady || [] });
  }));
  // What the agency paid the embassy. The customer can open it; it is not the
  // visa, so it never completes the request.
  target.post("/:id/family-visit/embassy-receipts", ...guard, uploadDeliverable, handle(z.object({ label: z.string().trim().max(120).optional() }), async (req, res, body) => {
    if (!verifyStoredUpload(req.file)) { discardUpload(req.file); return res.status(400).json({ success: false, code: "FILE_REQUIRED", message: "أرفق إيصال رسوم السفارة." }); }
    const result = await withLockedRequest(req.params.id, { organizationId: req.user.organizationId }, async (tx, request) => {
      if (!isFamilyVisit(request)) refuseWith({ status: 409, code: "WRONG_SERVICE", message: "هذا الإجراء خاص بالزيارة العائلية." });
      const payment = evaluatePayment(request);
      if (!payment.satisfied) refuseWith({ status: 409, code: "PAYMENT_NOT_CONFIRMED", message: "تُدفع رسوم السفارة بعد تأكيد سداد العميل." });
      const receipt = await tx.contactRequestDeliverable.create({ data: { contactRequestId: request.id, kind: "SERVICE", label: body.label || "إيصال رسوم السفارة", fileName: req.file.originalname, storagePath: path.join("contact-request-deliverables", req.file.filename), mimeType: req.file.mimetype, sizeBytes: req.file.size, uploadedByUserId: req.user.id, publishedAt: new Date(), publishedByUserId: req.user.id, travelerIds: [] } });
      await auditInTransaction(tx, { userId: req.user.id, action: "EMBASSY_RECEIPT_UPLOADED", entityId: request.id, organizationId: request.organizationId, newValue: { deliverableId: receipt.id } });
      return { request, receipt };
    }).catch((error) => { discardUpload(req.file); throw error; });
    if (!result.receipt) discardUpload(req.file);
    else await notifyRequestCustomer(result.request, { title: "إيصال رسوم السفارة", message: "رفعنا إيصال رسوم السفارة. يمكنك فتحه من صفحة الطلب.", type: "EMBASSY_RECEIPT" });
    return answer(res, result, { id: result.receipt?.id }, 201);
  }));
}
