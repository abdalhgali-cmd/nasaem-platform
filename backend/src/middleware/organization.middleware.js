import prisma from "../config/database.js";
import { deriveServiceKind } from "../modules/contact-request-progress/request-progress.js";
import { withStaffRequestScope } from "../modules/contact-request-workflow/staff-request-scope.js";
import { CLAIM_VIEW_ROUTES, offeredTo } from "../modules/contact-request-workflow/staff-visibility.js";

// Staff resource routes fail closed with 404 when the id belongs to another
// organization. Returning the same response as a nonexistent id avoids
// leaking that another tenant's record exists.
export async function requireContactRequestOrganization(req, res, next) {
  const contactRequest = await prisma.contactRequest.findFirst({
    where: { id: req.params.id, organizationId: req.user.organizationId },
    select: { id: true, assignedUserId: true },
  });

  if (!contactRequest) {
    return res.status(404).json({ success: false, message: "Contact request not found" });
  }

  return enforceUmrahAssignment(req, res, () => READ_METHODS.has(req.method) ? next() : withStaffRequestScope(contactRequest.id, { ...req.user, role: req.actingRole || req.user.role }, next), contactRequest);
}

// Same organization check, no assignment gate: only for the claim route, which
// exists precisely for a request nobody is assigned to yet.
export async function requireContactRequestOrganizationOnly(req, res, next) {
  const contactRequest = await prisma.contactRequest.findFirst({
    where: { id: req.params.id, organizationId: req.user.organizationId },
    select: { id: true, assignedUserId: true },
  });
  if (!contactRequest) return res.status(404).json({ success: false, message: "Contact request not found" });
  if (await outsideDepartment(req, contactRequest)) return refuseDepartment(res);
  return next();
}

const READ_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

// T10: a regular EMPLOYEE may change an Umrah request only while it is
// assigned to them; any other service only while it is unassigned or theirs. Reading follows S-04 (enforceEmployeeRead). Managers (ADMIN,
// SUPER_ADMIN) keep their authority (including reassigning), and the finance
// role is unchanged: it only reaches finance actions through its own guards.
// An unassigned request is taken with the explicit, concurrency-safe claim
// operation (POST /:id/claim), never by editing it, for every service
// (owner decision 2027-01-02).
async function enforceUmrahAssignment(req, res, next, contactRequest) {
  // An employee using their financial authorization acts as the accountant.
  if ((req.actingRole || req.user.role) !== "EMPLOYEE") return next();
  if (contactRequest.assignedUserId === req.user.id) return next();
  if (READ_METHODS.has(req.method)) return enforceEmployeeRead(req, res, next, contactRequest);
  if (await outsideDepartment(req, contactRequest)) return refuseDepartment(res);
  // Every service: a request assigned to a colleague is theirs to change
  // (audit 2027-01-02; it used to hold for Umrah only). Reassignment or an
  // accepted shift handoff moves it.
  if (contactRequest.assignedUserId) {
    return res.status(403).json({ success: false, code: "ASSIGNED_TO_OTHER", message: "هذا الطلب مُسند إلى موظف آخر. يعيد المدير إسناده إذا لزم." });
  }
  // Owner decision 2027-01-02 (OPS-02): every service — an unassigned request
  // is claimed first (POST /:id/claim), then changed. Managers are not bound.
  return res.status(409).json({ success: false, code: "CLAIM_REQUIRED", message: "هذا الطلب غير مُسند لأحد. استلمه أولًا ثم تابع العمل عليه." });
}

// S-04 least-privilege reads (owner decision 2027-01-02). The employee is not
// the assignee here. A pending handoff offered to them opens the request so
// they can decide; a colleague's request stays closed; an unassigned one shows
// only the claim view (CLAIM_VIEW_ROUTES, masked in the controller).
async function enforceEmployeeRead(req, res, next, contactRequest) {
  if (await outsideDepartment(req, contactRequest)) return refuseDepartment(res);
  if (await offeredTo(contactRequest.id, req.user.id)) return next();
  if (contactRequest.assignedUserId) {
    return res.status(403).json({ success: false, code: "ASSIGNED_TO_OTHER", message: "هذا الطلب مُسند إلى موظف آخر. يعيد المدير إسناده إذا لزم." });
  }
  if (CLAIM_VIEW_ROUTES.has(req.route?.path)) {
    req.staffView = "CLAIM";
    return next();
  }
  return res.status(409).json({ success: false, code: "CLAIM_REQUIRED", message: "استلم الطلب أولًا لتطّلع على ملفاته وبياناته الكاملة." });
}

// A department the managers closed to its members (restrictToMembers): another
// employee may read its requests but not change or claim them, unless the
// request is assigned to them.
async function outsideDepartment(req, contactRequest) {
  if ((req.actingRole || req.user.role) !== "EMPLOYEE" || contactRequest.assignedUserId === req.user.id) return false;
  const restricted = await prisma.staffDepartment.findMany({
    where: { organizationId: req.user.organizationId, restrictToMembers: true, active: true },
    select: { key: true, members: { where: { userId: req.user.id }, select: { id: true } } },
  });
  const closed = restricted.filter((d) => !d.members.length).map((d) => d.key);
  if (!closed.length) return false;
  const request = await prisma.contactRequest.findUnique({ where: { id: contactRequest.id }, select: { visaType: { select: { code: true, category: true } }, serviceRef: { select: { category: true } } } });
  return closed.includes(deriveServiceKind(request));
}

const refuseDepartment = (res) => res.status(403).json({ success: false, code: "DEPARTMENT_ONLY", message: "هذا الطلب يتبع قسمًا لست عضوًا فيه. يسنده إليك المدير إذا لزم." });
