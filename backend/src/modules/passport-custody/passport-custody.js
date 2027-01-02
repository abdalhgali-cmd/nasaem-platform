// Physical passport custody (audit OPS-05, owner decision 2027-01-02).
// Every passport the office physically holds gets a record with an opaque
// token; the QR on the envelope encodes only "NSM-PC:<token>" — no name,
// passport number or request id — and resolving it needs a staff session of
// the same agency. Every move is an append-only event; the current holder,
// the request's assignee or a manager may move it; only managers mark it lost.
// Access (least privilege): managers see their agency; an employee sees the
// passports they hold or that belong to requests assigned to them; the
// finance role sees none.
import crypto from "node:crypto";
import QRCode from "qrcode";
import { Router } from "express";
import { z } from "zod";
import prisma from "../../config/database.js";
import { requireAuth, requireRole } from "../../middleware/auth.middleware.js";
import { createNotification } from "../../utils/notifications.js";

export const STATUSES = Object.freeze({ IN_OFFICE: "في المكتب", WITH_EMPLOYEE: "مع موظف", AT_PROVIDER: "لدى الجهة (سفارة/قنصلية/مكتب)", RETURNED: "سُلِّم للعميل", LOST: "مفقود" });
const OPEN = ["IN_OFFICE", "WITH_EMPLOYEE", "AT_PROVIDER"];
const MANAGERS = ["SUPER_ADMIN", "ADMIN"];
// Alert thresholds: a passport held by one employee, or left at a provider.
export const ALERT_AFTER_MS = { WITH_EMPLOYEE: 3 * 86_400_000, AT_PROVIDER: 14 * 86_400_000 };
const QR_PREFIX = "NSM-PC:";

const isManager = (user) => MANAGERS.includes(user.role);
const newToken = () => crypto.randomBytes(18).toString("base64url");
const fail = (status, message, code) => Object.assign(new Error(message), { status, code });

const SELECT = {
  id: true, token: true, status: true, location: true, receivedAt: true, lastMovedAt: true, closedAt: true, contactRequestId: true, travelerId: true,
  holder: { select: { id: true, fullName: true } },
  traveler: { select: { fullName: true } },
  contactRequest: { select: { assignedUserId: true, status: true } },
};

function visibleWhere(user) {
  const base = { organizationId: user.organizationId };
  if (isManager(user)) return base;
  return { ...base, OR: [{ holderUserId: user.id }, { contactRequest: { assignedUserId: user.id } }] };
}

function canMove(user, custody) {
  return isManager(user) || custody.holderUserId === user.id || custody.contactRequest?.assignedUserId === user.id;
}

const present = (c) => ({
  id: c.id, status: c.status, statusLabel: STATUSES[c.status], location: c.location, receivedAt: c.receivedAt, lastMovedAt: c.lastMovedAt, closedAt: c.closedAt,
  contactRequestId: c.contactRequestId, travelerId: c.travelerId, travelerName: c.traveler?.fullName || null, holder: c.holder || null,
});

async function logEvent(tx, custody, { action, toStatus, toHolderId = null, location = null, note = null, byUserId }) {
  await tx.passportCustodyEvent.create({ data: { custodyId: custody.id, action, fromStatus: custody.status, toStatus, fromHolderId: custody.holderUserId, toHolderId, location, note, byUserId } });
  await tx.activityLog.create({ data: { organizationId: custody.organizationId, userId: byUserId, entity: "PassportCustody", entityId: custody.id, action: `PASSPORT_${action}`,
    oldValue: { status: custody.status, holderUserId: custody.holderUserId }, newValue: { status: toStatus, holderUserId: toHolderId, location } } });
}

const receiveSchema = z.object({ travelerId: z.string().min(1), location: z.string().trim().min(2).max(120) });
export async function receivePassport(user, input) {
  const { travelerId, location } = receiveSchema.parse(input);
  return prisma.$transaction(async (tx) => {
    const traveler = await tx.traveler.findFirst({ where: { id: travelerId, contactRequest: { organizationId: user.organizationId } },
      select: { id: true, contactRequestId: true, contactRequest: { select: { assignedUserId: true, status: true } } } });
    if (!traveler) throw fail(404, "المسافر غير موجود");
    if (!isManager(user) && traveler.contactRequest.assignedUserId !== user.id) throw fail(403, "يستلم الجواز الموظف المسند إليه الطلب أو المدير", "NOT_ASSIGNEE");
    const open = await tx.passportCustody.findFirst({ where: { travelerId, closedAt: null }, select: { id: true } });
    if (open) throw fail(409, "جواز هذا المسافر مسجل في العهدة مسبقًا", "ALREADY_IN_CUSTODY");
    const custody = await tx.passportCustody.create({ data: { organizationId: user.organizationId, contactRequestId: traveler.contactRequestId, travelerId,
      token: newToken(), status: "IN_OFFICE", location, receivedById: user.id } });
    await logEvent(tx, { ...custody, status: null, holderUserId: null }, { action: "RECEIVED", toStatus: "IN_OFFICE", location, byUserId: user.id });
    return custody;
  });
}

const moveSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("WITH_EMPLOYEE"), toUserId: z.string().min(1), note: z.string().trim().max(500).optional() }),
  z.object({ status: z.literal("IN_OFFICE"), location: z.string().trim().min(2).max(120), note: z.string().trim().max(500).optional() }),
  z.object({ status: z.literal("AT_PROVIDER"), location: z.string().trim().min(2).max(120), note: z.string().trim().max(500).optional() }),
  z.object({ status: z.literal("RETURNED"), note: z.string().trim().min(3).max(500) }),
  z.object({ status: z.literal("LOST"), note: z.string().trim().min(10).max(500) }),
]);

export async function movePassport(user, id, input) {
  const move = moveSchema.parse(input);
  const result = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "PassportCustody" WHERE id = ${id} AND "organizationId" = ${user.organizationId} FOR UPDATE`;
    const custody = await tx.passportCustody.findFirst({ where: { id, organizationId: user.organizationId }, include: { contactRequest: { select: { assignedUserId: true } } } });
    if (!custody) throw fail(404, "السجل غير موجود");
    if (custody.closedAt) throw fail(409, "أُغلق هذا السجل", "CLOSED");
    if (!canMove(user, custody)) throw fail(403, "ينقل الجواز حامله الحالي أو الموظف المسند أو المدير", "NOT_HOLDER");
    if (move.status === "LOST" && !isManager(user)) throw fail(403, "يسجل المدير فقد الجواز", "MANAGER_ONLY");
    let toHolderId = null;
    if (move.status === "WITH_EMPLOYEE") {
      const target = await tx.user.findFirst({ where: { id: move.toUserId, organizationId: user.organizationId, status: "ACTIVE", role: { in: ["EMPLOYEE", ...MANAGERS] } }, select: { id: true } });
      if (!target) throw fail(400, "الموظف المستلم غير موجود في وكالتك", "BAD_TARGET");
      toHolderId = target.id;
    }
    const closed = ["RETURNED", "LOST"].includes(move.status);
    const location = move.location || null;
    await logEvent(tx, custody, { action: move.status === "WITH_EMPLOYEE" ? "HANDED" : move.status, toStatus: move.status, toHolderId, location, note: move.note || null, byUserId: user.id });
    const updated = await tx.passportCustody.update({ where: { id }, data: { status: move.status, holderUserId: toHolderId, location, lastMovedAt: new Date(), alertedAt: null, closedAt: closed ? new Date() : null } });
    return { updated, custody, toHolderId };
  });
  if (result.toHolderId && result.toHolderId !== user.id) {
    await createNotification({ userId: result.toHolderId, contactRequestId: result.custody.contactRequestId, type: "PASSPORT_HANDED", title: "استلمت جوازًا في عهدتك", message: "سُجّل جواز في عهدتك. امسح رمز الظرف لتأكيد مكانه." }).catch(() => {});
  }
  if (result.updated.status === "LOST") await notifyManagers(user.organizationId, { contactRequestId: result.custody.contactRequestId, type: "PASSPORT_LOST", title: "تسجيل فقد جواز", message: "سُجّل جواز مفقودًا. راجع السجل." });
  return result.updated;
}

async function notifyManagers(organizationId, data) {
  const managers = await prisma.user.findMany({ where: { organizationId, role: { in: MANAGERS }, status: "ACTIVE" }, select: { id: true } });
  await Promise.all(managers.map((m) => createNotification({ ...data, userId: m.id }).catch(() => {})));
}

/** Passports held too long by one employee or at a provider, and passports
 * still held for a closed request: one alert per stay (alertedAt). */
export async function alertStaleCustody({ now = new Date(), limit = 100 } = {}) {
  const rows = await prisma.passportCustody.findMany({
    where: { closedAt: null, alertedAt: null, OR: [
      { status: "WITH_EMPLOYEE", lastMovedAt: { lt: new Date(now.getTime() - ALERT_AFTER_MS.WITH_EMPLOYEE) } },
      { status: "AT_PROVIDER", lastMovedAt: { lt: new Date(now.getTime() - ALERT_AFTER_MS.AT_PROVIDER) } },
      { contactRequest: { status: "CLOSED" } },
    ] },
    take: limit, select: { id: true, organizationId: true, contactRequestId: true, holderUserId: true, status: true },
  });
  let alerted = 0;
  for (const row of rows) {
    const claimed = await prisma.passportCustody.updateMany({ where: { id: row.id, alertedAt: null, closedAt: null }, data: { alertedAt: now } });
    if (!claimed.count) continue;
    alerted += 1;
    const data = { contactRequestId: row.contactRequestId, type: "PASSPORT_CUSTODY_OVERDUE", title: "جواز في العهدة يحتاج متابعة", message: `جواز بحالة «${STATUSES[row.status]}» منذ مدة طويلة أو طلبه مغلق.` };
    await notifyManagers(row.organizationId, data);
    if (row.holderUserId) await createNotification({ ...data, userId: row.holderUserId }).catch(() => {});
  }
  return { alerted };
}

let timer = null;
export function startPassportCustodyWorker({ intervalMs = 60 * 60_000 } = {}) {
  if (timer) return;
  timer = setInterval(() => { alertStaleCustody().catch((e) => console.error("[passport-custody] alert failed", e?.message)); }, intervalMs);
  timer.unref?.();
}

// ---- HTTP ----
const router = Router();
const staff = [requireAuth, requireRole("SUPER_ADMIN", "ADMIN", "EMPLOYEE")];
const send = (fn) => async (req, res, next) => {
  try { await fn(req, res); } catch (error) {
    if (error instanceof z.ZodError) return res.status(400).json({ success: false, message: "بيانات غير صحيحة", errors: error.flatten() });
    if (error.status) return res.status(error.status).json({ success: false, code: error.code, message: error.message });
    next(error);
  }
};

router.get("/", ...staff, send(async (req, res) => {
  const where = visibleWhere(req.user);
  if (req.query.requestId) where.contactRequestId = String(req.query.requestId);
  if (req.query.open !== "false") where.closedAt = null;
  if (req.query.status && STATUSES[req.query.status]) where.status = req.query.status;
  const rows = await prisma.passportCustody.findMany({ where, select: SELECT, orderBy: { lastMovedAt: "desc" }, take: 200 });
  res.set("Cache-Control", "private, no-store").json({ success: true, data: rows.map(present) });
}));

// Resolve a scanned QR. Same agency only; out of scope → 404 (no existence leak).
router.get("/scan/:code", ...staff, send(async (req, res) => {
  const token = String(req.params.code).replace(QR_PREFIX, "");
  const row = await prisma.passportCustody.findFirst({ where: { ...visibleWhere(req.user), token }, select: SELECT });
  if (!row) return res.status(404).json({ success: false, message: "الرمز غير معروف أو خارج صلاحيتك" });
  res.set("Cache-Control", "private, no-store").json({ success: true, data: present(row) });
}));

// Who a passport can be handed to: active staff of the same agency (names only).
router.get("/staff", ...staff, send(async (req, res) => {
  const rows = await prisma.user.findMany({ where: { organizationId: req.user.organizationId, status: "ACTIVE", role: { in: ["EMPLOYEE", ...MANAGERS] } },
    select: { id: true, fullName: true }, orderBy: { fullName: "asc" }, take: 300 });
  res.set("Cache-Control", "private, no-store").json({ success: true, data: rows });
}));

router.get("/:id/history", ...staff, send(async (req, res) => {
  const row = await prisma.passportCustody.findFirst({ where: { ...visibleWhere(req.user), id: req.params.id }, select: { id: true } });
  if (!row) return res.status(404).json({ success: false, message: "السجل غير موجود" });
  const events = await prisma.passportCustodyEvent.findMany({ where: { custodyId: row.id }, orderBy: { createdAt: "asc" } });
  res.set("Cache-Control", "private, no-store").json({ success: true, data: events });
}));

router.get("/:id/qr.svg", ...staff, send(async (req, res) => {
  const row = await prisma.passportCustody.findFirst({ where: { ...visibleWhere(req.user), id: req.params.id, closedAt: null }, select: { token: true } });
  if (!row) return res.status(404).json({ success: false, message: "السجل غير موجود" });
  const svg = await QRCode.toString(`${QR_PREFIX}${row.token}`, { type: "svg", errorCorrectionLevel: "M", margin: 2 });
  res.set("Cache-Control", "private, no-store").type("image/svg+xml").send(svg);
}));

router.post("/", ...staff, send(async (req, res) => {
  const row = await receivePassport(req.user, req.body || {});
  res.status(201).json({ success: true, data: { id: row.id, status: row.status } });
}));

router.post("/:id/move", ...staff, send(async (req, res) => {
  const row = await movePassport(req.user, req.params.id, req.body || {});
  res.json({ success: true, data: { id: row.id, status: row.status } });
}));

export default router;
