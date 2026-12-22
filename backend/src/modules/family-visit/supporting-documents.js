// The relationship evidence of a family visit after submission: the copy, the
// original, its attestations, and the agency's paid help to obtain or attest
// it (owner brief 13.4). Payment and the embassy fees do not wait for these.
import { z } from "zod";
import prisma from "../../config/database.js";
import { auditInTransaction, refuseWith, withLockedRequest } from "../contact-request-workflow/workflow-lock.js";
import { ACTIONS, checkAction } from "../contact-request-workflow/workflow-policy.js";
import { createContactRequestDocument } from "../contact-request-documents/contact-request-documents.service.js";
import { notifyAdmins } from "../contact-requests/contact-requests.service.js";
import { notifyRequestCustomer } from "../../utils/notifications.js";
import { queueRequestWhatsApp } from "../customer-messages/request-events.js";
import { openAddon } from "../service-addons/service-addons.service.js";
import { priceFor } from "../service-prices/service-prices.service.js";
import { ASSISTANCE_ADDON, ASSISTANCE_PRICE, assistanceVariant } from "./family-visit.js";
import { familyVisitSetting } from "./family-visit-rules.js";

export const DOCUMENT_STATES = Object.freeze({
  MISSING: "لم يُرفع بعد", COPY_UPLOADED: "رُفعت الصورة", REVIEWED: "رُوجعت الصورة", ORIGINAL_REQUIRED: "مطلوب الأصل", ORIGINAL_RECEIVED: "استلمنا الأصل", ATTESTATION_REQUIRED: "يحتاج توثيقًا", READY: "جاهز",
});
const STAFF_STATES = ["COPY_UPLOADED", "REVIEWED", "ORIGINAL_REQUIRED", "ORIGINAL_RECEIVED", "ATTESTATION_REQUIRED", "READY"];
export const documentState = (row) => row.status || (row.documentId ? "COPY_UPLOADED" : "MISSING");
export const isReady = (row) => Boolean(row.waivedAt) || documentState(row) === "READY";
const NOT_FOUND = { status: 404, code: "DOCUMENT_NOT_FOUND", message: "المستند غير موجود في هذا الطلب." };

export async function uploadSupportingDocument(requestId, scope, rowId, file) {
  const owned = await prisma.supportingDocument.findFirst({ where: { id: rowId, contactRequestId: requestId, contactRequest: scope } });
  if (!owned) return { refusal: NOT_FOUND };
  const upload = await createContactRequestDocument(requestId, { label: owned.label, file, travelerId: owned.travelerId });
  if (upload.error || upload.refusal) return upload;
  return withLockedRequest(requestId, scope, async (tx) => {
    const row = await tx.supportingDocument.findUnique({ where: { id: rowId } });
    // The earlier copy stays in the file history.
    if (row.documentId) await tx.contactRequestDocument.updateMany({ where: { id: row.documentId, supersededAt: null }, data: { supersededAt: new Date() } });
    return { row: await tx.supportingDocument.update({ where: { id: rowId }, data: { documentId: upload.document.id, status: "COPY_UPLOADED" } }) };
  });
}

export const reviewBody = z.object({
  status: z.enum(STAFF_STATES).optional(),
  attestations: z.array(z.object({ authority: z.string().max(80), done: z.boolean() })).max(4).optional(),
  waive: z.boolean().optional(),
  note: z.string().trim().max(500).optional(),
}).strict();

export async function reviewSupportingDocument(requestId, organizationId, rowId, input, { userId, now = new Date() }) {
  const result = await withLockedRequest(requestId, { organizationId }, async (tx, request) => {
    const row = request.supportingDocuments.find((d) => d.id === rowId);
    if (!row) refuseWith(NOT_FOUND);
    if (request.status === "CLOSED") refuseWith({ status: 409, code: "REQUEST_CLOSED", message: "الطلب مغلق." });
    const attestations = row.attestations.map((a) => {
      const given = input.attestations?.find((x) => x.authority === a.authority);
      return given ? { ...a, doneAt: given.done ? a.doneAt || now.toISOString() : null, doneByUserId: given.done ? a.doneByUserId || userId : null } : a;
    });
    const status = input.status || row.status;
    if (status === "READY" && input.status) {
      const open = attestations.filter((a) => !a.doneAt).map((a) => a.authority);
      if (open.length) refuseWith({ status: 409, code: "ATTESTATION_MISSING", message: `لا يكون المستند جاهزًا قبل توثيقه من: ${open.join("، ")}.` });
      if (row.originalRequired && documentState(row) !== "ORIGINAL_RECEIVED" && documentState(row) !== "ATTESTATION_REQUIRED" && documentState(row) !== "READY") refuseWith({ status: 409, code: "ORIGINAL_MISSING", message: "سجّل استلام الأصل أولًا." });
    }
    // An exception to the rule is a person's decision, with its reason.
    if (input.waive && String(input.note || "").trim().length < 5) refuseWith({ status: 400, code: "NOTE_REQUIRED", message: "اكتب سبب الاستثناء (5 أحرف على الأقل)." });
    const updated = await tx.supportingDocument.update({ where: { id: rowId }, data: { status, attestations, ...(input.note !== undefined ? { note: input.note || null } : {}), ...(input.waive !== undefined ? { waivedAt: input.waive ? now : null } : {}), updatedByUserId: userId } });
    await auditInTransaction(tx, { userId, action: "SUPPORTING_DOCUMENT_UPDATED", entityId: requestId, organizationId, oldValue: { id: rowId, status: documentState(row), waived: Boolean(row.waivedAt) }, newValue: { id: rowId, key: row.key, status: documentState(updated), waived: Boolean(updated.waivedAt), note: input.note } });
    return { row: updated, request, changed: documentState(updated) !== documentState(row) };
  });
  if (result.changed && ["ORIGINAL_REQUIRED", "ATTESTATION_REQUIRED", "READY"].includes(result.row.status)) {
    const message = `${result.row.label}: ${DOCUMENT_STATES[result.row.status]}${result.row.note && result.row.status !== "READY" ? ` — ${result.row.note}` : ""}.`;
    await notifyRequestCustomer(result.request, { title: "تحديث على مستنداتك", message, type: "SUPPORTING_DOCUMENT" });
    await queueRequestWhatsApp(requestId, "SUPPORTING_DOCUMENT", message, { ref: `${rowId}:${result.row.status}` });
  }
  return result;
}

/** Add a document the rules did not ask for (an uncertain case, by a person). */
export async function addSupportingDocument(requestId, organizationId, { key, travelerId = null, reason }, { userId }) {
  const rules = await familyVisitSetting.read(organizationId);
  const evidence = rules.evidence[key];
  if (!evidence) return { refusal: { status: 400, code: "EVIDENCE_UNKNOWN", message: "المستند غير معرّف في القواعد." } };
  const result = await withLockedRequest(requestId, { organizationId }, async (tx, request) => {
    const refusal = checkAction(ACTIONS.UPLOAD_DOCUMENT, request);
    if (refusal) refuseWith(refusal);
    if (travelerId && !request.travelers.some((t) => t.id === travelerId)) refuseWith({ status: 400, code: "TRAVELER_NOT_FOUND", message: "المسافر لا يتبع هذا الطلب." });
    if (request.supportingDocuments.some((d) => d.key === key && (d.travelerId || null) === travelerId)) refuseWith({ status: 409, code: "ALREADY_REQUESTED", message: "هذا المستند مطلوب بالفعل." });
    const row = await tx.supportingDocument.create({ data: { contactRequestId: requestId, travelerId, key, label: evidence.label, reason, originalRequired: evidence.originalRequired, attestations: evidence.attestations.map((authority) => ({ authority, doneAt: null })), updatedByUserId: userId } });
    await auditInTransaction(tx, { userId, action: "SUPPORTING_DOCUMENT_REQUESTED", entityId: requestId, organizationId, newValue: { id: row.id, key, travelerId, reason } });
    return { row, request };
  });
  if (result.row) await notifyRequestCustomer(result.request, { title: "مستند إضافي مطلوب", message: `${result.row.label}: ${reason}`, type: "SUPPORTING_DOCUMENT" });
  return result;
}

export async function assistanceOffer(organizationId, key, type, db = prisma) {
  const price = await priceFor(organizationId, ASSISTANCE_PRICE, { db, variant: assistanceVariant(key, type) });
  return price ? { amount: String(price.amount), currency: price.currency } : null;
}

/** The customer asks the agency for help, at the price shown or for a quote. */
export async function requestAssistance(requestId, scope, rowId, { type, acceptedTotal = null, acceptedCurrency = null }) {
  const result = await withLockedRequest(requestId, scope, async (tx, request) => {
    const row = request.supportingDocuments.find((d) => d.id === rowId);
    if (!row) refuseWith(NOT_FOUND);
    if (request.status === "CLOSED") refuseWith({ status: 409, code: "REQUEST_CLOSED", message: "الطلب مغلق." });
    const rules = await familyVisitSetting.read(request.organizationId, tx);
    if (!rules.evidence[row.key]?.assistance.includes(type)) refuseWith({ status: 409, code: "ASSISTANCE_NOT_OFFERED", message: "الوكالة لا تقدّم هذه المساعدة لهذا المستند." });
    const price = await assistanceOffer(request.organizationId, row.key, type, tx);
    if (price && (acceptedTotal === null || !acceptedCurrency)) refuseWith({ status: 409, code: "PRICE_CONFIRMATION_REQUIRED", message: "وافق على الرسوم الظاهرة قبل المتابعة.", details: { total: price.amount, currency: price.currency } });
    const label = `${type === "OBTAIN" ? "استخراج" : "توثيق"} ${row.label}`;
    const opened = await openAddon(tx, request, {
      kind: ASSISTANCE_ADDON, ref: `${row.id}-${type}`, label, details: { supportingDocumentId: row.id, type },
      ...(price ? { currency: price.currency, lines: [{ key: ASSISTANCE_PRICE, label, quantity: 1, unitPrice: price.amount }], accepted: { total: acceptedTotal, currency: acceptedCurrency } } : {}),
    });
    if (opened.refusal) refuseWith(opened.refusal);
    return { request, label, addonId: opened.addon.id, created: opened.created };
  });
  if (result.created) await notifyAdmins({ organizationId: result.request.organizationId, contactRequestId: result.addonId, alsoRoles: ["EMPLOYEE"], type: "DOCUMENT_ASSISTANCE", title: "طلب مساعدة في مستند", message: `${result.request.name}: ${result.label}.` });
  return result;
}
