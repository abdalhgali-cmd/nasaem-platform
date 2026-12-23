// Vessels and their sailings.
import { z } from "zod";
import prisma from "../../config/database.js";
import { parseDateOnly, todayInKhartoum } from "../egypt-clearance/egypt-approval-rules.js";
import { BOOKABLE_STATUSES, DIRECTIONS, FERRY_CLASSES, SAILING_STATUS, TIME, dateValue, day, directionOf } from "./ferry-catalog.js";
import { pickFare } from "./ferry-fares.js";

const time = z.string().trim().refine((v) => !v || TIME.test(v), "الوقت بصيغة 24 ساعة، مثل 18:30").nullish().transform((v) => v || null);
const text = (max) => z.string().trim().max(max).nullish().transform((v) => v || null);
const classKeys = z.array(z.enum(Object.keys(FERRY_CLASSES)));

export const sailingBody = z.object({
  vesselId: z.string().min(1), operatorId: z.string().min(1), direction: z.enum(Object.keys(DIRECTIONS)),
  date: z.string().refine((v) => Boolean(parseDateOnly(v)), "تاريخ غير صحيح"),
  arriveBy: time, departureTime: time, arrivalTime: time, notes: text(500),
}).strict();
export const sailingPatch = z.object({
  date: sailingBody.shape.date.optional(), arriveBy: time.optional(), departureTime: time.optional(), arrivalTime: time.optional(), notes: text(500).optional(),
  status: z.enum(Object.keys(SAILING_STATUS)).optional(), closedClasses: classKeys.optional(), active: z.boolean().optional(),
}).strict();
export const vesselBody = z.object({
  name: z.string().trim().min(2).max(80), nameEn: text(80), classes: classKeys.min(1, "اختر درجة واحدة على الأقل"), groupTicket: z.boolean(),
  infantBelow: z.coerce.number().int().min(0).max(17), adultFrom: z.coerce.number().int().min(1).max(18), changeTerms: text(1000), cancelTerms: text(1000), active: z.boolean(),
}).strict().refine((v) => v.infantBelow < v.adultFrom, "عمر الرضيع يجب أن يكون أقل من عمر البالغ");

export const SAILING_INCLUDE = Object.freeze({ vessel: true, operator: { select: { id: true, name: true } } });
const audit = (tx, { userId, organizationId }, action, entity, entityId, values) => tx.activityLog.create({ data: { userId, organizationId, action, entity, entityId, ...values } });
const DUPLICATE = { error: "SAILING_EXISTS", message: "لهذه السفينة رحلة مسجلة في التاريخ والاتجاه نفسيهما." };

export function sailingView(s) {
  return {
    id: s.id, vesselId: s.vesselId, vessel: s.vessel?.name || null, operatorId: s.operatorId, operator: s.operator?.name || null, direction: directionOf(s), origin: s.origin, destination: s.destination,
    date: day(s.travelDate), arriveBy: s.arriveBy, departureTime: s.departureTime, arrivalTime: s.arrivalTime, status: s.status, statusText: SAILING_STATUS[s.status] || s.status, notes: s.notes,
    active: s.active, classes: (s.vessel?.classes || []).map((key) => ({ key, label: FERRY_CLASSES[key], open: !s.closedClasses.includes(key) })),
  };
}

/** Published sailings a customer may book now, with their open classes and fares. */
export async function bookableSailings({ db = prisma, now = new Date() } = {}) {
  const today = dateValue(todayInKhartoum(now));
  const rows = await db.ferrySchedule.findMany({
    where: { active: true, vesselId: { not: null }, vessel: { active: true }, operator: { active: true }, status: { in: [...BOOKABLE_STATUSES] }, travelDate: { gt: today } },
    orderBy: [{ travelDate: "asc" }, { departureTime: "asc" }], take: 200, include: SAILING_INCLUDE,
  });
  if (!rows.length) return [];
  const fares = await db.ferryFare.findMany({ where: { endedAt: null, vesselId: { in: [...new Set(rows.map((r) => r.vesselId))] } } });
  return rows.map((row) => ({ ...row, direction: directionOf(row), open: row.vessel.classes.filter((key) => !row.closedClasses.includes(key)).map((key) => ({ key, fare: pickFare(fares, row, key) })) }))
    .filter((row) => row.direction && row.open.length);
}

export async function createSailing(input, actor, db = null) {
  const run = async (tx) => {
    const [vessel, operator] = await Promise.all([tx.ferryVessel.findUnique({ where: { id: input.vesselId } }), tx.ferryOperator.findUnique({ where: { id: input.operatorId } })]);
    if (!vessel || !operator) return { error: "VESSEL_OR_OPERATOR_NOT_FOUND", message: "اختر السفينة والشركة من القائمة." };
    const { origin, destination } = DIRECTIONS[input.direction];
    const where = { vesselId: vessel.id, origin, destination, travelDate: dateValue(input.date) };
    if (await tx.ferrySchedule.findFirst({ where, select: { id: true } })) return DUPLICATE;
    const sailing = await tx.ferrySchedule.create({ data: { ...where, operatorId: operator.id, arriveBy: input.arriveBy, departureTime: input.departureTime, arrivalTime: input.arrivalTime, notes: input.notes, basePrice: 0 }, include: SAILING_INCLUDE });
    await audit(tx, actor, "FERRY_SAILING_CREATED", "FerrySchedule", sailing.id, { newValue: sailingView(sailing) });
    return { sailing };
  };
  if (db) return run(db);
  return prisma.$transaction(run).catch((error) => { if (error?.code === "P2002") return DUPLICATE; throw error; });
}

/** Changing a sailing tells nobody by itself: staff write the message. */
export async function updateSailing(id, input, actor) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "FerrySchedule" WHERE id = ${id} FOR UPDATE`;
    const before = await tx.ferrySchedule.findFirst({ where: { id, vesselId: { not: null } }, include: SAILING_INCLUDE });
    if (!before) return { error: "NOT_FOUND" };
    if (input.closedClasses?.some((key) => !before.vessel.classes.includes(key))) return { error: "CLASS_NOT_OFFERED", message: "درجة غير متاحة على هذه السفينة." };
    const { date, ...fields } = input;
    const sailing = await tx.ferrySchedule.update({ where: { id }, data: { ...fields, ...(date ? { travelDate: dateValue(date) } : {}) }, include: SAILING_INCLUDE });
    await audit(tx, actor, "FERRY_SAILING_UPDATED", "FerrySchedule", id, { oldValue: sailingView(before), newValue: sailingView(sailing) });
    return { sailing, booked: await tx.contactRequest.count({ where: { ferryScheduleId: id, OR: [{ outcome: null }, { outcome: "COMPLETED" }] } }) };
  }).catch((error) => { if (error?.code === "P2002") return DUPLICATE; throw error; });
}

export async function listSailings({ from, to }) {
  const rows = await prisma.ferrySchedule.findMany({
    where: { vesselId: { not: null }, travelDate: { ...(from ? { gte: dateValue(from) } : {}), ...(to ? { lte: dateValue(to) } : {}) } },
    orderBy: [{ travelDate: "asc" }, { departureTime: "asc" }], take: 300, include: { ...SAILING_INCLUDE, _count: { select: { requests: true, messages: true } } },
  });
  return rows.map((row) => ({ ...sailingView(row), requests: row._count.requests, messages: row._count.messages }));
}

export async function saveVessel(id, input, actor) {
  return prisma.$transaction(async (tx) => {
    const before = id ? await tx.ferryVessel.findUnique({ where: { id } }) : null;
    if (id && !before) return { error: "NOT_FOUND" };
    const vessel = id ? await tx.ferryVessel.update({ where: { id }, data: input }) : await tx.ferryVessel.create({ data: { ...input, key: `VESSEL_${Date.now().toString(36).toUpperCase()}` } });
    await audit(tx, actor, id ? "FERRY_VESSEL_UPDATED" : "FERRY_VESSEL_CREATED", "FerryVessel", vessel.id, { ...(before ? { oldValue: before } : {}), newValue: vessel });
    return { vessel };
  });
}
