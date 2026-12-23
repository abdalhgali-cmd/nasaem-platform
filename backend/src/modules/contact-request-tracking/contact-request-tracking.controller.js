import { settlementChoiceOf } from "../payment-settlement/payment-settlement.service.js";
import {
  egyptTravelPlanSchema,
  requestCodeSchema,
  verifyCodeSchema,
} from "./contact-request-tracking.validators.js";
import {
  requestLoginCode,
  verifyLoginCode,
  listContactRequestsForPhone,
  listPaymentAccountsForPhone,
  approveInvoice,
  rejectInvoice,
  selectOffer,
  markTransferSent,
  uploadMyDocument,
  uploadPaymentReceipt as uploadPaymentReceiptService,
  getMyDocumentFile,
  getMyDeliverableFile,
} from "./contact-request-tracking.service.js";
import { saveMyEgyptTravelPlan } from "./egypt-clearance-travel.service.js";
import { uploadContactRequestDocumentSchema } from "../contact-request-documents/contact-request-documents.validators.js";
import { getTrackingTokenMaxAgeMs } from "../../utils/jwt.js";
import { sendRefusal } from "../contact-request-workflow/workflow-lock.js";

const isProduction = process.env.NODE_ENV === "production";
const TRACKING_COOKIE_OPTIONS = { httpOnly: true, sameSite: isProduction ? "none" : "lax", secure: isProduction };

// No code could be sent: say so plainly and point to a person instead.
const OTP_ERROR_MESSAGES = {
  OTP_CHANNEL_UNAVAILABLE: "إرسال رمز التحقق عبر واتساب غير متاح حاليًا. تواصل معنا هاتفيًا أو عبر واتساب لمتابعة طلبك.",
  OTP_DELIVERY_FAILED: "تعذّر إرسال رمز التحقق عبر واتساب. أعد المحاولة بعد قليل، أو تواصل معنا لمتابعة طلبك.",
};

export async function requestCode(req, res, next) {
  try { const parsed = requestCodeSchema.safeParse(req.body); if (!parsed.success) return res.status(400).json({ success: false, message: "Validation failed", errors: parsed.error.flatten() }); const result = await requestLoginCode(parsed.data.phone); if (result.error) return res.status(503).json({ success: false, code: result.error, message: OTP_ERROR_MESSAGES[result.error] }); return res.status(200).json({ success: true, delivery: result.delivery, message: result.delivery === "QA_INBOX" ? "بيئة اختبار: رمز هذا الرقم التجريبي في لوحة الإدارة ← رموز الاختبار." : "طلبنا إرسال رمز التحقق إلى هذا الرقم عبر واتساب. إن لم يصلك خلال دقائق فأعد المحاولة أو تواصل معنا.", ...(result.debugCode ? { debugCode: result.debugCode } : {}) }); } catch (error) { next(error); }
}
export async function verifyCode(req, res, next) {
  try { const parsed = verifyCodeSchema.safeParse(req.body); if (!parsed.success) return res.status(400).json({ success: false, message: "Validation failed", errors: parsed.error.flatten() }); const result = await verifyLoginCode(parsed.data.phone, parsed.data.code); if (!result.success) return res.status(400).json({ success: false, message: result.message }); res.cookie("trackingAccessToken", result.token, { ...TRACKING_COOKIE_OPTIONS, maxAge: getTrackingTokenMaxAgeMs() }); return res.status(200).json({ success: true, message: "تم تسجيل الدخول بنجاح", data: { token: result.token } }); } catch (error) { next(error); }
}
export async function getMyRequests(req, res, next) { try { return res.status(200).json({ success: true, data: await listContactRequestsForPhone(req.trackingPhone) }); } catch (error) { next(error); } }
export async function getMyPaymentAccounts(req, res, next) { try { return res.status(200).json({ success: true, data: await listPaymentAccountsForPhone(req.trackingPhone, req.query.currency?.trim() || undefined) }); } catch (error) { next(error); } }
function respondToAction(res, result, successMessage) { if (result.refusal) return sendRefusal(res, result.refusal); if (result.error === "NOT_FOUND") return res.status(404).json({ success: false, message: "Contact request or invoice not found" }); if (result.error === "INVALID_STATE") return res.status(409).json({ success: false, message: "This action isn't available for the request's current state" }); return res.status(200).json({ success: true, message: successMessage }); }
export async function approveMyInvoice(req, res, next) { try { return respondToAction(res, await approveInvoice(req.trackingPhone, req.params.id, { invoiceVersion: req.body?.invoiceVersion }), "تمت الموافقة على السعر"); } catch (error) { next(error); } }
export async function rejectMyInvoice(req, res, next) { try { return respondToAction(res, await rejectInvoice(req.trackingPhone, req.params.id, { invoiceVersion: req.body?.invoiceVersion }), "تم رفض عرض السعر"); } catch (error) { next(error); } }
export async function selectMyOffer(req, res, next) { try { return respondToAction(res, await selectOffer(req.trackingPhone, req.params.id, req.params.offerId), "تم اختيار هذا العرض"); } catch (error) { next(error); } }
export async function markMyTransferSent(req, res, next) { try { return respondToAction(res, await markTransferSent(req.trackingPhone, req.params.id), "تم إعلام فريقنا بالتحويل، سنراجعه قريبًا"); } catch (error) { next(error); } }
export async function uploadPaymentReceipt(req, res, next) { try { if (!req.file) return res.status(400).json({ success: false, message: "A file is required" }); const result = await uploadPaymentReceiptService(req.trackingPhone, req.params.id, req.file, settlementChoiceOf(req.body)); if (result.refusal) return sendRefusal(res, result.refusal); if (result.error === "NOT_FOUND") return res.status(404).json({ success: false, message: "Contact request not found" }); if (result.error === "INVALID_STATE") return res.status(409).json({ success: false, message: "Payment receipt can only be uploaded after the customer approves the price" }); return res.status(201).json({ success: true, message: "تم رفع إشعار الدفع", data: result.document }); } catch (error) { next(error); } }
// Platform 3.0 Phase 6: maps the requirement-validation error codes from
// createContactRequestDocument to a clean 400, mirroring the rest of this
// file's respondToAction-style short-circuits.
const UPLOAD_ERROR_MESSAGES = {
  REQUIREMENT_NOT_FOUND: "هذا المطلوب لا يتبع الخدمة المقدَّم لها الطلب",
  INVALID_MIME: "نوع الملف غير مسموح لهذا المستند",
  FILE_TOO_LARGE: "حجم الملف أكبر من الحد المسموح لهذا المستند",
  MAX_FILES_REACHED: "تم رفع الحد الأقصى من الملفات لهذا المستند",
  // Smart Case Operations — Release A.
  TRAVELER_NOT_FOUND: "هذا المسافر لا يتبع هذا الطلب",
  TRAVELER_REQUIRED: "حدّد المسافر صاحب هذا المستند قبل الرفع",
  GUARANTOR_NOT_FOUND: "هذا الضامن لا يتبع هذا الطلب",
  GUARANTOR_REQUIRED: "حدّد الضامن صاحب هذه الإقامة قبل الرفع",
};
export async function uploadDocument(req, res, next) { try { const parsed = uploadContactRequestDocumentSchema.safeParse(req.body); if (!parsed.success) return res.status(400).json({ success: false, message: "Validation failed", errors: parsed.error.flatten() }); if (!req.file) return res.status(400).json({ success: false, message: "A file is required" }); const result = await uploadMyDocument(req.trackingPhone, req.params.id, { label: parsed.data.label, file: req.file, requirementId: parsed.data.requirementId, travelerId: parsed.data.travelerId, guarantorId: parsed.data.guarantorId, quality: parsed.data.quality }); if (result.refusal) return sendRefusal(res, result.refusal); if (result.error === "NOT_FOUND") return res.status(404).json({ success: false, message: "Contact request not found" }); if (result.error && UPLOAD_ERROR_MESSAGES[result.error]) return res.status(400).json({ success: false, code: result.error, message: UPLOAD_ERROR_MESSAGES[result.error], details: result.details }); return res.status(201).json({ success: true, data: result.document }); } catch (error) { next(error); } }

const EGYPT_TRAVEL_ERROR_RESPONSES = {
  NOT_FOUND: { status: 404, message: "الطلب غير موجود" },
  WRONG_SERVICE: { status: 400, message: "هذه الخطوة متاحة فقط لطلبات الموافقة الأمنية لمصر" },
  INVALID_DATE: { status: 400, message: "تاريخ الدخول غير صالح" },
  ENTRY_DATE_PASSED: { status: 400, message: "تاريخ الدخول لا يمكن أن يكون في الماضي" },
  BOOKING_DOCUMENT_REQUIRED: { status: 400, message: "ارفع صورة أو PDF للتذكرة/الحجز قبل حفظ بيانات التعميم" },
  ENTRY_MODE_MISMATCH: { status: 400, message: "طريقة الدخول محددة في نوع الموافقة الذي اخترته ولا يمكن تغييرها هنا." },
  ENTRY_MODE_REQUIRED: { status: 400, message: "اختر طريقة الدخول إلى مصر." },
};

export async function saveEgyptTravelPlan(req, res, next) {
  try {
    const parsed = egyptTravelPlanSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ success: false, message: "Validation failed", errors: parsed.error.flatten() });
    }

    const result = await saveMyEgyptTravelPlan(req.trackingPhone, req.params.id, parsed.data, req.file);
    if (result.refusal) return sendRefusal(res, result.refusal);
    const mapped = EGYPT_TRAVEL_ERROR_RESPONSES[result.error];
    if (mapped) return res.status(mapped.status).json({ success: false, code: result.error, message: mapped.message, details: result.details });
    if (result.error) return res.status(400).json({ success: false, message: "تعذّر حفظ بيانات السفر", details: result.details });

    return res.status(200).json({
      success: true,
      message: result.plan.bookingStatus === "NEEDS_NASAEM"
        ? "تم إرسال طلب الحجز إلى فريق نسائم الحرمين"
        : "تم حفظ بيانات السفر وربط الحجز بنفس طلب الموافقة",
      data: result.plan,
    });
  } catch (error) {
    next(error);
  }
}

export async function downloadMyDocumentFile(req, res, next) { try { const file = await getMyDocumentFile(req.trackingPhone, req.params.id, req.params.documentId); if (!file) return res.status(404).json({ success: false, message: "Document not found" }); return res.sendFile(file.absolutePath, { headers: { "Content-Type": file.mimeType } }); } catch (error) { next(error); } }
export async function downloadMyDeliverableFile(req, res, next) { try { const file = await getMyDeliverableFile(req.trackingPhone, req.params.id, req.params.deliverableId); if (!file) return res.status(404).json({ success: false, message: "Deliverable not found" }); return res.sendFile(file.absolutePath, { headers: { "Content-Type": file.mimeType } }); } catch (error) { next(error); } }
export async function logout(req, res, next) { try { res.clearCookie("trackingAccessToken", TRACKING_COOKIE_OPTIONS); return res.status(200).json({ success: true, message: "تم تسجيل الخروج" }); } catch (error) { next(error); } }
