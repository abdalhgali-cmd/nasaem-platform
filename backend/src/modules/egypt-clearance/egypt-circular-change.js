// «تغيير موعد التعميم» / «طلب إعادة التعميم»: one change kind, named by
// whether the circular is already out. The customer asks at any time after the
// circular was submitted; the date moves only when an employee approves.
//
// At least 72 hours before travel it is free. Later it goes to an employee —
// still with no fee: a fee exists only if the customer picks the emergency
// service (egypt-emergency.js).
import { z } from "zod";
import { registerChangeKind } from "../service-changes/service-changes.service.js";
import { refuseWith } from "../contact-request-workflow/workflow-lock.js";
import { applyTravelPlanInTransaction, travelPlanFor } from "../contact-request-tracking/egypt-clearance-travel.service.js";
import { DELIVERABLE_KINDS, calendarDaysUntil, circularState, isEgyptRequest, requestEntryMode, requestTravelDate } from "./egypt-approval-rules.js";
import { FLIGHT_DETAIL_KEYS, customerFlightDetails, flightDetailsFields } from "./flight-details.js";
import { hoursUntil, hoursUntilTravel } from "./egypt-circular-timing.js";
import { egyptTerms } from "./egypt-terms.js";

export const CIRCULAR_CHANGE = "EGYPT_CIRCULAR_DATE";
const WAITING_TEXT = "في انتظار موافقة الوكالة على تغيير موعد التعميم";

const schema = z.object({
  entryDate: z.string(),
  // The new ticket, already uploaded on this request (air).
  ticketDocumentId: z.string().max(60).optional(),
  ...flightDetailsFields,
}).strict();

export const circularChangeLabel = (circularStatus) => (circularStatus === "ISSUED" ? "طلب إعادة التعميم" : "تغيير موعد التعميم");

registerChangeKind(CIRCULAR_CHANGE, {
  label: (subject) => circularChangeLabel(subject.original ? subject.original.circularStatus : circularState(subject).status),
  schema,
  applies: (request) => isEgyptRequest(request) && circularState(request).status !== "NOT_STARTED",
  statusText: (change) => (["CHANGE_REQUESTED", "UNDER_REVIEW", "NEEDS_MANUAL_REVIEW"].includes(change.status) ? WAITING_TEXT
    : change.status === "AGENCY_APPROVED" || change.status === "RESUBMITTED" ? "وافقت الوكالة على الموعد الجديد، والتعميم الجديد قيد الإصدار"
      : change.status === "REISSUED" ? "صدر التعميم بالموعد الجديد" : null),

  async prepare({ request, input, tx, now }) {
    const days = calendarDaysUntil(input.entryDate, now);
    if (days === null) return { refusal: { status: 400, code: "INVALID_DATE", message: "التاريخ الجديد غير صحيح." } };
    if (days < 0) return { refusal: { status: 400, code: "ENTRY_DATE_PASSED", message: "التاريخ الجديد في الماضي." } };
    const previous = requestTravelDate(request);
    const flight = customerFlightDetails(input);
    if (previous === input.entryDate && !input.ticketDocumentId && !flight) return { refusal: { status: 409, code: "DATE_UNCHANGED", message: "اختر تاريخًا مختلفًا عن الموعد الحالي." } };
    if (input.ticketDocumentId && !request.documents.some((d) => d.id === input.ticketDocumentId && !d.supersededAt && d.classification !== "FINANCIAL_DOCUMENT")) {
      return { refusal: { status: 400, code: "TICKET_NOT_FOUND", message: "ملف التذكرة لا يتبع هذا الطلب." } };
    }
    const { circularLeadHours } = await egyptTerms(request.organizationId, tx);
    // The nearer of the two trips decides: both circulars touch it.
    const current = hoursUntilTravel(request, now);
    const nearest = Math.min(hoursUntil(input.entryDate, input.departureTime, now), current !== null && current > 0 ? current : Infinity);
    return {
      requested: { entryDate: input.entryDate, ticketDocumentId: input.ticketDocumentId || null, flightDetails: flight },
      original: { entryDate: previous, circularStatus: circularState(request).status, circularIds: circularState(request).deliverables.map((d) => d.id), hoursLeft: Math.floor(nearest) },
      travelerIds: request.travelers.map((t) => t.id),
      manualReview: nearest < circularLeadHours,
    };
  },

  async onApprove({ tx, request, change, now }) {
    const { entryDate, ticketDocumentId, flightDetails } = change.requested;
    if (calendarDaysUntil(entryDate, now) < 0) refuseWith({ status: 409, code: "ENTRY_DATE_PASSED", message: "مضى التاريخ المطلوب. ارفض الطلب واطلب من العميل موعدًا جديدًا." });
    const existing = request.intakeData?.egyptTravel || {};
    const plan = travelPlanFor(request, { entryMode: existing.entryMode || requestEntryMode(request), bookingStatus: ticketDocumentId ? "EXISTING" : existing.bookingStatus || "NEEDS_NASAEM", entryDate, ticketDocumentId: ticketDocumentId || existing.ticketDocumentId || null });
    if (flightDetails) plan.flightDetails = Object.fromEntries([...FLIGHT_DETAIL_KEYS.map((key) => [key, flightDetails[key] ?? null]), ["source", "CUSTOMER"], ["verifiedAt", null], ["verifiedByUserId", null]]);
    await applyTravelPlanInTransaction(tx, request, plan);
    // The previous circular stays in the history; it no longer matches the trip.
    await tx.contactRequestDeliverable.updateMany({ where: { contactRequestId: request.id, kind: DELIVERABLE_KINDS.CIRCULAR, supersededAt: null }, data: { supersededAt: now } });
    await tx.contactRequest.update({ where: { id: request.id }, data: { circularProcessingAt: now } });
  },

  async onComplete({ tx, request }) {
    if (circularState(request).status !== "ISSUED") refuseWith({ status: 409, code: "CIRCULAR_NOT_ISSUED", message: "ارفع ملف التعميم الجديد أولًا؛ يكتمل التغيير تلقائيًا." });
    void tx;
  },
});

/** The new circular is out: the approved change is done, in the same transaction. */
export async function completeCircularChange(tx, request, { userId, now = new Date() }) {
  const change = await tx.serviceChangeRequest.findFirst({ where: { contactRequestId: request.id, kind: CIRCULAR_CHANGE, status: { in: ["AGENCY_APPROVED", "RESUBMITTED"] } } });
  if (!change) return null;
  return tx.serviceChangeRequest.update({ where: { id: change.id }, data: { status: "REISSUED", completedAt: now, reviewedByUserId: userId } });
}
