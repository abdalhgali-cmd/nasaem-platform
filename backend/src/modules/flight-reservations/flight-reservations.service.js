// The preliminary reservation of a flight request.
//
//   asked → RESERVATION_PENDING → RESERVED → (payment, ticket)
//                 ↘ UNAVAILABLE      ↘ EXPIRED → asked again
//   an answer we cannot trust → MANUAL_REVIEW (a person, never a retry)
//
// Staff reserve in the airline's own system and record the reference, the
// deadline and the confirmed price. A connected source could do it instead,
// under the same rules: the call is written down first, and a lost answer is
// looked up, never sent again.
import { randomUUID } from "node:crypto";
import { z } from "zod";
import prisma from "../../config/database.js";
import { sameMoney } from "../../utils/money.js";
import { publicOrganizationId } from "../../utils/publicOrganization.js";
import { SUPPORTED_CURRENCIES } from "../../utils/enums.js";
import { notifyRequestCustomer } from "../../utils/notifications.js";
import { registerApplicationForm } from "../application-forms/application-forms.js";
import { auditInTransaction, refuseWith, withLockedRequest } from "../contact-request-workflow/workflow-lock.js";
import { evaluateDelivery } from "../contact-request-workflow/workflow-policy.js";
import { registerPriceCalculator } from "../contact-request-pricing/fixed-price.js";
import { notifyAdmins } from "../contact-requests/contact-requests.service.js";
import { queueRequestWhatsApp } from "../customer-messages/request-events.js";
import { discardUpload, verifyStoredUpload } from "../egypt-clearance/egypt-approval.service.js";
import { dateOnlyString, parseDateOnly, todayInKhartoum } from "../egypt-clearance/egypt-approval-rules.js";
import { sdgSnapshot } from "../finance/fx-snapshot.js";
import { registerTicketService } from "../ticket-cases/ticket-case-kinds.js";
import { findOffer, indicativeTotal, passengerCategory, searchOffers } from "./flight-offers.js";
import { flightProvider, flightProviders, providerFor } from "./flight-providers.js";
import { planSync, runSync } from "./flight-sync.js";
import { FLIGHT_STATES, flightPaymentLock, flightState, isFlightRequest, reservationHolds } from "./flight-policy.js";

export const FLIGHT_CODE = "SVC-FLIGHT";
const refusal = (status, code, message, details) => ({ status, code, message, ...(details ? { details } : {}) });

// ---- what the customer sends
const legInput = z.object({ from: z.string().trim().min(2).max(80), to: z.string().trim().min(2).max(80), date: z.string().refine((d) => Boolean(parseDateOnly(d))), offerId: z.string().max(160).nullish() }).strict();
const legsInput = z.array(legInput).min(1).max(6);
export function readLegs(text) {
  try {
    const parsed = legsInput.safeParse(typeof text === "string" ? JSON.parse(text) : text);
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
/** The legs with the flights as stored now. → { legs } or { error } */
export async function resolveLegs(input, now = new Date()) {
  const today = todayInKhartoum(now);
  const legs = [];
  for (const [index, leg] of input.entries()) {
    if (leg.date < today) return { error: "لا يمكن الحجز بتاريخ سابق." };
    if (index && leg.date < input[index - 1].date) return { error: "تواريخ الرحلات يجب أن تكون بالترتيب." };
    const offer = leg.offerId ? await findOffer(leg.offerId, now) : null;
    if (leg.offerId && !offer) return { error: "إحدى الرحلات المختارة لم تعد معروضة أو تغيّر سعرها. ابحث من جديد." };
    if (offer && offer.date !== leg.date) return { error: "الرحلة المختارة لا توافق التاريخ." };
    legs.push({ from: offer?.from || leg.from, to: offer?.to || leg.to, date: leg.date, offer });
  }
  if (new Set(legs.map((l) => l.offer?.id).filter(Boolean)).size !== legs.filter((l) => l.offer).length) return { error: "إحدى الرحلات مكررة." };
  return { legs };
}
const legText = (leg) => `${leg.from} ← ${leg.to} ${leg.date}${leg.offer ? ` · ${leg.offer.airline}${leg.offer.flightNumber ? ` ${leg.offer.flightNumber}` : ""}${leg.offer.departTime ? ` · ${leg.offer.departTime}` : ""}` : " · تقترح الوكالة الرحلة"}`;

registerApplicationForm(FLIGHT_CODE, {
  kind: "FLIGHT",
  optional: true, // installed apps keep the plain request
  visa: false,
  output: { issued: "صدرت التذكرة", waiting: "بانتظار إصدار التذكرة" },
  tickets: [],
  hideRows: true,
  maxTravelers: 9,
  basics: { passportNo: true, birthDate: true, nationality: true },
  // The trip is chosen in the search screen, not typed here.
  fields: () => [{ key: "legs", label: "الرحلة", scope: "CASE", type: "HIDDEN", required: true, maxLength: 3000 }],
  notices: () => ["نحجز مقاعدكم مبدئيًا أولًا. يُفتح الدفع بعد تأكيد الحجز والسعر والمقاعد.", "الحجز المبدئي ليس تذكرة. تصلك التذكرة بعد السداد والإصدار."],
  async check({ details, travelers, ctx }) {
    const input = readLegs(details.case.legs);
    if (!input) return { errors: [{ key: "legs", travelerIndex: null, message: "اختر الرحلة من البحث أولًا." }] };
    const resolved = await resolveLegs(input, ctx.now);
    if (resolved.error) return { errors: [{ key: "legs", travelerIndex: null, message: resolved.error }] };
    const [first] = resolved.legs;
    const last = resolved.legs.at(-1);
    const errors = [];
    const categories = travelers.map((t) => passengerCategory(t.birthDate, first.date));
    travelers.forEach((t, travelerIndex) => { if (t.birthDate && parseDateOnly(t.birthDate) && !categories[travelerIndex]) errors.push({ key: "birthDate", travelerIndex, message: `المسافر ${travelerIndex + 1} — تاريخ الميلاد بعد موعد الرحلة.` }); });
    if (categories.every(Boolean)) {
      const count = (c) => categories.filter((x) => x === c).length;
      if (!count("adult")) errors.push({ key: "travelers", travelerIndex: null, message: "يلزم بالغ واحد على الأقل (12 سنة فأكثر)." });
      if (count("infant") > count("adult")) errors.push({ key: "travelers", travelerIndex: null, message: "لكل رضيع بالغ يرافقه." });
    }
    const indicative = errors.length ? null : indicativeTotal(resolved.legs, travelers);
    // Someone who turns 2 or 12 during the trip pays another fare on the way back.
    const turns = travelers.some((t) => passengerCategory(t.birthDate, last.date) !== passengerCategory(t.birthDate, first.date));
    return {
      errors,
      data: { legs: resolved.legs, indicative },
      summary: [...resolved.legs.map((leg, i) => ({ label: resolved.legs.length > 1 ? `الرحلة ${i + 1}` : "الرحلة", value: legText(leg) })), ...(indicative ? [{ label: "السعر المبدئي (يؤكَّد قبل الدفع)", value: `${Number(indicative.total).toLocaleString("en-US")} ${indicative.currency}` }] : [])],
      warnings: turns ? ["تتغيّر الفئة العمرية لأحد المسافرين أثناء الرحلة؛ تؤكد الوكالة سعره."] : [],
    };
  },
  view: ({ request, staff, now }) => ({ flight: flightView(request, { staff, now }) }),
});
// No payment before the reservation: the request is always priced by it.
registerPriceCalculator(FLIGHT_CODE, async ({ data }) => (data.applicationDetails ? null : undefined));

// What an installed app sends with the plain request (its search screen's selection).
function legsOfSelection(selection) {
  if (selection?.type !== "FLIGHT" || !selection.from || !selection.to || !parseDateOnly(selection.date || "")) return [];
  const leg = (from, to, date) => ({ from: String(from).slice(0, 80), to: String(to).slice(0, 80), date, offer: null });
  return [leg(selection.from, selection.to, selection.date), ...(parseDateOnly(selection.returnDate || "") ? [leg(selection.to, selection.from, selection.returnDate)] : [])];
}
/** Written with every new flight request, whichever screen it came from. */
export async function openReservation(tx, request, { application = null, selection = null, now = new Date() } = {}) {
  const data = application?.data || {};
  return tx.flightReservation.create({ data: {
    contactRequestId: request.id, organizationId: request.organizationId, status: "RESERVATION_PENDING", legs: data.legs || legsOfSelection(selection), createdAt: now,
    indicativeTotal: data.indicative?.total ?? null, indicativeCurrency: data.indicative?.currency ?? null,
  } });
}

// ---- views
const deliveredAll = (request) => { const d = evaluateDelivery(request); return d.complete && d.coveredTravelerIds.length > 0; };
export function flightView(request, { staff = false, now = new Date() } = {}) {
  if (!isFlightRequest(request) || request.flightReservation === undefined) return null;
  // Requests opened from another service have no reservation until staff record one.
  const r = request.flightReservation || { status: null, legs: [], pnr: null, deadline: null, indicativeTotal: null, previousTotal: null };
  const state = flightState(request, { ticketed: deliveredAll(request), now });
  const lock = flightPaymentLock(request, now);
  const holds = reservationHolds(r, now);
  const invoice = request.invoice;
  return {
    state, stateText: FLIGHT_STATES[state], legs: r.legs,
    // An expired or refused reference is never shown as a booking.
    pnr: holds || state === "TICKETED" || request.paymentStatus === "CONFIRMED" || staff ? r.pnr : null,
    deadline: request.paymentStatus === "CONFIRMED" ? null : r.deadline, paymentOpen: !lock && request.paymentStatus === "AWAITING_TRANSFER", paymentLock: request.paymentStatus === "NOT_REQUIRED" || request.paymentStatus === "AWAITING_TRANSFER" ? lock?.message || null : null,
    indicative: r.indicativeTotal === null ? null : { total: String(r.indicativeTotal), currency: r.indicativeCurrency },
    previousPrice: r.previousTotal !== null && invoice?.status === "PENDING" ? { total: String(r.previousTotal), currency: r.previousCurrency } : null,
    price: r.status === "RESERVED" && invoice ? { total: String(invoice.amount), currency: invoice.currency } : null,
    canRevalidate: state === "EXPIRED" && request.status !== "CLOSED", canReselect: ["EXPIRED", "UNAVAILABLE"].includes(state) && request.status !== "CLOSED",
    tickets: (request.deliverables || []).filter((d) => d.publishedAt && !d.supersededAt && d.ticketNumber).map((d) => ({ number: d.ticketNumber, travelers: (request.travelers || []).filter((t) => d.travelerIds.includes(t.id)).map((t) => t.fullName) })),
    ...(staff ? { status: r.status, provider: r.provider, reviewReason: r.reviewReason, confirmedAt: r.confirmedAt } : {}),
  };
}

// ---- staff
const amount = z.union([z.string().trim(), z.number()]).refine((v) => /^\d{1,11}(\.\d{1,2})?$/.test(String(v)) && Number(v) > 0, "أدخل السعر الإجمالي المؤكد.");
export const reserveBody = z.object({
  pnr: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{5,8}$/, "مرجع الحجز (PNR) من 5 إلى 8 أحرف وأرقام"), deadline: z.string().datetime({ offset: true, message: "حدّد مهلة الدفع التي أعطتها الشركة." }),
  total: amount, currency: z.enum(SUPPORTED_CURRENCIES), seatsConfirmed: z.literal(true, { error: "أكّد أن المقاعد والسعر تحققا لدى الشركة." }), provider: z.enum(["MANUAL", "TARCO", "BADR", "GNS"]).default("MANUAL"),
  legs: legsInput.optional(),
}).strict();

function requireFlight(request) {
  if (!isFlightRequest(request)) refuseWith(refusal(409, "WRONG_SERVICE", "هذا الإجراء لطلبات الطيران."));
  if (request.status === "CLOSED") refuseWith(refusal(409, "REQUEST_CLOSED", "الطلب مغلق."));
}
const label = "حجز الطيران";
async function tell(request, ref, text, title = label) {
  await notifyRequestCustomer(request, { title, message: text, type: "FLIGHT_RESERVATION" }).catch(() => {});
  await queueRequestWhatsApp(request.id, "FLIGHT_RESERVATION", `${title}: ${text}`, { ref });
}

/** The reservation exists: its reference, deadline and final price. Opens the payment. */
async function applyReservation(tx, request, { pnr, deadline, total, currency, provider, legs }, { userId, now }) {
  const current = request.flightReservation;
  const live = await tx.flightReservation.findFirst({ where: { provider, pnr, status: { in: ["RESERVED", "MANUAL_REVIEW"] }, contactRequestId: { not: request.id } }, select: { id: true } });
  if (live) refuseWith(refusal(409, "PNR_IN_USE", "مرجع الحجز مسجل لطلب آخر. راجع الرقم."));
  const invoice = request.invoice;
  const accepted = invoice?.status === "APPROVED" ? { total: invoice.amount, currency: invoice.currency } : current?.indicativeTotal != null ? { total: current.indicativeTotal, currency: current.indicativeCurrency } : null;
  // The price the customer already saw stands; any other one waits for them.
  const same = Boolean(accepted && accepted.currency === currency && sameMoney(accepted.total, total));
  const data = { pnr, deadline: new Date(deadline), provider, status: "RESERVED", confirmedAt: now, confirmedByUserId: userId, expiredAt: null, reviewReason: null, previousTotal: !same && accepted ? accepted.total : null, previousCurrency: !same && accepted ? accepted.currency : null, ...(legs ? { legs } : {}) };
  const reservation = await tx.flightReservation.upsert({ where: { contactRequestId: request.id }, create: { contactRequestId: request.id, organizationId: request.organizationId, legs: legs || [], ...data }, update: data });
  const price = { amount: total, currency, ...(await sdgSnapshot(currency, total)), description: "تذاكر الطيران بعد تأكيد الحجز المبدئي", lines: [{ key: "FLIGHT", label: "تذاكر الطيران", quantity: 1, unitPrice: String(total), total: String(total) }], createdByUserId: userId, status: same ? "APPROVED" : "PENDING", decidedAt: same ? now : null };
  await tx.invoice.upsert({ where: { contactRequestId: request.id }, create: { contactRequestId: request.id, ...price }, update: { ...price, rateConfirmedAt: null, version: { increment: 1 } } });
  await tx.contactRequest.update({ where: { id: request.id }, data: { paymentStatus: same ? "AWAITING_TRANSFER" : "NOT_REQUIRED", ...(request.status === "NEW" ? { status: "CONTACTED" } : {}) } });
  await auditInTransaction(tx, { userId, action: "FLIGHT_RESERVED", entityId: request.id, organizationId: request.organizationId, oldValue: { status: current?.status || null, pnr: current?.pnr || null }, newValue: { pnr, deadline, total: String(total), currency, provider, priceChanged: !same } });
  return { reservation, request, same };
}

export async function recordReservation(requestId, scope, input, { userId, now = new Date() }) {
  if (new Date(input.deadline) <= now) return { refusal: refusal(400, "DEADLINE_PASSED", "مهلة الدفع يجب أن تكون في المستقبل.") };
  const legs = input.legs ? await resolveLegs(input.legs, now) : null;
  if (legs?.error) return { refusal: refusal(400, "LEGS_INVALID", legs.error) };
  const result = await withLockedRequest(requestId, scope, async (tx, request) => {
    requireFlight(request);
    if (["UNDER_REVIEW", "CONFIRMED"].includes(request.paymentStatus)) refuseWith(refusal(409, "PAYMENT_STARTED", "دفع العميل أو أرسل إيصاله. لا يُستبدل الحجز أو السعر؛ استعمل «مراجعة عاجلة» أو «التعديل والإلغاء»."));
    if ((request.offers?.length ?? 0) > 0) refuseWith(refusal(409, "OFFERS_EXIST", "لهذا الطلب عروض أسعار متعددة؛ أكمله من العروض."));
    // One reservation per request: a live one is kept, not doubled.
    if (reservationHolds(request.flightReservation, now) && request.flightReservation.pnr !== input.pnr) refuseWith(refusal(409, "ALREADY_RESERVED", `يوجد حجز قائم ${request.flightReservation.pnr}. ألغه لدى الشركة وسجّل عدم توفره قبل تسجيل حجز آخر.`));
    return applyReservation(tx, request, { ...input, legs: legs?.legs }, { userId, now });
  });
  if (result.reservation) await announceReserved(result);
  return result;
}
async function announceReserved({ reservation, request, same }) {
  const until = new Intl.DateTimeFormat("ar-EG-u-nu-latn", { timeZone: "Africa/Khartoum", day: "numeric", month: "long", hour: "numeric", minute: "2-digit" }).format(reservation.deadline);
  await tell(request, `${reservation.id}:${reservation.pnr}:${reservation.deadline.getTime()}`, same ? `تم الحجز المبدئي بالسعر نفسه. أكمل الدفع قبل ${until}.` : `تم الحجز المبدئي. راجع السعر المؤكد ووافق عليه ثم ادفع قبل ${until}.`);
}

/** No seats, or a conflict a person has to settle with the airline. */
export async function markReservation(requestId, scope, { status, reason }, { userId }) {
  const result = await withLockedRequest(requestId, scope, async (tx, request) => {
    requireFlight(request);
    const paid = ["UNDER_REVIEW", "CONFIRMED"].includes(request.paymentStatus);
    // After payment nothing is cancelled or charged by itself: it is escalated.
    if (status === "UNAVAILABLE" && paid) refuseWith(refusal(409, "PAYMENT_STARTED", "دفع العميل. استعمل «مراجعة عاجلة» ثم عالج الحالة معه."));
    const before = request.flightReservation;
    const data = { status, reviewReason: reason };
    const reservation = await tx.flightReservation.upsert({ where: { contactRequestId: requestId }, create: { contactRequestId: requestId, organizationId: request.organizationId, legs: [], ...data }, update: data });
    if (status === "MANUAL_REVIEW") await tx.contactRequest.update({ where: { id: requestId }, data: { priority: "URGENT" } });
    await auditInTransaction(tx, { userId, action: `FLIGHT_${status}`, entityId: requestId, organizationId: request.organizationId, oldValue: { status: before?.status || null }, newValue: { status, reason, pnr: before?.pnr || null } });
    return { reservation, request };
  });
  if (result.reservation) {
    if (status === "MANUAL_REVIEW") await notifyAdmins({ organizationId: result.request.organizationId, contactRequestId: requestId, alsoRoles: ["EMPLOYEE"], type: "FLIGHT_MANUAL_REVIEW", title: "حجز طيران يحتاج مراجعة عاجلة", message: `${result.request.name}: ${reason}` });
    await tell(result.request, `${result.reservation.id}:${status}:${result.reservation.updatedAt.getTime()}`, status === "UNAVAILABLE" ? "لم تعد المقاعد متاحة على الرحلة المختارة. اختر بديلًا من صفحة المتابعة." : "يراجع موظف حجزك مع شركة الطيران وسيبلغك. لم يتغير المبلغ الذي دفعته ولا طلبك.");
  }
  return result;
}

/** Tickets are issued by hand: the airline's number and file, per passenger. */
export const ticketBody = z.object({ ticketNumber: z.string().trim().regex(/^[0-9]{3}-?[0-9]{10}(-[0-9]{1,2})?$/, "رقم التذكرة 13 رقمًا (مثل 906-1234567890). مرجع الحجز PNR ليس رقم تذكرة."), travelerId: z.string().min(1).max(60) }).strict();
export async function issueTicket(requestId, scope, input, file, { userId }) {
  if (!file) return { refusal: refusal(400, "FILE_REQUIRED", "ارفع ملف التذكرة.") };
  if (!verifyStoredUpload(file)) { discardUpload(file); return { refusal: refusal(500, "STORAGE_FAILED", "تعذّر حفظ الملف؛ لم يتغير شيء. أعد رفعه.") }; }
  const own = await prisma.contactRequest.findFirst({ where: { id: requestId, ...scope }, include: { travelers: true, serviceRef: { select: { category: true } }, flightReservation: true } });
  const drop = (answer) => { discardUpload(file); return answer; };
  if (!own) return drop({ error: "NOT_FOUND" });
  if (!isFlightRequest(own)) return drop({ refusal: refusal(409, "WRONG_SERVICE", "هذا الإجراء لطلبات الطيران.") });
  const traveler = own.travelers.find((t) => t.id === input.travelerId);
  if (!traveler) return drop({ refusal: refusal(400, "TRAVELER_NOT_FOUND", "اختر المسافر.") });
  if (own.flightReservation && !["RESERVED", "LEGACY"].includes(own.flightReservation.status)) return drop({ refusal: refusal(409, "RESERVATION_NOT_CONFIRMED", "الحجز ليس مؤكدًا لدى الشركة. حدّث حالته قبل إصدار التذكرة.") });
  const number = input.ticketNumber.replace(/^(\d{3})-?/, "$1-");
  if (await prisma.contactRequestDeliverable.findFirst({ where: { ticketNumber: number, supersededAt: null }, select: { id: true } })) return drop({ refusal: refusal(409, "TICKET_NUMBER_IN_USE", "رقم التذكرة مسجل من قبل.") });
  const { createContactRequestDeliverable } = await import("../contact-request-deliverables/contact-request-deliverables.service.js");
  const result = await createContactRequestDeliverable(requestId, { label: `تذكرة ${traveler.fullName}`.slice(0, 120), file, travelerIds: [traveler.id], publish: true, ticketNumber: number }, userId);
  return result.deliverable ? result : drop(result);
}

// ---- customer
/** After the deadline: check price and seats again. The old reference is not reused by itself. */
export async function revalidate(requestId, scope, { legs: chosen = null } = {}, now = new Date()) {
  const resolved = chosen ? await resolveLegs(chosen, now) : null;
  if (resolved?.error) return { refusal: refusal(400, "LEGS_INVALID", resolved.error) };
  const result = await withLockedRequest(requestId, scope, async (tx, request) => {
    requireFlight(request);
    const state = flightState(request, { now });
    if (state === "RESERVATION_PENDING") return { request, already: true };
    if (!["EXPIRED", "UNAVAILABLE"].includes(state) || (state === "UNAVAILABLE" && !resolved)) refuseWith(refusal(409, "RESERVATION_ACTIVE", "لا يحتاج حجزك إلى إعادة تحقق الآن."));
    const indicative = resolved ? indicativeTotal(resolved.legs, request.travelers.map((t) => ({ birthDate: dateOnlyString(t.birthDate) }))) : null;
    const reservation = await tx.flightReservation.update({ where: { contactRequestId: requestId }, data: { status: "RESERVATION_PENDING", ...(resolved ? { legs: resolved.legs, indicativeTotal: indicative?.total ?? null, indicativeCurrency: indicative?.currency ?? null } : {}) } });
    // Another flight is another price: the earlier acceptance does not carry over.
    if (resolved && request.invoice) await tx.invoice.update({ where: { contactRequestId: requestId }, data: { status: "REJECTED", decidedAt: now, version: { increment: 1 } } });
    if (resolved) await tx.contactRequest.update({ where: { id: requestId }, data: { paymentStatus: "NOT_REQUIRED" } });
    await auditInTransaction(tx, { action: resolved ? "FLIGHT_RESELECTED" : "FLIGHT_REVALIDATION_REQUESTED", entityId: requestId, organizationId: request.organizationId, newValue: { reservationId: reservation.id, previousPnr: reservation.pnr, ...(resolved ? { legs: resolved.legs.map(legText) } : {}) } });
    return { request, reservation };
  });
  if (result.reservation) await notifyAdmins({ organizationId: result.request.organizationId, contactRequestId: requestId, alsoRoles: ["EMPLOYEE"], type: "FLIGHT_RESERVATION", title: chosen ? "اختار العميل رحلة بديلة" : "إعادة تحقق من حجز طيران", message: `${result.request.name}: تحقق من السعر والمقاعد وسجّل الحجز.` });
  return result;
}
export async function alternativesFor(requestId, scope, now = new Date()) {
  const request = await prisma.contactRequest.findFirst({ where: { id: requestId, ...scope }, select: { flightReservation: { select: { legs: true } } } });
  if (!request) return { error: "NOT_FOUND" };
  const legs = request.flightReservation?.legs || [];
  return { legs: await Promise.all(legs.map(async (leg) => ({ from: leg.from, to: leg.to, date: leg.date, ...(await searchOffers({ from: leg.from, to: leg.to, date: leg.date, now })) }))) };
}

// ---- deadlines (the reminders worker)
export async function expireReservations(now = new Date()) {
  const due = await prisma.flightReservation.findMany({ where: { status: "RESERVED", deadline: { lte: now }, contactRequest: { status: { not: "CLOSED" }, paymentStatus: { in: ["NOT_REQUIRED", "AWAITING_TRANSFER"] } } }, select: { id: true, contactRequestId: true }, take: 100 });
  let expired = 0;
  for (const row of due) {
    const result = await withLockedRequest(row.contactRequestId, null, async (tx, request) => {
      // A receipt that arrived meanwhile keeps the case with finance.
      const done = await tx.flightReservation.updateMany({ where: { id: row.id, status: "RESERVED", deadline: { lte: now }, contactRequest: { paymentStatus: { in: ["NOT_REQUIRED", "AWAITING_TRANSFER"] } } }, data: { status: "EXPIRED", expiredAt: now } });
      if (!done.count) return { skipped: true };
      await auditInTransaction(tx, { action: "FLIGHT_RESERVATION_EXPIRED", entityId: request.id, organizationId: request.organizationId, newValue: { pnr: request.flightReservation.pnr } });
      return { request };
    });
    if (!result.request) continue;
    expired += 1;
    await tell(result.request, `${row.id}:EXPIRED:${now.getTime()}`, "انتهت مهلة الحجز المبدئي، فأُغلق الدفع. يمكنك طلب إعادة التحقق من السعر والمقاعد.");
    await notifyAdmins({ organizationId: result.request.organizationId, contactRequestId: row.contactRequestId, alsoRoles: ["EMPLOYEE"], type: "FLIGHT_EXPIRED", title: "انتهت مهلة حجز طيران", message: `${result.request.name}: تأكد من حالة الحجز لدى الشركة.` });
  }
  // A receipt waiting while the airline's clock runs out: finance first.
  const urgent = await prisma.contactRequest.updateMany({ where: { paymentStatus: "UNDER_REVIEW", priority: { notIn: ["URGENT"] }, flightReservation: { is: { status: "RESERVED", deadline: { lte: new Date(now.getTime() + 6 * 3_600_000) } } } }, data: { priority: "URGENT" } });
  return { expired, urgent: urgent.count };
}

// ---- a connected source reserving by itself (none today; see flight-providers.js)
export async function reserveThroughProvider(requestId, { now = new Date(), env = process.env } = {}) {
  const opened = await withLockedRequest(requestId, null, async (tx, request) => {
    requireFlight(request);
    const reservation = request.flightReservation;
    if (!reservation || !["RESERVATION_PENDING", "VERIFYING"].includes(reservation.status)) return { skipped: "STATE" };
    const airline = reservation.legs[0]?.offer?.airlineCode;
    const pending = await tx.flightReservationAttempt.findFirst({ where: { reservationId: reservation.id, state: { in: ["SENT", "UNKNOWN"] } } });
    const provider = pending ? flightProvider(pending.provider) : airline ? providerFor(airline, "reserve", env) : null;
    if (!provider) return { skipped: "NO_PROVIDER" };
    const attempt = pending || await tx.flightReservationAttempt.create({ data: { reservationId: reservation.id, provider: provider.code, operationKey: randomUUID() } });
    await tx.flightReservation.update({ where: { id: reservation.id }, data: { status: "VERIFYING" } });
    return { provider, attempt, lookup: Boolean(pending), legs: reservation.legs, passengers: request.travelers.map((t) => ({ fullName: t.fullName, passportNo: t.passportNo, birthDate: dateOnlyString(t.birthDate), nationality: t.nationality })) };
  });
  if (!opened.attempt) return opened;
  const { provider, attempt } = opened;
  let answer;
  try {
    // A call whose answer was lost is looked up, never repeated.
    answer = opened.lookup ? await provider.findReservation({ operationKey: attempt.operationKey }) : await provider.reserve({ operationKey: attempt.operationKey, legs: opened.legs, passengers: opened.passengers });
    if (!answer) answer = { state: "UNKNOWN" };
  } catch (error) {
    answer = { state: "UNKNOWN", reason: String(error?.message || "").slice(0, 200) };
  }
  if (answer.state === "CONFIRMED" && (!answer.pnr || !(new Date(answer.deadline) > now) || !(Number(answer.total) > 0) || !SUPPORTED_CURRENCIES.includes(answer.currency))) answer = { state: "UNKNOWN", reason: "INCOMPLETE_ANSWER" };
  const result = await withLockedRequest(requestId, null, async (tx, request) => {
    await tx.flightReservationAttempt.update({ where: { id: attempt.id }, data: { state: answer.state, detail: answer.reason || null, finishedAt: now } });
    if (answer.state === "CONFIRMED") return applyReservation(tx, request, { ...answer, provider: provider.code }, { userId: null, now });
    const status = answer.state === "FAILED" ? "UNAVAILABLE" : "MANUAL_REVIEW";
    const reservation = await tx.flightReservation.update({ where: { contactRequestId: requestId }, data: { status, reviewReason: answer.state === "FAILED" ? answer.reason || null : "لم تصل نتيجة مؤكدة من شركة الطيران. ابحث عن الحجز لديها قبل أي محاولة أخرى." } });
    return { reservation, request };
  });
  if (result.reservation?.status === "RESERVED") await announceReserved(result);
  else if (result.reservation?.status === "MANUAL_REVIEW") await notifyAdmins({ organizationId: result.request.organizationId, contactRequestId: requestId, alsoRoles: ["EMPLOYEE"], type: "FLIGHT_MANUAL_REVIEW", title: "نتيجة حجز غير مؤكدة", message: `${result.request.name}: ابحث عن الحجز لدى الشركة قبل أي محاولة أخرى.` });
  return result;
}

// ---- changes and cancellations after the ticket (ticket-cases/)
const firstDay = (request) => request.flightReservation?.legs?.map((l) => l.date).sort()[0] || null;
registerTicketService({
  key: "FLIGHT",
  extras: ["CHECK_IN", "BAGGAGE", "SEAT", "ASSISTANCE", "RECEPTION"],
  matches: isFlightRequest,
  wholeRequest: false,
  open: (request, now) => !firstDay(request) || firstDay(request) >= todayInKhartoum(now),
  requestSchema: z.object({ date: z.string().refine((d) => Boolean(parseDateOnly(d)), "اختر تاريخًا صحيحًا.").optional(), note: z.string().trim().max(300).optional() }).strict().refine((v) => v.date || v.note, "اختر التاريخ الجديد أو اكتب التعديل المطلوب."),
  prepare: ({ input, now }) => (input.date && input.date < todayInKhartoum(now) ? { refusal: refusal(400, "INVALID_DATE", "اختر تاريخًا في المستقبل.") } : { requested: input }),
  describe: (requested) => [requested.date && `السفر في ${requested.date}`, requested.note].filter(Boolean).join(" · "),
});

/** The worker's turn: deadlines, scheduled reads, and connected sources (none today). */
export async function flightWork({ now = new Date(), env = process.env } = {}) {
  const result = await expireReservations(now);
  const organizationId = publicOrganizationId();
  await planSync({ now, organizationId, env });
  const sync = await runSync({ now, organizationId, env });
  if (flightProviders().some((p) => p.capabilities.reserve && p.connected(env))) {
    const waiting = await prisma.flightReservation.findMany({ where: { status: "RESERVATION_PENDING", contactRequest: { status: { not: "CLOSED" } } }, select: { contactRequestId: true }, orderBy: { createdAt: "asc" }, take: 20 });
    for (const row of waiting) await reserveThroughProvider(row.contactRequestId, { now, env });
  }
  return { ...result, ...sync };
}
