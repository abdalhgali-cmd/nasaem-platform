import fs from "fs/promises";
import path from "path";
import prisma from "../../config/database.js";
import { ACTIONS, checkAction, documentCorrectionRefusal, paymentLockReasons } from "../contact-request-workflow/workflow-policy.js";
import { auditInTransaction, refuseWith, withLockedRequest } from "../contact-request-workflow/workflow-lock.js";
import { safeUserSelect } from "../../utils/safeSelects.js";
import { logActivity } from "../../utils/activityLog.js";
import { notifyRequestCustomer } from "../../utils/notifications.js";
import { checkDocumentType } from "../document-recognition/document-type.js";
import { maybeRunPassportOcr } from "../passport-ocr/passport-ocr.service.js";
import { isEgyptClearanceCode } from "../egypt-clearance/egypt-clearance-variants.js";
import { sanitizeQualitySignal } from "../egypt-clearance/document-quality.js";
import { describeRequest, notifyAdmins, refreshCaseTasks } from "../contact-requests/contact-requests.service.js";
import { buildCustomerChecklist } from "../contact-request-tracking/customer-checklist.js";

import { resolveStoredUploadPath } from "../../config/uploadRoot.js";
import { queueRequestWhatsApp } from "../customer-messages/request-events.js";

// Platform 3.0 Phase 6 (Attachment Engine) — when an upload is tied to a
// specific VisaRequirement, validates it against that requirement's own
// allowedMimeTypes/maxSizeBytes/maxFiles rules (on top of the generic
// global MIME/size filter multer already applies to every upload).
// Returns { requirement } on success (so the caller can read ocrEnabled
// without a second query) or { error } if the upload should be rejected.
async function validateRequirementUpload(contactRequest, requirementId, file, travelerId, guarantorId = null) {
  const requirement = await prisma.visaRequirement.findUnique({ where: { id: requirementId } });

  // A requirement belongs to exactly one parent (visaTypeId or
  // serviceId — see schema.prisma's VisaRequirement comment); it must
  // match whichever one this contact request was actually submitted for.
  const belongsToRequest =
    requirement &&
    ((requirement.visaTypeId && requirement.visaTypeId === contactRequest.visaTypeId) ||
      (requirement.serviceId && requirement.serviceId === contactRequest.serviceId));

  if (!belongsToRequest) {
    return { error: { code: "REQUIREMENT_NOT_FOUND" } };
  }

  if (requirement.allowedMimeTypes.length > 0 && !requirement.allowedMimeTypes.includes(file.mimetype)) {
    return { error: { code: "INVALID_MIME", allowedMimeTypes: requirement.allowedMimeTypes } };
  }

  if (requirement.maxSizeBytes && file.size > requirement.maxSizeBytes) {
    return { error: { code: "FILE_TOO_LARGE", maxSizeBytes: requirement.maxSizeBytes } };
  }

  // Smart Case Operations — Release A. Superseded documents, and a REJECTED
  // document still awaiting its replacement (superseding happens later in
  // createContactRequestDocument, after this check runs), don't count
  // against maxFiles — otherwise a requirement capped at 1 file could never
  // accept its own replacement upload.
  const existingCount = await prisma.contactRequestDocument.count({
    where: {
      contactRequestId: contactRequest.id,
      requirementId,
      ...(requirement.scope === "TRAVELER" ? { travelerId: travelerId || null } : {}),
      ...(requirement.scope === "GUARANTOR" ? { guarantorId: guarantorId || null } : {}),
      supersededAt: null,
      status: { not: "REJECTED" },
    },
  });
  if (existingCount >= requirement.maxFiles) {
    return { error: { code: "MAX_FILES_REACHED", maxFiles: requirement.maxFiles } };
  }

  return { requirement };
}

export async function createContactRequestDocument(contactRequestId, { label, file, requirementId, travelerId, guarantorId = null, classification, silent = false, quality }) {
  const contactRequest = await prisma.contactRequest.findUnique({
    where: { id: contactRequestId },
    include: { visaType: { select: { code: true } } },
  });

  if (!contactRequest) {
    return { error: "NOT_FOUND" };
  }

  // Smart Case Operations — Release A. A travelerId is never trusted as-is
  // from the client — it must actually belong to this same contact request,
  // otherwise a customer could tag a document onto a traveler from a
  // different request/case (an IDOR-shaped write) purely by guessing an id.
  if (travelerId) {
    const traveler = await prisma.traveler.findFirst({ where: { id: travelerId, contactRequestId } });
    if (!traveler) return { error: "TRAVELER_NOT_FOUND" };
  }
  // Same for an Umrah guarantor: it must be one of THIS request's guarantors.
  if (guarantorId) {
    const guarantor = await prisma.umrahGuarantor.findFirst({ where: { id: guarantorId, contactRequestId } });
    if (!guarantor) return { error: "GUARANTOR_NOT_FOUND" };
  }

  let requirement = null;
  if (requirementId) {
    // A per-traveler requirement (passport, photo...) on a request that has
    // travelers must say WHOSE document it is. Without this, a passport could
    // be filed against the case and later be shown as another traveler's.
    const needsTraveler = await prisma.visaRequirement.findUnique({ where: { id: requirementId }, select: { scope: true } });
    if (needsTraveler?.scope === "TRAVELER" && !travelerId && (await prisma.traveler.count({ where: { contactRequestId } })) > 0) {
      return { error: "TRAVELER_REQUIRED" };
    }
    // A per-guarantor file (residence permit) names its guarantor once the
    // request has guarantors; with exactly one, it is that one.
    if (needsTraveler?.scope === "GUARANTOR" && !guarantorId) {
      const guarantors = await prisma.umrahGuarantor.findMany({ where: { contactRequestId }, select: { id: true } });
      if (guarantors.length === 1) guarantorId = guarantors[0].id;
      else if (guarantors.length > 1) return { error: "GUARANTOR_REQUIRED" };
    }
    const validation = await validateRequirementUpload(contactRequest, requirementId, file, travelerId, guarantorId);
    if (validation.error) return { error: validation.error.code, details: validation.error };
    requirement = validation.requirement;
  }

  // A selfie, an unrelated or an unreadable photo is sent back before anything
  // is stored; a doubtful one is kept and marked for the reviewer.
  const typeCheck = await checkDocumentType(requirement, file);
  if (typeCheck.refusal) {
    if (file.path) await fs.unlink(file.path).catch(() => {});
    return { refusal: { status: 422, ...typeCheck.refusal } };
  }
  // Egypt security approval: minimal retention, only an MRZ-found signal.
  const ocrResult = await maybeRunPassportOcr(requirement, file, { signalOnly: isEgyptClearanceCode(contactRequest.visaType?.code) });
  const qualitySignal = sanitizeQualitySignal(quality);

  // Smart Case Operations — Release A (document versioning / replacement
  // flow). A new upload for the same requirement+traveler that currently
  // has a REJECTED, not-yet-superseded document replaces it: the old row
  // is kept (supersededAt set, never deleted or mutated — full history
  // survives, see schema.prisma's ContactRequestDocument.supersededAt
  // comment) and the new upload becomes the current version. Only REJECTED
  // documents are ever auto-superseded this way — a PENDING/ACCEPTED
  // document for the same requirement is left alone (multiple files can be
  // legitimately in flight up to maxFiles, e.g. a multi-page upload).
  // Superseding and creating happen under the request's row lock, after
  // checking the request still accepts documents: an upload that arrives
  // after the request was closed is refused, not attached to it.
  const created = await withLockedRequest(contactRequestId, null, async (tx, locked) => {
    const refusal = checkAction(ACTIONS.UPLOAD_DOCUMENT, locked);
    if (refusal) refuseWith(refusal);
    if (requirementId) {
      // The capacity was checked before the OCR above, outside any lock: two
      // uploads could both have passed it. Counted again here, under the
      // request's row lock, so uploads of one request are decided one by one
      // and maxFiles holds. Nothing has been written yet when this refuses.
      const limits = await tx.visaRequirement.findUnique({ where: { id: requirementId }, select: { scope: true, maxFiles: true } });
      if (limits) {
        const current = await tx.contactRequestDocument.count({
          where: {
            contactRequestId,
            requirementId,
            ...(limits.scope === "TRAVELER" ? { travelerId: travelerId || null } : {}),
            ...(limits.scope === "GUARANTOR" ? { guarantorId: guarantorId || null } : {}),
            supersededAt: null,
            status: { not: "REJECTED" },
          },
        });
        if (current >= limits.maxFiles) {
          return { error: "MAX_FILES_REACHED", details: { code: "MAX_FILES_REACHED", maxFiles: limits.maxFiles } };
        }
      }
      await tx.contactRequestDocument.updateMany({
        where: { contactRequestId, requirementId, travelerId: travelerId || null, guarantorId: guarantorId || null, status: "REJECTED", supersededAt: null },
        data: { supersededAt: new Date() },
      });
    }
    return {
      document: await tx.contactRequestDocument.create({
        data: {
          contactRequestId,
          label,
          requirementId: requirementId || null,
          travelerId: travelerId || null,
          guarantorId: guarantorId || null,
          // Defaults to CUSTOMER_DOCUMENT at the schema level — only callers
          // that know better (e.g. a payment receipt) pass something else.
          ...(classification ? { classification } : {}),
          ocrResult: ocrResult ?? undefined,
          qualitySignal: qualitySignal ?? undefined,
          documentCheck: typeCheck.check ?? undefined,
          fileName: file.originalname,
          // Relative to the uploads root, not the absolute server path — same
          // convention as documents.controller.js, so API responses never leak
          // server directory layout.
          storagePath: path.join("contact-request-documents", file.filename),
          mimeType: file.mimetype,
          sizeBytes: file.size,
        },
      }),
    };
  });
  if (created.error || created.refusal) return created;
  const { document } = created;

  // Customer-initiated (no staff req.user) — logged with userId: null, same
  // as every other tracking-driven event, and fanned out to admins so
  // staff actually notice a document is waiting for review.
  logActivity({
    action: "CONTACT_REQUEST_DOCUMENT_UPLOADED",
    entity: "ContactRequest",
    entityId: contactRequestId,
  });

  // `silent`: the caller sends its own, more specific notification (e.g. a
  // payment receipt goes to the accountants, not as "a new document").
  if (!silent) {
    await notifyAdmins({
      organizationId: contactRequest.organizationId,
      title: "رفع مستند جديد",
      message: `رفع ${contactRequest.name} مستندًا جديدًا: ${label.slice(0, 60)}`,
      type: "CONTACT_REQUEST_DOCUMENT_UPLOADED",
      contactRequestId,
      alsoRoles: ["EMPLOYEE"],
    });
  }

  // Release E: a new upload is new review work.
  await refreshCaseTasks(contactRequestId);

  return { document };
}

// Shared by both the staff (contact-requests) and customer (tracking) file
// routes — each caller does its own auth/ownership check before calling
// this, so it only needs to confirm the document actually belongs to the
// contact request in the URL (never trust documentId alone).
export async function getContactRequestDocumentFile(contactRequestId, documentId) {
  const document = await prisma.contactRequestDocument.findFirst({
    where: { id: documentId, contactRequestId },
  });

  if (!document) {
    return null;
  }

  return {
    absolutePath: resolveStoredUploadPath(document.storagePath),
    fileName: document.fileName,
    mimeType: document.mimeType,
  };
}

export async function updateContactRequestDocumentStatus(
  contactRequestId,
  documentId,
  { status, reviewNote },
  reviewerUserId,
  { reviewerRole } = {}
) {
  // Decided under the request's row lock: a closed request's documents are
  // no longer reviewed, and a receipt is decided in the payment step.
  const result = await withLockedRequest(contactRequestId, null, async (tx, request) => {
    const document = request.documents.find((candidate) => candidate.id === documentId);
    if (!document) return { error: "NOT_FOUND" };
    const refusal =
      checkAction(ACTIONS.REVIEW_DOCUMENT, request, { document: { ...document, status: "PENDING" } }) ||
      documentCorrectionRefusal(request, document, { role: reviewerRole, reviewNote });
    if (refusal) refuseWith(refusal);
    const correction = document.status !== "PENDING" && Boolean(request.executionStartedAt);
    const updated = await tx.contactRequestDocument.update({
      where: { id: documentId },
      data: {
        status,
        reviewNote: reviewNote || null,
        reviewedByUserId: reviewerUserId,
        reviewedAt: new Date(),
      },
      include: { reviewedBy: { select: safeUserSelect } },
    });
    await auditInTransaction(tx, {
      userId: reviewerUserId,
      action: "CONTACT_REQUEST_DOCUMENT_REVIEWED",
      entityId: contactRequestId,
      organizationId: request.organizationId,
      newValue: { documentId, status, ...(correction ? { correction: true, previousStatus: document.status, reason: String(reviewNote).trim().slice(0, 500) } : {}) },
    });
    // Fixed price paid after the document review: did this decision open
    // the payment (same accepted price)?
    const reviewed = { ...request, documents: request.documents.map((d) => (d.id === documentId ? { ...d, status } : d)) };
    const paymentUnlocked = paymentLockReasons(request).length > 0 && paymentLockReasons(reviewed).length === 0;
    return { document, updated, paymentUnlocked, request };
  });
  if (result.error || result.refusal) return result;
  const { document, updated } = result;

  if (result.paymentUnlocked) {
    const invoice = result.request.invoice;
    const message = `تم اعتماد مستندات طلبك (${describeRequest(result.request)}). يمكنك الآن تحويل المبلغ المؤكد ${invoice ? `${Number(invoice.amount)} ${invoice.currency}` : ""} ورفع الإيصال.`;
    await notifyRequestCustomer(result.request, { title: "فُتح الدفع لطلبك", message, type: "CONTACT_REQUEST_PAYMENT_OPEN" });
    await queueRequestWhatsApp(result.request.id, "PAYMENT_OPEN", message);
  }

  // Release E: a review decision can complete "review documents" or open
  // "check payment" — keep the case's open tasks in step with it.
  await refreshCaseTasks(contactRequestId);

  // Guarded on the review status actually changing — re-saving the same
  // decision (e.g. staff re-submitting a rejection with just an edited
  // note) must not re-notify the customer with a duplicate message.
  if (document.status !== updated.status) {
    const contactRequest = await prisma.contactRequest.findUnique({
      where: { id: contactRequestId },
    });

    const message =
      updated.status === "ACCEPTED"
        ? `تم قبول المستند "${updated.label}" الخاص بطلبك (${describeRequest(contactRequest)}).`
        : `تم رفض المستند "${updated.label}" الخاص بطلبك (${describeRequest(contactRequest)}).\n` +
          `السبب: ${updated.reviewNote}\nيرجى إعادة رفعه عبر صفحة تتبع الطلب.`;

    // Not awaited: same rationale as every other WhatsApp send in this
    // codebase — never let a slow/unreachable WhatsApp API delay the staff
    // response.
    await notifyRequestCustomer(contactRequest, {
      title: updated.status === "ACCEPTED" ? "تم قبول مستند" : "مستند مرفوض أو ناقص",
      message,
      type: updated.status === "ACCEPTED" ? "CONTACT_REQUEST_DOCUMENT_ACCEPTED" : "CONTACT_REQUEST_DOCUMENT_REJECTED",
      requirementId: updated.requirementId,
      travelerId: updated.travelerId,
    });
    // Outside the platform only the fact and the reference: the file's name
    // and the reviewer's reason are read after signing in.
    await queueRequestWhatsApp(contactRequest.id, "DOCUMENT_REVIEWED", externalDocumentNotice(contactRequest, updated.status));
  }

  return { document: updated };
}

export function externalDocumentNotice(contactRequest, status) {
  const reference = String(contactRequest?.id || "").slice(-8).toUpperCase();
  if (status === "ACCEPTED") return `نسائم الحرمين: تم قبول أحد مستندات طلبك ${reference}.`;
  const what = status === "REQUESTED" ? "مطلوب مستند لطلبك" : "مطلوب تصحيح مستند في طلبك";
  return `نسائم الحرمين: ${what} ${reference}. افتح التطبيق أو صفحة «تتبع الطلب» لمعرفة المستند والسبب.`;
}

// Staff ask the customer for one specific document: a requirement of this
// request (for one pilgrim, or the case) that is missing or was rejected.
// It changes no document; it records who asked and why, and tells the
// customer exactly what to upload. A document already with staff (under
// review) or accepted is refused: review it instead.
export async function requestContactRequestDocument(contactRequestId, { requirementId, travelerId, note }, userId) {
  const result = await withLockedRequest(contactRequestId, null, async (tx, request) => {
    if (request.status === "CLOSED") return { error: "REQUEST_CLOSED" };
    const items = buildCustomerChecklist(request).filter((item) => item.kind === "DOCUMENT" && item.requirementId === requirementId);
    if (!items.length) return { error: "REQUIREMENT_NOT_FOUND" };
    const item = items.find((candidate) => (candidate.travelerId || null) === (travelerId || null)) || (items.length === 1 && !travelerId ? items[0] : null);
    if (!item) return { error: "TRAVELER_NOT_FOUND" };
    if (item.state === "ACCEPTED" || item.state === "UNDER_REVIEW") return { error: "DOCUMENT_NOT_REQUESTABLE", state: item.state };
    const reason = String(note || "").trim().slice(0, 500);
    await auditInTransaction(tx, {
      userId,
      action: "CONTACT_REQUEST_DOCUMENT_REQUESTED",
      entityId: contactRequestId,
      organizationId: request.organizationId,
      newValue: { requirementId, travelerId: item.travelerId || null, state: item.state, note: reason || null },
    });
    return { request, item, reason };
  });
  if (result.error || result.refusal) return result;
  const { request, item, reason } = result;
  const who = item.travelerName ? ` — ${item.travelerName}` : "";
  const message = `مطلوب منك رفع المستند "${item.label}${who}" لطلبك (${describeRequest(request)}).${reason ? ` ملاحظة الوكالة: ${reason}` : ""} ارفعه من صفحة الطلب.`;
  await notifyRequestCustomer(request, { title: "مطلوب مستند لطلبك", message, type: "CONTACT_REQUEST_DOCUMENT_REQUESTED", requirementId, travelerId: item.travelerId });
  await queueRequestWhatsApp(request.id, "DOCUMENT_REQUESTED", externalDocumentNotice(request, "REQUESTED"));
  return { requested: { requirementId, travelerId: item.travelerId || null, label: item.label, state: item.state, note: reason || null } };
}
