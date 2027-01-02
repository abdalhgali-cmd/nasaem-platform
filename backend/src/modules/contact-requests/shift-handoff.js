import { z } from "zod";
import prisma from "../../config/database.js";
import { createNotification } from "../../utils/notifications.js";
import { deriveServiceKind } from "../contact-request-progress/request-progress.js";

const roles = ["ADMIN", "SUPER_ADMIN", "EMPLOYEE"];
const manager = u => ["ADMIN", "SUPER_ADMIN"].includes(u.role);
const input = z.discriminatedUnion("action", [
  z.object({ action: z.literal("offer"), toId: z.string().min(1), lastAction: z.string().trim().min(3).max(500),
    nextAction: z.string().trim().min(3).max(500), dueAt: z.string().datetime() }).strict(),
  ...["accept", "cancel"].map(action => z.object({ action: z.literal(action), id: z.string().min(1) }).strict()),
  z.object({ action: z.literal("reject"), id: z.string().min(1), reason: z.string().trim().min(3).max(500) }).strict(),
]);
const visible = u => manager(u) ? {} : { OR: [{ fromId: u.id }, { toId: u.id }] };
const people = organizationId => ({ organizationId, status: "ACTIVE", role: { in: roles } });
// Who may take the request over: active staff, minus employees outside a
// department that its managers closed to members (the same rule that guards
// changes to its requests). Managers keep their authority.
async function eligible(db, organizationId, requestId) {
  const request = await db.contactRequest.findFirst({ where: { id: requestId, organizationId },
    select: { visaType: { select: { code: true, category: true } }, serviceRef: { select: { category: true } } } });
  const key = request && deriveServiceKind(request);
  const closed = key && await db.staffDepartment.findFirst({ where: { organizationId, key, active: true, restrictToMembers: true },
    select: { members: { select: { userId: true } } } });
  if (!closed) return people(organizationId);
  return { ...people(organizationId), OR: [{ role: { in: ["ADMIN", "SUPER_ADMIN"] } }, { id: { in: closed.members.map(m => m.userId) } }] };
}

export async function listHandoffs(req, res, next) {
  try {
    const u = req.user, requestId = req.params.id;
    const organizationId = u.organizationId;
    const request = requestId && await prisma.contactRequest.findFirst({
      where: { id: requestId, organizationId }, select: { assignedUserId: true, status: true },
    });
    if (requestId && !request) return res.sendStatus(404);
    const rows = await prisma.shiftHandoff.findMany({
      where: { organizationId, ...visible(u), ...(requestId ? { requestId } : { outcome: "PENDING", request: { organizationId, status: { not: "CLOSED" } } }) },
      orderBy: requestId ? { createdAt: "desc" } : { dueAt: "asc" },
      ...(requestId ? { take: 20 } : {}),
    });
    const staff = request && request.status !== "CLOSED" && request.assignedUserId === u.id && !rows.some(r => r.outcome === "PENDING")
      ? await prisma.user.findMany({ where: { AND: [await eligible(prisma, organizationId, requestId), { id: { not: u.id } }] },
        select: { id: true, fullName: true }, orderBy: { fullName: "asc" } }) : [];
    res.set("Cache-Control", "no-store").json({ success: true, data: { staff, rows: rows.map(r => ({
      ...r, canAccept: r.outcome === "PENDING" && r.toId === u.id,
      canCancel: r.outcome === "PENDING" && (manager(u) || r.fromId === u.id),
      canReject: r.outcome === "PENDING" && r.toId === u.id,
      late: r.outcome === "PENDING" && r.dueAt <= new Date(),
    })) } });
  } catch (e) { next(e); }
}

export async function changeShift(tx, u, requestId, data) {
  const organizationId = u.organizationId;
  await tx.$queryRaw`SELECT id FROM "ContactRequest" WHERE id = ${requestId} AND "organizationId" = ${organizationId} FOR UPDATE`;
  const row = await tx.contactRequest.findFirst({ where: { id: requestId, organizationId },
    select: { assignedUserId: true, status: true, assignedUser: { select: { fullName: true } } } });
  if (!row || row.status === "CLOSED") return "الطلب مغلق أو غير متاح";
  const pending = await tx.shiftHandoff.findFirst({ where: { organizationId, requestId, outcome: "PENDING" } });
  if (data.action === "offer") {
    if (pending || row.assignedUserId !== u.id || data.toId === u.id) return "راجع المسؤول الحالي والتسليم المعلّق";
    const dueAt = new Date(data.dueAt);
    if (!(dueAt > new Date())) return "اختر موعداً قادماً";
    const target = await tx.user.findFirst({ where: { AND: [await eligible(tx, organizationId, requestId), { id: data.toId }] }, select: { fullName: true } });
    if (!target) return "الموظف غير متاح";
    await tx.shiftHandoff.create({ data: { organizationId, requestId, fromId: u.id, fromName: row.assignedUser.fullName,
      toId: data.toId, toName: target.fullName, lastAction: data.lastAction, nextAction: data.nextAction, dueAt } });
    return { notify: { userId: data.toId, type: "SHIFT_HANDOFF_OFFERED", title: "طلب بانتظار تأكيد استلامك",
      message: `سلّمك ${row.assignedUser.fullName} طلباً. الإجراء القادم: ${data.nextAction}` } };
  }
  if (!pending || pending.id !== data.id || pending.fromId !== row.assignedUserId) return "تغيّر التسليم، حدّث الصفحة";
  const accept = data.action === "accept";
  if (data.action === "reject") {
    if (pending.toId !== u.id) return "غير مصرح بهذا الإجراء";
    await tx.shiftHandoff.update({ where: { id: pending.id }, data: { outcome: "REJECTED", resolvedAt: new Date(), resolvedBy: u.id, note: data.reason } });
    await tx.activityLog.create({ data: { organizationId, userId: u.id, entity: "ContactRequest", entityId: requestId,
      action: "SHIFT_HANDOFF_REJECTED", newValue: { handoffId: pending.id, reason: data.reason } } });
    return { notify: { userId: pending.fromId, type: "SHIFT_HANDOFF_REJECTED", title: "اعتذر الزميل عن استلام الطلب",
      message: `${pending.toName}: ${data.reason}. الطلب ما زال في مسؤوليتك.` } };
  }
  if (accept ? pending.toId !== u.id : pending.fromId !== u.id && !manager(u)) return "غير مصرح بهذا الإجراء";
  if (accept && !await tx.user.findFirst({ where: { ...people(organizationId), id: u.id }, select: { id: true } })) return "الموظف غير متاح";
  await tx.shiftHandoff.update({ where: { id: pending.id }, data: {
    outcome: accept ? "ACCEPTED" : "CANCELLED", resolvedAt: new Date(), resolvedBy: u.id,
  } });
  if (!accept) {
    await tx.activityLog.create({ data: { organizationId, userId: u.id, entity: "ContactRequest", entityId: requestId,
      action: "SHIFT_HANDOFF_CANCELLED", newValue: { handoffId: pending.id } } });
    return { notify: { userId: pending.toId, type: "SHIFT_HANDOFF_CANCELLED", title: "أُلغي تسليم طلب لك",
      message: `ألغى ${u.id === pending.fromId ? pending.fromName : "المدير"} طلب الاستلام. لا إجراء مطلوب منك.` } };
  }
  if (!await tx.user.findFirst({ where: { AND: [await eligible(tx, organizationId, requestId), { id: u.id }] }, select: { id: true } })) return "الموظف غير متاح لهذا القسم";
  // The agreed next step keeps its deadline after acceptance: it becomes the
  // request's internal due date (red on the operations board when passed,
  // and escalated by escalateLateHandoffs).
  await tx.contactRequest.update({ where: { id: requestId }, data: { assignedUserId: u.id, assignmentQueuedAt: null, dueAt: pending.dueAt } });
  await tx.activityLog.create({ data: { organizationId, userId: u.id, entity: "ContactRequest", entityId: requestId,
    action: "CONTACT_REQUEST_ASSIGNED", oldValue: { assignedUserId: pending.fromId, assignedTo: pending.fromName },
    newValue: { assignedUserId: u.id, assignedTo: pending.toName, reason: "تأكيد استلام الوردية", handoffId: pending.id } } });
  return { notify: { userId: pending.fromId, type: "SHIFT_HANDOFF_ACCEPTED", title: "تم تأكيد استلام التسليم",
    message: `أكّد ${pending.toName} استلام الطلب.` } };
}

export async function updateHandoff(req, res, next) {
  try {
    const parsed = input.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ success: false, message: "راجع بيانات التسليم" });
    const outcome = await prisma.$transaction(tx => changeShift(tx, req.user, req.params.id, parsed.data));
    if (typeof outcome === "string") return res.status(409).json({ success: false, message: outcome });
    // In-app notice after commit, so a refusal or rollback tells nobody.
    if (outcome?.notify) await createNotification({ ...outcome.notify, contactRequestId: req.params.id });
    res.json({ success: true });
  } catch (e) { next(e); }
}

// Once per handoff whose deadline passed: still pending, or accepted while
// the request is open, with the recipient and that deadline unchanged. The
// recipient and the agency's managers get an in-app notice. The conditional
// update claims the handoff, so two workers never notify twice.
export async function escalateLateHandoffs({ now = new Date(), limit = 50 } = {}) {
  const due = await prisma.shiftHandoff.findMany({
    where: { escalatedAt: null, dueAt: { lte: now }, outcome: { in: ["PENDING", "ACCEPTED"] }, request: { status: { not: "CLOSED" } } },
    include: { request: { select: { assignedUserId: true, dueAt: true } } }, orderBy: { dueAt: "asc" }, take: limit,
  });
  let escalated = 0;
  for (const h of due) {
    const stillOwned = h.outcome === "PENDING" || (h.request.assignedUserId === h.toId && h.request.dueAt?.getTime() === h.dueAt.getTime());
    const claim = await prisma.shiftHandoff.updateMany({ where: { id: h.id, escalatedAt: null }, data: { escalatedAt: now } });
    if (claim.count !== 1 || !stillOwned) continue;
    escalated++;
    const managers = await prisma.user.findMany({ where: { organizationId: h.organizationId, status: "ACTIVE", role: { in: ["ADMIN", "SUPER_ADMIN"] } }, select: { id: true } });
    const pendingText = h.outcome === "PENDING" ? `لم يؤكد ${h.toName} استلام الطلب من ${h.fromName}` : `فات موعد «${h.nextAction.slice(0, 80)}» لدى ${h.toName}`;
    await prisma.activityLog.create({ data: { organizationId: h.organizationId, entity: "ContactRequest", entityId: h.requestId,
      action: "SHIFT_HANDOFF_ESCALATED", newValue: { handoffId: h.id, outcome: h.outcome, dueAt: h.dueAt } } });
    const recipients = new Set([...managers.map(m => m.id), h.outcome === "PENDING" ? h.fromId : h.toId]);
    for (const userId of recipients) {
      await createNotification({ userId, contactRequestId: h.requestId, type: "SHIFT_HANDOFF_OVERDUE", title: "متابعة متأخرة بعد تسليم الوردية", message: pendingText });
    }
  }
  return { checked: due.length, escalated };
}

let timer = null;
export function startHandoffEscalationWorker({ intervalMs = 5 * 60_000 } = {}) {
  if (timer) return;
  let running = false;
  timer = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      const result = await escalateLateHandoffs();
      if (result.escalated) console.log("[shift-handoff] escalated", JSON.stringify(result));
    } catch (error) { console.error("[shift-handoff] escalation failed", error?.message); }
    finally { running = false; }
  }, intervalMs);
  timer.unref?.();
}
