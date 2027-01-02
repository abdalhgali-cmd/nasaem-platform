import { PRICE_UNAVAILABLE_MESSAGE } from "../contact-request-pricing/fixed-price.js";
import { sendRefusal } from "../contact-request-workflow/workflow-lock.js";
import { GUARANTOR_ERROR_MESSAGES } from "../umrah/umrah-guarantors.js";
import {
  addDraftDocumentSchema,
  createDraftSchema,
  submitDraftSchema,
  updateDraftSchema,
} from "./intake-drafts.validators.js";
import {
  addDraftDocument,
  createDraft,
  findSubmissionByKey,
  getDraftByToken,
  removeDraftDocument,
  submitDraft,
  updateDraft,
} from "./intake-drafts.service.js";

import { issuePaymentAccess } from "../contact-request-payment-access/payment-access.service.js";
import { newApplicationRefusal, SERVICE_NOT_OFFERED_MESSAGE } from "../service-scope/intake-scope.js";

// Smart Case Operations — Release B. Every draft error maps to a clean
// status here rather than leaking through as a 500, mirroring how the
// tracking/contact-request controllers already short-circuit their own
// service error codes.
const DRAFT_ERROR_RESPONSES = {
  PRICE_UNAVAILABLE: { status: 409, message: PRICE_UNAVAILABLE_MESSAGE },
  DUPLICATE_TRAVELER: { status: 400, message: "رقم جواز مكرر داخل الطلب نفسه. لكل مسافر جواز واحد؛ احذف التكرار أو صحّح الرقم." },
  FEATURE_DISABLED: { status: 403, message: "هذه الخدمة غير متاحة للطلب حاليًا." },
  SERVICE_INTAKE_INCOMPLETE: { status: 400, message: "أكمل معلومات الخدمة المطلوبة وبيانات المتقدمين قبل إرسال الطلب." },
  NOT_FOUND: { status: 404, message: "الطلب غير موجود" },
  EXPIRED: { status: 410, message: "انتهت صلاحية هذا الطلب، يرجى بدء طلب جديد" },
  ALREADY_SUBMITTED: { status: 409, message: "تم إرسال هذا الطلب بالفعل" },
  SUBMISSION_KEY_CONFLICT: { status: 409, message: "مفتاح الإرسال مستخدم لطلب آخر" },
  DUPLICATE_ACTIVE_REQUEST: { status: 409, message: "يوجد طلب مفتوح لنفس الجواز والخدمة وتاريخ السفر. تابع طلبك الحالي، أو تواصل معنا إذا كنت تريد طلباً إضافياً." },
  DRAFT_CHANGED: { status: 409, message: "تغيّرت بيانات الطلب أثناء الإرسال. راجعها ثم أعد المحاولة" },
  INCOMPLETE_DRAFT: { status: 400, message: "الاسم ورقم الهاتف مطلوبان قبل إرسال الطلب" },
  EGYPT_VARIANT_REQUIRED: { status: 400, message: "اختر نوع الموافقة وطريقة الدخول قبل إرسال الطلب." },
  EGYPT_CLEARANCE_INCOMPLETE: {
    status: 400,
    message: "أكمل بيانات كل مسافر وارفع جوازه قبل إرسال طلب الموافقة.",
  },
  EGYPT_TRIP_REQUIRED: { status: 400, message: "أكمل بيانات الرحلة (مدينة المغادرة والوجهة وتاريخ السفر) لاختيار الموافقة مع التذكرة، أو اختر «موافقة فقط»." },
  APPLICATION_DETAILS_REQUIRED: { status: 400, message: "هذه الخدمة تحتاج بيانات سفر إضافية. حدّث التطبيق أو قدّم الطلب من موقع نسائم الحرمين." },
  EGYPT_VARIANT_UNAVAILABLE: { status: 409, message: "هذا النوع من الموافقة غير متاح للحجز حاليًا." },
  FIXED_TOTAL_REQUIRED: { status: 400, message: "أكّد الإجمالي النهائي قبل إرسال الطلب." },
  ENTRY_MODE_MISMATCH: { status: 400, message: "طريقة الدخول المرسلة لا تطابق نوع الموافقة المختار. اختر النوع الصحيح ثم أعد الإرسال." },
  ENTRY_MODE_INVALID: { status: 400, message: "طريقة الدخول غير صحيحة. اختر الطيران أو المعبر." },
  GUARANTOR_PHONE_INVALID: { status: 400, message: "رقم هاتف الضامن غير صحيح." },
  GUARANTOR_PHONE_REQUIRED: { status: 400, message: "رقم هاتف الضامن إلزامي لإرسال طلب العمرة." },
  ...Object.fromEntries(Object.entries(GUARANTOR_ERROR_MESSAGES).map(([code, message]) => [code, { status: code === "GUARANTOR_PILGRIM_LIMIT_ACROSS" ? 409 : 400, message }])),
  UMRAH_PACKAGE_SELECTION_INVALID: { status: 400, message: "طلب باقة العمرة لا يقبل نوع تأشيرة منفصلًا. اختر باقة العمرة وأعد المحاولة." },
  UMRAH_PASSPORT_REQUIRED: { status: 400, message: "ارفع جواز سفر لكل معتمر قبل إرسال الطلب." },
  UMRAH_TRAVELERS_REQUIRED: { status: 400, message: "أكمل اسم كل معتمر وفق العدد المحدد للطلب." },
  EXTRA_CONTACT_PHONE_INVALID: { status: 400, message: "رقم هاتف جهة الاتصال الإضافية غير صحيح." },
  TRAVEL_DATE_REQUIRED: { status: 400, message: "حدّد تاريخ السفر المفضل لهذه الباقة (تاريخ مبدئي وليس حجزًا مؤكدًا)." },
  TRAVEL_DATE_INVALID: { status: 400, message: "تاريخ السفر المفضل غير صحيح." },
  TRAVEL_DATE_PASSED: { status: 400, message: "تاريخ السفر المفضل في الماضي. اختر تاريخًا قادمًا." },
  ROUTE_INVALID: { status: 400, message: "بيانات خط السير طويلة جدًا. اختصرها ثم أعد الإرسال." },
  DOCUMENT_NOT_FOUND: { status: 404, message: "المستند غير موجود في هذا الطلب" },
  REQUIREMENT_NOT_FOUND: { status: 400, message: "هذا المتطلب لا ينتمي إلى الخدمة المحددة" },
  INVALID_MIME: { status: 400, message: "نوع هذا الملف غير مسموح به لهذا المتطلب" },
  FILE_TOO_LARGE: { status: 400, message: "حجم هذا الملف أكبر من الحد المسموح به لهذا المتطلب" },
  MAX_FILES_REACHED: { status: 400, message: "تم الوصول إلى الحد الأقصى لعدد الملفات المسموح بها لهذا المتطلب" },
};

function respondToDraftError(res, result) {
  if (result.refusal) return sendRefusal(res, result.refusal);
  if (result.error === "PRICE_CHANGED" || result.error === "PRICING_MODE_CHANGED") {
    return res.status(409).json({
      success: false,
      code: result.error,
      message:
        result.error === "PRICE_CHANGED"
          ? "تغيّر سعر الخدمة منذ أن راجعته. راجع الإجمالي الجديد ثم أكّد الطلب."
          : "أصبح سعر هذه الخدمة يُحدَّد بعرض سعر من الوكالة. حدّث الصفحة ثم أرسل الطلب.",
      details: result.details,
    });
  }
  const mapped = DRAFT_ERROR_RESPONSES[result.error];
  if (!mapped) return null;
  return res.status(mapped.status).json({ success: false, code: result.error, message: mapped.message, details: result.details });
}

export async function storeDraft(req, res, next) {
  try {
    const parsed = createDraftSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ success: false, message: "Validation failed", errors: parsed.error.flatten() });
    }

    // Only the approved services accept new applications (service-scope/intake-scope.js).
    if (await newApplicationRefusal(parsed.data)) {
      return res.status(403).json({ success: false, code: "SERVICE_NOT_OFFERED", message: SERVICE_NOT_OFFERED_MESSAGE });
    }
    const { draft, token } = await createDraft(parsed.data);
    return res.status(201).json({ success: true, data: { ...draft, token } });
  } catch (error) {
    next(error);
  }
}

export async function getDraft(req, res, next) {
  try {
    res.set("Cache-Control", "no-store");
    const draft = await getDraftByToken(req.params.token);
    if (!draft) return res.status(404).json({ success: false, message: "Draft not found" });
    if (draft.error) return respondToDraftError(res, draft);
    return res.status(200).json({ success: true, data: draft });
  } catch (error) {
    next(error);
  }
}

export async function patchDraft(req, res, next) {
  try {
    const parsed = updateDraftSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ success: false, message: "Validation failed", errors: parsed.error.flatten() });
    }

    const result = await updateDraft(req.params.token, parsed.data);
    const errorResponse = respondToDraftError(res, result);
    if (errorResponse) return errorResponse;

    return res.status(200).json({ success: true, data: result.draft });
  } catch (error) {
    next(error);
  }
}

export async function storeDraftDocument(req, res, next) {
  try {
    const parsed = addDraftDocumentSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ success: false, message: "Validation failed", errors: parsed.error.flatten() });
    }
    if (!req.file) return res.status(400).json({ success: false, message: "A file is required" });

    const result = await addDraftDocument(req.params.token, {
      label: parsed.data.label,
      file: req.file,
      requirementId: parsed.data.requirementId,
      travelerIndex: parsed.data.travelerIndex,
      guarantorIndex: parsed.data.guarantorIndex,
    });

    const errorResponse = respondToDraftError(res, result);
    if (errorResponse) return errorResponse;

    // Ensure response shape matches frontend expectations:
    // Frontend checks for payload?.data?.id
    const responseDocument = result.document || {};
    return res.status(201).json({
      success: true,
      data: {
        ...responseDocument,
        // Ensure sizeBytes is also returned as fileSize for backwards compatibility
        fileSize: responseDocument.sizeBytes,
      }
    });
  } catch (error) {
    next(error);
  }
}

export async function destroyDraftDocument(req, res, next) {
  try {
    const result = await removeDraftDocument(req.params.token, req.params.documentId);
    const errorResponse = respondToDraftError(res, result);
    if (errorResponse) return errorResponse;

    return res.status(200).json({ success: true, message: "Document removed" });
  } catch (error) {
    next(error);
  }
}

// A retry of the same submission (same submissionKey) gets the request the
// first attempt created, with a fresh payment token (the first response may
// never have arrived). Returns null when it is not such a retry.
async function replayIfSameSubmission(res, token, submissionKey) {
  const existing = await findSubmissionByKey(token, submissionKey);
  if (!existing) return null;
  const paymentAccess = await issuePaymentAccess(existing.id);
  return res.status(200).json({ success: true, data: { id: existing.id, duplicate: true, ...(paymentAccess ? { paymentAccess } : {}) } });
}

export async function submitDraftController(req, res, next) {
  try {
    const parsed = submitDraftSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ success: false, message: "Validation failed", errors: parsed.error.flatten() });
    }

    // Egypt Security Approval has a dedicated approval-first customer journey.
    // Enforce its small set of mandatory approval facts on the server too;
    // UI-required attributes alone are not a security/business-rule boundary.
    const draft = await getDraftByToken(req.params.token);
    if (!draft) return res.status(404).json({ success: false, message: "Draft not found" });
    if (draft.error) return respondToDraftError(res, draft);
    // A repeat of a submission that already succeeded (a retry after a lost
    // response, a double click, a second tab) says so. Checked before the
    // Egypt rules: the submitted draft's passport now belongs to the request,
    // so they would wrongly ask the customer to upload it again.
    if (draft.submittedContactRequestId) {
      const replay = await replayIfSameSubmission(res, req.params.token, parsed.data.submissionKey);
      return replay || respondToDraftError(res, { error: "ALREADY_SUBMITTED" });
    }
    // The service is checked again at submission: a draft started before the
    // scope changed (or patched to another service) cannot become a request.
    if (await newApplicationRefusal(draft)) {
      return res.status(403).json({ success: false, code: "SERVICE_NOT_OFFERED", message: SERVICE_NOT_OFFERED_MESSAGE });
    }
    const result = await submitDraft(req.params.token, parsed.data, { customer: req.customer || null });
    if (result.error === "ALREADY_SUBMITTED") {
      const replay = await replayIfSameSubmission(res, req.params.token, parsed.data.submissionKey);
      if (replay) return replay;
    }
    const errorResponse = respondToDraftError(res, result);
    if (errorResponse) return errorResponse;

    // Same as POST /contact-requests: an accepted fixed price goes straight
    // to its payment step (contact-request-payment-access).
    const paymentAccess = await issuePaymentAccess(result.contactRequest.id);
    return res.status(201).json({ success: true, data: { id: result.contactRequest.id, ...(paymentAccess ? { paymentAccess } : {}) } });
  } catch (error) {
    next(error);
  }
}
