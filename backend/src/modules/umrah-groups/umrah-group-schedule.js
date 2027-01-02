// The shared program of an Umrah group and «تحديث مواعيد الفوج».
//
// A postponement moves dates and times only: the orders, packages, prices,
// hotels and services stay exactly as agreed, nobody applies again and no
// charge is added. The schedule before and after is kept, every customer of
// the group is told, and whatever a supplier had confirmed has to be
// confirmed again — our calendar is not their reservation.
import { z } from "zod";
import prisma from "../../config/database.js";
import { notifyRequestCustomer } from "../../utils/notifications.js";
import { queueRequestWhatsApp } from "../customer-messages/request-events.js";
import { isUmrahRequest } from "../umrah/umrah-delivery.js";
import { umrahObligations } from "../umrah/umrah-packages.js";
import { auditInTransaction, refuseWith, withLockedRequest } from "../contact-request-workflow/workflow-lock.js";

export const EVENT_KINDS = Object.freeze({
  GATHERING: "التجمع", ARRIVE_BY: "موعد الحضور", DEPARTURE: "المغادرة", ARRIVAL: "الوصول", RECEPTION: "الاستقبال في جدة",
  HOTEL_TRANSFER: "النقل إلى الفندق", ACCOMMODATION: "السكن", UMRAH: "أداء العمرة", LOCAL_TRANSPORT: "النقل الداخلي", VISIT: "زيارة", RETURN: "العودة", OTHER: "أخرى",
});
export const SUPPLIER_ITEMS = Object.freeze({ TRANSPORT: "الناقل", HOTEL_MAKKAH: "فندق مكة", HOTEL_MADINAH: "فندق المدينة", GROUND_TRANSPORT: "النقل الداخلي", OTHER: "أخرى" });
export const CAUSES = Object.freeze({ AGENCY: "الوكالة", SUPPLIER: "الناقل أو المورد", AUTHORITY: "الجهات الرسمية", OTHER: "سبب آخر" });

const moment = z.string().datetime({ offset: true }).transform((value) => new Date(value));
const text = (max) => z.string().trim().max(max).nullish().transform((value) => value || null);
const mapUrl = z.string().trim().max(500).nullish().transform((value) => value || null).refine((value) => value === null || /^https:\/\/(www\.google\.[a-z.]+\/maps|maps\.google\.[a-z.]+|maps\.app\.goo\.gl|goo\.gl\/maps|www\.openstreetmap\.org)/.test(value), "رابط خرائط غير صحيح");

export const eventsBody = z.object({ events: z.array(z.object({
  kind: z.enum(Object.keys(EVENT_KINDS)), title: z.string().trim().min(2).max(160), startsAt: moment, endsAt: moment.nullish().transform((v) => v ?? null), place: text(200), mapUrl, notes: text(500),
}).strict().refine((event) => !event.endsAt || event.endsAt >= event.startsAt, "نهاية الحدث قبل بدايته")).max(100) }).strict();

// Times only (strict): a hotel, a price or a package cannot ride along.
export const scheduleBody = z.object({
  departureAt: moment.optional(), returnAt: moment.nullish(),
  events: z.array(z.object({ id: z.string().min(1).max(60), startsAt: moment, endsAt: moment.nullish() }).strict()).max(100).default([]),
  reason: z.string().trim().min(5, "اكتب سبب التغيير (5 أحرف على الأقل)؛ يظهر للعملاء.").max(300),
  causedBy: z.enum(Object.keys(CAUSES)),
  postponed: z.boolean().default(false),
}).strict();

export const supplierBody = z.object({ item: z.enum(Object.keys(SUPPLIER_ITEMS)), supplier: z.string().trim().min(2).max(120), reference: text(80), status: z.enum(["REQUESTED", "CONFIRMED", "DECLINED"]).default("REQUESTED"), note: text(300) }).strict();

const refusal = (status, code, message) => ({ status, code, message });
const NOT_FOUND = refusal(404, "GROUP_NOT_FOUND", "الفوج غير موجود.");
const snapshot = (group) => ({ departureAt: group.departureAt, returnAt: group.returnAt, events: group.events.map(({ id, title, startsAt, endsAt }) => ({ id, title, startsAt, endsAt })) });
const outOfOrder = (departureAt, returnAt) => Boolean(departureAt && returnAt && returnAt < departureAt);
const groupKind = (request) => (isUmrahRequest(request) && !request.visaTypeId ? umrahObligations(request).kind : null);

async function lockedGroup(tx, id, organizationId) {
  await tx.$queryRaw`SELECT id FROM "UmrahGroup" WHERE id = ${id} FOR UPDATE`;
  return tx.umrahGroup.findFirst({ where: { id, organizationId }, include: { events: { orderBy: { startsAt: "asc" } } } });
}
const audit = (tx, userId, group, action, values) => tx.activityLog.create({ data: { userId, organizationId: group.organizationId, action, entity: "UmrahGroup", entityId: group.id, ...values } });

/** Replaces the program of a group customers do not see yet. */
export async function saveProgram(id, organizationId, { events }, userId) {
  return prisma.$transaction(async (tx) => {
    const group = await lockedGroup(tx, id, organizationId);
    if (!group) return { refusal: NOT_FOUND };
    if (group.publishedAt) return { refusal: refusal(409, "GROUP_PUBLISHED", "البرنامج منشور للعملاء. غيّر المواعيد من «تحديث مواعيد الفوج».") };
    await tx.umrahGroupEvent.deleteMany({ where: { groupId: id } });
    await tx.umrahGroupEvent.createMany({ data: events.map((event) => ({ groupId: id, ...event })) });
    await audit(tx, userId, group, "UMRAH_GROUP_PROGRAM_SAVED", { newValue: { events: events.length } });
    return { ok: true };
  });
}

export async function publishGroup(id, organizationId, userId, now = new Date()) {
  const result = await prisma.$transaction(async (tx) => {
    const group = await lockedGroup(tx, id, organizationId);
    if (!group) return { refusal: NOT_FOUND };
    if (group.publishedAt) return { group, already: true };
    if (!group.mode || !group.departureAt || !group.events.length) return { refusal: refusal(409, "PROGRAM_INCOMPLETE", "حدّد وسيلة السفر وموعد المغادرة وأضف البرنامج قبل النشر.") };
    await tx.umrahGroup.update({ where: { id }, data: { status: "PUBLISHED", publishedAt: now } });
    await audit(tx, userId, group, "UMRAH_GROUP_PUBLISHED", {});
    return { group };
  });
  if (result.group && !result.already) result.notified = await tellGroup(result.group, `published`, { title: "برنامج فوجك جاهز", message: `نُشر برنامج فوج «${result.group.name}». راجع المواعيد في «رحلتي إلى الحرمين».` });
  return result;
}

/** «تحديث مواعيد الفوج». */
export async function updateGroupSchedule(id, organizationId, input, userId) {
  const result = await prisma.$transaction(async (tx) => {
    const group = await lockedGroup(tx, id, organizationId);
    if (!group) return { refusal: NOT_FOUND };
    if (group.status === "COMPLETED") return { refusal: refusal(409, "GROUP_COMPLETED", "انتهى هذا الفوج؛ لا تُعدَّل مواعيده.") };
    const unknown = input.events.filter((event) => !group.events.some((own) => own.id === event.id));
    if (unknown.length) return { refusal: refusal(409, "EVENT_NOT_FOUND", "تغيّر البرنامج منذ فتحه؛ حدّث الصفحة.") };
    const departureAt = input.departureAt ?? group.departureAt;
    const returnAt = input.returnAt === undefined ? group.returnAt : input.returnAt;
    if (outOfOrder(departureAt, returnAt)) return { refusal: refusal(400, "RETURN_BEFORE_DEPARTURE", "موعد العودة قبل موعد المغادرة.") };
    for (const event of input.events) if (event.endsAt && event.endsAt < event.startsAt) return { refusal: refusal(400, "EVENT_TIMES_INVALID", "نهاية أحد مواعيد البرنامج قبل بدايته.") };

    const before = snapshot(group);
    for (const event of input.events) await tx.umrahGroupEvent.update({ where: { id: event.id }, data: { startsAt: event.startsAt, ...(event.endsAt !== undefined ? { endsAt: event.endsAt } : {}) } });
    const updated = await tx.umrahGroup.update({
      where: { id },
      data: { departureAt, returnAt, travelDate: departureAt, ...(input.postponed ? { status: "POSTPONED" } : {}) },
      include: { events: { orderBy: { startsAt: "asc" } } },
    });
    const after = snapshot(updated);
    if (JSON.stringify(before) === JSON.stringify(after)) return { refusal: refusal(409, "SCHEDULE_UNCHANGED", "لم تتغيّر أي مواعيد.") };
    const version = (await tx.umrahGroupScheduleChange.count({ where: { groupId: id } })) + 1;
    const change = await tx.umrahGroupScheduleChange.create({ data: { groupId: id, version, reason: input.reason, causedBy: input.causedBy, postponed: input.postponed, previous: before, updated: after, changedByUserId: userId } });
    const reconfirm = await tx.umrahGroupSupplier.updateMany({ where: { groupId: id, status: "CONFIRMED" }, data: { status: "RECONFIRM", confirmedAt: null } });
    await audit(tx, userId, group, "UMRAH_GROUP_SCHEDULE_UPDATED", { oldValue: before, newValue: { ...after, reason: input.reason, causedBy: input.causedBy, postponed: input.postponed, version } });
    return { group: updated, change, suppliersToReconfirm: reconfirm.count };
  });
  // Customers hear of it only once the program has been shown to them.
  if (result.change && result.group.publishedAt) {
    result.notified = await tellGroup(result.group, `schedule-${result.change.version}`, {
      title: input.postponed ? "تأجيل موعد فوجك" : "تحديث مواعيد فوجك",
      message: `${input.postponed ? "أُجّل" : "تغيّرت مواعيد"} فوج «${result.group.name}». المغادرة الآن ${khartoum(result.group.departureAt)}. السبب: ${input.reason}. طلبك وباقتك كما هما، ولا رسوم إضافية بسبب هذا التغيير.`,
    });
  }
  return result;
}

const khartoum = (date) => (date ? new Intl.DateTimeFormat("ar-EG-u-nu-latn", { timeZone: "Africa/Khartoum", day: "numeric", month: "long", year: "numeric", hour: "numeric", minute: "2-digit" }).format(date) : "تُحدد لاحقًا");

async function tellGroup(group, ref, { title, message }) {
  const requests = await prisma.contactRequest.findMany({ where: { umrahGroupId: group.id, status: { not: "CLOSED" } }, select: { id: true, customerId: true } });
  for (const request of requests) {
    await notifyRequestCustomer(request, { title, message, type: "UMRAH_GROUP_SCHEDULE" }).catch(() => {});
    await queueRequestWhatsApp(request.id, "UMRAH_GROUP", message, { ref: `${group.id}:${ref}` });
  }
  return requests.length;
}

/** Adds a package request (all its pilgrims) to a group, or removes it with null. */
export async function setRequestGroup(requestId, organizationId, groupId, userId) {
  const result = await withLockedRequest(requestId, { organizationId }, async (tx, request) => {
    if (request.status === "CLOSED") refuseWith(refusal(409, "REQUEST_CLOSED", "الطلب مغلق."));
    const kind = groupKind(request);
    if (kind !== "AIR" && kind !== "SEA") refuseWith(refusal(409, "GROUP_NOT_APPLICABLE", "الأفواج لباقات العمرة بالطيران والبحر فقط."));
    let group = null;
    if (groupId) {
      group = await lockedGroup(tx, groupId, organizationId);
      if (!group) refuseWith(NOT_FOUND);
      if (group.status === "COMPLETED") refuseWith(refusal(409, "GROUP_COMPLETED", "انتهى هذا الفوج."));
      if (group.mode && group.mode !== kind) refuseWith(refusal(409, "GROUP_MODE_MISMATCH", `هذا الفوج ${group.mode === "AIR" ? "بالطيران" : "بالبحر"} والباقة ${kind === "AIR" ? "بالطيران" : "بالبحر"}.`));
    }
    const previous = request.umrahGroupId ?? null;
    if (previous === (groupId || null)) return { request, group, unchanged: true };
    await tx.contactRequest.update({ where: { id: requestId }, data: { umrahGroupId: groupId || null } });
    await auditInTransaction(tx, { userId, action: "UMRAH_GROUP_ASSIGNED", entityId: requestId, organizationId, oldValue: { groupId: previous }, newValue: { groupId: groupId || null, pilgrims: request.travelers.length } });
    return { request, group };
  });
  if (result.group?.publishedAt && !result.unchanged) {
    const message = `أُضيف طلبك إلى فوج «${result.group.name}». المغادرة ${khartoum(result.group.departureAt)}. راجع البرنامج في «رحلتي إلى الحرمين».`;
    await notifyRequestCustomer(result.request, { title: "فوج العمرة", message, type: "UMRAH_GROUP_SCHEDULE" }).catch(() => {});
    await queueRequestWhatsApp(requestId, "UMRAH_GROUP", message, { ref: `${result.group.id}:joined` });
  }
  return result;
}

export async function saveSupplier(groupId, organizationId, supplierId, input, userId, now = new Date()) {
  return prisma.$transaction(async (tx) => {
    const group = await lockedGroup(tx, groupId, organizationId);
    if (!group) return { refusal: NOT_FOUND };
    // A confirmation is something the supplier gave us: it has a reference.
    if (input.status === "CONFIRMED" && !input.reference) return { refusal: refusal(400, "REFERENCE_REQUIRED", "أدخل رقم تأكيد المورد.") };
    const data = { ...input, confirmedAt: input.status === "CONFIRMED" ? now : null, updatedByUserId: userId };
    if (supplierId && !(await tx.umrahGroupSupplier.findFirst({ where: { id: supplierId, groupId } }))) return { refusal: refusal(404, "SUPPLIER_NOT_FOUND", "سجل المورد غير موجود.") };
    const supplier = supplierId ? await tx.umrahGroupSupplier.update({ where: { id: supplierId }, data }) : await tx.umrahGroupSupplier.create({ data: { groupId, ...data } });
    await audit(tx, userId, group, "UMRAH_GROUP_SUPPLIER_UPDATED", { newValue: { supplierId: supplier.id, item: supplier.item, supplier: supplier.supplier, status: supplier.status, reference: supplier.reference } });
    return { supplier };
  });
}

/** What the group's customers see: dates, program and the last change. Suppliers stay internal. */
export const CUSTOMER_GROUP_SELECT = Object.freeze({
  name: true, code: true, status: true, mode: true, departureAt: true, returnAt: true, publishedAt: true,
  events: { select: { kind: true, title: true, startsAt: true, endsAt: true, place: true, mapUrl: true, notes: true }, orderBy: { startsAt: "asc" } },
  changes: { select: { reason: true, postponed: true, previous: true, createdAt: true }, orderBy: { version: "desc" }, take: 1 },
});
export function customerGroupView(group) {
  if (!group?.publishedAt) return null;
  const change = group.changes?.[0];
  return {
    name: group.name, code: group.code, mode: group.mode, postponed: group.status === "POSTPONED", departureAt: group.departureAt, returnAt: group.returnAt,
    events: group.events.map((event) => ({ ...event, kindLabel: EVENT_KINDS[event.kind] || "" })),
    lastChange: change ? { reason: change.reason, postponed: change.postponed, previousDepartureAt: change.previous?.departureAt ?? null, at: change.createdAt } : null,
  };
}
