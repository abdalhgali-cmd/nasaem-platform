import prisma from "../../config/database.js";
import { logActivity } from "../../utils/activityLog.js";
import { createNotification } from "../../utils/notifications.js";
import { SERVICE_KIND_FILTERS } from "../contact-requests/contact-requests.service.js";

// Phase 9 — automatic assignment on submission (owner decision 2026-12-14).
// A new UMRAH or EGYPT_CLEARANCE request goes to the qualified employee with
// the fewest open requests; between equals, to the one whose last automatic
// assignment is oldest (never = first). Only role EMPLOYEE, status ACTIVE, the
// request's own organization, and an active qualification for that kind count:
// managers and accountants are never chosen. Nobody qualified → the request
// stays unassigned and the manual claim / manager assignment work as before.
export const AUTO_ASSIGN_SERVICE_KINDS = Object.freeze(["UMRAH", "EGYPT_CLEARANCE"]);

export async function requestServiceKind(contactRequestId, organizationId) {
  for (const kind of AUTO_ASSIGN_SERVICE_KINDS) {
    const match = await prisma.contactRequest.findFirst({
      where: { id: contactRequestId, organizationId, AND: [SERVICE_KIND_FILTERS[kind]] },
      select: { id: true },
    });
    if (match) return kind;
  }
  return null;
}

// Pure ordering, exported for the tests: fewest open, then oldest last
// assignment (null first), then user id so the choice is deterministic.
export function pickLeastLoaded(candidates) {
  const time = (value) => (value ? new Date(value).getTime() : -Infinity);
  return [...candidates].sort((a, b) =>
    a.openRequests - b.openRequests
    || time(a.lastAssignedAt) - time(b.lastAssignedAt)
    || String(a.userId).localeCompare(String(b.userId)))[0] || null;
}

export async function openRequestCounts(db, organizationId, userIds) {
  if (!userIds.length) return new Map();
  const rows = await db.contactRequest.groupBy({
    by: ["assignedUserId"],
    where: { organizationId, assignedUserId: { in: userIds }, status: { not: "CLOSED" } },
    _count: { _all: true },
  });
  return new Map(rows.map((row) => [row.assignedUserId, row._count._all]));
}

export async function autoAssignContactRequest(contactRequestId) {
  const request = await prisma.contactRequest.findUnique({
    where: { id: contactRequestId },
    select: { id: true, organizationId: true, assignedUserId: true, status: true },
  });
  if (!request) return { assigned: false, reason: "NOT_FOUND" };
  if (request.assignedUserId || request.status === "CLOSED") return { assigned: false, reason: "NOT_OPEN_OR_ASSIGNED" };
  const organizationId = request.organizationId;
  const serviceKind = await requestServiceKind(request.id, organizationId);
  if (!serviceKind) return { assigned: false, reason: "KIND_NOT_AUTO_ASSIGNED" };

  // One organization-wide transaction lock: two submissions at the same
  // moment see each other's assignment in the load count, so they spread
  // instead of both landing on the same least-loaded employee.
  const chosen = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`auto-assign:${organizationId}`}))::text AS locked`;
    const qualified = await tx.staffServiceQualification.findMany({
      where: { organizationId, serviceKind, active: true, user: { role: "EMPLOYEE", status: "ACTIVE", organizationId } },
      select: { id: true, userId: true, lastAssignedAt: true },
    });
    if (!qualified.length) return null;
    const loads = await openRequestCounts(tx, organizationId, qualified.map((row) => row.userId));
    const pick = pickLeastLoaded(qualified.map((row) => ({ ...row, openRequests: loads.get(row.userId) || 0 })));
    const updated = await tx.contactRequest.updateMany({
      where: { id: request.id, organizationId, assignedUserId: null, status: { not: "CLOSED" } },
      data: { assignedUserId: pick.userId },
    });
    if (updated.count !== 1) return { raced: true };
    // "Since last assignment" is per employee, whatever the kind.
    await tx.staffServiceQualification.updateMany({ where: { userId: pick.userId }, data: { lastAssignedAt: new Date() } });
    return { userId: pick.userId, openRequests: pick.openRequests };
  }, { timeout: 10000 });

  if (!chosen) return { assigned: false, reason: "NO_QUALIFIED_STAFF", serviceKind };
  if (chosen.raced) return { assigned: false, reason: "ALREADY_ASSIGNED", serviceKind };

  await logActivity({
    action: "CONTACT_REQUEST_AUTO_ASSIGNED",
    entity: "ContactRequest",
    entityId: request.id,
    organizationId,
    newValue: { assignedUserId: chosen.userId, serviceKind, openRequestsBefore: chosen.openRequests },
  });
  await createNotification({
    title: "تم إسناد طلب لك",
    message: `أُسند إليك تلقائيًا الطلب ${request.id}.`,
    type: "CASE_ASSIGNED",
    userId: chosen.userId,
    contactRequestId: request.id,
  });
  return { assigned: true, userId: chosen.userId, serviceKind };
}
