// Biometric appointments (owner brief 13.8–13.11). The customer names a
// preferred date; an employee books it outside the platform and records it.
//
//   REQUESTED → CONFIRMED            booked on the customer's date
//   REQUESTED → PROPOSED → REQUESTED an alternative, accepted by the customer
//   CONFIRMED → ATTENDED | NO_SHOW   recorded by an employee, never by time
//   … → CANCELLED                    replaced by an approved change
//
// A confirmed appointment moves only through a change request; after a missed
// one a new date is asked for once the shown fee is paid. No fee is imposed.
import { z } from "zod";
import prisma from "../../config/database.js";
import { notifyRequestCustomer } from "../../utils/notifications.js";
import { money, multiply } from "../../utils/money.js";
import { auditInTransaction, refuseWith, withLockedRequest } from "../contact-request-workflow/workflow-lock.js";
import { notifyAdmins } from "../contact-requests/contact-requests.service.js";
import { queueRequestWhatsApp } from "../customer-messages/request-events.js";
import { calendarDaysUntil, dateOnlyString, parseDateOnly } from "../egypt-clearance/egypt-approval-rules.js";
import { registerChangeKind } from "../service-changes/change-kinds.js";
import { addonOf, openAddon } from "../service-addons/service-addons.service.js";
import { priceFor } from "../service-prices/service-prices.service.js";
import { workingCalendar } from "../working-calendar/working-calendar.settings.js";
import { centersSetting, closedOn } from "./biometric-centers.js";
import { APPOINTMENT_CHANGE_PRICE, CHANGE_ADDON, NO_SHOW_ADDON, NO_SHOW_PRICE } from "./family-visit.js";
import { FAMILY_VISIT } from "./family-visit-rules.js";
import { isReady } from "./supporting-documents.js";

export const APPOINTMENT_CHANGE = "BIOMETRIC_APPOINTMENT";
export const APPOINTMENT_LABELS = Object.freeze({ REQUESTED: "طلب الموعد لدى الوكالة", PROPOSED: "موعد بديل بانتظار موافقتك", CONFIRMED: "الموعد مؤكد", ATTENDED: "تمت البصمة", NO_SHOW: "لم يتم الحضور", CANCELLED: "استُبدل بموعد آخر" });
const OPEN = ["REQUESTED", "PROPOSED", "CONFIRMED"];
export const openAppointment = (request) => (request.biometricAppointments || []).find((a) => OPEN.includes(a.status)) || null;
export const isFamilyVisit = (request) => request?.intakeData?.application?.kind === FAMILY_VISIT;
const HOUR = 3_600_000;
const localDate = (at) => new Date(new Date(at).getTime() + 2 * HOUR).toISOString().slice(0, 10);
export const localTime = (at) => new Date(new Date(at).getTime() + 2 * HOUR).toISOString().slice(0, 16).replace("T", " ");
const asDate = (day) => new Date(`${day}T00:00:00.000Z`);

async function checkDate(request, centerId, day, db, now) {
  const settings = await centersSetting.read(request.organizationId, db);
  const centre = settings.centers.find((c) => c.id === centerId && c.active);
  if (!centre) refuseWith({ status: 400, code: "CENTER_UNKNOWN", message: "اختر مركز بصمة متاحًا." });
  if (!parseDateOnly(day) || calendarDaysUntil(day, now) < 1) refuseWith({ status: 400, code: "INVALID_DATE", message: "اختر تاريخًا قادمًا." });
  const closed = closedOn(centre, day, await workingCalendar(request.organizationId, db));
  if (closed) refuseWith({ status: 400, code: "DATE_IS_HOLIDAY", message: `المركز مغلق في هذا اليوم (${closed.name}). اختر يومًا آخر.` });
  return { settings, centre };
}

const latest = (request) => (request.biometricAppointments || [])[0] || null;
/** The fee of a missed appointment, and whether it is settled. */
export async function noShowFee(request, db = prisma) {
  const missed = latest(request);
  if (missed?.status !== "NO_SHOW") return null;
  const addon = addonOf(request, NO_SHOW_ADDON, missed.id);
  const price = await priceFor(request.organizationId, NO_SHOW_PRICE, { db });
  const people = Math.max(1, missed.travelerIds.length);
  return { appointmentId: missed.id, perPerson: String(money(price.amount)), people, total: String(multiply(price.amount, people)), currency: price.currency, addonRequestId: addon?.id || null, paid: addon?.paymentStatus === "CONFIRMED" };
}

export const requestBody = z.object({ centerId: z.string().max(40), preferredDate: z.string().max(10), travelerIds: z.array(z.string().max(60)).max(20).default([]) }).strict();

export async function requestAppointment(requestId, scope, input, { now = new Date() } = {}) {
  const result = await withLockedRequest(requestId, scope, async (tx, request) => {
    if (!isFamilyVisit(request)) refuseWith({ status: 409, code: "WRONG_SERVICE", message: "هذا الإجراء خاص بالزيارة العائلية." });
    if (request.status === "CLOSED") refuseWith({ status: 409, code: "REQUEST_CLOSED", message: "الطلب مغلق." });
    if (request.paymentStatus !== "CONFIRMED") refuseWith({ status: 409, code: "PAYMENT_NOT_CONFIRMED", message: "يُطلب موعد البصمة بعد تأكيد السداد." });
    const current = openAppointment(request);
    if (current) refuseWith({ status: 409, code: "APPOINTMENT_OPEN", message: current.status === "CONFIRMED" ? "لديك موعد مؤكد. استخدم «تغيير موعد البصمة»." : "طلب الموعد لدى الوكالة بالفعل." });
    const fee = await noShowFee(request, tx);
    if (fee && !fee.paid) refuseWith({ status: 409, code: "NO_SHOW_FEE_DUE", message: `لحجز موعد جديد بعد عدم الحضور تُسدَّد رسوم ${fee.total} ${fee.currency}.`, details: fee });
    const { centre } = await checkDate(request, input.centerId, input.preferredDate, tx, now);
    const ids = input.travelerIds.length ? input.travelerIds : request.travelers.map((t) => t.id);
    if (ids.some((id) => !request.travelers.some((t) => t.id === id))) refuseWith({ status: 400, code: "TRAVELER_NOT_FOUND", message: "المسافر لا يتبع هذا الطلب." });
    const appointment = await tx.biometricAppointment.create({ data: { contactRequestId: requestId, centerId: centre.id, centerName: `${centre.name} — ${centre.city}`, travelerIds: ids, preferredDate: asDate(input.preferredDate) } });
    await auditInTransaction(tx, { action: "BIOMETRIC_REQUESTED", entityId: requestId, organizationId: request.organizationId, newValue: { appointmentId: appointment.id, preferredDate: input.preferredDate, centerId: centre.id } });
    return { appointment, request };
  });
  if (result.appointment) await notifyAdmins({ organizationId: result.request.organizationId, contactRequestId: requestId, alsoRoles: ["EMPLOYEE"], type: "BIOMETRIC_REQUESTED", title: "طلب موعد بصمة", message: `${result.request.name}: ${result.appointment.centerName}، التاريخ المفضل ${input.preferredDate}.` });
  return result;
}

/** The fee of a missed appointment, accepted by the customer at the shown total. */
export async function acceptNoShowFee(requestId, scope, { acceptedTotal, acceptedCurrency }) {
  return withLockedRequest(requestId, scope, async (tx, request) => {
    const fee = isFamilyVisit(request) ? await noShowFee(request, tx) : null;
    if (!fee || request.status === "CLOSED") refuseWith({ status: 409, code: "NO_FEE_DUE", message: "لا توجد رسوم عدم حضور على هذا الطلب." });
    const opened = await openAddon(tx, request, { kind: NO_SHOW_ADDON, ref: fee.appointmentId, label: "رسوم عدم حضور موعد البصمة", currency: fee.currency, accepted: { total: acceptedTotal, currency: acceptedCurrency }, lines: [{ key: NO_SHOW_PRICE, label: "عدم حضور موعد البصمة (لكل شخص)", quantity: fee.people, unitPrice: fee.perPerson }] });
    if (opened.refusal) refuseWith(opened.refusal);
    return { addonId: opened.addon.id, created: opened.created };
  });
}

/** The customer's answer to an alternative date. */
export async function answerProposal(requestId, scope, accept, { now = new Date() } = {}) {
  const result = await withLockedRequest(requestId, scope, async (tx, request) => {
    const appointment = openAppointment(request);
    if (appointment?.status !== "PROPOSED") refuseWith({ status: 409, code: "NO_PROPOSAL", message: "لا يوجد موعد بديل بانتظار ردك." });
    // Accepted: the employee now books it. Refused: back to a preferred date.
    const updated = await tx.biometricAppointment.update({ where: { id: appointment.id }, data: accept
      ? { status: "REQUESTED", preferredDate: asDate(localDate(appointment.scheduledAt)), acceptedAt: now }
      : { status: "CANCELLED", outcomeAt: now, note: "رفض العميل الموعد البديل" } });
    await auditInTransaction(tx, { action: accept ? "BIOMETRIC_PROPOSAL_ACCEPTED" : "BIOMETRIC_PROPOSAL_REFUSED", entityId: requestId, organizationId: request.organizationId, newValue: { appointmentId: appointment.id, scheduledAt: appointment.scheduledAt } });
    return { appointment: updated, request };
  });
  if (result.appointment) await notifyAdmins({ organizationId: result.request.organizationId, contactRequestId: requestId, alsoRoles: ["EMPLOYEE"], type: "BIOMETRIC_REQUESTED", title: accept ? "وافق العميل على الموعد البديل" : "رفض العميل الموعد البديل", message: `${result.request.name}: ${localTime(result.appointment.scheduledAt)}.` });
  return result;
}

export const staffBody = z.discriminatedUnion("action", [
  z.object({ action: z.literal("BOOK"), scheduledAt: z.string().datetime({ offset: true }), reference: z.string().trim().max(80).optional(), note: z.string().trim().max(500).optional() }).strict(),
  z.object({ action: z.literal("ATTENDED"), note: z.string().trim().max(500).optional() }).strict(),
  z.object({ action: z.literal("NO_SHOW"), note: z.string().trim().max(500).optional() }).strict(),
]);

export async function handleAppointment(requestId, organizationId, input, { userId, now = new Date() }) {
  const result = await withLockedRequest(requestId, { organizationId }, async (tx, request) => {
    const appointment = openAppointment(request);
    if (!appointment) refuseWith({ status: 409, code: "NO_APPOINTMENT", message: "لا يوجد طلب موعد مفتوح." });
    let data;
    if (input.action === "BOOK") {
      if (appointment.status !== "REQUESTED") refuseWith({ status: 409, code: "APPOINTMENT_STATE", message: appointment.status === "PROPOSED" ? "الموعد البديل بانتظار موافقة العميل." : "الموعد مؤكد بالفعل." });
      const at = new Date(input.scheduledAt);
      if (at <= now) refuseWith({ status: 400, code: "INVALID_DATE", message: "الموعد في الماضي." });
      // The customer's own (or accepted) date is confirmed; any other date is
      // only offered until the customer agrees.
      const agreed = localDate(at) === dateOnlyString(appointment.preferredDate) && (!appointment.acceptedAt || !appointment.scheduledAt || +appointment.scheduledAt === +at);
      data = { scheduledAt: at, reference: input.reference || null, status: agreed ? "CONFIRMED" : "PROPOSED", ...(agreed ? { confirmedAt: now } : { acceptedAt: null }) };
    } else {
      if (appointment.status !== "CONFIRMED") refuseWith({ status: 409, code: "APPOINTMENT_STATE", message: "تُسجَّل النتيجة لموعد مؤكد فقط." });
      if (appointment.scheduledAt > now) refuseWith({ status: 409, code: "APPOINTMENT_NOT_DUE", message: "لم يحن وقت الموعد بعد." });
      data = { status: input.action, outcomeAt: now };
    }
    const updated = await tx.biometricAppointment.update({ where: { id: appointment.id }, data: { ...data, handledByUserId: userId, ...(input.note !== undefined ? { note: input.note || null } : {}) } });
    await auditInTransaction(tx, { userId, action: `BIOMETRIC_${updated.status}`, entityId: requestId, organizationId, oldValue: { status: appointment.status }, newValue: { appointmentId: appointment.id, status: updated.status, scheduledAt: updated.scheduledAt, reference: updated.reference } });
    return { appointment: updated, request, notReady: updated.status === "CONFIRMED" ? request.supportingDocuments.filter((d) => !isReady(d)).map((d) => d.label) : [] };
  });
  if (!result.appointment) return result;
  const { appointment, request } = result;
  const settings = await centersSetting.read(organizationId);
  const when = appointment.scheduledAt ? localTime(appointment.scheduledAt) : "";
  const message = {
    CONFIRMED: `تأكد موعد البصمة: ${appointment.centerName}، ${when}. احضر إلى فرع الوكالة قبل الموعد بـ${settings.arriveBeforeHours} ساعة لاستلام الأوراق.`,
    PROPOSED: `الموعد الذي طلبته غير متاح. نقترح ${when} في ${appointment.centerName}. لن نؤكده قبل موافقتك من صفحة الطلب.`,
    ATTENDED: "سُجّل حضور البصمة. نتابع منصة التأشيرات ونبلغك فور صدورها.",
    NO_SHOW: "سُجّل عدم حضور موعد البصمة. تظهر رسوم الموعد الجديد وشروطه في صفحة الطلب قبل أي دفع.",
  }[appointment.status];
  await notifyRequestCustomer(request, { title: "موعد البصمة", message, type: "BIOMETRIC_APPOINTMENT" });
  await queueRequestWhatsApp(requestId, "BIOMETRIC", message, { ref: `${appointment.id}:${appointment.status}:${when}` });
  return result;
}

registerChangeKind(APPOINTMENT_CHANGE, {
  label: "تغيير موعد البصمة",
  schema: z.object({ preferredDate: z.string().max(10), centerId: z.string().max(40).optional(), acceptedTotal: z.union([z.string(), z.number()]).optional(), acceptedCurrency: z.string().max(3).optional() }).strict(),
  applies: (request) => isFamilyVisit(request) && openAppointment(request)?.status === "CONFIRMED",
  async prepare({ request, input, tx, now }) {
    const appointment = openAppointment(request);
    const centerId = input.centerId || appointment.centerId;
    await checkDate(request, centerId, input.preferredDate, tx, now);
    const price = await priceFor(request.organizationId, APPOINTMENT_CHANGE_PRICE, { db: tx });
    const base = { requested: { entryDate: input.preferredDate, centerId }, original: { entryDate: localDate(appointment.scheduledAt), appointmentId: appointment.id }, travelerIds: appointment.travelerIds };
    // No approved fee: an employee decides; nothing is charged.
    if (!price) return { ...base, manualReview: true };
    const people = Math.max(1, appointment.travelerIds.length);
    const total = multiply(price.amount, people);
    if (input.acceptedTotal === undefined || !input.acceptedCurrency) return { refusal: { status: 409, code: "PRICE_CONFIRMATION_REQUIRED", message: `رسوم تغيير الموعد ${total} ${price.currency}. وافق عليها قبل إرسال الطلب.`, details: { total: String(total), currency: price.currency } } };
    const opened = await openAddon(tx, request, { kind: CHANGE_ADDON, ref: `${appointment.id}-${input.preferredDate}`, label: "رسوم تغيير موعد البصمة", currency: price.currency, accepted: { total: input.acceptedTotal, currency: input.acceptedCurrency }, lines: [{ key: APPOINTMENT_CHANGE_PRICE, label: "تغيير موعد البصمة (لكل شخص)", quantity: people, unitPrice: price.amount }] });
    if (opened.refusal) return { refusal: opened.refusal };
    return { ...base, requested: { ...base.requested, addonId: opened.addon.id }, feeAmount: total, feeCurrency: price.currency };
  },
  async onApprove({ tx, request, change, userId, now }) {
    if (change.requested.addonId) {
      const addon = await tx.contactRequest.findUnique({ where: { id: change.requested.addonId }, select: { paymentStatus: true } });
      if (addon?.paymentStatus !== "CONFIRMED") refuseWith({ status: 409, code: "CHANGE_FEE_UNPAID", message: "لم يتأكد سداد رسوم التغيير بعد." });
    }
    const appointment = request.biometricAppointments.find((a) => a.id === change.original.appointmentId);
    if (appointment?.status !== "CONFIRMED") refuseWith({ status: 409, code: "APPOINTMENT_STATE", message: "تغيّرت حالة الموعد؛ حدّث الصفحة." });
    // The old appointment is resolved first, so two are never booked at once.
    await tx.biometricAppointment.update({ where: { id: appointment.id }, data: { status: "CANCELLED", outcomeAt: now, handledByUserId: userId } });
    const { centre } = await checkDate(request, change.requested.centerId, change.requested.entryDate, tx, now);
    await tx.biometricAppointment.create({ data: { contactRequestId: request.id, centerId: centre.id, centerName: `${centre.name} — ${centre.city}`, travelerIds: appointment.travelerIds, preferredDate: asDate(change.requested.entryDate) } });
  },
});

// ---- staff follow-up: the day before, after the appointment, and the visa
// platform some days later. Each is claimed once, so a restart never repeats.
export async function processAppointmentReminders({ now = new Date(), limit = 100 } = {}) {
  const sent = { reminded: 0, check: 0, platform: 0 };
  const rows = await prisma.biometricAppointment.findMany({
    where: { contactRequest: { status: { not: "CLOSED" } }, OR: [
      { status: "CONFIRMED", scheduledAt: { lte: new Date(+now + 168 * HOUR) }, OR: [{ remindedAt: null }, { checkNotifiedAt: null }] },
      { status: "ATTENDED", platformNotifiedAt: null },
    ] },
    include: { contactRequest: { select: { id: true, name: true, organizationId: true, customerId: true, assignedUserId: true, supportingDocuments: true } } }, orderBy: { scheduledAt: "asc" }, take: limit,
  });
  const settings = new Map();
  for (const row of rows) {
    const { contactRequest: request } = row;
    if (!settings.has(request.organizationId)) settings.set(request.organizationId, await centersSetting.read(request.organizationId));
    const rules = settings.get(request.organizationId);
    const at = +row.scheduledAt;
    const claim = async (field) => (await prisma.biometricAppointment.updateMany({ where: { id: row.id, status: row.status, scheduledAt: row.scheduledAt, [field]: null }, data: { [field]: now } })).count === 1;
    const staff = (title, message) => notifyAdmins({ organizationId: request.organizationId, contactRequestId: request.id, alsoRoles: ["EMPLOYEE"], type: "BIOMETRIC_REMINDER", title, message });
    if (row.status === "CONFIRMED" && !row.remindedAt && +now >= at - rules.remindBeforeHours * HOUR && +now < at && (await claim("remindedAt"))) {
      const open = request.supportingDocuments.filter((d) => !isReady(d)).map((d) => d.label);
      await staff("موعد بصمة قريب", `${request.name}: ${localTime(row.scheduledAt)}، ${row.centerName}.${open.length ? ` مستندات غير جاهزة: ${open.join("، ")}.` : ""}`);
      const message = `تذكير: موعد البصمة ${localTime(row.scheduledAt)} في ${row.centerName}. احضر إلى فرع الوكالة قبله بـ${rules.arriveBeforeHours} ساعة.`;
      await notifyRequestCustomer(request, { title: "تذكير بموعد البصمة", message, type: "BIOMETRIC_APPOINTMENT" });
      await queueRequestWhatsApp(request.id, "BIOMETRIC", message, { ref: `${row.id}:reminder` });
      sent.reminded += 1;
    }
    if (row.status === "CONFIRMED" && !row.checkNotifiedAt && +now >= at + rules.checkAfterHours * HOUR && (await claim("checkNotifiedAt"))) {
      await staff("سجّل نتيجة موعد البصمة", `${request.name}: كان الموعد ${localTime(row.scheduledAt)}. تحقق من الحضور ثم سجّل النتيجة.`);
      sent.check += 1;
    }
    if (row.status === "ATTENDED" && +now >= +(row.outcomeAt || row.scheduledAt) + rules.platformAfterDays * 24 * HOUR && (await claim("platformNotifiedAt"))) {
      await staff("تابع منصة التأشيرات", `${request.name}: مضى ${rules.platformAfterDays} يوم على البصمة. تحقق من صدور التأشيرات.`);
      sent.platform += 1;
    }
  }
  return sent;
}
