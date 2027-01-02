// Ferry fares: by vessel, direction, class and the passenger's age on the
// travel date, optionally for one operator or one sailing. A fare row is never
// edited: a newer one takes over and a paid booking keeps its own price record.
import { z } from "zod";
import prisma from "../../config/database.js";
import { SUPPORTED_CURRENCIES } from "../../utils/enums.js";
import { parseDateOnly } from "../egypt-clearance/egypt-approval-rules.js";
import { DIRECTIONS, FERRY_CLASSES, dateValue, day } from "./ferry-catalog.js";

export const AGE_LABELS = Object.freeze({ adult: "بالغ", child: "طفل", infant: "رضيع" });

/** adult / child / infant on the travel date; null without a valid birth date. */
export function ageCategory(birthDate, travelDate, vessel) {
  const born = parseDateOnly(birthDate);
  const at = parseDateOnly(travelDate);
  if (!born || !at || birthDate > travelDate) return null;
  const age = at.year - born.year - (at.month < born.month || (at.month === born.month && at.day < born.day) ? 1 : 0);
  return age < vessel.infantBelow ? "infant" : age < vessel.adultFrom ? "child" : "adult";
}

const weight = (fare) => (fare.scheduleId ? 2 : 0) + (fare.operatorId ? 1 : 0);

/** The fare of one class on one sailing, from already loaded rows. */
export function pickFare(fares, sailing, classKey) {
  const date = day(sailing.travelDate);
  return fares
    .filter((f) => !f.endedAt && f.vesselId === sailing.vesselId && f.classKey === classKey && f.origin === sailing.origin && f.destination === sailing.destination
      && (!f.scheduleId || f.scheduleId === sailing.id) && (!f.operatorId || f.operatorId === sailing.operatorId)
      && day(f.validFrom) <= date && (!f.validTo || day(f.validTo) >= date))
    .sort((a, b) => weight(b) - weight(a) || b.createdAt - a.createdAt)[0] || null;
}

/** Price lines of these passengers, or null when any of them has no fare. */
export function fareLines(fare, categories, label) {
  if (!fare || !categories.length || categories.some((c) => !c || fare[c] === null || fare[c] === undefined)) return null;
  return {
    currency: fare.currency,
    lines: Object.keys(AGE_LABELS).filter((c) => categories.includes(c)).map((c) => ({ key: `FERRY_${c.toUpperCase()}`, label: `${label} — ${AGE_LABELS[c]}`, quantity: categories.filter((x) => x === c).length, unitPrice: fare[c] })),
  };
}

const amount = z.union([z.string().trim(), z.number()]).refine((v) => /^\d{1,9}(\.\d{1,2})?$/.test(String(v)), "مبلغ غير صحيح");
const date = z.string().refine((v) => Boolean(parseDateOnly(v)), "تاريخ غير صحيح");
export const fareBody = z.object({
  vesselId: z.string().min(1), operatorId: z.string().min(1).nullish(), scheduleId: z.string().min(1).nullish(),
  direction: z.enum(Object.keys(DIRECTIONS)), classKey: z.enum(Object.keys(FERRY_CLASSES)),
  adult: amount.refine((v) => Number(v) > 0, "سعر البالغ أكبر من صفر"), child: amount.nullish(), infant: amount.nullish(),
  currency: z.enum(SUPPORTED_CURRENCIES), validFrom: date, validTo: date.nullish(),
}).strict();

export async function setFare(input, { userId, organizationId }) {
  const vessel = await prisma.ferryVessel.findUnique({ where: { id: input.vesselId } });
  if (!vessel) return { error: "VESSEL_NOT_FOUND", message: "السفينة غير موجودة." };
  if (!vessel.classes.includes(input.classKey)) return { error: "CLASS_NOT_OFFERED", message: `«${FERRY_CLASSES[input.classKey]}» غير متاحة على ${vessel.name}.` };
  if (input.validTo && input.validTo < input.validFrom) return { error: "PERIOD_INVALID", message: "نهاية الفترة قبل بدايتها." };
  const { origin, destination } = DIRECTIONS[input.direction];
  if (input.operatorId && !(await prisma.ferryOperator.findUnique({ where: { id: input.operatorId } }))) return { error: "OPERATOR_NOT_FOUND", message: "الشركة غير موجودة." };
  if (input.scheduleId) {
    const sailing = await prisma.ferrySchedule.findUnique({ where: { id: input.scheduleId } });
    if (!sailing || sailing.vesselId !== vessel.id || sailing.origin !== origin) return { error: "SAILING_MISMATCH", message: "الرحلة لا تخص هذه السفينة والاتجاه." };
  }
  const fare = await prisma.$transaction(async (tx) => {
    const created = await tx.ferryFare.create({ data: {
      vesselId: vessel.id, operatorId: input.operatorId || null, scheduleId: input.scheduleId || null, origin, destination, classKey: input.classKey,
      adult: input.adult, child: input.child ?? null, infant: input.infant ?? null, currency: input.currency, validFrom: dateValue(input.validFrom), validTo: input.validTo ? dateValue(input.validTo) : null, createdByUserId: userId,
    } });
    await tx.activityLog.create({ data: { userId, organizationId, action: "FERRY_FARE_SET", entity: "FerryFare", entityId: created.id, newValue: { ...input, vessel: vessel.name } } });
    return created;
  });
  return { fare };
}

export async function endFare(id, { userId, organizationId, now = new Date() }) {
  return prisma.$transaction(async (tx) => {
    const ended = await tx.ferryFare.updateMany({ where: { id, endedAt: null }, data: { endedAt: now } });
    if (!ended.count) return (await tx.ferryFare.findUnique({ where: { id } })) ? { ended: false } : { error: "NOT_FOUND" };
    await tx.activityLog.create({ data: { userId, organizationId, action: "FERRY_FARE_ENDED", entity: "FerryFare", entityId: id } });
    return { ended: true };
  });
}
