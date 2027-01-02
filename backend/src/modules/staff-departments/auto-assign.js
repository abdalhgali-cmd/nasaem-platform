// Auto-assignment of a new request (owner brief 2026-12-13, phase 9; working
// hours, limits, pressure and the waiting queue: owner brief 2026-12-22).
//
// The request's service kind (deriveServiceKind) picks the organization's
// department. When that department is active and has autoAssign on, the
// request goes to one of its members who may work on it (departments.js), is
// available, is inside their working hours (work-schedule.js) and is under
// their own limit of open requests. Among them the lightest load wins: every
// open request counts one, and one more when it is urgent/high priority and
// one more when it is overdue. A tie goes to whoever was auto-assigned
// longest ago (never first), then by id, so the choice is deterministic.
//
// Nobody available: the request waits in its department (assignmentQueuedAt)
// and the worker offers the waiting requests again every few minutes, the highest
// priority first, then the oldest.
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
import { workingCalendar } from "../working-calendar/working-calendar.settings.js";
import { eligibleUserWhere } from "./departments.js";
import { onDuty } from "./work-schedule.js";

const KIND_INCLUDE = {
  visaType: { select: { code: true, category: true } },
  serviceRef: { select: { category: true } },
};
const PRESSING = ["HIGH", "URGENT"];
export const PRIORITY_RANK = Object.freeze({ URGENT: 0, HIGH: 1, NORMAL: 2, LOW: 3 });

/** Pure choice among candidates: [{ userId, open, load?, lastAssignedAt }]. */
export function pickAssignee(candidates) {
  const time = (d) => (d ? new Date(d).getTime() : -Infinity);
  const load = (c) => c.load ?? c.open;
  return [...candidates].sort((a, b) => load(a) - load(b) || time(a.lastAssignedAt) - time(b.lastAssignedAt) || (a.userId < b.userId ? -1 : a.userId > b.userId ? 1 : 0))[0] || null;
}

/** Members of a department who can take new work now, with their load. Call under the department's lock. */
export async function availableMembers(tx, { department, organizationId, now = new Date() }) {
  const members = await tx.staffDepartmentMember.findMany({
    where: { departmentId: department.id, available: true, user: eligibleUserWhere(department.key, organizationId) },
    select: { id: true, userId: true, lastAssignedAt: true, maxOpenCases: true, user: { select: { workSchedule: true } } },
  });
  const calendar = members.some((m) => m.user.workSchedule) ? await workingCalendar(organizationId, tx) : undefined;
  const working = members.filter((m) => onDuty(m.user.workSchedule, now, calendar));
  if (!working.length) return [];
  const mine = { organizationId, assignedUserId: { in: working.map((m) => m.userId) }, status: { not: "CLOSED" } };
  const count = async (where) => new Map((await tx.contactRequest.groupBy({ by: ["assignedUserId"], where, _count: { _all: true } })).map((row) => [row.assignedUserId, row._count._all]));
  const open = await count(mine);
  const pressing = await count({ ...mine, priority: { in: PRESSING } });
  const overdue = await count({ ...mine, dueAt: { lt: now } });
  return working
    .map((m) => ({ id: m.id, userId: m.userId, lastAssignedAt: m.lastAssignedAt, maxOpenCases: m.maxOpenCases, open: open.get(m.userId) || 0, load: (open.get(m.userId) || 0) + (pressing.get(m.userId) || 0) + (overdue.get(m.userId) || 0) }))
    .filter((m) => m.maxOpenCases === null || m.open < m.maxOpenCases);
}

export async function autoAssignRequest(contactRequestId, { now = new Date() } = {}) {
  const request = await prisma.contactRequest.findUnique({
    where: { id: contactRequestId },
    select: { id: true, organizationId: true, assignedUserId: true, assignmentQueuedAt: true, status: true, name: true, ...KIND_INCLUDE },
  });
  if (!request || request.assignedUserId || request.status === "CLOSED") return { assigned: false, reason: "NOT_APPLICABLE" };
  const kind = deriveServiceKind(request);
  const department = await prisma.staffDepartment.findUnique({
    where: { organizationId_key: { organizationId: request.organizationId, key: kind } },
    select: { id: true, key: true, autoAssign: true, active: true },
  });
  if (!department?.active || !department.autoAssign) return { assigned: false, reason: "AUTO_ASSIGN_OFF" };

  const outcome = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "StaffDepartment" WHERE id = ${department.id} FOR UPDATE`;
    const candidates = await availableMembers(tx, { department, organizationId: request.organizationId, now });
    if (!candidates.length) return { assigned: false, reason: "NO_CANDIDATE" };
    const chosen = pickAssignee(candidates);
    const taken = await tx.contactRequest.updateMany({ where: { id: request.id, assignedUserId: null }, data: { assignedUserId: chosen.userId, assignmentQueuedAt: null } });
    if (taken.count !== 1) return { assigned: false, reason: "ALREADY_ASSIGNED" };
    await tx.staffDepartmentMember.update({ where: { id: chosen.id }, data: { lastAssignedAt: now } });
    await tx.activityLog.create({
      data: {
        action: "CONTACT_REQUEST_AUTO_ASSIGNED", entity: "ContactRequest", entityId: request.id, organizationId: request.organizationId,
        newValue: { assignedUserId: chosen.userId, department: kind, openCases: chosen.open, load: chosen.load, candidates: candidates.length, ...(request.assignmentQueuedAt ? { queuedSince: request.assignmentQueuedAt.toISOString() } : {}) },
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
  } else if (outcome.reason === "NO_CANDIDATE" && !request.assignmentQueuedAt) {
    const queued = await prisma.contactRequest.updateMany({ where: { id: request.id, assignedUserId: null, assignmentQueuedAt: null }, data: { assignmentQueuedAt: now } });
    if (queued.count) await prisma.activityLog.create({
      data: { action: "AUTO_ASSIGN_NO_CANDIDATE", entity: "ContactRequest", entityId: request.id, organizationId: request.organizationId, newValue: { department: kind } },
    }).catch(() => {});
  }
  return outcome;
}

/** Worker: offers the waiting requests again, highest priority first, then oldest. */
export async function assignWaitingRequests({ now = new Date(), organizationId = undefined } = {}) {
  const waiting = await prisma.contactRequest.findMany({
    where: { assignmentQueuedAt: { not: null }, assignedUserId: null, status: { not: "CLOSED" }, ...(organizationId ? { organizationId } : {}) },
    select: { id: true, organizationId: true, priority: true, createdAt: true, ...KIND_INCLUDE },
    orderBy: { createdAt: "asc" }, take: 1000,
  });
  waiting.sort((a, b) => (PRIORITY_RANK[a.priority] ?? 2) - (PRIORITY_RANK[b.priority] ?? 2) || a.createdAt - b.createdAt);
  const full = new Set();
  let assigned = 0;
  for (const request of waiting) {
    const department = `${request.organizationId}:${deriveServiceKind(request)}`;
    if (full.has(department)) continue;
    const outcome = await autoAssignRequest(request.id, { now }).catch((error) => { console.error("[auto-assign] waiting request skipped", error?.message); return {}; });
    if (outcome.assigned) assigned += 1;
    else if (["NO_CANDIDATE", "AUTO_ASSIGN_OFF"].includes(outcome.reason)) full.add(department);
  }
  return { waiting: waiting.length, assigned };
}
