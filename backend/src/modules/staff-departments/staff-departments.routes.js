// Staff departments (owner brief 2026-12-13, phase 9): managers decide which
// employees belong to which department, whether that department's new
// requests are auto-assigned, and who is available. An employee may only mark
// themselves available or not. Membership grants no permission (roles do).

import { Router } from "express";
import { z } from "zod";
import prismaPackage from "@prisma/client";
import prisma from "../../config/database.js";
import { requireAuth, requireRole } from "../../middleware/auth.middleware.js";
import { logActivity } from "../../utils/activityLog.js";
import { CONVERSATION_ONLY, DEPARTMENT_KEYS, eligibleUserWhere, isEligible } from "./departments.js";
import { onDuty, workScheduleSchema } from "./work-schedule.js";

const { Prisma } = prismaPackage;

const departmentBody = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  autoAssign: z.boolean().optional(),
  active: z.boolean().optional(),
  restrictToMembers: z.boolean().optional(),
  members: z.array(z.object({ userId: z.string().min(1), available: z.boolean().default(true), maxOpenCases: z.number().int().min(1).max(1000).nullable().optional() })).max(200).optional(),
}).strict();

const availabilityBody = z.object({ available: z.boolean(), key: z.enum(Object.keys(DEPARTMENT_KEYS)).optional() }).strict();

const MEMBER_SELECT = { userId: true, available: true, maxOpenCases: true, lastAssignedAt: true, user: { select: { fullName: true, role: true, status: true, financeAccess: true, workSchedule: true } } };

export async function listDepartments(organizationId) {
  const rows = await prisma.staffDepartment.findMany({ where: { organizationId }, include: { members: { select: MEMBER_SELECT } } });
  const byKey = new Map(rows.map((row) => [row.key, row]));
  const open = await prisma.contactRequest.groupBy({
    by: ["assignedUserId"], where: { organizationId, assignedUserId: { not: null }, status: { not: "CLOSED" } }, _count: { _all: true },
  });
  const openBy = new Map(open.map((row) => [row.assignedUserId, row._count._all]));
  const waiting = await prisma.contactRequest.count({ where: { organizationId, assignedUserId: null, assignmentQueuedAt: { not: null }, status: { not: "CLOSED" } } });
  const departments = Object.entries(DEPARTMENT_KEYS).map(([key, label]) => {
    const row = byKey.get(key);
    return {
      key,
      name: row?.name || label,
      autoAssign: row?.autoAssign ?? false,
      active: row?.active ?? true,
      restrictToMembers: row?.restrictToMembers ?? false,
      conversationsOnly: CONVERSATION_ONLY.includes(key),
      members: (row?.members || []).map((m) => ({ userId: m.userId, fullName: m.user.fullName, available: m.available, maxOpenCases: m.maxOpenCases, lastAssignedAt: m.lastAssignedAt, openCases: openBy.get(m.userId) || 0, onDuty: onDuty(m.user.workSchedule), eligible: isEligible(key, m.user) })),
    };
  });
  const staff = await prisma.user.findMany({ where: { organizationId, role: { not: "CONTENT_MANAGER" }, status: "ACTIVE" }, select: { id: true, fullName: true, role: true, status: true, financeAccess: true, workSchedule: true }, orderBy: { fullName: "asc" } });
  return {
    departments, waiting,
    employees: staff.filter((u) => u.role === "EMPLOYEE").map((u) => ({ id: u.id, fullName: u.fullName, workSchedule: u.workSchedule })),
    // Who may join each conversation department (another role than EMPLOYEE).
    candidates: Object.fromEntries(CONVERSATION_ONLY.map((key) => [key, staff.filter((u) => isEligible(key, u)).map((u) => ({ id: u.id, fullName: u.fullName }))])),
  };
}

export async function saveDepartment(organizationId, key, input, actorId) {
  if (!Object.hasOwn(DEPARTMENT_KEYS, key)) return { status: 404, code: "DEPARTMENT_NOT_FOUND", message: "القسم غير معروف." };
  const parsed = departmentBody.safeParse(input || {});
  if (!parsed.success) return { status: 400, code: "VALIDATION_ERROR", message: "بيانات القسم غير صحيحة." };
  const { members, ...fields } = parsed.data;
  if (members) {
    const ids = [...new Set(members.map((m) => m.userId))];
    if (ids.length !== members.length) return { status: 400, code: "DUPLICATE_MEMBER", message: "الموظف مكرر في القسم." };
    // Only active staff of this organization whose role fits the department
    // (departments.js): an accountant or a manager never receives requests.
    const valid = await prisma.user.count({ where: { id: { in: ids }, ...eligibleUserWhere(key, organizationId) } });
    if (valid !== ids.length) return { status: 400, code: "INVALID_MEMBER", message: key === "FINANCE" ? "أعضاء المالية: محاسب أو موظف لديه تفويض مالي." : key === "MANAGEMENT" ? "أعضاء الإدارة: مدير نشط في المؤسسة." : "الأعضاء يجب أن يكونوا موظفين نشطين في نفس المؤسسة." };
  }
  await prisma.$transaction(async (tx) => {
    const department = await tx.staffDepartment.upsert({
      where: { organizationId_key: { organizationId, key } },
      create: { organizationId, key, name: fields.name || DEPARTMENT_KEYS[key], autoAssign: fields.autoAssign ?? false, active: fields.active ?? true, restrictToMembers: fields.restrictToMembers ?? false },
      update: fields,
    });
    if (members) {
      await tx.$queryRaw`SELECT id FROM "StaffDepartment" WHERE id = ${department.id} FOR UPDATE`;
      await tx.staffDepartmentMember.deleteMany({ where: { departmentId: department.id, userId: { notIn: members.map((m) => m.userId) } } });
      for (const member of members) {
        await tx.staffDepartmentMember.upsert({
          where: { departmentId_userId: { departmentId: department.id, userId: member.userId } },
          create: { departmentId: department.id, userId: member.userId, available: member.available, maxOpenCases: member.maxOpenCases ?? null },
          update: { available: member.available, ...(member.maxOpenCases !== undefined ? { maxOpenCases: member.maxOpenCases } : {}) },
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

router.get("/me", requireRole("SUPER_ADMIN", "ADMIN", "EMPLOYEE", "ACCOUNTANT"), async (req, res, next) => {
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

router.patch("/me/availability", requireRole("SUPER_ADMIN", "ADMIN", "EMPLOYEE", "ACCOUNTANT"), async (req, res, next) => {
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

// The services one employee works on (their memberships, in one save). Work
// already assigned to them is not taken away.
router.put("/staff/:userId/services", requireRole("SUPER_ADMIN", "ADMIN"), async (req, res, next) => {
  try {
    const parsed = z.object({ keys: z.array(z.enum(Object.keys(DEPARTMENT_KEYS))).max(Object.keys(DEPARTMENT_KEYS).length) }).strict().safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ success: false, code: "VALIDATION_ERROR", message: "اختر الخدمات من القائمة." });
    const { organizationId } = req.user;
    const user = await prisma.user.findFirst({ where: { id: req.params.userId, organizationId }, select: { id: true, role: true, status: true, financeAccess: true } });
    if (!user) return res.status(404).json({ success: false, message: "الموظف غير موجود" });
    const keys = [...new Set(parsed.data.keys)];
    const refused = keys.filter((key) => !isEligible(key, user));
    if (refused.length) return res.status(400).json({ success: false, code: "INVALID_MEMBER", message: `دور الموظف أو حالته لا يسمح بالانضمام إلى: ${refused.map((key) => DEPARTMENT_KEYS[key]).join("، ")}.` });
    const before = await prisma.staffDepartmentMember.findMany({ where: { userId: user.id, department: { organizationId } }, select: { department: { select: { key: true } } } });
    await prisma.$transaction(async (tx) => {
      await tx.staffDepartmentMember.deleteMany({ where: { userId: user.id, department: { organizationId, key: { notIn: keys } } } });
      for (const key of keys) {
        const department = await tx.staffDepartment.upsert({ where: { organizationId_key: { organizationId, key } }, create: { organizationId, key, name: DEPARTMENT_KEYS[key] }, update: {} });
        await tx.staffDepartmentMember.upsert({ where: { departmentId_userId: { departmentId: department.id, userId: user.id } }, create: { departmentId: department.id, userId: user.id }, update: {} });
      }
    });
    await logActivity({ userId: req.user.id, action: "STAFF_SERVICES_UPDATED", entity: "User", entityId: user.id, organizationId, oldValue: { keys: before.map((m) => m.department.key) }, newValue: { keys } });
    res.json({ success: true, data: { keys } });
  } catch (error) {
    next(error);
  }
});

// An employee's weekly working hours (null clears them).
router.put("/staff/:userId/schedule", requireRole("SUPER_ADMIN", "ADMIN"), async (req, res, next) => {
  try {
    const parsed = z.object({ workSchedule: workScheduleSchema }).strict().safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ success: false, code: "VALIDATION_ERROR", message: "راجع ساعات الدوام: البداية قبل النهاية بصيغة 09:00." });
    const user = await prisma.user.findFirst({ where: { id: req.params.userId, organizationId: req.user.organizationId }, select: { id: true, workSchedule: true } });
    if (!user) return res.status(404).json({ success: false, message: "الموظف غير موجود" });
    await prisma.user.update({ where: { id: user.id }, data: { workSchedule: parsed.data.workSchedule ?? Prisma.DbNull } });
    await logActivity({ userId: req.user.id, action: "STAFF_WORK_SCHEDULE_UPDATED", entity: "User", entityId: user.id, organizationId: req.user.organizationId, oldValue: { workSchedule: user.workSchedule }, newValue: parsed.data });
    res.json({ success: true, data: await listDepartments(req.user.organizationId) });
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
