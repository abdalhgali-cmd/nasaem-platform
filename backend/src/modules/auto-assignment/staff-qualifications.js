import { Router } from "express";
import { z } from "zod";
import prisma from "../../config/database.js";
import { requireAuth, requireRole } from "../../middleware/auth.middleware.js";
import { logActivity } from "../../utils/activityLog.js";
import { AUTO_ASSIGN_SERVICE_KINDS, openRequestCounts } from "./auto-assignment.js";

// Phase 9 — the manager's screen for automatic assignment: which employees
// may receive which kind of request. Managers only (SUPER_ADMIN, ADMIN); only
// role EMPLOYEE can be qualified, within the manager's own organization.

export async function listStaffQualifications(organizationId) {
  const employees = await prisma.user.findMany({
    where: { organizationId, role: "EMPLOYEE" },
    select: { id: true, fullName: true, employeeNo: true, status: true, serviceQualifications: { select: { serviceKind: true, active: true, lastAssignedAt: true } } },
    orderBy: [{ status: "asc" }, { fullName: "asc" }],
  });
  const loads = await openRequestCounts(prisma, organizationId, employees.map((user) => user.id));
  return employees.map(({ serviceQualifications, ...user }) => ({
    ...user,
    serviceKinds: serviceQualifications.filter((row) => row.active).map((row) => row.serviceKind).sort(),
    lastAssignedAt: serviceQualifications.reduce((latest, row) => (row.lastAssignedAt && (!latest || row.lastAssignedAt > latest) ? row.lastAssignedAt : latest), null),
    openRequests: loads.get(user.id) || 0,
  }));
}

export async function setStaffQualifications(userId, serviceKinds, actingUser) {
  const organizationId = actingUser.organizationId;
  const user = await prisma.user.findFirst({ where: { id: userId, organizationId }, select: { id: true, role: true } });
  if (!user) return { error: "NOT_FOUND" };
  if (user.role !== "EMPLOYEE") return { error: "NOT_EMPLOYEE" };
  const wanted = new Set(serviceKinds);
  const before = await prisma.staffServiceQualification.findMany({ where: { userId }, select: { serviceKind: true, active: true } });
  await prisma.$transaction(AUTO_ASSIGN_SERVICE_KINDS.map((serviceKind) => prisma.staffServiceQualification.upsert({
    where: { userId_serviceKind: { userId, serviceKind } },
    create: { userId, organizationId, serviceKind, active: wanted.has(serviceKind), updatedByUserId: actingUser.id },
    update: { active: wanted.has(serviceKind), updatedByUserId: actingUser.id },
  })));
  await logActivity({
    userId: actingUser.id,
    action: "STAFF_QUALIFICATIONS_UPDATED",
    entity: "User",
    entityId: userId,
    organizationId,
    oldValue: { serviceKinds: before.filter((row) => row.active).map((row) => row.serviceKind).sort() },
    newValue: { serviceKinds: [...wanted].sort() },
  });
  return { serviceKinds: [...wanted].sort() };
}

const bodySchema = z.object({ serviceKinds: z.array(z.enum(AUTO_ASSIGN_SERVICE_KINDS)).max(AUTO_ASSIGN_SERVICE_KINDS.length) });

const router = Router();
router.use(requireAuth, requireRole("SUPER_ADMIN", "ADMIN"));

router.get("/", async (req, res, next) => {
  try {
    res.json({ success: true, data: { serviceKinds: AUTO_ASSIGN_SERVICE_KINDS, staff: await listStaffQualifications(req.user.organizationId) } });
  } catch (error) {
    next(error);
  }
});

router.put("/:userId", async (req, res, next) => {
  try {
    const parsed = bodySchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ success: false, message: "Validation failed", errors: parsed.error.flatten() });
    const result = await setStaffQualifications(req.params.userId, parsed.data.serviceKinds, req.user);
    if (result.error === "NOT_FOUND") return res.status(404).json({ success: false, message: "Employee not found" });
    if (result.error === "NOT_EMPLOYEE") {
      return res.status(400).json({ success: false, code: "NOT_EMPLOYEE", message: "التوزيع التلقائي للموظفين فقط، لا للمديرين أو المحاسبين." });
    }
    res.json({ success: true, data: result });
  } catch (error) {
    next(error);
  }
});

export default router;
