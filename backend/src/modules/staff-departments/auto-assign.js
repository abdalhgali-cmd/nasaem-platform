// Auto-assignment of a new request (owner brief 2026-12-13, phase 9).
//
// The request's service kind (deriveServiceKind) picks the organization's
// department. When that department is active and has autoAssign on, the
// request goes to one of its members who is available, ACTIVE and an
// EMPLOYEE — the one with the fewest open (not closed) assigned requests;
// a tie goes to whoever was auto-assigned longest ago (never first), then
// by id, so the choice is deterministic.
//
// Concurrency: the department row is locked (FOR UPDATE) for the whole
// choice, so simultaneous submissions are assigned one after the other and
// each sees the previous one's count. The assignment itself is a conditional
// update (assignedUserId still null): a claim or a manager's assignment that
// landed first is never overridden.
//
// Best-effort: called after the request exists; a failure is logged and the
// request simply stays unassigned (a manager or a claim takes it).

import prisma from "../../config/database.js";
import { deriveServiceKind } from "../contact-request-progress/request-progress.js";
import { createNotification } from "../../utils/notifications.js";

const KIND_INCLUDE = {
  visaType: { select: { code: true, category: true } },
  serviceRef: { select: { category: true } },
};

/** Pure choice among candidates: [{ userId, open, lastAssignedAt }]. */
export function pickAssignee(candidates) {
  const time = (d) => (d ? new Date(d).getTime() : -Infinity);
  return [...candidates].sort((a, b) => a.open - b.open || time(a.lastAssignedAt) - time(b.lastAssignedAt) || (a.userId < b.userId ? -1 : a.userId > b.userId ? 1 : 0))[0] || null;
}

export async function autoAssignRequest(contactRequestId) {
  const request = await prisma.contactRequest.findUnique({
    where: { id: contactRequestId },
    select: { id: true, organizationId: true, assignedUserId: true, name: true, ...KIND_INCLUDE },
  });
  if (!request || request.assignedUserId) return { assigned: false, reason: "NOT_APPLICABLE" };
  const kind = deriveServiceKind(request);
  const department = await prisma.staffDepartment.findUnique({
    where: { organizationId_key: { organizationId: request.organizationId, key: kind } },
    select: { id: true, autoAssign: true, active: true },
  });
  if (!department?.active || !department.autoAssign) return { assigned: false, reason: "AUTO_ASSIGN_OFF" };

  const outcome = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "StaffDepartment" WHERE id = ${department.id} FOR UPDATE`;
    const members = await tx.staffDepartmentMember.findMany({
      where: { departmentId: department.id, available: true, user: { status: "ACTIVE", role: "EMPLOYEE", organizationId: request.organizationId } },
      select: { id: true, userId: true, lastAssignedAt: true },
    });
    if (!members.length) return { assigned: false, reason: "NO_CANDIDATE" };
    const counts = await tx.contactRequest.groupBy({
      by: ["assignedUserId"],
      where: { organizationId: request.organizationId, assignedUserId: { in: members.map((m) => m.userId) }, status: { not: "CLOSED" } },
      _count: { _all: true },
    });
    const open = new Map(counts.map((row) => [row.assignedUserId, row._count._all]));
    const candidates = members.map((m) => ({ ...m, open: open.get(m.userId) || 0 }));
    const chosen = pickAssignee(candidates);
    const taken = await tx.contactRequest.updateMany({ where: { id: request.id, assignedUserId: null }, data: { assignedUserId: chosen.userId } });
    if (taken.count !== 1) return { assigned: false, reason: "ALREADY_ASSIGNED" };
    await tx.staffDepartmentMember.update({ where: { id: chosen.id }, data: { lastAssignedAt: new Date() } });
    await tx.activityLog.create({
      data: {
        action: "CONTACT_REQUEST_AUTO_ASSIGNED", entity: "ContactRequest", entityId: request.id, organizationId: request.organizationId,
        newValue: { assignedUserId: chosen.userId, department: kind, openCases: chosen.open, candidates: candidates.length },
      },
    });
    return { assigned: true, userId: chosen.userId };
  });

  if (outcome.assigned) {
    await createNotification({
      title: "تم إسناد طلب لك",
      message: `أُسند إليك تلقائيًا طلب جديد (${request.name}).`,
      type: "CASE_ASSIGNED",
      userId: outcome.userId,
      contactRequestId: request.id,
    }).catch(() => {});
  } else if (outcome.reason === "NO_CANDIDATE") {
    await prisma.activityLog.create({
      data: { action: "AUTO_ASSIGN_NO_CANDIDATE", entity: "ContactRequest", entityId: request.id, organizationId: request.organizationId, newValue: { department: kind } },
    }).catch(() => {});
  }
  return outcome;
}
