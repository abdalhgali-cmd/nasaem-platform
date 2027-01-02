// «موافقة فقط» or «موافقة + تذكرة» on an Egypt submission. The approval alone
// needs no travel date. With a ticket (flight by air, bus over land) the trip
// is required now, and is stored as the request's travel plan so nobody is
// asked for it again after the approval. An older client that sends neither
// field is unchanged.
import { calendarDaysUntil } from "./egypt-approval-rules.js";

export function resolveEgyptTicket(route, { egyptTicketOption, egyptTravelDate, departureCity, arrivalAirport, entryPort } = {}, now = new Date()) {
  if (!route || egyptTicketOption !== "WITH_TICKET") return { withTicket: false, plan: null };
  const required = route.entryMode === "AIR" ? { departureCity, arrivalAirport } : { departureCity, entryPort };
  const fields = Object.entries(required).filter(([, value]) => !String(value || "").trim()).map(([key]) => key);
  const days = calendarDaysUntil(egyptTravelDate || null, now);
  if (days === null || days < 0) fields.push("egyptTravelDate");
  if (fields.length) return { error: "EGYPT_TRIP_REQUIRED", details: { fields } };
  return {
    withTicket: true,
    // The city the bus leaves from; an approval alone has no use for it.
    route: route.entryMode === "BORDER" ? { ...route, departureCity: departureCity.trim().replace(/\s+/g, " ").slice(0, 80) } : route,
    plan: { entryMode: route.entryMode, bookingStatus: "NEEDS_NASAEM", entryDate: egyptTravelDate, ticketDocumentId: null, circularStatus: "BOOKING_REQUIRED", daysUntilEntry: days, updatedAt: now.toISOString() },
  };
}
