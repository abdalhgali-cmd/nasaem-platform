// Change requests on a request already in progress: move a date, reissue a
// circular, change a ferry or flight … One record and one set of states for
// every service; each service registers what it accepts (registerChangeKind).
//
//   CHANGE_REQUESTED → UNDER_REVIEW → AGENCY_APPROVED → RESUBMITTED → REISSUED
//                    ↘ NEEDS_MANUAL_REVIEW ↗          ↘ REJECTED / CANCELLED
//
// The customer only asks. Nothing on the request moves until staff approve
// (the kind's onApprove writes the new value in the same transaction), the
// old and new values stay on the record, and only one change of a kind is
// open on a request at a time (database index).
import prisma from "../../config/database.js";
import { notifyRequestCustomer } from "../../utils/notifications.js";
import { auditInTransaction, refuseWith, withLockedRequest } from "../contact-request-workflow/workflow-lock.js";
import { notifyAdmins } from "../contact-requests/contact-requests.service.js";
import { isClosed } from "../contact-request-workflow/workflow-policy.js";
import { queueRequestWhatsApp } from "../customer-messages/request-events.js";

export const CHANGE_STATUS = Object.freeze({
  CHANGE_REQUESTED: "بانتظار مراجعة الوكالة",
  UNDER_REVIEW: "قيد المراجعة",
  NEEDS_MANUAL_REVIEW: "يحتاج مراجعة خاصة من الوكالة",
  AGENCY_APPROVED: "وافقت الوكالة على التغيير",
  RESUBMITTED: "أُعيد التقديم للجهة المختصة",
  REISSUED: "اكتمل التغيير",
  REJECTED: "لم تتم الموافقة على التغيير",
  CANCELLED: "أُلغي طلب التغيير",
});
export const OPEN_CHANGE_STATUSES = Object.freeze(["CHANGE_REQUESTED", "UNDER_REVIEW", "NEEDS_MANUAL_REVIEW", "AGENCY_APPROVED", "RESUBMITTED"]);
const WAITING = ["CHANGE_REQUESTED", "UNDER_REVIEW", "NEEDS_MANUAL_REVIEW"];

// Staff decision → { from, to }.
export const CHANGE_DECISIONS = Object.freeze({
  REVIEW: { from: ["CHANGE_REQUESTED", "NEEDS_MANUAL_REVIEW"], to: "UNDER_REVIEW" },
  MANUAL: { from: ["CHANGE_REQUESTED", "UNDER_REVIEW"], to: "NEEDS_MANUAL_REVIEW" },
  APPROVE: { from: WAITING, to: "AGENCY_APPROVED" },
  RESUBMIT: { from: ["AGENCY_APPROVED"], to: "RESUBMITTED" },
  COMPLETE: { from: ["AGENCY_APPROVED", "RESUBMITTED"], to: "REISSUED" },
  REJECT: { from: WAITING, to: "REJECTED", noteRequired: true },
});

const kinds = new Map();

/**
 * definition: {
 *   label (text or function), applies(request), schema (zod, the customer's input),
 *   prepare({ request, input, tx, now }) → { requested, original, travelerIds?, manualReview?, feeAmount?, feeCurrency? } or { refusal },
 *   statusText?(change) → Arabic text shown instead of the generic one,
 *   onApprove?({ tx, request, change, userId, input }), onComplete?(…): the writes of that step (refuseWith to stop it),
 *   customer: may the customer ask for it (default true),
 * }
 */
export function registerChangeKind(kind, definition) {
  kinds.set(kind, Object.freeze({ customer: true, ...definition }));
}
export const changeKind = (kind) => kinds.get(kind) || null;
// `label` is a text, or a function of the request (before) or the change (after).
const labelOf = (kind, subject) => { const label = changeKind(kind)?.label; return (typeof label === "function" ? label(subject) : label) || "طلب تغيير"; };

export function changeStatusText(change) {
  return changeKind(change.kind)?.statusText?.(change) || CHANGE_STATUS[change.status] || change.status;
}

export function changeView(change, { staff = false } = {}) {
  return {
    id: change.id, kind: change.kind, label: labelOf(change.kind, change),
    status: change.status, statusText: changeStatusText(change), open: OPEN_CHANGE_STATUSES.includes(change.status),
    requested: change.requested, original: change.original, travelerIds: change.travelerIds, reason: change.reason,
    feeAmount: change.feeAmount === null ? null : Number(change.feeAmount), feeCurrency: change.feeCurrency,
    // The reason of a refusal is for the customer; other notes are internal.
    ...(staff || change.status === "REJECTED" ? { reviewNote: change.reviewNote } : {}),
    ...(staff ? { source: change.source, contactRequestId: change.contactRequestId, reviewedByUserId: change.reviewedByUserId, decisions: Object.keys(CHANGE_DECISIONS).filter((d) => CHANGE_DECISIONS[d].from.includes(change.status)) } : {}),
    canCancel: change.status === "CHANGE_REQUESTED",
    createdAt: change.createdAt, reviewedAt: change.reviewedAt, completedAt: change.completedAt,
  };
}

const refusal = (status, code, message, details) => ({ status, code, message, ...(details ? { details } : {}) });

/** Kinds this request can ask for now (for the screens). */
export function availableChangeKinds(request, { customer = false } = {}) {
  if (isClosed(request)) return [];
  return [...kinds.entries()].filter(([, d]) => (!customer || d.customer) && d.applies(request)).map(([kind]) => ({ kind, label: labelOf(kind, request) }));
}

export async function submitChange(requestId, scope, { kind, data, reason = null, idempotencyKey = null }, { userId = null, source = "CUSTOMER", now = new Date() } = {}) {
  const definition = changeKind(kind);
  if (!definition || (source === "CUSTOMER" && !definition.customer)) return { refusal: refusal(400, "CHANGE_KIND_UNKNOWN", "نوع التغيير غير معروف.") };
  const parsed = definition.schema.safeParse(data || {});
  if (!parsed.success) return { refusal: refusal(400, "VALIDATION_ERROR", "راجع بيانات التغيير المطلوب.", { fields: parsed.error.issues.map((i) => i.path.join(".")) }) };
  const result = await withLockedRequest(requestId, scope, async (tx, request) => {
    if (idempotencyKey) {
      const previous = await tx.serviceChangeRequest.findUnique({ where: { idempotencyKey } });
      if (previous) {
        if (previous.contactRequestId !== requestId || previous.kind !== kind) refuseWith(refusal(409, "IDEMPOTENCY_KEY_REUSED", "مفتاح الإرسال مستخدم لطلب آخر؛ حدّث الصفحة."));
        return { change: previous, request, replayed: true };
      }
    }
    if (isClosed(request)) refuseWith(refusal(409, "REQUEST_CLOSED", "الطلب مغلق ولا يقبل تغييرات."));
    if (!definition.applies(request)) refuseWith(refusal(409, "CHANGE_NOT_APPLICABLE", "هذا التغيير غير متاح لهذا الطلب الآن."));
    if (await tx.serviceChangeRequest.findFirst({ where: { contactRequestId: requestId, kind, status: { in: [...OPEN_CHANGE_STATUSES] } } })) {
      refuseWith(refusal(409, "CHANGE_ALREADY_OPEN", "لديك طلب تغيير مفتوح من هذا النوع. انتظر قرار الوكالة أو ألغه أولًا."));
    }
    const prepared = await definition.prepare({ request, input: parsed.data, tx, now });
    if (prepared.refusal) refuseWith(prepared.refusal);
    const change = await tx.serviceChangeRequest.create({ data: {
      organizationId: request.organizationId, contactRequestId: requestId, kind, source,
      status: prepared.manualReview ? "NEEDS_MANUAL_REVIEW" : "CHANGE_REQUESTED",
      requested: prepared.requested, original: prepared.original ?? {}, travelerIds: prepared.travelerIds || [], reason: reason || null,
      feeAmount: prepared.feeAmount ?? null, feeCurrency: prepared.feeCurrency ?? null,
      requestedByUserId: userId, idempotencyKey,
    } });
    await auditInTransaction(tx, { userId, action: "SERVICE_CHANGE_REQUESTED", entityId: requestId, organizationId: request.organizationId, oldValue: change.original, newValue: { changeId: change.id, kind, status: change.status, requested: change.requested } });
    return { change, request };
  });
  if (result.change && !result.replayed) await tell(result.request, result.change);
  return result;
}

export async function decideChange(requestId, changeId, scope, { decision, note = null, data = {} }, { userId, now = new Date() }) {
  const step = CHANGE_DECISIONS[decision];
  if (!step) return { refusal: refusal(400, "DECISION_UNKNOWN", "إجراء غير معروف.") };
  if (step.noteRequired && String(note || "").trim().length < 5) return { refusal: refusal(400, "NOTE_REQUIRED", "اكتب سبب الرفض (5 أحرف على الأقل)؛ يظهر للعميل.") };
  const result = await withLockedRequest(requestId, scope, async (tx, request) => {
    const change = await tx.serviceChangeRequest.findFirst({ where: { id: changeId, contactRequestId: requestId } });
    if (!change) return { error: "NOT_FOUND" };
    if (isClosed(request) && decision !== "REJECT") refuseWith(refusal(409, "REQUEST_CLOSED", "الطلب مغلق ولا يقبل تغييرات."));
    if (!step.from.includes(change.status)) refuseWith(refusal(409, "CHANGE_STATE_CONFLICT", `حالة طلب التغيير الآن «${CHANGE_STATUS[change.status]}»؛ حدّث الصفحة.`));
    const definition = changeKind(change.kind);
    const context = { tx, request, change, userId, input: data, now };
    if (decision === "APPROVE") await definition?.onApprove?.(context);
    if (decision === "COMPLETE") await definition?.onComplete?.(context);
    const updated = await tx.serviceChangeRequest.update({ where: { id: changeId }, data: {
      status: step.to, reviewedByUserId: userId, reviewedAt: now, ...(note ? { reviewNote: note } : {}),
      ...(["REISSUED", "REJECTED"].includes(step.to) ? { completedAt: now } : {}),
    } });
    await auditInTransaction(tx, { userId, action: `SERVICE_CHANGE_${step.to}`, entityId: requestId, organizationId: request.organizationId, oldValue: { changeId, status: change.status }, newValue: { changeId, kind: change.kind, status: step.to, ...(note ? { note } : {}) } });
    return { change: updated, request };
  });
  if (result.change) await tell(result.request, result.change);
  return result;
}

export async function cancelChange(requestId, changeId, scope, { now = new Date() } = {}) {
  return withLockedRequest(requestId, scope, async (tx, request) => {
    const change = await tx.serviceChangeRequest.findFirst({ where: { id: changeId, contactRequestId: requestId } });
    if (!change) return { error: "NOT_FOUND" };
    if (change.status === "CANCELLED") return { change, request };
    if (change.status !== "CHANGE_REQUESTED") refuseWith(refusal(409, "CHANGE_STATE_CONFLICT", "بدأت الوكالة مراجعة طلب التغيير؛ تواصل معها لإلغائه."));
    const updated = await tx.serviceChangeRequest.update({ where: { id: changeId }, data: { status: "CANCELLED", completedAt: now } });
    await auditInTransaction(tx, { action: "SERVICE_CHANGE_CANCELLED", entityId: requestId, organizationId: request.organizationId, newValue: { changeId, kind: change.kind } });
    return { change: updated, request };
  });
}

export async function listChanges(requestId, scope) {
  const request = await prisma.contactRequest.findFirst({ where: { id: requestId, ...scope }, select: { id: true } });
  if (!request) return { error: "NOT_FOUND" };
  return { changes: await prisma.serviceChangeRequest.findMany({ where: { contactRequestId: requestId }, orderBy: { createdAt: "desc" } }) };
}

/** Staff queue of open changes, oldest first. */
export async function openChanges({ organizationId, kind, limit = 100 }) {
  return prisma.serviceChangeRequest.findMany({
    where: { organizationId, status: { in: [...OPEN_CHANGE_STATUSES] }, ...(kind ? { kind } : {}) },
    orderBy: { createdAt: "asc" }, take: limit,
    include: { contactRequest: { select: { id: true, name: true, service: true, assignedUserId: true } } },
  });
}

// After commit: the account's inbox and the recorded WhatsApp message.
async function tell(request, change) {
  if (change.status === "CHANGE_REQUESTED" || change.status === "NEEDS_MANUAL_REVIEW") {
    await notifyAdmins({ organizationId: request.organizationId, contactRequestId: request.id, alsoRoles: ["EMPLOYEE"], type: "SERVICE_CHANGE", title: labelOf(change.kind, change), message: `${request.name}: ${labelOf(change.kind, change)}${change.status === "NEEDS_MANUAL_REVIEW" ? " — الوقت قصير ويحتاج مراجعة" : ""}.` });
  }
  const label = labelOf(change.kind, change);
  const text = `${label}: ${changeStatusText(change)}${change.status === "REJECTED" && change.reviewNote ? ` — ${change.reviewNote}` : ""}.`;
  await notifyRequestCustomer(request, { title: label, message: text, type: "SERVICE_CHANGE" }).catch(() => {});
  await queueRequestWhatsApp(request.id, "SERVICE_CHANGE", text, { ref: `${change.id}:${change.status}` });
}
