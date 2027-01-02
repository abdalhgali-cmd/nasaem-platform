import { staffRoles } from "../../middleware/auth.middleware.js";
import { claimView, isEmployee } from "../contact-request-workflow/staff-visibility.js";
import { receivedSchema } from "../payment-settlement/payment-settlement.controller.js";
import { RECONCILIATION_KINDS } from "../payment-settlement/payment-reconciliation.js";
import { PRICE_UNAVAILABLE_MESSAGE } from "../contact-request-pricing/fixed-price.js";
import { CONFIRMATION_CHANNELS, confirmationOutlook, listCustomerMessages, sendRequestConfirmation } from "../customer-messages/customer-messages.service.js";
import { GUARANTOR_ERROR_MESSAGES } from "../umrah/umrah-guarantors.js";
import prisma from "../../config/database.js";
import {
  assignContactRequestSchema,
  createContactRequestSchema,
  createInvoiceSchema,
  createOfferSchema,
  updateContactRequestStatusSchema,
  rejectPaymentSchema,
  startExecutionSchema,
  revertExecutionSchema,
} from "./contact-requests.validators.js";
import {
  assignContactRequest,
  confirmContactRequestPayment,
  rejectContactRequestPayment,
  startContactRequestExecution,
  revertContactRequestExecution,
  createContactRequest,
  createOffer,
  createOrUpdateInvoice,
  getOperationsQueueSummary,
  listContactRequests,
  umrahFocusSummary,
  updateContactRequestStatus,
  getContactRequestById,
} from "./contact-requests.service.js";
import {
  buildPricingDescription,
  pricingOfferSchema,
  pricingPreviewSchema,
  pricingQuoteSchema,
  previewContactRequestPrice,
} from "./contact-requests.pricing.js";
import { requestContactRequestDocumentSchema, reviewContactRequestDocumentSchema } from "../contact-request-documents/contact-request-documents.validators.js";
import {
  getContactRequestDocumentFile,
  updateContactRequestDocumentStatus,
  requestContactRequestDocument,
} from "../contact-request-documents/contact-request-documents.service.js";
import { publishContactRequestDeliverableSchema, uploadContactRequestDeliverableSchema } from "../contact-request-deliverables/contact-request-deliverables.validators.js";
import { sendRefusal } from "../contact-request-workflow/workflow-lock.js";
import {
  createContactRequestDeliverable,
  publishContactRequestDeliverable,
  getContactRequestDeliverableFile,
} from "../contact-request-deliverables/contact-request-deliverables.service.js";
import { parsePagination } from "../../utils/pagination.js";
import { issuePaymentAccess } from "../contact-request-payment-access/payment-access.service.js";
import { newApplicationRefusal, SERVICE_NOT_OFFERED_MESSAGE } from "../service-scope/intake-scope.js";

// Platform 3.0 Phase 6: mirrors contact-request-tracking.controller.js's
// UPLOAD_ERROR_MESSAGES for the same error codes, raised here by
// createContactRequest instead when a Service Intake submission's
// documentRequirementIds fail their requirement's own rules.
const UPLOAD_REQUIREMENT_ERROR_MESSAGES = {
  SERVICE_INTAKE_INCOMPLETE: "أكمل معلومات الخدمة المطلوبة وبيانات المتقدمين قبل إرسال الطلب.",
  EGYPT_VARIANT_REQUIRED: "اختر نوع الموافقة وطريقة الدخول قبل إرسال الطلب.",
  EGYPT_CLEARANCE_INCOMPLETE: "أكمل بيانات كل مسافر وارفع جوازه قبل إرسال طلب الموافقة.",
  EGYPT_TRIP_REQUIRED: "أكمل بيانات الرحلة (مدينة المغادرة والوجهة وتاريخ السفر) لاختيار الموافقة مع التذكرة، أو اختر «موافقة فقط».",
  APPLICATION_DETAILS_REQUIRED: "هذه الخدمة تحتاج بيانات سفر إضافية. حدّث التطبيق أو قدّم الطلب من موقع نسائم الحرمين.",
  APPLICATION_INCOMPLETE: "أكمل البيانات والمستندات المطلوبة قبل إرسال الطلب.",
  EGYPT_VARIANT_UNAVAILABLE: "هذا النوع من الموافقة غير متاح للحجز حاليًا.",
  FIXED_TOTAL_REQUIRED: "أكّد الإجمالي النهائي قبل إرسال الطلب.",
  ENTRY_MODE_MISMATCH: "طريقة الدخول المرسلة لا تطابق نوع الموافقة المختار. اختر النوع الصحيح ثم أعد الإرسال.",
  ENTRY_MODE_INVALID: "طريقة الدخول غير صحيحة. اختر الطيران أو المعبر.",
  GUARANTOR_PHONE_INVALID: "رقم هاتف الضامن غير صحيح.",
  GUARANTOR_PHONE_REQUIRED: "رقم هاتف الضامن إلزامي لإرسال طلب العمرة.",
  ...GUARANTOR_ERROR_MESSAGES,
  UMRAH_PASSPORT_REQUIRED: "ارفع جواز سفر لكل معتمر قبل إرسال الطلب.",
  UMRAH_TRAVELERS_REQUIRED: "أكمل اسم كل معتمر وفق العدد المحدد للطلب.",
  UMRAH_PACKAGE_SELECTION_INVALID: "طلب باقة العمرة لا يقبل نوع تأشيرة منفصلًا. اختر باقة العمرة وأعد المحاولة.",
  EXTRA_CONTACT_PHONE_INVALID: "رقم هاتف جهة الاتصال الإضافية غير صحيح.",
  TRAVEL_DATE_REQUIRED: "حدّد تاريخ السفر المفضل لهذه الباقة (تاريخ مبدئي وليس حجزًا مؤكدًا).",
  TRAVEL_DATE_INVALID: "تاريخ السفر المفضل غير صحيح.",
  TRAVEL_DATE_PASSED: "تاريخ السفر المفضل في الماضي. اختر تاريخًا قادمًا.",
  ROUTE_INVALID: "بيانات خط السير طويلة جدًا. اختصرها ثم أعد الإرسال.",
  REQUIREMENT_NOT_FOUND: "One of the selected requirements does not belong to the selected visa type",
  INVALID_MIME: "One of the uploaded files has a type that isn't allowed for its requirement",
  FILE_TOO_LARGE: "One of the uploaded files exceeds the maximum size allowed for its requirement",
  MAX_FILES_REACHED: "Too many files were uploaded for one of the requirements",
  FEATURE_DISABLED: "This service is currently unavailable",
  // Smart Case Operations — Release A.
  TRAVELER_NOT_FOUND: "One of the uploaded documents references a traveler that wasn't submitted",
  PRICE_UNAVAILABLE: PRICE_UNAVAILABLE_MESSAGE,
  DUPLICATE_TRAVELER: "رقم جواز مكرر داخل الطلب نفسه. لكل مسافر جواز واحد؛ احذف التكرار أو صحّح الرقم.",
  SUBMISSION_KEY_CONFLICT: "تعذر إكمال الإرسال، يرجى المحاولة مرة أخرى",
  DUPLICATE_ACTIVE_REQUEST: "يوجد طلب مفتوح لنفس الجواز والخدمة وتاريخ السفر. تابع طلبك الحالي، أو تواصل معنا إذا كنت تريد طلباً إضافياً.",
};

export async function storeContactRequest(req, res, next) {
  try {
    const parsed = createContactRequestSchema.safeParse(req.body);

    if (!parsed.success) {
      return res.status(400).json({
        success: false,
        message: "Validation failed",
        errors: parsed.error.flatten(),
      });
    }

    if (parsed.data.website) {
      return res.status(201).json({
        success: true,
        message: "Request received",
      });
    }

    // Only the approved services accept new applications (service-scope/intake-scope.js).
    if (await newApplicationRefusal(parsed.data)) {
      return res.status(403).json({ success: false, code: "SERVICE_NOT_OFFERED", message: SERVICE_NOT_OFFERED_MESSAGE });
    }

    const contactRequest = await createContactRequest(parsed.data, req, req.files);
    // A photo that is not the document asked for (document-type.js): nothing was created.
    if (contactRequest?.refusal) return sendRefusal(res, contactRequest.refusal);

    // Platform 3.0 Phase 6: a file tagged with documentRequirementIds that
    // fails that requirement's own MIME/size/max-files rules — the whole
    // submission is rejected (nothing was created), same posture as any
    // other validation failure on this route.
    if (contactRequest?.error === "PRICE_CHANGED" || contactRequest?.error === "PRICING_MODE_CHANGED") {
      return res.status(409).json({
        success: false,
        code: contactRequest.error,
        message:
          contactRequest.error === "PRICE_CHANGED"
            ? "تغيّر سعر الخدمة منذ أن راجعته. راجع الإجمالي الجديد ثم أكّد الطلب."
            : "أصبح سعر هذه الخدمة يُحدَّد بعرض سعر من الوكالة. حدّث الصفحة ثم أرسل الطلب.",
        details: contactRequest.details,
      });
    }
    if (contactRequest?.error) {
      const status = contactRequest.error === "FEATURE_DISABLED" ? 403 : ["SUBMISSION_KEY_CONFLICT", "PRICE_UNAVAILABLE", "DUPLICATE_ACTIVE_REQUEST"].includes(contactRequest.error) || contactRequest.error === "EGYPT_VARIANT_UNAVAILABLE" || contactRequest.error === "GUARANTOR_PILGRIM_LIMIT_ACROSS" ? 409 : 400;
      return res.status(status).json({
        success: false,
        message: UPLOAD_REQUIREMENT_ERROR_MESSAGES[contactRequest.error] || "Validation failed",
        code: contactRequest.error,
        details: contactRequest.details,
      });
    }

    // A request created at an accepted fixed price goes straight to its
    // payment step: a request-scoped token (payment-access.service.js). A
    // retried submission (same submissionKey, same phone) gets a fresh one,
    // since the first response may never have reached the client.
    const paymentAccess = await issuePaymentAccess(contactRequest.id);

    if (contactRequest?.duplicate) {
      return res.status(200).json({
        success: true,
        message: "Request already received",
        data: { id: contactRequest.id, duplicate: true, customerConfirmation: confirmationOutlook(), ...(paymentAccess ? { paymentAccess } : {}) },
      });
    }

    return res.status(201).json({
      success: true,
      message: "Request received",
      // customerConfirmation: QUEUED (a WhatsApp confirmation is being sent;
      // not yet delivered) or NOT_AVAILABLE (no channel configured).
      data: { id: contactRequest.id, customerConfirmation: confirmationOutlook(), ...(paymentAccess ? { paymentAccess } : {}) },
    });
  } catch (error) {
    next(error);
  }
}

export async function getContactRequest(req, res, next) {
  try {
    const contactRequest = await getContactRequestById(req.params.id, req.user.organizationId, { role: staffRoles(req.user) });
    if (!contactRequest) {
      return res.status(404).json({ success: false, message: "Contact request not found" });
    }
    // S-04: an employee sees an unassigned request masked until they claim it.
    return res.status(200).json({ success: true, data: req.staffView === "CLAIM" ? claimView(contactRequest) : contactRequest });
  } catch (error) {
    next(error);
  }
}

// The list filters shared by the staff list and its Umrah manager counts.
function listFilters(req) {
  const str = (value, max) => (typeof value === "string" ? value.slice(0, max) : undefined);
  return {
    organizationId: req.user.organizationId,
    // S-04: an employee's lists hold only their own, unassigned and offered requests.
    visibleTo: isEmployee(req) ? req.user.id : undefined,
    // "mine" is resolved to the acting staff member, never trusted from the client.
    assignedUserId: req.query.assignedUserId === "mine" ? req.user.id : str(req.query.assignedUserId, 40),
    status: req.query.status,
    search: str(req.query.search, 100),
    paymentStatus: req.query.paymentStatus,
    serviceId: str(req.query.serviceId, 40),
    createdFrom: req.query.createdFrom,
    createdTo: req.query.createdTo,
    stage: str(req.query.stage, 40),
    packageKind: str(req.query.packageKind, 20),
  };
}

// Umrah manager views (unassigned, overdue with the agency, waiting on the
// customer, partially issued, receipts to review), counted over all matching
// requests under the list's own filters.
export async function getUmrahFocusSummary(req, res, next) {
  try {
    const data = await umrahFocusSummary(listFilters(req));
    return res.status(200).json({ success: true, data });
  } catch (error) {
    next(error);
  }
}

export async function getContactRequests(req, res, next) {
  try {
    // Smart Case Operations — Release C groundwork. `assignedUserId=mine`
    // is the "My Applications" work-queue view — resolved to the acting
    // staff member's own id here rather than trusting a client-supplied id
    // to mean "me" (that's just the plain assignedUserId=<id> filter,
    // already scoped to this organization by listContactRequests' where
    // clause below).
    const { data, meta } = await listContactRequests({
      ...parsePagination(req.query),
      ...listFilters(req),
      category: req.query.category,
      serviceKind: req.query.serviceKind,
      sort: typeof req.query.sort === "string" ? req.query.sort : undefined,
      focus: typeof req.query.focus === "string" ? req.query.focus : undefined,
    });

    return res.status(200).json({
      success: true,
      data,
      meta,
    });
  } catch (error) {
    next(error);
  }
}

// Smart Case Operations — Release G. Operations metrics for the management
// dashboard, scoped to the acting staff member's own organization.
export async function getQueueSummary(req, res, next) {
  try {
    const data = await getOperationsQueueSummary(req.user.organizationId);
    return res.status(200).json({ success: true, data });
  } catch (error) {
    next(error);
  }
}

export async function patchContactRequestStatus(req, res, next) {
  try {
    const { id } = req.params;
    const parsed = updateContactRequestStatusSchema.safeParse(req.body);

    if (!parsed.success) {
      return res.status(400).json({
        success: false,
        message: "Validation failed",
        errors: parsed.error.flatten(),
      });
    }

    const contactRequest = await updateContactRequestStatus(id, parsed.data, req.user, req.user.organizationId);
    if (contactRequest?.refusal) return sendRefusal(res, contactRequest.refusal);

    if (!contactRequest) {
      return res.status(404).json({
        success: false,
        message: "Contact request not found",
      });
    }

    return res.status(200).json({
      success: true,
      data: contactRequest,
    });
  } catch (error) {
    next(error);
  }
}

export async function patchContactRequestAssignment(req, res, next) {
  try {
    const { id } = req.params;
    const parsed = assignContactRequestSchema.safeParse(req.body);

    if (!parsed.success) {
      return res.status(400).json({
        success: false,
        message: "Validation failed",
        errors: parsed.error.flatten(),
      });
    }

    const result = await assignContactRequest(id, parsed.data.assignedUserId, req.user.id, req.user.organizationId, parsed.data.reason);
    if (result.error === "REASON_REQUIRED") {
      return res.status(400).json({ success: false, code: "REASON_REQUIRED", message: "اكتب سبب نقل الطلب من موظف إلى آخر." });
    }

    if (result.error === "NOT_FOUND") {
      return res.status(404).json({ success: false, message: "Contact request not found" });
    }
    if (result.error === "ASSIGNEE_NOT_FOUND") {
      return res.status(404).json({ success: false, message: "Assignee not found in this organization" });
    }

    return res.status(200).json({ success: true, data: result.contactRequest });
  } catch (error) {
    next(error);
  }
}

export async function previewPricing(req, res, next) {
  try {
    const parsed = pricingPreviewSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        success: false,
        message: "Validation failed",
        errors: parsed.error.flatten(),
      });
    }

    return res.status(200).json({
      success: true,
      data: previewContactRequestPrice(parsed.data),
    });
  } catch (error) {
    next(error);
  }
}

export async function storeInvoice(req, res, next) {
  try {
    const { id } = req.params;
    const parsed = createInvoiceSchema.safeParse(req.body);

    if (!parsed.success) {
      return res.status(400).json({
        success: false,
        message: "Validation failed",
        errors: parsed.error.flatten(),
      });
    }

    const result = await createOrUpdateInvoice(id, parsed.data, req.user.id);
    if (result.refusal) return sendRefusal(res, result.refusal);

    if (result.error === "NOT_FOUND") {
      return res.status(404).json({
        success: false,
        message: "Contact request not found",
      });
    }

    if (result.error === "ALREADY_APPROVED") {
      return res.status(409).json({
        success: false,
        message: "Customer has already approved this invoice",
      });
    }

    if (result.error === "OFFERS_EXIST") {
      return res.status(409).json({
        success: false,
        message: "This request already uses multi-carrier offers, not a single invoice",
      });
    }

    return res.status(200).json({
      success: true,
      data: result.invoice,
    });
  } catch (error) {
    next(error);
  }
}

export async function storeInvoiceFromPricing(req, res, next) {
  try {
    const { id } = req.params;
    const parsed = pricingQuoteSchema.safeParse(req.body);

    if (!parsed.success) {
      return res.status(400).json({
        success: false,
        message: "Validation failed",
        errors: parsed.error.flatten(),
      });
    }

    const pricing = previewContactRequestPrice(parsed.data);
    const result = await createOrUpdateInvoice(
      id,
      {
        amount: pricing.customerPrice,
        currency: parsed.data.currency,
        // The customer reads only the description; how the price was worked
        // out (cost, rate, margin) stays with the staff.
        description: parsed.data.description || null,
        internalNote: buildPricingDescription(parsed.data),
      },
      req.user.id
    );

    if (result.refusal) return sendRefusal(res, result.refusal);
    if (result.error === "NOT_FOUND") return res.status(404).json({ success: false, message: "Contact request not found" });
    if (result.error === "ALREADY_APPROVED") return res.status(409).json({ success: false, message: "Customer has already approved this invoice" });
    if (result.error === "OFFERS_EXIST") return res.status(409).json({ success: false, message: "This request already uses multi-carrier offers, not a single invoice" });

    return res.status(201).json({ success: true, data: { pricing, invoice: result.invoice } });
  } catch (error) {
    next(error);
  }
}

export async function storeOffer(req, res, next) {
  try {
    const { id } = req.params;
    const parsed = createOfferSchema.safeParse(req.body);

    if (!parsed.success) {
      return res.status(400).json({
        success: false,
        message: "Validation failed",
        errors: parsed.error.flatten(),
      });
    }

    const result = await createOffer(id, parsed.data, req.user.id);
    if (result.refusal) return sendRefusal(res, result.refusal);

    if (result.error === "NOT_FOUND") {
      return res.status(404).json({
        success: false,
        message: "Contact request not found",
      });
    }

    if (result.error === "INVOICE_EXISTS") {
      return res.status(409).json({
        success: false,
        message: "This request already has a single invoice, not multi-carrier offers",
      });
    }

    if (result.error === "ALREADY_SELECTED") {
      return res.status(409).json({
        success: false,
        message: "The customer has already selected an offer",
      });
    }

    return res.status(201).json({
      success: true,
      data: result.offer,
    });
  } catch (error) {
    next(error);
  }
}

export async function storeOfferFromPricing(req, res, next) {
  try {
    const { id } = req.params;
    const parsed = pricingOfferSchema.safeParse(req.body);

    if (!parsed.success) {
      return res.status(400).json({
        success: false,
        message: "Validation failed",
        errors: parsed.error.flatten(),
      });
    }

    const pricing = previewContactRequestPrice(parsed.data);
    const result = await createOffer(
      id,
      {
        carrier: parsed.data.carrier,
        amount: pricing.customerPrice,
        currency: parsed.data.currency,
        // The customer reads only the description; how the price was worked
        // out (cost, rate, margin) stays with the staff.
        description: parsed.data.description || null,
        internalNote: buildPricingDescription(parsed.data),
      },
      req.user.id
    );

    if (result.refusal) return sendRefusal(res, result.refusal);
    if (result.error === "NOT_FOUND") return res.status(404).json({ success: false, message: "Contact request not found" });
    if (result.error === "INVOICE_EXISTS") return res.status(409).json({ success: false, message: "This request already has a single invoice, not multi-carrier offers" });
    if (result.error === "ALREADY_SELECTED") return res.status(409).json({ success: false, message: "The customer has already selected an offer" });

    return res.status(201).json({ success: true, data: { pricing, offer: result.offer } });
  } catch (error) {
    next(error);
  }
}

export async function confirmPayment(req, res, next) {
  try {
    const { id } = req.params;
    // What finance read on the bank statement. Sent by the review screen; a
    // difference from the amount owed opens a reconciliation instead.
    const received = req.body?.received === undefined ? null : receivedSchema.safeParse(req.body.received);
    if (received && !received.success) return res.status(400).json({ success: false, code: "VALIDATION_ERROR", message: "أدخل المبلغ المستلم والعملة كما في كشف البنك." });
    const result = await confirmContactRequestPayment(id, req.user.id, {
      received: received?.data ?? null,
      transferReference: typeof req.body?.transferReference === "string" && req.body.transferReference.trim() ? req.body.transferReference.slice(0, 80) : undefined,
      reason: typeof req.body?.reason === "string" ? req.body.reason : undefined,
      // A duplicate bank reference can be confirmed only by an administrator,
      // with a written reason (the accountant role cannot override it).
      duplicateOverrideReason: typeof req.body?.duplicateOverrideReason === "string" ? req.body.duplicateOverrideReason : undefined,
      // The same reference on another account / in another service: the
      // confirmer's written check of the bank statement (any confirmer role).
      referenceReviewNote: typeof req.body?.referenceReviewNote === "string" ? req.body.referenceReviewNote : undefined,
      canOverrideDuplicate: ["ADMIN", "SUPER_ADMIN"].includes(req.user.role),
    });
    if (result.refusal) return sendRefusal(res, result.refusal);
    if (result.mismatch) {
      return res.status(409).json({ success: false, code: "PAYMENT_AMOUNT_MISMATCH", message: `${RECONCILIATION_KINDS[result.mismatch.kind]}. لم يُؤكَّد الدفع، وحُفظت الحالة في قائمة التسويات المالية.`, details: { reconciliation: result.mismatch } });
    }

    if (result.error === "NOT_FOUND") {
      return res.status(404).json({ success: false, message: "Contact request not found" });
    }

    if (result.error === "INVALID_STATE") {
      return res.status(409).json({ success: false, message: "Payment is not awaiting review" });
    }

    return res.status(200).json({ success: true, data: result.contactRequest });
  } catch (error) {
    next(error);
  }
}

export async function rejectPayment(req, res, next) {
  try {
    const parsed = rejectPaymentSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ success: false, message: parsed.error.issues[0]?.message || "سبب الرفض مطلوب", errors: parsed.error.flatten() });
    }

    const result = await rejectContactRequestPayment(req.params.id, req.user.id, parsed.data.reason, { notReceived: req.body?.notReceived === true });
    if (result.refusal) return sendRefusal(res, result.refusal);

    if (result.error === "NOT_FOUND") {
      return res.status(404).json({ success: false, message: "Contact request not found" });
    }

    if (result.error === "INVALID_STATE") {
      return res.status(409).json({ success: false, message: "لا يوجد إيصال دفع قيد المراجعة لهذا الطلب" });
    }

    return res.status(200).json({ success: true, data: result.contactRequest });
  } catch (error) {
    next(error);
  }
}

export async function startExecution(req, res, next) {
  try {
    const parsed = startExecutionSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({ success: false, message: parsed.error.issues[0]?.message || "Invalid input", errors: parsed.error.flatten() });
    }

    const result = await startContactRequestExecution(req.params.id, req.user.organizationId, req.user.id, parsed.data.note);
    if (result.refusal) return sendRefusal(res, result.refusal);
    if (result.error) return res.status(404).json({ success: false, message: "الطلب غير موجود" });
    return res.status(200).json({ success: true, data: result.contactRequest });
  } catch (error) {
    next(error);
  }
}

export async function revertExecution(req, res, next) {
  try {
    const parsed = revertExecutionSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({ success: false, message: parsed.error.issues[0]?.message || "اكتب سبب التصحيح", errors: parsed.error.flatten() });
    }
    const result = await revertContactRequestExecution(req.params.id, req.user.organizationId, req.user.id, parsed.data.reason);
    if (result.refusal) return sendRefusal(res, result.refusal);
    if (result.error) return res.status(404).json({ success: false, message: "الطلب غير موجود" });
    return res.status(200).json({ success: true, data: result.contactRequest });
  } catch (error) {
    next(error);
  }
}

export async function publishDeliverable(req, res, next) {
  try {
    const parsed = publishContactRequestDeliverableSchema.safeParse(req.body ?? {});
    if (!parsed.success) return res.status(400).json({ success: false, message: "Validation failed", errors: parsed.error.flatten() });
    const result = await publishContactRequestDeliverable(req.params.id, req.params.deliverableId, parsed.data, req.user.id);
    if (result.refusal) return sendRefusal(res, result.refusal);
    if (result.error) return res.status(404).json({ success: false, message: "الملف غير موجود" });
    return res.status(200).json({ success: true, data: result.deliverable, completed: result.completed });
  } catch (error) {
    next(error);
  }
}

export async function downloadDocumentFile(req, res, next) {
  try {
    const { id, documentId } = req.params;
    const file = await getContactRequestDocumentFile(id, documentId);

    if (!file) return res.status(404).json({ success: false, message: "Document not found" });

    return res.sendFile(file.absolutePath, { headers: { "Content-Type": file.mimeType } });
  } catch (error) {
    next(error);
  }
}

export async function reviewDocument(req, res, next) {
  try {
    const { id, documentId } = req.params;
    const parsed = reviewContactRequestDocumentSchema.safeParse(req.body);

    if (!parsed.success) {
      return res.status(400).json({ success: false, message: "Validation failed", errors: parsed.error.flatten() });
    }

    const result = await updateContactRequestDocumentStatus(id, documentId, parsed.data, req.user.id, { reviewerRole: req.user.role });
    if (result.refusal) return sendRefusal(res, result.refusal);
    if (result.error === "NOT_FOUND") return res.status(404).json({ success: false, message: "Document not found" });

    return res.status(200).json({ success: true, data: result.document });
  } catch (error) {
    next(error);
  }
}

const DOCUMENT_REQUEST_ERRORS = {
  REQUEST_CLOSED: [409, "الطلب مغلق؛ لا يمكن طلب مستندات جديدة."],
  REQUIREMENT_NOT_FOUND: [404, "هذا المستند ليس من متطلبات الطلب."],
  TRAVELER_NOT_FOUND: [404, "حدّد المعتمر الذي يخصه المستند."],
  DOCUMENT_NOT_REQUESTABLE: [409, "المستند مرفوع ومقبول أو قيد المراجعة؛ راجعه بدل طلبه."],
};

export async function requestDocument(req, res, next) {
  try {
    const parsed = requestContactRequestDocumentSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ success: false, message: "Validation failed", errors: parsed.error.flatten() });
    }
    const result = await requestContactRequestDocument(req.params.id, parsed.data, req.user.id);
    if (result.refusal) return sendRefusal(res, result.refusal);
    if (result.error === "NOT_FOUND") return res.status(404).json({ success: false, message: "Contact request not found" });
    if (result.error) {
      const [status, message] = DOCUMENT_REQUEST_ERRORS[result.error] || [400, "تعذّر طلب المستند."];
      return res.status(status).json({ success: false, code: result.error, message });
    }
    return res.status(201).json({ success: true, data: result.requested });
  } catch (error) {
    next(error);
  }
}

export async function storeDeliverable(req, res, next) {
  try {
    const { id } = req.params;
    const parsed = uploadContactRequestDeliverableSchema.safeParse(req.body);

    if (!parsed.success) {
      return res.status(400).json({ success: false, message: "Validation failed", errors: parsed.error.flatten() });
    }

    if (!req.file) return res.status(400).json({ success: false, message: "A file is required" });

    const result = await createContactRequestDeliverable(
      id,
      { label: parsed.data.label, file: req.file, travelerIds: parsed.data.travelerIds, publish: parsed.data.publish, kind: parsed.data.kind },
      req.user.id
    );
    if (result.refusal) return sendRefusal(res, result.refusal);
    if (result.error === "NOT_FOUND") return res.status(404).json({ success: false, message: "Contact request not found" });

    return res.status(201).json({ success: true, data: result.deliverable });
  } catch (error) {
    next(error);
  }
}

export async function downloadDeliverableFile(req, res, next) {
  try {
    const { id, deliverableId } = req.params;
    const file = await getContactRequestDeliverableFile(id, deliverableId);

    if (!file) return res.status(404).json({ success: false, message: "Deliverable not found" });

    return res.sendFile(file.absolutePath, { headers: { "Content-Type": file.mimeType } });
  } catch (error) {
    next(error);
  }
}

// Staff: delivery records of customer messages for one case, and a manual
// retry of the request confirmation (no-op once the provider accepted it).
async function findStaffCase(req) {
  return prisma.contactRequest.findFirst({ where: { id: req.params.id, organizationId: req.user.organizationId }, select: { id: true } });
}

export async function getCustomerMessages(req, res, next) {
  try {
    if (!(await findStaffCase(req))) return res.status(404).json({ success: false, message: "Contact request not found" });
    return res.status(200).json({ success: true, data: await listCustomerMessages(req.params.id) });
  } catch (error) {
    next(error);
  }
}

export async function retryCustomerConfirmation(req, res, next) {
  try {
    if (!(await findStaffCase(req))) return res.status(404).json({ success: false, message: "Contact request not found" });
    const channel = req.body?.channel ?? req.query?.channel ?? "WHATSAPP";
    if (!CONFIRMATION_CHANNELS.includes(channel)) return res.status(400).json({ success: false, message: "Unknown channel" });
    const delivery = await sendRequestConfirmation(req.params.id, { manual: true, channel });
    return res.status(200).json({ success: true, data: delivery });
  } catch (error) {
    next(error);
  }
}
