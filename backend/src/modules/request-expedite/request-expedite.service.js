// «تسريع الطلب» (owner brief 2026-12-22, section 19): the customer asks, free
// of charge, for attention to a request that waits on the agency. It raises the internal
// priority, tells the responsible employee and shows an indicator; one per
// stage of the request, so it cannot be repeated until the request moves on.
// It never promises a time, and it is not the paid Egypt emergency
// (egypt-emergency.js) nor the paid Uganda express (country-visas).
import { z } from "zod";
import prisma from "../../config/database.js";
import { createNotification } from "../../utils/notifications.js";
import { defineJsonSetting } from "../../utils/json-setting.js";
import { deriveRequestProgress } from "../contact-request-progress/request-progress.js";
import { WORKFLOW_INCLUDE, auditInTransaction, refuseWith, withLockedRequest } from "../contact-request-workflow/workflow-lock.js";
import { notifyAdmins } from "../contact-requests/contact-requests.service.js";

export const expediteSetting = defineJsonSetting({
  name: "request.expedite",
  auditAction: "EXPEDITE_SETTINGS_UPDATED",
  // Free by the owner's decision: there is no price to set here.
  defaults: { enabled: true },
  schema: z.object({ enabled: z.boolean() }).strict(),
});

// Stages where the next step is the agency's. Elsewhere the request waits on
// the customer (a price to accept, a transfer to send) or is finished.
export const EXPEDITE_STAGES = Object.freeze({
  REVIEW: "مراجعة الطلب",
  QUOTE_REJECTED: "إعداد عرض جديد",
  AWAITING_DOCUMENT_REVIEW: "مراجعة المستندات",
  AWAITING_RESERVATION: "تأكيد الحجز المبدئي",
  PAYMENT_REVIEW: "مراجعة الدفع",
  PAYMENT_ACCEPTED: "بدء التنفيذ",
  IN_EXECUTION: "التنفيذ والإصدار",
});
export const EXPEDITE_NOTE = "نرفع أولوية متابعة طلبك مجانًا. لا يعني ذلك صدوره في وقت محدد؛ الوقت النهائي لدى الجهة المختصة.";

const rejectedDocument = (request) => (request.documents || []).some((d) => d.status === "REJECTED" && !d.supersededAt);

/** What the customer's screen shows. `request.expedites` and `expediteEnabled` come from withExpedite. */
export function expediteView(request, progress = deriveRequestProgress(request)) {
  const current = (request.expedites || []).find((e) => e.stage === progress.stage) || null;
  const available = Boolean(request.expediteEnabled) && request.status !== "CLOSED" && Boolean(EXPEDITE_STAGES[progress.stage]) && !current && !rejectedDocument(request);
  return {
    available,
    requestedAt: current?.requestedAt || null,
    handledAt: current?.handledAt || null,
    text: current ? (current.handledAt ? "تابع الفريق طلب التسريع لهذه المرحلة." : "وصل طلب التسريع إلى الموظف المسؤول.") : null,
    note: EXPEDITE_NOTE,
  };
}

export async function withExpedite(requests) {
  if (!requests.length) return requests;
  const [settings, rows] = await Promise.all([
    expediteSetting.read(requests[0].organizationId),
    prisma.requestExpedite.findMany({ where: { contactRequestId: { in: requests.map((r) => r.id) } } }),
  ]);
  return requests.map((request) => ({ ...request, expediteEnabled: settings.enabled, expedites: rows.filter((e) => e.contactRequestId === request.id) }));
}

export async function requestExpedite(requestId, scope, { note = null } = {}, { now = new Date() } = {}) {
  const result = await withLockedRequest(requestId, scope, async (tx, request) => {
    if (!(await expediteSetting.read(request.organizationId, tx)).enabled) refuseWith({ status: 409, code: "EXPEDITE_DISABLED", message: "خدمة تسريع الطلب متوقفة حاليًا." });
    const { stage, label } = deriveRequestProgress(request);
    const previous = await tx.requestExpedite.findUnique({ where: { contactRequestId_stage: { contactRequestId: requestId, stage } } });
    if (previous) refuseWith({ status: 409, code: "EXPEDITE_ALREADY_REQUESTED", message: "سجّلنا طلب التسريع لهذه المرحلة. يمكنك طلبه مجددًا إذا انتقل الطلب إلى مرحلة أخرى." });
    if (request.status === "CLOSED") refuseWith({ status: 409, code: "REQUEST_CLOSED", message: "الطلب مغلق." });
    if (!EXPEDITE_STAGES[stage] || rejectedDocument(request)) refuseWith({ status: 409, code: "EXPEDITE_WAITING_CUSTOMER", message: rejectedDocument(request) ? "أعد رفع المستند المطلوب أولًا؛ هذه الخطوة بانتظارك." : `الطلب بانتظار خطوة منك: ${label}.` });
    const expedite = await tx.requestExpedite.create({ data: { contactRequestId: requestId, organizationId: request.organizationId, stage, note, previousPriority: request.priority, requestedAt: now } });
    const priority = ["HIGH", "URGENT"].includes(request.priority) ? request.priority : "HIGH";
    if (priority !== request.priority) await tx.contactRequest.update({ where: { id: requestId }, data: { priority } });
    await auditInTransaction(tx, { action: "REQUEST_EXPEDITE_REQUESTED", entityId: requestId, organizationId: request.organizationId, oldValue: { priority: request.priority }, newValue: { stage, priority } });
    return { expedite, request };
  });
  if (result.expedite) {
    const { request } = result;
    const message = { title: "طلب تسريع من العميل", message: `${request.name}: يطلب تسريع مرحلة «${EXPEDITE_STAGES[result.expedite.stage]}».`, type: "REQUEST_EXPEDITE", contactRequestId: request.id };
    if (request.assignedUserId) await createNotification({ ...message, userId: request.assignedUserId });
    else await notifyAdmins({ ...message, organizationId: request.organizationId });
  }
  return result;
}

// The priority goes back to what it was, unless staff changed it meanwhile.
const restoredPriority = (expedite, priority) => (priority === "HIGH" && !["HIGH", "URGENT"].includes(expedite.previousPriority) ? { priority: expedite.previousPriority } : {});

/** Staff: what was done about it. */
export async function handleExpedite(requestId, expediteId, scope, { note }, { userId, now = new Date() }) {
  return withLockedRequest(requestId, scope, async (tx, request) => {
    const expedite = await tx.requestExpedite.findFirst({ where: { id: expediteId, contactRequestId: requestId } });
    if (!expedite) return { error: "NOT_FOUND" };
    if (expedite.status !== "OPEN") refuseWith({ status: 409, code: "EXPEDITE_CLOSED", message: "أُغلق طلب التسريع من قبل؛ حدّث الصفحة." });
    const updated = await tx.requestExpedite.update({ where: { id: expediteId }, data: { status: "HANDLED", handledAt: now, handledByUserId: userId, handledNote: note } });
    await tx.contactRequest.update({ where: { id: requestId }, data: restoredPriority(expedite, request.priority) });
    await auditInTransaction(tx, { userId, action: "REQUEST_EXPEDITE_HANDLED", entityId: requestId, organizationId: request.organizationId, newValue: { stage: expedite.stage, note } });
    return { expedite: updated };
  });
}

/** Worker: an expedite ends when its request leaves the stage it was asked at. */
export async function closePassedExpedites({ now = new Date(), limit = 200 } = {}) {
  const open = await prisma.requestExpedite.findMany({ where: { status: "OPEN" }, orderBy: { requestedAt: "asc" }, take: limit, include: { contactRequest: { include: WORKFLOW_INCLUDE } } });
  let closed = 0;
  for (const { contactRequest, ...expedite } of open) {
    if (deriveRequestProgress(contactRequest).stage === expedite.stage) continue;
    const result = await withLockedRequest(contactRequest.id, {}, async (tx, request) => {
      if (deriveRequestProgress(request).stage === expedite.stage) return {};
      const updated = await tx.requestExpedite.updateMany({ where: { id: expedite.id, status: "OPEN" }, data: { status: "PASSED", handledAt: now } });
      if (!updated.count) return {};
      await tx.contactRequest.update({ where: { id: request.id }, data: restoredPriority(expedite, request.priority) });
      await auditInTransaction(tx, { action: "REQUEST_EXPEDITE_STAGE_PASSED", entityId: request.id, organizationId: request.organizationId, newValue: { stage: expedite.stage } });
      return { closed: true };
    });
    if (result.closed) closed += 1;
  }
  return closed;
}
