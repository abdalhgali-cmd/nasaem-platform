// Owner decision 2027-01-02: an exact duplicate ACTIVE request is refused —
// same agency, same normalized passport number, same service (or service
// variant / visa type) and the same travel date (both absent counts as the
// same). A different date, a different service or a closed earlier request
// is a legitimate new application. A manager can allow one more with a
// written, expiring, audited exception that the next submission consumes.
//
// Runs inside the submission transaction. Each (agency, service, passport) is
// serialized with a transaction-scoped advisory lock, so two concurrent
// submissions for the same passport cannot both pass the check.
import prismaPackage from "@prisma/client";

const { Prisma } = prismaPackage;

export class DuplicateActiveRequest extends Error {
  constructor() {
    super("DUPLICATE_ACTIVE_REQUEST");
    this.code = "DUPLICATE_ACTIVE_REQUEST";
  }
}

export const normalizePassport = (value) => String(value || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
const dayOf = (date) => (date ? new Date(date).toISOString().slice(0, 10) : "none");

export function duplicateKey({ visaTypeId, serviceId, travelEntryDate }, passport) {
  return `${visaTypeId ? `V:${visaTypeId}` : `S:${serviceId}`}|${normalizePassport(passport)}|${dayOf(travelEntryDate)}`;
}

export async function guardDuplicateActive(tx, request, passports, { now = new Date() } = {}) {
  const { organizationId, serviceId, visaTypeId, travelEntryDate } = request;
  if (!serviceId && !visaTypeId) return;
  const numbers = [...new Set((passports || []).map(normalizePassport).filter(Boolean))].sort();
  if (!numbers.length) return;
  for (const number of numbers) {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`dup|${organizationId}|${visaTypeId || serviceId}|${number}`}))::text AS locked`;
  }
  const day = travelEntryDate ? dayOf(travelEntryDate) : null;
  const serviceMatch = visaTypeId ? Prisma.sql`cr."visaTypeId" = ${visaTypeId}` : Prisma.sql`cr."serviceId" = ${serviceId} AND cr."visaTypeId" IS NULL`;
  const dateMatch = day ? Prisma.sql`cr."travelEntryDate" = ${day}::date` : Prisma.sql`cr."travelEntryDate" IS NULL`;
  const rows = await tx.$queryRaw`
    SELECT DISTINCT regexp_replace(upper(t."passportNo"), '[^A-Z0-9]', '', 'g') AS passport
    FROM "ContactRequest" cr JOIN "Traveler" t ON t."contactRequestId" = cr.id
    WHERE cr."organizationId" = ${organizationId} AND cr.status <> 'CLOSED' AND ${serviceMatch} AND ${dateMatch}
      AND regexp_replace(upper(t."passportNo"), '[^A-Z0-9]', '', 'g') IN (${Prisma.join(numbers)})`;
  for (const { passport } of rows) {
    const key = duplicateKey(request, passport);
    const exception = await tx.duplicateRequestException.findFirst({
      where: { organizationId, key, usedAt: null, expiresAt: { gt: now } }, orderBy: { createdAt: "asc" },
    });
    if (!exception) throw new DuplicateActiveRequest();
    // Consumed by this submission only (rolled back with it on failure).
    const used = await tx.duplicateRequestException.updateMany({ where: { id: exception.id, usedAt: null }, data: { usedAt: now } });
    if (used.count !== 1) throw new DuplicateActiveRequest();
    request.consumedExceptions = [...(request.consumedExceptions || []), exception.id];
  }
}

// POST /api/contact-requests/duplicate-exceptions (managers): allow one more
// active request for this passport, service and travel date, for 48 hours.
import { z } from "zod";
import prisma from "../../config/database.js";

const exceptionInput = z.object({
  passportNo: z.string().trim().min(5).max(30),
  visaTypeId: z.string().min(1).optional(),
  serviceId: z.string().min(1).optional(),
  travelDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  reason: z.string().trim().min(10).max(500),
}).strict().refine((v) => Boolean(v.visaTypeId) !== Boolean(v.serviceId), "visaTypeId or serviceId");

export const EXCEPTION_TTL_MS = 48 * 60 * 60 * 1000;

export async function postDuplicateException(req, res, next) {
  try {
    const parsed = exceptionInput.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ success: false, message: "أدخل رقم الجواز والخدمة وسبباً واضحاً (١٠ أحرف على الأقل)" });
    const { passportNo, visaTypeId, serviceId, travelDate, reason } = parsed.data;
    const passport = normalizePassport(passportNo);
    const target = visaTypeId
      ? await prisma.visaType.findUnique({ where: { id: visaTypeId }, select: { id: true } })
      : await prisma.service.findUnique({ where: { id: serviceId }, select: { id: true } });
    if (!target || passport.length < 5) return res.status(404).json({ success: false, message: "الخدمة أو الجواز غير صحيح" });
    const { organizationId, id: userId } = req.user;
    const key = duplicateKey({ visaTypeId, serviceId, travelEntryDate: travelDate ? `${travelDate}T00:00:00.000Z` : null }, passport);
    const row = await prisma.$transaction(async (tx) => {
      const created = await tx.duplicateRequestException.create({ data: {
        organizationId, key, reason, createdById: userId, expiresAt: new Date(Date.now() + EXCEPTION_TTL_MS),
      } });
      await tx.activityLog.create({ data: { organizationId, userId, entity: "DuplicateRequestException", entityId: created.id,
        action: "DUPLICATE_EXCEPTION_GRANTED", newValue: { key, reason, expiresAt: created.expiresAt } } });
      return created;
    });
    res.status(201).json({ success: true, data: { id: row.id, expiresAt: row.expiresAt } });
  } catch (error) { next(error); }
}
