// «رحلاتي»: the journeys behind a customer's own requests, read from the same
// records the request pages show (the flight reservation, the sailing, the
// Umrah plan or its published group). Nothing is stored here, and a detail
// nobody recorded is null. Requests arrive already filtered to their owner
// (listMyRequests / listContactRequestsForPhone).
import { instantOf, localOf, zoneOf } from "../../utils/airport-time.js";

const MINUTE = 60_000;
const DAY = 1440 * MINUTE;
// A reservation counts from the moment the agency really holds the seats.
const FLIGHT_SHOWN = new Set(["RESERVED", "AWAITING_PAYMENT", "PAYMENT_REVIEW", "PAID", "AWAITING_TICKETING", "TICKETED"]);

/** One stage of a journey: its clocks are those of its own places. */
function leg({ from, to, date, departTime = null, arriveDate = null, arriveTime = null, durationMinutes = null, ...rest }) {
  const startsAt = instantOf(date, departTime, from);
  let endsAt = instantOf(arriveDate || date, arriveTime, to);
  // An arrival without its own date that would precede the departure is the next day's.
  if (startsAt && endsAt && endsAt <= startsAt && !arriveDate) endsAt = new Date(endsAt.getTime() + DAY);
  const real = Number(durationMinutes) > 0 ? Number(durationMinutes) : startsAt && endsAt ? Math.round((endsAt - startsAt) / MINUTE) : null;
  return {
    from, to, date, departTime, arriveDate: endsAt ? localOf(endsAt, to).date : arriveDate, arriveTime, startsAt, endsAt,
    durationMinutes: real > 0 ? real : null,
    // How far the clock at the arrival is ahead of the one at the departure.
    clockDifferenceMinutes: startsAt && zoneOf(to) ? (Date.parse(`${localOf(startsAt, to).date}T${localOf(startsAt, to).time}Z`) - Date.parse(`${localOf(startsAt, from).date}T${localOf(startsAt, from).time}Z`)) / MINUTE : null,
    ...rest,
  };
}

const serviceName = (request) => request.visaType?.name || request.serviceRef?.name || request.service?.name || (typeof request.service === "string" ? request.service : "") || "";
const people = (request) => (request.travelers || []).map((t) => t.fullName).filter(Boolean);

function flightTrip(request) {
  const flight = request.flight;
  if (!flight?.legs?.length || !(FLIGHT_SHOWN.has(flight.state) || (request.outcome === "COMPLETED" && flight.pnr))) return null;
  const legs = flight.legs.map(({ from, to, date, offer }) => leg({
    from, to, date, departTime: offer?.departTime ?? null, arriveTime: offer?.arriveTime ?? null, arriveDate: offer?.arriveDate ?? null, durationMinutes: offer?.durationMinutes ?? null,
    carrier: offer?.airline ?? null, number: offer?.flightNumber ?? null, vehicle: null, reportBy: null, stops: offer?.stops ?? null, connectionMinutes: offer?.connectionMinutes ?? null, cabin: offer?.cabin ?? null, baggage: offer?.baggage ?? null, conditions: offer?.conditions ?? null,
  }));
  return { kind: "FLIGHT", title: `${legs[0].from} ← ${legs.at(-1).to === legs[0].from ? legs[0].to : legs.at(-1).to}`, roundTrip: legs.length > 1 && legs.at(-1).to === legs[0].from, confirmed: flight.state === "TICKETED", statusText: flight.stateText, reference: flight.pnr || null, legs, tickets: flight.tickets || [] };
}

function ferryTrip(request) {
  const ferry = request.application?.ferry;
  if (!ferry || request.paymentStatus !== "CONFIRMED") return null;
  const confirmed = Boolean(ferry.supplierBooked);
  return {
    kind: "FERRY", title: `${ferry.origin} ← ${ferry.destination}`, roundTrip: false, confirmed, sailingCancelled: ferry.status === "CANCELLED",
    statusText: ferry.status === "CANCELLED" ? "ألغت الشركة الرحلة" : ferry.status === "POSTPONED" ? "الرحلة مؤجلة" : confirmed ? "أكدت الشركة الحجز" : "بانتظار تأكيد الشركة",
    reference: null, notes: ferry.notes || null, tickets: [],
    legs: [leg({ from: ferry.origin, to: ferry.destination, date: ferry.date, departTime: ferry.departureTime, arriveTime: ferry.arrivalTime, carrier: ferry.operator, number: null, vehicle: ferry.vessel, reportBy: ferry.arriveBy, stops: null, connectionMinutes: null, cabin: ferry.classLabel, baggage: null, conditions: null })],
  };
}

// The Umrah program is written in Sudan's time, for both ways.
function umrahTrip(request) {
  const umrah = request.progress?.umrah;
  const { group, travelPlan: plan } = umrah || {};
  const departureAt = group?.departureAt || plan?.departureAt;
  if (!departureAt || request.paymentStatus !== "CONFIRMED") return null;
  const returnAt = group?.returnAt || plan?.returnAt || null;
  const out = localOf(departureAt, "KRT");
  const back = returnAt ? localOf(returnAt, "KRT") : null;
  return {
    kind: "UMRAH", title: "رحلة العمرة", roundTrip: Boolean(back), confirmed: Boolean(group || plan?.tripNumber || plan?.carrier), statusText: group?.postponed ? "أُجّل موعد الفوج" : umrah.status, reference: plan?.tripNumber || null, tickets: [],
    legs: [], sudanTime: true, departure: { ...out, startsAt: new Date(departureAt) }, comeBack: back ? { ...back, startsAt: new Date(returnAt) } : null,
    program: (group?.events || []).map((event) => ({ title: event.title, kind: event.kindLabel, at: localOf(event.startsAt, "KRT"), place: event.place || null })),
    facts: [["الفوج", group?.name], ["الناقل", plan?.carrier], ["مكان المغادرة", [plan?.departureCity, plan?.departurePlace].filter(Boolean).join("، ")], ["نقطة التجمع", plan?.meetingPoint], ["فندق مكة", plan?.makkahHotel], ["فندق المدينة", plan?.madinahHotel], ["النقل", plan?.transport], ["أرقام التواصل", plan?.contactNumbers], ["تعليمات", plan?.instructions]].filter(([, value]) => value),
  };
}

const cancelledTicket = (request) => (request.ticketCases?.cases || []).some((c) => c.kind === "CANCEL" && ["READY", "REFUND_DUE", "DONE"].includes(c.status) && (request.ticketCases.wholeRequest || (c.travelers || []).length >= (request.travelers || []).length));

/** The files a customer may open, newest version only. */
export function requestFiles(request) {
  const files = (request.deliverables || []).filter((d) => !d.supersededAt).map((d) => ({
    id: d.id, requestId: request.id, service: serviceName(request), type: d.ticketNumber || /تذكرة|تذاكر|ticket/i.test(d.label || "") ? "TICKET" : d.kind === "VISA" ? "VISA" : "OTHER", label: d.label || d.fileName, fileName: d.fileName, mimeType: d.mimeType,
    travelers: (request.travelers || []).filter((t) => (d.travelerIds || []).includes(t.id)).map((t) => t.fullName), publishedAt: d.publishedAt, validUntil: d.validUntil || null,
  }));
  return request.officialInvoice?.ready ? [...files, { id: null, requestId: request.id, service: serviceName(request), type: "INVOICE", label: `الفاتورة ${request.officialInvoice.number}`, fileName: `${request.officialInvoice.number}.pdf`, mimeType: "application/pdf", travelers: [], publishedAt: null, validUntil: null }] : files;
}

export function tripOf(request, now = new Date()) {
  const trip = flightTrip(request) || ferryTrip(request) || umrahTrip(request);
  if (!trip) return null;
  const { departure, comeBack, sailingCancelled, ...view } = trip;
  const first = departure?.startsAt || trip.legs[0].startsAt || dayStart(trip.legs[0]);
  const lastLeg = trip.legs.at(-1);
  // Over once the last stage has ended; without its time, at the end of its day.
  const over = departure ? (comeBack?.startsAt || new Date(departure.startsAt.getTime() + DAY)) : lastLeg.endsAt || (lastLeg.startsAt ? new Date(lastLeg.startsAt.getTime() + 12 * 60 * MINUTE) : new Date(dayStart(lastLeg).getTime() + DAY));
  const cancelled = sailingCancelled || ["CANCELLED", "REJECTED"].includes(request.outcome) || cancelledTicket(request);
  return {
    id: request.id, service: serviceName(request), ...view, departure: departure || null, comeBack: comeBack || null,
    state: cancelled ? "CANCELLED" : over <= now ? "COMPLETED" : "UPCOMING", startsAt: first, travelers: people(request), files: requestFiles(request), warnings: [],
  };
}
const dayStart = ({ date, from }) => instantOf(date, "00:00", from) || instantOf(date, "00:00", "KRT") || new Date(`${date}T00:00:00Z`);

/** All journeys: the nearest upcoming first, then the latest past ones. */
export function tripsOf(requests, now = new Date()) {
  const trips = requests.map((request) => tripOf(request, now)).filter(Boolean);
  const upcoming = trips.filter((trip) => trip.state === "UPCOMING").sort((a, b) => a.startsAt - b.startsAt);
  // Two bookings of the same customer that meet at one place within a day are
  // separate tickets: the second carrier does not wait, and bags are collected
  // and handed in again. Said only when both bookings are confirmed.
  for (const next of upcoming.filter((trip) => trip.confirmed && trip.legs.length)) {
    for (const before of upcoming.filter((trip) => trip !== next && trip.confirmed && trip.legs.length)) {
      for (const a of before.legs) for (const b of next.legs) {
        const gap = a.endsAt && b.startsAt ? (b.startsAt - a.endsAt) / MINUTE : null;
        if (gap !== null && gap > 0 && gap <= 1440 && zoneOf(a.to) === zoneOf(b.from) && a.to === b.from) next.warnings.push({ code: "SEPARATE_TICKETS", place: a.to, gapMinutes: Math.round(gap), previousId: before.id });
      }
    }
  }
  return [...upcoming, ...trips.filter((trip) => trip.state !== "UPCOMING").sort((a, b) => b.startsAt - a.startsAt)];
}
