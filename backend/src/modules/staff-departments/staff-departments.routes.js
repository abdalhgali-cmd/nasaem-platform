// Staff departments (owner brief 2026-12-13, phase 9): managers decide which
// employees belong to which department, whether that department's new
// requests are auto-assigned, and who is available. An employee may only mark
// themselves available or not. Membership grants no permission (roles do).

import { Router } from "express";
import { z } from "zod";
import prisma from "../../config/database.js";
import { requireAuth, requireRole } from "../../middleware/auth.middleware.js";
import { logActivity } from "../../utils/activityLog.js";

export const DEPARTMENT_KEYS = Object.freeze({
  UMRAH: "العمرة",
  EGYPT_CLEARANCE: "الموافقات الأمنية لمصر",
  VISA: "التأشيرات",
  FAMILY_VISIT: "الزيارة العائلية",
  FLIGHT: "الطيران",
  FERRY: "العبّارات",
  HOTEL: "الفنادق",
  GENERAL: "الطلبات العامة",
});

const departmentBody = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  autoAssign: z.boolean().optional(),
  active: z.boolean().optional(),
  members: z.array(z.object({ userId: z.string().min(1), available: z.boolean().default(true) })).max(200).optional(),
}).strict();

const availabilityBody = z.object({ available: z.boolean(), key: z.enum(Object.keys(DEPARTMENT_KEYS)).optional() }).strict();

const MEMBER_SELECT = { userId: true, available: true, lastAssignedAt: true, user: { select: { fullName: true, role: true, status: true } } };

export async function listDepartments(organizationId) {
  const rows = await prisma.staffDepartment.findMany({ where: { organizationId }, include: { members: { select: MEMBER_SELECT } } });
  const byKey = new Map(rows.map((row) => [row.key, row]));
  const open = await prisma.contactRequest.groupBy({
    by: ["assignedUserId"], where: { organizationId, assignedUserId: { not: null }, status: { not: "CLOSED" } }, _count: { _all: true },
  });
  const openBy = new Map(open.map((row) => [row.assignedUserId, row._count._all]));
  const departments = Object.entries(DEPARTMENT_KEYS).map(([key, label]) => {
    const row = byKey.get(key);
    return {
      key,
      name: row?.name || label,
      autoAssign: row?.autoAssign ?? false,
      active: row?.active ?? true,
      members: (row?.members || []).map((m) => ({ userId: m.userId, fullName: m.user.fullName, available: m.available, lastAssignedAt: m.lastAssignedAt, openCases: openBy.get(m.userId) || 0, eligible: m.user.status === "ACTIVE" && m.user.role === "EMPLOYEE" })),
    };
  });
  const employees = await prisma.user.findMany({ where: { organizationId, role: "EMPLOYEE", status: "ACTIVE" }, select: { id: true, fullName: true }, orderBy: { fullName: "asc" } });
  return { departments, employees };
}

export async function saveDepartment(organizationId, key, input, actorId) {
  if (!Object.hasOwn(DEPARTMENT_KEYS, key)) return { status: 404, code: "DEPARTMENT_NOT_FOUND", message: "القسم غير معروف." };
  const parsed = departmentBody.safeParse(input || {});
  if (!parsed.success) return { status: 400, code: "VALIDATION_ERROR", message: "بيانات القسم غير صحيحة." };
  const { members, ...fields } = parsed.data;
  if (members) {
    const ids = [...new Set(members.map((m) => m.userId))];
    if (ids.length !== members.length) return { status: 400, code: "DUPLICATE_MEMBER", message: "الموظف مكرر في القسم." };
    // Only active employees of this organization: an accountant or a manager
    // is never a candidate, and nobody from another organization.
    const valid = await prisma.user.count({ where: { id: { in: ids }, organizationId, role: "EMPLOYEE", status: "ACTIVE" } });
    if (valid !== ids.length) return { status: 400, code: "INVALID_MEMBER", message: "الأعضاء يجب أن يكونوا موظفين نشطين في نفس المؤسسة." };
  }
  await prisma.$transaction(async (tx) => {
    const department = await tx.staffDepartment.upsert({
      where: { organizationId_key: { organizationId, key } },
      create: { organizationId, key, name: fields.name || DEPARTMENT_KEYS[key], autoAssign: fields.autoAssign ?? false, active: fields.active ?? true },
      update: fields,
    });
    if (members) {
      await tx.$queryRaw`SELECT id FROM "StaffDepartment" WHERE id = ${department.id} FOR UPDATE`;
      await tx.staffDepartmentMember.deleteMany({ where: { departmentId: department.id, userId: { notIn: members.map((m) => m.userId) } } });
      for (const member of members) {
        await tx.staffDepartmentMember.upsert({
          where: { departmentId_userId: { departmentId: department.id, userId: member.userId } },
          create: { departmentId: department.id, userId: member.userId, available: member.available },
          update: { available: member.available },
        });
      }
    }
  });
  await logActivity({ userId: actorId, action: "STAFF_DEPARTMENT_UPDATED", entity: "StaffDepartment", entityId: key, organizationId, newValue: parsed.data });
  return null;
}

async function setOwnAvailability(user, { available, key }) {
  const where = { userId: user.id, department: { organizationId: user.organizationId, ...(key ? { key } : {}) } };
  const updated = await prisma.staffDepartmentMember.updateMany({ where, data: { available } });
  if (updated.count === 0) return { status: 404, code: "NOT_A_MEMBER", message: "لست عضوًا في هذا القسم." };
  await logActivity({ userId: user.id, action: "STAFF_AVAILABILITY_CHANGED", entity: "User", entityId: user.id, organizationId: user.organizationId, newValue: { available, key: key || null } });
  return null;
}

const router = Router();
router.use(requireAuth);

router.get("/", requireRole("SUPER_ADMIN", "ADMIN"), async (req, res, next) => {
  try {
    res.json({ success: true, data: await listDepartments(req.user.organizationId) });
  } catch (error) {
    next(error);
  }
});

router.get("/me", requireRole("SUPER_ADMIN", "ADMIN", "EMPLOYEE"), async (req, res, next) => {
  try {
    const rows = await prisma.staffDepartmentMember.findMany({
      where: { userId: req.user.id, department: { organizationId: req.user.organizationId } },
      select: { available: true, department: { select: { key: true, name: true, autoAssign: true } } },
    });
    res.json({ success: true, data: rows.map((r) => ({ key: r.department.key, name: r.department.name, autoAssign: r.department.autoAssign, available: r.available })) });
  } catch (error) {
    next(error);
  }
});

router.patch("/me/availability", requireRole("SUPER_ADMIN", "ADMIN", "EMPLOYEE"), async (req, res, next) => {
  try {
    const parsed = availabilityBody.safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ success: false, code: "VALIDATION_ERROR", message: "حدد التوفر (متاح / غير متاح)." });
    const refusal = await setOwnAvailability(req.user, parsed.data);
    if (refusal) return res.status(refusal.status).json({ success: false, code: refusal.code, message: refusal.message });
    res.json({ success: true, data: { available: parsed.data.available } });
  } catch (error) {
    next(error);
  }
});

router.put("/:key", requireRole("SUPER_ADMIN", "ADMIN"), async (req, res, next) => {
  try {
    const refusal = await saveDepartment(req.user.organizationId, req.params.key, req.body, req.user.id);
    if (refusal) return res.status(refusal.status).json({ success: false, code: refusal.code, message: refusal.message });
    res.json({ success: true, data: await listDepartments(req.user.organizationId) });
  } catch (error) {
    next(error);
  }
});

export default router;
