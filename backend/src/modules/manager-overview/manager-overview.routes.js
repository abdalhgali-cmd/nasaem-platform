// The manager's page: each number is the length of a list that can be opened.
// Everything is read from the requests themselves, in the manager's own
// organization; a list and its count come from the same query.
import { Router } from "express";
import prisma from "../../config/database.js";
import { requireAuth, requireRole } from "../../middleware/auth.middleware.js";
import { dayRange } from "../../utils/airport-time.js";
import { todayInKhartoum } from "../egypt-clearance/egypt-approval-rules.js";
import { BUCKETS, operationsOverview } from "../operations-overview/operations-overview.routes.js";

const DAY = 86_400_000;
const addDays = (day, count) => new Date(Date.parse(`${day}T00:00:00Z`) + count * DAY).toISOString().slice(0, 10);
const name = { id: true, name: true, service: true, serviceRef: { select: { name: true } }, visaType: { select: { name: true } }, assignedUser: { select: { fullName: true } } };
const serviceOf = (r) => r.visaType?.name || r.serviceRef?.name || r.service || "";
const row = (r, at, detail = "") => ({ id: r.id, name: r.name, service: serviceOf(r), assignedTo: r.assignedUser?.fullName || null, at, detail });

/** The days a list covers, on Sudan's calendar. */
export function periods(now = new Date()) {
  const today = todayInKhartoum(now);
  return { now, today, day: dayRange(today, "KRT"), last7: { start: dayRange(addDays(today, -6), "KRT").start, end: dayRange(today, "KRT").end }, next7: { start: now, end: dayRange(today, "KRT", 7).end, lastDay: addDays(today, 6) } };
}

async function departures(organizationId, { today, next7 }) {
  const own = { organizationId, paymentStatus: "CONFIRMED", OR: [{ outcome: null }, { outcome: "COMPLETED" }] };
  const [ferries, umrah, flights] = await Promise.all([
    prisma.contactRequest.findMany({ where: { ...own, ferrySchedule: { status: { not: "CANCELLED" }, travelDate: { gte: new Date(`${today}T00:00:00Z`), lte: new Date(`${next7.lastDay}T00:00:00Z`) } } }, select: { ...name, ferrySchedule: { select: { travelDate: true, departureTime: true, origin: true, destination: true, vessel: { select: { name: true } } } } } }),
    prisma.contactRequest.findMany({ where: { ...own, AND: [{ OR: [{ umrahGroup: { publishedAt: { not: null }, departureAt: { gte: next7.start, lt: next7.end } } }, { umrahGroupId: null, umrahTravelPlan: { departureAt: { gte: next7.start, lt: next7.end } } }] }] }, select: { ...name, umrahGroup: { select: { name: true, departureAt: true, publishedAt: true } }, umrahTravelPlan: { select: { departureAt: true } } } }),
    // The legs are a JSON list: the first day is compared after reading.
    prisma.contactRequest.findMany({ where: { ...own, flightReservation: { isNot: null } }, select: { ...name, flightReservation: { select: { legs: true, pnr: true } } } }),
  ]);
  const time = (day, clock) => `${day}${clock ? `T${clock}` : ""}`;
  return [
    ...ferries.map((r) => row(r, time(r.ferrySchedule.travelDate.toISOString().slice(0, 10), r.ferrySchedule.departureTime), `${r.ferrySchedule.origin} ← ${r.ferrySchedule.destination} · ${r.ferrySchedule.vessel?.name || ""}`)),
    ...umrah.map((r) => row(r, (r.umrahGroup?.publishedAt ? r.umrahGroup.departureAt : r.umrahTravelPlan.departureAt).toISOString(), r.umrahGroup?.name || "رحلة العمرة")),
    ...flights.flatMap((r) => (r.flightReservation.legs || []).filter((leg) => leg.date >= today && leg.date <= next7.lastDay).map((leg) => row(r, time(leg.date, leg.offer?.departTime), `${leg.from} ← ${leg.to}${leg.offer?.airline ? ` · ${leg.offer.airline}` : ""}`))),
  ].sort((a, b) => a.at.localeCompare(b.at));
}

const board = (bucket) => ({ href: `/admin/workboard?bucket=${bucket}` });
const requests = (organizationId, where, at, orderBy = { createdAt: "desc" }) => prisma.contactRequest.findMany({ where: { organizationId, ...where }, select: { ...name, createdAt: true, closedAt: true }, orderBy }).then((rows) => rows.map((r) => row(r, r[at].toISOString())));
// Every exception links back to a real case; an alert never approves, cancels or posts money.
const attention = (label, where, detail, field = "updatedAt") => ({
  label, group: "تحتاج قراراً",
  rows: async (organizationId, period) => {
    if (!organizationId) return [];
    const records = await prisma.contactRequest.findMany({
      where: { ...where(period), organizationId },
      select: { ...name, [field]: true },
      orderBy: [{ [field]: "asc" }, { id: "asc" }],
    });
    return records.map(record => row(record, record[field].toISOString(), detail));
  },
});
export const LISTS = {
  handover: attention("طلبات موظفين غير نشطين", () => ({
    status: { not: "CLOSED" }, assignedUser: { is: { status: { not: "ACTIVE" } } },
  }), "أعد التعيين حتى لا يتوقف الطلب"),
  unpaidExecution: attention("بدأ التنفيذ قبل تأكيد السداد", () => ({
    status: { not: "CLOSED" }, executionStartedAt: { not: null }, paymentStatus: { in: ["AWAITING_TRANSFER", "UNDER_REVIEW"] },
  }), "راجع اتفاق الآجل أو تحقّق من التحصيل", "executionStartedAt"),
  paidUnassigned: attention("مدفوعة بلا موظف", () => ({
    status: { not: "CLOSED" }, assignedUserId: null, paymentStatus: "CONFIRMED",
  }), "عيّن مسؤولاً للتنفيذ"),
  openDifferences: attention("فروقات مالية مفتوحة", () => ({
    reconciliations: { some: { status: "OPEN" } },
  }), "راجع المبلغ المستلم مع الفاتورة والتسوية"),
  cancelledPaid: attention("إلغاء أو رفض بعد الدفع بلا استرداد مسجّل", () => ({
    outcome: { in: ["CANCELLED", "REJECTED"] }, paymentStatus: "CONFIRMED", refunds: { none: {} },
  }), "راجع شروط الإلغاء وأي رد مسجّل في مصدر آخر قبل الصرف"),
  urgentUnassigned: attention("موعد مستحق بلا مسؤول", ({ now }) => ({
    status: { not: "CLOSED" }, assignedUserId: null, dueAt: { lte: now },
  }), "انتهت المهلة دون تكليف موظف", "dueAt"),
  today: { label: "طلبات اليوم", group: "العمل", rows: (org, { day }) => requests(org, { createdAt: { gte: day.start, lt: day.end } }, "createdAt") },
  departures: { label: "المغادرون خلال ٧ أيام", group: "المواعيد", rows: departures },
  appointments: { label: "مواعيد البصمة خلال ٧ أيام", group: "المواعيد", rows: async (organizationId, { next7 }) => (await prisma.biometricAppointment.findMany({ where: { status: "CONFIRMED", scheduledAt: { gte: next7.start, lt: next7.end }, contactRequest: { organizationId } }, include: { contactRequest: { select: name } }, orderBy: { scheduledAt: "asc" } })).map((a) => row(a.contactRequest, a.scheduledAt.toISOString(), `${a.centerName}${a.travelerIds.length ? ` · ${a.travelerIds.length} أشخاص` : ""}`)) },
  issued: { label: "ملفات صدرت اليوم", group: "الإنجاز", rows: async (organizationId, { day }) => (await prisma.contactRequestDeliverable.findMany({ where: { publishedAt: { gte: day.start, lt: day.end }, supersededAt: null, contactRequest: { organizationId } }, select: { label: true, fileName: true, publishedAt: true, contactRequest: { select: name } }, orderBy: { publishedAt: "desc" } })).map((d) => row(d.contactRequest, d.publishedAt.toISOString(), d.label || d.fileName)) },
  completed: { label: "طلبات اكتملت خلال ٧ أيام", group: "الإنجاز", rows: (org, { last7 }) => requests(org, { outcome: "COMPLETED", closedAt: { gte: last7.start, lt: last7.end } }, "closedAt", { closedAt: "desc" }) },
  refunds: { label: "استردادات لم تُحوَّل", group: "المال", rows: async (organizationId) => (await prisma.ticketCase.findMany({ where: { organizationId, status: "REFUND_DUE" }, include: { contactRequest: { select: name } }, orderBy: { updatedAt: "asc" } })).map((c) => row(c.contactRequest, c.updatedAt.toISOString(), `${c.quote?.refundable ?? ""} ${c.quote?.currency ?? ""}`)) },
};
// Counted by the work board, and opened there.
const FROM_BOARD = { awaitingCustomer: "العمل", unassigned: "العمل", delayed: "العمل", awaitingIssuance: "العمل", awaitingPayment: "المال", paymentReview: "المال", flightDeadlines: "المواعيد" };

export async function managerOverview(organizationId, now = new Date()) {
  const when = periods(now);
  const [overview, open, closed, users, ...lists] = await Promise.all([
    operationsOverview({ organizationId, now }),
    prisma.contactRequest.groupBy({ by: ["assignedUserId"], where: { organizationId, status: { not: "CLOSED" } }, _count: { _all: true } }),
    prisma.contactRequest.groupBy({ by: ["assignedUserId"], where: { organizationId, outcome: "COMPLETED", closedAt: { gte: when.last7.start, lt: when.last7.end } }, _count: { _all: true } }),
    prisma.user.findMany({ where: { organizationId }, select: { id: true, fullName: true, branch: { select: { name: true } } } }),
    ...Object.values(LISTS).map((list) => list.rows(organizationId, when)),
  ]);
  const count = (rows, id) => rows.find((r) => r.assignedUserId === id)?._count._all || 0;
  const employees = users.map((u) => ({ id: u.id, name: u.fullName, branch: u.branch?.name || "بلا فرع", open: count(open, u.id), completed: count(closed, u.id) })).filter((u) => u.open || u.completed).sort((a, b) => b.open - a.open);
  const branches = new Map();
  for (const person of employees) {
    const branch = branches.get(person.branch) || { name: person.branch, open: 0, completed: 0, employees: 0 };
    branch.open += person.open; branch.completed += person.completed; branch.employees += 1;
    branches.set(person.branch, branch);
  }
  return {
    cards: [
      ...Object.entries(LISTS).map(([key, { label, group }], index) => ({ key, label, group, count: lists[index].length })),
      ...Object.entries(FROM_BOARD).map(([key, group]) => ({ key, label: BUCKETS[key], group, count: overview.totals[key], ...board(key) })),
    ],
    departments: overview.departments.map(({ key, name: label, open: n, delayed }) => ({ key, name: label, open: n, delayed })), employees, branches: [...branches.values()], at: now.toISOString(),
  };
}

const router = Router();
router.use(requireAuth, requireRole("SUPER_ADMIN", "ADMIN"));
router.get("/", async (req, res, next) => {
  try { res.set("Cache-Control", "private, no-store").json({ success: true, data: await managerOverview(req.user.organizationId) }); } catch (error) { next(error); }
});
router.get("/:key", async (req, res, next) => {
  try {
    const list = Object.hasOwn(LISTS, req.params.key) ? LISTS[req.params.key] : null;
    if (!list) return res.status(404).json({ success: false, message: "القائمة غير موجودة" });
    return res.set("Cache-Control", "private, no-store").json({ success: true, data: { label: list.label, rows: await list.rows(req.user.organizationId, periods()) } });
  } catch (error) { return next(error); }
});
export default router;
