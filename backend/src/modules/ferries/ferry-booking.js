// Booking a published sailing: the application form (application-forms/), its
// fare, the passenger's view and what a ticket change moves. Without a
// published sailing the plain ferry request stays as it was.
import { z } from "zod";
import prisma from "../../config/database.js";
import { sum } from "../../utils/money.js";
import { registerApplicationForm } from "../application-forms/application-forms.js";
import { registerPriceCalculator } from "../contact-request-pricing/fixed-price.js";
import { auditInTransaction, refuseWith, withLockedRequest } from "../contact-request-workflow/workflow-lock.js";
import { todayInKhartoum } from "../egypt-clearance/egypt-approval-rules.js";
import { registerTicketService } from "../ticket-cases/ticket-case-kinds.js";
import { DIRECTIONS, FERRY_CLASSES, SAILING_EVENTS, day } from "./ferry-catalog.js";
import { ageCategory, fareLines, pickFare } from "./ferry-fares.js";
import { SAILING_INCLUDE, bookableSailings, sailingView } from "./ferry-sailings.js";

export const FERRY_CODE = "SVC-FERRY";
const WEEKDAY = new Intl.DateTimeFormat("ar-EG-u-nu-latn", { weekday: "long", timeZone: "UTC" });
const fareText = (fare) => (fare ? ` — بالغ ${fare.adult}${fare.child === null ? "" : `، طفل ${fare.child}`}${fare.infant === null ? "" : `، رضيع ${fare.infant}`} ${fare.currency}` : " — السعر بعد المراجعة");
const sailingText = (s) => `${WEEKDAY.format(s.travelDate)} ${day(s.travelDate)} — ${s.vessel.name}${s.departureTime ? ` — الإبحار ${s.departureTime}` : ""}${s.status === "POSTPONED" ? " (مؤجلة)" : ""}`;
// Beside the ship: when to be at the port, when it arrives, who carries, and the lowest adult fare open on it.
const sailingNote = (s) => {
  const fares = s.open.map((c) => c.fare).filter(Boolean);
  const least = fares.length ? fares.reduce((a, b) => (Number(b.adult) < Number(a.adult) ? b : a)) : null;
  return [s.arriveBy && `الحضور ${s.arriveBy}`, s.arrivalTime && `الوصول ${s.arrivalTime}`, s.operator?.name && `الناقل: ${s.operator.name}`, least && new Set(fares.map((f) => f.currency)).size === 1 && `البالغ من ${least.adult} ${least.currency}`].filter(Boolean).join(" · ");
};
const refusal = (status, code, message) => ({ status, code, message });

registerApplicationForm(FERRY_CODE, {
  kind: "FERRY",
  optional: true, // installed apps and special routes keep the plain request
  visa: false,
  output: { issued: "التذكرة جاهزة", waiting: "بانتظار إصدار التذكرة" },
  tickets: [],
  hideRows: true,
  maxTravelers: 20,
  basics: { arabicFourNames: true, passportNo: true, birthDate: true, nationality: true },
  available: async () => (await bookableSailings()).length > 0,
  settings: async () => ({ sailings: await bookableSailings() }),
  fields: ({ settings }) => {
    const sailings = settings?.sailings || [];
    const directions = Object.keys(DIRECTIONS).filter((key) => sailings.some((s) => s.direction === key));
    return [
      { key: "direction", label: "خط السير", scope: "CASE", type: "SELECT", required: true, options: directions.map((key) => ({ value: key, label: DIRECTIONS[key].label })) },
      ...directions.map((key) => ({ key: "sailing", label: "الرحلة", scope: "CASE", type: "SELECT", required: true, list: true, showWhen: { direction: key }, options: sailings.filter((s) => s.direction === key).map((s) => ({ value: s.id, label: sailingText(s), note: sailingNote(s) })) })),
      ...sailings.map((s) => ({ key: "classKey", label: "الدرجة", scope: "CASE", type: "SELECT", required: true, showWhen: { sailing: s.id }, options: s.open.map(({ key, fare }) => ({ value: key, label: `${FERRY_CLASSES[key]}${fareText(fare)}` })) })),
    ];
  },
  notices: () => ["اكتب الاسم رباعيًا بالعربية كما في الجواز.", "تحجز الوكالة مقاعدكم لدى شركة النقل بعد تأكيد السداد، ولا يُعد الحجز مؤكدًا قبل إشعارك."],
  check({ details, travelers, ctx }) {
    const sailing = ctx.settings.sailings.find((s) => s.id === details.case.sailing);
    if (!sailing) return { errors: [] };
    const date = day(sailing.travelDate);
    return {
      errors: travelers.flatMap((t, travelerIndex) => (t.birthDate && t.birthDate > date ? [{ key: "birthDate", travelerIndex, message: `المسافر ${travelerIndex + 1} — تاريخ الميلاد بعد موعد الرحلة.` }] : [])),
      warnings: [
        ...(sailing.arriveBy ? [`الحضور إلى ميناء ${sailing.origin} الساعة ${sailing.arriveBy}.`] : []),
        ...(sailing.notes ? [sailing.notes] : []),
        ...(sailing.vessel.cancelTerms ? [`شروط الإلغاء: ${sailing.vessel.cancelTerms}`] : []),
      ],
    };
  },
  async onCreate({ tx, request, application }) {
    await tx.contactRequest.update({ where: { id: request.id }, data: { ferryScheduleId: application.case.sailing } });
  },
  view: ({ request, staff }) => ({ ferry: ferryView(request, { staff }) }),
});

registerPriceCalculator(FERRY_CODE, async ({ data, travelers, now, db }) => {
  const chosen = data.applicationDetails?.case;
  if (!chosen?.sailing) return data.applicationDetails ? null : undefined;
  const sailing = (await bookableSailings({ db, now })).find((s) => s.id === chosen.sailing);
  const open = sailing?.open.find((c) => c.key === chosen.classKey);
  if (!open) return null;
  return fareLines(open.fare, travelers.map((t) => ageCategory(t.birthDate, day(sailing.travelDate), sailing.vessel)), `${sailing.vessel.name} — ${FERRY_CLASSES[chosen.classKey]}`);
});

/** The sailing as it is now, the class, and whether the carrier has confirmed. */
export function ferryView(request, { staff = false } = {}) {
  const sailing = request.ferrySchedule;
  if (!sailing) return null;
  const { vessel } = sailing;
  const { classes, active, notes, ...view } = sailingView(sailing);
  const booking = request.intakeData?.application?.supplierBooking || null;
  const date = day(sailing.travelDate);
  return {
    ...view, notes, classLabel: FERRY_CLASSES[request.intakeData?.application?.case?.classKey] || null, groupTicket: vessel?.groupTicket || false,
    supplierBooked: Boolean(booking), ...(staff ? { supplierReference: booking?.reference || null } : {}),
    passengers: (request.travelers || []).map((t) => ({ id: t.id, name: t.fullName, category: ageCategory(t.birthDate ? day(t.birthDate) : "", date, vessel || {}) })),
    messages: (sailing.messages || []).map((m) => ({ id: m.id, title: SAILING_EVENTS[m.event], body: m.body, at: m.createdAt })),
  };
}

/** Staff record the carrier's own confirmation. Nothing else says «booked». */
export async function recordSupplierBooking(requestId, scope, { reference }, { userId, now = new Date() }) {
  return withLockedRequest(requestId, scope, async (tx, request) => {
    const application = request.intakeData?.application;
    if (application?.kind !== "FERRY") refuseWith(refusal(409, "WRONG_SERVICE", "هذا الإجراء لحجوزات الرحلات البحرية."));
    if (request.status === "CLOSED") refuseWith(refusal(409, "REQUEST_CLOSED", "الطلب مغلق."));
    if (request.paymentStatus !== "CONFIRMED") refuseWith(refusal(409, "PAYMENT_NOT_CONFIRMED", "يُسجَّل حجز الشركة بعد تأكيد السداد."));
    if (request.ferrySchedule?.status === "CANCELLED") refuseWith(refusal(409, "SAILING_CANCELLED", "الرحلة ملغاة. اعرض على العميل رحلة بديلة أو الاسترداد."));
    await tx.contactRequest.update({ where: { id: requestId }, data: { intakeData: { ...request.intakeData, application: { ...application, supplierBooking: { reference, bookedAt: now.toISOString(), sailingId: request.ferryScheduleId } } } } });
    await auditInTransaction(tx, { userId, action: "FERRY_SUPPLIER_BOOKING", entityId: requestId, organizationId: request.organizationId, oldValue: { reference: application.supplierBooking?.reference || null }, newValue: { reference, sailingId: request.ferryScheduleId } });
    return { request };
  });
}

// Changing or cancelling a ferry ticket (ticket-cases/).
const isFerry = (request) => String(request.serviceRef?.category || "").toLowerCase() === "ferry";
registerTicketService({
  key: "FERRY",
  extras: ["BAGGAGE", "ASSISTANCE", "RECEPTION"],
  matches: isFerry,
  wholeRequest: true, // a request has one sailing; a passenger who travels apart is handled as a cancellation and a new booking
  open: (request, now) => !request.ferrySchedule || day(request.ferrySchedule.travelDate) >= todayInKhartoum(now),
  terms: (request) => ({ change: request.ferrySchedule?.vessel?.changeTerms || null, cancel: request.ferrySchedule?.vessel?.cancelTerms || null }),
  requestSchema: z.object({ sailing: z.string().max(60).optional(), classKey: z.string().max(30).optional(), note: z.string().trim().max(300).optional() }).strict().refine((v) => v.sailing || v.note, "اختر الرحلة الجديدة أو اكتب التعديل المطلوب."),
  async prepare({ request, input, tx, now }) {
    if (!input.sailing) return { requested: { note: input.note } };
    const sailing = (await bookableSailings({ db: tx, now })).find((s) => s.id === input.sailing);
    if (!sailing || !sailing.open.some((c) => c.key === input.classKey)) return { refusal: refusal(409, "SAILING_UNAVAILABLE", "الرحلة أو الدرجة لم تعد متاحة. اختر غيرها.") };
    if (sailing.id === request.ferryScheduleId && input.classKey === request.intakeData?.application?.case?.classKey) return { refusal: refusal(409, "UNCHANGED", "هذه رحلتك الحالية.") };
    return { requested: { sailing: sailing.id, classKey: input.classKey, text: `${sailingText(sailing)} — ${FERRY_CLASSES[input.classKey]}`, ...(input.note ? { note: input.note } : {}) } };
  },
  describe: (requested) => [requested.text, requested.note].filter(Boolean).join(" · "),
  // Today's fare against what was paid for these seats. A help, not a decision.
  async suggest({ request, ticketCase }) {
    if (!ticketCase.requested?.sailing) return null;
    const sailing = await prisma.ferrySchedule.findUnique({ where: { id: ticketCase.requested.sailing }, include: SAILING_INCLUDE });
    if (!sailing?.vessel) return null;
    const fare = pickFare(await prisma.ferryFare.findMany({ where: { vesselId: sailing.vesselId, endedAt: null } }), sailing, ticketCase.requested.classKey);
    const price = fareLines(fare, request.travelers.map((t) => ageCategory(t.birthDate ? day(t.birthDate) : "", day(sailing.travelDate), sailing.vessel)), "");
    if (!price || !request.invoice) return null;
    const total = sum(price.lines.map((line) => Number(line.unitPrice) * line.quantity));
    return { newTotal: String(total), currency: price.currency, currentTotal: String(request.invoice.amount), currentCurrency: request.invoice.currency, difference: price.currency === request.invoice.currency ? String(total.minus(request.invoice.amount)) : null };
  },
  async onModified({ tx, request, ticketCase }) {
    const { sailing, classKey } = ticketCase.requested;
    if (!sailing) return;
    const application = request.intakeData?.application;
    await tx.contactRequest.update({ where: { id: request.id }, data: { ferryScheduleId: sailing, ...(application ? { intakeData: { ...request.intakeData, application: { ...application, case: { ...application.case, sailing, classKey }, supplierBooking: null } } } : {}) } });
  },
});
