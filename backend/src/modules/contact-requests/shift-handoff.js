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
  if (accept ? pending.toId !== u.id : pending.fromId !== u.id && !manager(u)) return "غير مصرح بهذا الإجراء";
  if (accept && !await tx.user.findFirst({ where: { ...people(organizationId), id: u.id }, select: { id: true } })) return "الموظف غير متاح";
  await tx.shiftHandoff.update({ where: { id: pending.id }, data: {
    outcome: accept ? "ACCEPTED" : "CANCELLED", resolvedAt: new Date(), resolvedBy: u.id,
  } });
  if (!accept) return;
  if (!await tx.user.findFirst({ where: { AND: [await eligible(tx, organizationId, requestId), { id: u.id }] }, select: { id: true } })) return "الموظف غير متاح لهذا القسم";
  await tx.contactRequest.update({ where: { id: requestId }, data: { assignedUserId: u.id, assignmentQueuedAt: null } });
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
