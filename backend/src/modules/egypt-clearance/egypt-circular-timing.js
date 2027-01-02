// Time left before an Egypt travel date, and what it allows (owner brief
// 2026-12-22, 11.8–11.9): the circular is submitted at least 72 hours before
// travel; later than that the customer may choose the paid emergency service,
// and when even that cannot be met an employee decides. Nothing is promised.
import { circularState, isApprovalIssued, parseDateOnly, requestTravelDate, travelPreparation } from "./egypt-approval-rules.js";

const HOUR = 60 * 60 * 1000;

// Without a departure time the day counts from its start (00:00 Khartoum), the
// earliest the traveler could leave.
export function hoursUntil(date, time = null, now = new Date()) {
  if (!parseDateOnly(date)) return null;
  const clock = /^([01]\d|2[0-3]):[0-5]\d$/.test(time || "") ? time : "00:00";
  return (Date.parse(`${date}T${clock}:00+02:00`) - new Date(now).getTime()) / HOUR;
}

export function hoursUntilTravel(request, now = new Date()) {
  const date = requestTravelDate(request);
  return date ? hoursUntil(date, request?.intakeData?.egyptTravel?.flightDetails?.departureTime, now) : null;
}

//   NONE       nothing to decide (no date, not issued, circular out, trip over)
//   STANDARD   enough time for the ordinary circular
//   EMERGENCY  under the standard time: the paid option may be chosen
//   REVIEW     less than the emergency target: an employee decides
export function circularTiming(request, terms, now = new Date()) {
  const hoursLeft = hoursUntilTravel(request, now);
  if (hoursLeft === null || hoursLeft <= 0 || request.status === "CLOSED" || !isApprovalIssued(request) || circularState(request).status === "ISSUED") return { state: "NONE", hoursLeft };
  // A circular already submitted is judged by when it was submitted: time that
  // passes while the agency works never turns it into a late one.
  const submitted = request.circularProcessingAt ? hoursUntilTravel(request, request.circularProcessingAt) : hoursLeft;
  const state = submitted >= terms.circularLeadHours ? "STANDARD" : hoursLeft >= terms.emergencyTargetHours ? "EMERGENCY" : "REVIEW";
  return { state, hoursLeft: Math.floor(hoursLeft), preparationComplete: travelPreparation(request).complete };
}
