// Umrah, per pilgrim (phase 8): the travel staff confirmed for each pilgrim of
// a package with flight or sea services — carrier, trip number, booking
// reference, from/to, departure and optional return.
//
//  - Staff of the request's organization record it after execution started
//    (the same gate as the visa state), for one pilgrim or several at once
//    (a group usually travels on the same trip). Every change is audited.
//  - A visa-only package has no included travel: its optional ticket booking
//    is a separate request (umrah-ticket-booking.js), so it is refused here.
//  - The customer sees it beside that pilgrim only once that pilgrim's service
//    documents (tickets) are published, like the visa number: a plan staff
//    are still arranging is never shown as a confirmed booking.
// Nothing here is a live airline or ferry booking or a provider integration.

import { z } from "zod";
import { auditInTransaction, refuseWith, sendRefusal, withLockedRequest } from "../contact-request-workflow/workflow-lock.js";
import { ACTIONS, checkAction } from "../contact-request-workflow/workflow-policy.js";
import { umrahServicesRequired } from "./umrah-delivery.js";

export const TRIP_FIELDS = Object.freeze(["tripCarrier", "tripNumber", "tripBookingRef", "tripFrom", "tripTo", "tripDepartureAt", "tripReturnAt"]);

const DATE_TIME = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})?)?$/;
const text = (max) => z.string().trim().max(max);

const body = z.object({
  travelerIds: z.array(z.string().trim().min(1)).min(1).max(50),
  carrier: text(80).min(2),
  tripNumber: text(20),
  bookingRef: text(20).optional().nullable(),
  from: text(80).optional().nullable(),
  to: text(80).optional().nullable(),
  departureAt: z.string().trim().regex(DATE_TIME),
  returnAt: z.string().trim().regex(DATE_TIME).optional().nullable(),
});

const INVALID = (code, message) => ({ error: { status: 400, code, message } });

function realCalendarDay(value) {
  const [y, m, d] = value.slice(0, 10).split("-").map(Number);
  const day = new Date(Date.UTC(y, m - 1, d));
  return day.getUTCFullYear() === y && day.getUTCMonth() === m - 1 && day.getUTCDate() === d;
}

function parseInstant(value) {
  if (!realCalendarDay(value)) return null;
  // A date alone means that day (UTC midnight); a date-time without a zone is
  // read as Saudi time (+03:00), where Umrah trips are booked.
  const withZone = /T/.test(value) && !/(Z|[+-]\d{2}:\d{2})$/.test(value) ? `${value}+03:00` : value;
  const date = new Date(/T/.test(withZone) ? withZone : `${withZone}T00:00:00.000Z`);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** Validates and normalizes the staff input; pure for the tests. */
export function validatePilgrimTravel(input) {
  const parsed = body.safeParse(input || {});
  if (!parsed.success) return INVALID("VALIDATION_ERROR", "اختر المعتمرين وأدخل الناقل ورقم الرحلة وموعد المغادرة.");
  const d = parsed.data;
  const tripNumber = d.tripNumber.toUpperCase().replace(/\s+/g, "");
  if (!/^[A-Z0-9-]{2,20}$/.test(tripNumber)) return INVALID("TRIP_NUMBER_INVALID", "رقم الرحلة غير صحيح (أحرف وأرقام، 2 إلى 20).");
  const bookingRef = d.bookingRef ? d.bookingRef.toUpperCase().replace(/\s+/g, "") : null;
  if (bookingRef && !/^[A-Z0-9-]{4,20}$/.test(bookingRef)) return INVALID("BOOKING_REF_INVALID", "رقم الحجز أو التذكرة غير صحيح (أحرف وأرقام، 4 إلى 20).");
  const departureAt = parseInstant(d.departureAt);
  if (!departureAt) return INVALID("DEPARTURE_INVALID", "موعد المغادرة غير صحيح.");
  const returnAt = d.returnAt ? parseInstant(d.returnAt) : null;
  if (d.returnAt && !returnAt) return INVALID("RETURN_INVALID", "موعد العودة غير صحيح.");
  if (returnAt && returnAt.getTime() <= departureAt.getTime()) return INVALID("RETURN_BEFORE_DEPARTURE", "موعد العودة يكون بعد موعد المغادرة.");
  const travelerIds = [...new Set(d.travelerIds)];
  return {
    travelerIds,
    data: {
      tripCarrier: d.carrier,
      tripNumber,
      tripBookingRef: bookingRef,
      tripFrom: d.from || null,
      tripTo: d.to || null,
      tripDepartureAt: departureAt,
      tripReturnAt: returnAt,
    },
  };
}

const snapshot = (t) => Object.fromEntries(TRIP_FIELDS.map((f) => [f, t[f] ?? null]));

export async function setPilgrimTravel(requestId, input, { userId, organizationId }) {
  const checked = validatePilgrimTravel(input);
  if (checked.error) return { refusal: checked.error };
  return withLockedRequest(requestId, { organizationId }, async (tx, request) => {
    const refusal = checkAction(ACTIONS.SET_VISA_STATE, request);
    if (refusal) refuseWith(refusal);
    if (!umrahServicesRequired(request)) {
      refuseWith({ status: 409, code: "TRAVEL_NOT_INCLUDED", message: "هذه الباقة لا تشمل سفرًا بالطيران أو البحر؛ حجز التذاكر الاختياري طلب منفصل." });
    }
    const byId = new Map(request.travelers.map((t) => [t.id, t]));
    const unknown = checked.travelerIds.filter((id) => !byId.has(id));
    if (unknown.length) refuseWith({ status: 404, code: "TRAVELER_NOT_FOUND", message: "أحد المعتمرين المختارين ليس في هذا الطلب." });
    const now = new Date();
    await tx.traveler.updateMany({
      where: { id: { in: checked.travelerIds }, contactRequestId: request.id },
      data: { ...checked.data, tripUpdatedAt: now, tripUpdatedBy: userId || null },
    });
    await auditInTransaction(tx, {
      userId, action: "UMRAH_PILGRIM_TRAVEL_RECORDED", entityId: requestId, organizationId: request.organizationId,
      oldValue: { travelers: checked.travelerIds.map((id) => ({ travelerId: id, ...snapshot(byId.get(id)) })) },
      newValue: { travelerIds: checked.travelerIds, ...checked.data },
    });
    const travelers = await tx.traveler.findMany({
      where: { id: { in: checked.travelerIds } },
      orderBy: { sortOrder: "asc" },
      select: { id: true, fullName: true, ...Object.fromEntries(TRIP_FIELDS.map((f) => [f, true])), tripUpdatedAt: true },
    });
    return { travelers };
  });
}

export async function putPilgrimTravel(req, res, next) {
  try {
    const result = await setPilgrimTravel(req.params.id, req.body || {}, { userId: req.user.id, organizationId: req.user.organizationId });
    if (result.refusal) return sendRefusal(res, result.refusal);
    if (result.error === "NOT_FOUND") return res.status(404).json({ success: false, message: "الطلب غير موجود" });
    return res.json({ success: true, data: result.travelers });
  } catch (error) {
    next(error);
  }
}

/** What the customer sees for one pilgrim: only once their tickets are published. */
export function customerPilgrimTravel(traveler, ticketsPublished) {
  if (!ticketsPublished || !traveler?.tripNumber || !traveler?.tripDepartureAt) return null;
  return {
    carrier: traveler.tripCarrier || null,
    tripNumber: traveler.tripNumber,
    bookingRef: traveler.tripBookingRef || null,
    from: traveler.tripFrom || null,
    to: traveler.tripTo || null,
    departureAt: traveler.tripDepartureAt,
    returnAt: traveler.tripReturnAt || null,
  };
}
