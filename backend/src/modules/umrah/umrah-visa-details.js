// Umrah, per pilgrim (owner brief 2026-12-13, phases 4 and 7):
//  - the visa number and issue date staff record for one pilgrim, after
//    execution has started (same gate as the visa state); the customer sees
//    them beside that pilgrim once the visa file is published;
//  - a document's history: every version of the same requirement for the
//    same pilgrim/guarantor (replacements are kept, never deleted) with each
//    review decision and each re-upload request, from the audit trail.
// Staff of the request's organization only (route); nothing here is shown to
// another customer.

import { z } from "zod";
import prisma from "../../config/database.js";
import { auditInTransaction, refuseWith, sendRefusal, withLockedRequest } from "../contact-request-workflow/workflow-lock.js";
import { ACTIONS, checkAction } from "../contact-request-workflow/workflow-policy.js";

const visaBody = z.object({
  visaNumber: z.string().trim().max(40),
  visaIssuedAt: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, "visaIssuedAt must be YYYY-MM-DD"),
});

export function validateVisaDetails(input, now = new Date()) {
  const parsed = visaBody.safeParse(input);
  if (!parsed.success) return { error: { status: 400, code: "VALIDATION_ERROR", message: "أدخل رقم التأشيرة وتاريخ إصدارها." } };
  const visaNumber = parsed.data.visaNumber.toUpperCase().replace(/\s+/g, "");
  if (!/^[A-Z0-9-]{3,40}$/.test(visaNumber)) return { error: { status: 400, code: "VISA_NUMBER_INVALID", message: "رقم التأشيرة غير صحيح (أحرف وأرقام، 3 إلى 40)." } };
  const issuedAt = new Date(`${parsed.data.visaIssuedAt}T00:00:00.000Z`);
  if (Number.isNaN(issuedAt.getTime()) || issuedAt.toISOString().slice(0, 10) !== parsed.data.visaIssuedAt) {
    return { error: { status: 400, code: "VISA_ISSUED_AT_INVALID", message: "تاريخ إصدار التأشيرة غير صحيح." } };
  }
  if (issuedAt.getTime() > now.getTime()) return { error: { status: 400, code: "VISA_ISSUED_AT_FUTURE", message: "تاريخ إصدار التأشيرة لا يكون في المستقبل." } };
  return { data: { visaNumber, visaIssuedAt: issuedAt } };
}

export async function setPilgrimVisaDetails(requestId, travelerId, input, { userId, organizationId }) {
  const checked = validateVisaDetails(input);
  if (checked.error) return { refusal: checked.error };
  return withLockedRequest(requestId, { organizationId }, async (tx, request) => {
    const refusal = checkAction(ACTIONS.SET_VISA_STATE, request);
    if (refusal) refuseWith(refusal);
    const traveler = request.travelers.find((t) => t.id === travelerId);
    if (!traveler) refuseWith({ status: 404, code: "TRAVELER_NOT_FOUND", message: "المعتمر غير موجود في هذا الطلب." });
    const updated = await tx.traveler.update({
      where: { id: travelerId },
      data: checked.data,
      select: { id: true, fullName: true, visaNumber: true, visaIssuedAt: true },
    });
    await auditInTransaction(tx, {
      userId, action: "UMRAH_VISA_DETAILS_RECORDED", entityId: requestId, organizationId: request.organizationId,
      oldValue: { travelerId, visaNumber: traveler.visaNumber || null, visaIssuedAt: traveler.visaIssuedAt || null },
      newValue: { travelerId, visaNumber: updated.visaNumber, visaIssuedAt: updated.visaIssuedAt },
    });
    return { traveler: updated };
  });
}

export async function patchPilgrimVisaDetails(req, res, next) {
  try {
    const result = await setPilgrimVisaDetails(req.params.id, req.params.travelerId, req.body || {}, { userId: req.user.id, organizationId: req.user.organizationId });
    if (result.refusal) return sendRefusal(res, result.refusal);
    if (result.error === "NOT_FOUND") return res.status(404).json({ success: false, message: "الطلب غير موجود" });
    return res.json({ success: true, data: result.traveler });
  } catch (error) {
    next(error);
  }
}

const noteBody = z.object({ note: z.string().trim().max(1000) }).strict();

/** A staff note on one traveler's file (any service). Never sent to the customer. */
export async function patchTravelerNote(req, res, next) {
  try {
    const parsed = noteBody.safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ success: false, code: "VALIDATION_ERROR", message: "الملاحظة نص لا يتجاوز 1000 حرف." });
    const result = await withLockedRequest(req.params.id, { organizationId: req.user.organizationId }, async (tx, request) => {
      const traveler = request.travelers.find((t) => t.id === req.params.travelerId);
      if (!traveler) refuseWith({ status: 404, code: "TRAVELER_NOT_FOUND", message: "المسافر غير موجود في هذا الطلب." });
      const updated = await tx.traveler.update({ where: { id: traveler.id }, data: { staffNote: parsed.data.note || null }, select: { id: true, staffNote: true } });
      await auditInTransaction(tx, { userId: req.user.id, action: "TRAVELER_NOTE_UPDATED", entityId: request.id, organizationId: request.organizationId, oldValue: { travelerId: traveler.id, note: traveler.staffNote }, newValue: { travelerId: traveler.id, note: updated.staffNote } });
      return { traveler: updated };
    });
    if (result.refusal) return sendRefusal(res, result.refusal);
    if (result.error) return res.status(404).json({ success: false, message: "الطلب غير موجود" });
    return res.json({ success: true, data: result.traveler });
  } catch (error) {
    next(error);
  }
}

const REVIEW_ACTIONS = ["CONTACT_REQUEST_DOCUMENT_REVIEWED", "CONTACT_REQUEST_DOCUMENT_REQUESTED"];

/** Versions of a document (same requirement and owner) with their review trail. */
export async function documentHistory(contactRequestId, documentId) {
  const document = await prisma.contactRequestDocument.findFirst({ where: { id: documentId, contactRequestId } });
  if (!document) return { error: "NOT_FOUND" };
  const versions = document.requirementId
    ? await prisma.contactRequestDocument.findMany({
        where: { contactRequestId, requirementId: document.requirementId, travelerId: document.travelerId, guarantorId: document.guarantorId },
        orderBy: { createdAt: "asc" },
        select: { id: true, label: true, fileName: true, status: true, reviewNote: true, reviewedAt: true, supersededAt: true, createdAt: true },
      })
    : [{ id: document.id, label: document.label, fileName: document.fileName, status: document.status, reviewNote: document.reviewNote, reviewedAt: document.reviewedAt, supersededAt: document.supersededAt, createdAt: document.createdAt }];
  const ids = new Set(versions.map((v) => v.id));
  const logs = await prisma.activityLog.findMany({
    where: { entityId: contactRequestId, action: { in: REVIEW_ACTIONS } },
    orderBy: { createdAt: "asc" },
    select: { action: true, createdAt: true, newValue: true, user: { select: { fullName: true } } },
  });
  const reviews = logs
    .filter((log) => (log.newValue?.documentId && ids.has(log.newValue.documentId))
      || (log.action === "CONTACT_REQUEST_DOCUMENT_REQUESTED" && log.newValue?.requirementId === document.requirementId && (log.newValue?.travelerId || null) === (document.travelerId || null)))
    .map((log) => ({
      action: log.action === "CONTACT_REQUEST_DOCUMENT_REQUESTED" ? "REQUESTED" : "REVIEWED",
      status: log.newValue?.status || log.newValue?.state || null,
      note: log.newValue?.reason || log.newValue?.note || null,
      documentId: log.newValue?.documentId || null,
      by: log.user?.fullName || null,
      at: log.createdAt,
    }));
  return { versions, reviews };
}

export async function getDocumentHistory(req, res, next) {
  try {
    const result = await documentHistory(req.params.id, req.params.documentId);
    if (result.error) return res.status(404).json({ success: false, message: "المستند غير موجود" });
    return res.json({ success: true, data: result });
  } catch (error) {
    next(error);
  }
}
