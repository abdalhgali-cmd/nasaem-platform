// The one inbox of every open request and its counts (owner brief 2026-12-22, section 22): what is new,
// late, expedited, waiting on the customer, on a payment, on a reservation or
// on issuance, per department and employee. Every number is counted from the
// open requests themselves with the same stage the customer sees; nothing is
// stored or estimated.
import { Router } from "express";
import { isEmployee } from "../contact-request-workflow/staff-visibility.js";
import prisma from "../../config/database.js";
import { requireAuth, requireRole } from "../../middleware/auth.middleware.js";
import { SERVICE_KINDS, deriveRequestProgress } from "../contact-request-progress/request-progress.js";
import { WORKFLOW_INCLUDE } from "../contact-request-workflow/workflow-lock.js";
import { contactRequestListWhere, parseDay } from "../contact-requests/contact-requests.service.js";
import { nextStepOf, orderRow } from "./next-step.js";
import { PRIORITY_RANK } from "../staff-departments/auto-assign.js";

export const BUCKETS = Object.freeze({
  open: "كل الطلبات المفتوحة", needsAction: "تحتاج إجراءك الآن", new: "طلبات جديدة", delayed: "متأخرة", expedited: "طلبات تسريع", unassigned: "بلا موظف", queued: "تنتظر موظفًا متاحًا",
  awaitingCustomer: "بانتظار العميل", awaitingPayment: "بانتظار الدفع", paymentReview: "إيصالات للمراجعة", awaitingReservation: "بانتظار الحجز المبدئي",
  awaitingIssuance: "بانتظار الإصدار", flightDeadlines: "مهلة حجز تنتهي خلال 24 ساعة",
});
const DAY = 86_400_000;
const BATCH = 200;

/** The buckets one request belongs to now. */
export function bucketsOf(request, progress, now = new Date()) {
  const { stage } = progress;
  const documents = request.documents || [];
  const documentsMissing = (progress.steps.find((s) => s.key === "DOCUMENTS")?.state !== "done") && !documents.some((d) => d.status === "PENDING" && !d.supersededAt);
  const deadline = request.flightReservation?.status === "RESERVED" && !["UNDER_REVIEW", "CONFIRMED"].includes(request.paymentStatus) ? request.flightReservation.deadline : null;
  return [
    "open",
    stage === "REVIEW" && request.status === "NEW" && "new",
    request.dueAt && request.dueAt < now && "delayed",
    (request.expedites || []).some((e) => e.status === "OPEN" && e.stage === stage) && "expedited",
    !request.assignedUserId && "unassigned",
    !request.assignedUserId && request.assignmentQueuedAt && "queued",
    (stage === "QUOTE_PENDING" || documents.some((d) => d.status === "REJECTED" && !d.supersededAt) || (stage === "REVIEW" && documentsMissing)) && "awaitingCustomer",
    stage === "AWAITING_PAYMENT" && "awaitingPayment",
    stage === "PAYMENT_REVIEW" && "paymentReview",
    stage === "AWAITING_RESERVATION" && "awaitingReservation",
    ["PAYMENT_ACCEPTED", "IN_EXECUTION"].includes(stage) && "awaitingIssuance",
    deadline && deadline > now && deadline - now <= DAY && "flightDeadlines",
  ].filter(Boolean);
}

async function* openRequests(where) {
  let cursor;
  for (;;) {
    const rows = await prisma.contactRequest.findMany({ where, include: { ...WORKFLOW_INCLUDE, expedites: true, assignedUser: { select: { fullName: true } } }, orderBy: { id: "asc" }, take: BATCH, ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}) });
    yield* rows;
    if (rows.length < BATCH) return;
    cursor = rows.at(-1).id;
  }
}

// Orders made through the catalog (the older path) stand in the same inbox.
async function openOrders({ organizationId, assignedUserId, search, createdFrom, createdTo }) {
  const has = { contains: search, mode: "insensitive" };
  return prisma.order.findMany({
    where: {
      organizationId, status: { notIn: ["COMPLETED", "CANCELLED", "REJECTED"] },
      ...(assignedUserId ? { assignedUserId: assignedUserId === "unassigned" ? null : assignedUserId } : {}),
      ...(search ? { OR: [{ id: search }, { orderNumber: has }, { customer: { fullName: has } }, { customer: { phone: { contains: search } } }] } : {}),
      createdAt: { gte: parseDay(createdFrom) ?? undefined, lte: parseDay(createdTo, true) ?? undefined },
    },
    include: { customer: { select: { fullName: true } }, assignedUser: { select: { fullName: true } }, items: { take: 1, select: { service: { select: { name: true } } } }, payments: { where: { reviewStatus: "PENDING" }, select: { id: true } } },
    orderBy: { createdAt: "desc" }, take: 1000,
  });
}

// The last thing someone did for each row of the page; the bookkeeping the
// server adds by itself (system tasks) is not it.
async function lastActions(rows) {
  if (!rows.length) return new Map();
  const logs = await prisma.activityLog.findMany({
    where: { entity: { in: ["ContactRequest", "Order"] }, entityId: { in: rows.map((r) => r.id) }, action: { notIn: ["TASK_CREATED", "TASK_COMPLETED", "AUTO_ASSIGN_NO_CANDIDATE"] } }, distinct: ["entityId"], orderBy: [{ entityId: "asc" }, { createdAt: "desc" }],
    select: { entityId: true, action: true, createdAt: true, user: { select: { fullName: true } } },
  });
  return new Map(logs.map((log) => [log.entityId, { action: log.action, at: log.createdAt, by: log.user?.fullName || null }]));
}

export async function operationsOverview({ visibleTo, organizationId, bucket = "open", department, assignedUserId, search, createdFrom, createdTo, page = 1, limit = 30, now = new Date() }) {
  const where = { ...contactRequestListWhere({ visibleTo, organizationId, assignedUserId, search, createdFrom, createdTo }), status: { not: "CLOSED" } };
  const totals = Object.fromEntries(Object.keys(BUCKETS).map((key) => [key, 0]));
  const departments = new Map();
  const rows = [];
  for await (const request of openRequests(where)) {
    const progress = deriveRequestProgress(request);
    const step = nextStepOf(request, progress);
    const own = bucketsOf(request, progress, now);
    if (step.next.owner === "STAFF") own.push("needsAction");
    const kind = progress.serviceKind;
    if (!departments.has(kind)) departments.set(kind, Object.fromEntries(Object.keys(BUCKETS).map((key) => [key, 0])));
    for (const key of own) departments.get(kind)[key] += 1;
    if (department && kind !== department) continue;
    for (const key of own) totals[key] += 1;
    if (!own.includes(bucket)) continue;
    rows.push({
      id: request.id, source: "contact_request", reference: request.id.slice(-8), name: request.name, service: request.visaType?.name || request.serviceRef?.name || request.service, kind, department: SERVICE_KINDS[kind]?.label || kind,
      stage: progress.stage, label: progress.label, priority: request.priority, dueAt: request.dueAt, createdAt: request.createdAt,
      assignedTo: request.assignedUser?.fullName || null, travelers: request.travelers.length, buckets: own.filter((key) => key !== "open"),
      expeditedAt: own.includes("expedited") ? request.expedites.find((e) => e.status === "OPEN")?.requestedAt : null,
      reservationDeadline: own.includes("flightDeadlines") ? request.flightReservation.deadline : null, ...step,
    });
  }
  for (const order of !department || department === "ORDER" ? await openOrders({ organizationId, assignedUserId, search, createdFrom, createdTo }) : []) {
    const row = orderRow(order);
    const own = ["open", order.status === "NEW" && "new", !order.assignedUserId && "unassigned", row.next.owner === "STAFF" ? "needsAction" : "awaitingCustomer", row.payment.status === "UNDER_REVIEW" && "paymentReview"].filter(Boolean);
    if (!departments.has("ORDER")) departments.set("ORDER", Object.fromEntries(Object.keys(BUCKETS).map((key) => [key, 0])));
    for (const key of own) { departments.get("ORDER")[key] += 1; totals[key] += 1; }
    if (own.includes(bucket)) rows.push({ ...row, buckets: own.filter((key) => key !== "open") });
  }
  // The most pressing first: expedited, priority, the nearest due date, age.
  rows.sort((a, b) => Boolean(b.expeditedAt) - Boolean(a.expeditedAt) || (PRIORITY_RANK[a.priority] ?? 2) - (PRIORITY_RANK[b.priority] ?? 2) || (a.dueAt?.getTime() ?? Infinity) - (b.dueAt?.getTime() ?? Infinity) || a.createdAt - b.createdAt);
  const shown = rows.slice((page - 1) * limit, page * limit);
  const last = await lastActions(shown);
  return {
    totals, labels: BUCKETS,
    departments: [...departments].map(([key, counts]) => ({ key, name: SERVICE_KINDS[key]?.label || (key === "ORDER" ? "طلبات الكتالوج" : key), ...counts })).sort((a, b) => b.open - a.open),
    rows: shown.map((row) => ({ ...row, lastAction: last.get(row.id) || null })), total: rows.length, page, limit,
  };
}

const router = Router();
router.get("/", requireAuth, requireRole("SUPER_ADMIN", "ADMIN", "EMPLOYEE"), async (req, res, next) => {
  try {
    const text = (value, max) => (typeof value === "string" && value.trim() ? value.trim().slice(0, max) : undefined);
    const bucket = text(req.query.bucket, 30);
    const data = await operationsOverview({
      // S-04: an employee's board holds only their own, unassigned and offered requests.
      visibleTo: isEmployee(req) ? req.user.id : undefined,
      organizationId: req.user.organizationId, bucket: BUCKETS[bucket] ? bucket : "open", department: text(req.query.department, 30),
      assignedUserId: req.query.assignedUserId === "mine" ? req.user.id : text(req.query.assignedUserId, 60),
      search: text(req.query.search, 100), createdFrom: req.query.createdFrom, createdTo: req.query.createdTo,
      page: Math.max(1, Number.parseInt(req.query.page, 10) || 1),
    });
    res.json({ success: true, data });
  } catch (error) {
    next(error);
  }
});
export default router;
