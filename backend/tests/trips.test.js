import test from "node:test";
import assert from "node:assert/strict";
import { requestFiles, tripOf, tripsOf } from "../src/modules/trips/trips.js";

// «رحلاتي» reads the customer's own requests as the API already shows them. People and bookings are fixtures.
const now = new Date("2027-01-05T09:00:00Z");
const offer = (over = {}) => ({ airline: "TEST AIR", flightNumber: "T1", departTime: "08:00", arriveTime: "11:00", arriveDate: "2027-01-10", durationMinutes: 120, stops: 0, baggage: null, cabin: null, conditions: null, ...over });
const flight = (id, legs, over = {}) => ({ id, outcome: null, paymentStatus: "CONFIRMED", service: { name: "تذاكر الطيران" }, travelers: [{ id: "a", fullName: "TEST مسافر" }], deliverables: [], flight: { state: "TICKETED", stateText: "صدرت التذاكر", pnr: "ABC123", legs, tickets: [], ...over } });
const leg = (from, to, date, over) => ({ from, to, date, offer: offer({ arriveDate: date, ...over }) });
const ferry = (over = {}, request = {}) => ({ id: "f", outcome: null, paymentStatus: "CONFIRMED", serviceRef: { name: "العبّارات" }, travelers: [{ id: "a", fullName: "TEST" }], deliverables: [], application: { ferry: { vessel: "دليلة", operator: "TEST", origin: "سواكن", destination: "جدة", date: "2027-01-09", arriveBy: "14:00", departureTime: "18:00", arrivalTime: "07:00", status: "SCHEDULED", classLabel: "مقعد", supplierBooked: true, ...over } }, ...request });

test("a flight reads on each airport's clock: two hours in the air, one hour of clock difference", () => {
  const [leg1] = tripOf(flight("1", [leg("PZU", "JED", "2027-01-10")]), now).legs;
  assert.deepEqual([leg1.durationMinutes, leg1.clockDifferenceMinutes, leg1.startsAt.toISOString(), leg1.endsAt.toISOString()], [120, 60, "2027-01-10T06:00:00.000Z", "2027-01-10T08:00:00.000Z"]);
});
test("nothing the agency has not reserved is called a trip", () => {
  for (const state of ["NEW", "RESERVATION_PENDING", "EXPIRED", "UNAVAILABLE", "MANUAL_REVIEW"]) assert.equal(tripOf(flight("1", [leg("PZU", "JED", "2027-01-10")], { state, pnr: null }), now), null, state);
  assert.equal(tripOf(flight("1", [leg("PZU", "JED", "2027-01-10")], { state: "AWAITING_PAYMENT" }), now).confirmed, false);
  assert.equal(tripOf(ferry({}, { paymentStatus: "UNDER_REVIEW" }), now), null);
  assert.equal(tripOf({ id: "v", travelers: [], paymentStatus: "CONFIRMED" }, now), null);
});
test("a sailing that lands next morning ends the next day; one the carrier has not confirmed says so", () => {
  const trip = tripOf(ferry(), now);
  assert.equal(trip.legs[0].arriveDate, "2027-01-10");
  assert.equal(trip.legs[0].durationMinutes, 12 * 60);
  assert.equal(tripOf(ferry({ supplierBooked: false }), now).confirmed, false);
});
test("upcoming, completed and cancelled", () => {
  const states = tripsOf([flight("past", [leg("PZU", "JED", "2027-01-02")]), flight("next", [leg("PZU", "JED", "2027-01-20")]), ferry({ status: "CANCELLED" }), flight("gone", [leg("PZU", "JED", "2027-01-25")], {})].map((r) => (r.id === "gone" ? { ...r, outcome: "CANCELLED" } : r)), now);
  assert.deepEqual(states.map((t) => [t.id, t.state]), [["next", "UPCOMING"], ["gone", "CANCELLED"], ["f", "CANCELLED"], ["past", "COMPLETED"]]);
});
test("a time nobody recorded stays empty, and the day still counts", () => {
  const trip = tripOf(flight("1", [leg("PZU", "JED", "2027-01-05", { departTime: null, arriveTime: null, arriveDate: null, durationMinutes: null })]), now);
  assert.deepEqual([trip.state, trip.legs[0].startsAt, trip.legs[0].durationMinutes], ["UPCOMING", null, null]);
});
test("two confirmed bookings that meet within a day warn about separate tickets; a round trip in one booking does not", () => {
  const first = flight("1", [leg("PZU", "CAI", "2027-01-10", { arriveTime: "11:00" })]);
  const second = flight("2", [leg("CAI", "JED", "2027-01-10", { departTime: "20:00", arriveTime: "23:00" })]);
  const [, joined] = tripsOf([second, first], now);
  assert.deepEqual(joined.warnings.map(({ code, place, gapMinutes, previousId }) => [code, place, gapMinutes, previousId]), [["SEPARATE_TICKETS", "CAI", 540, "1"]]);
  assert.deepEqual(tripsOf([flight("1", [leg("PZU", "JED", "2027-01-10"), leg("JED", "PZU", "2027-01-11")])], now)[0].warnings, []);
  assert.deepEqual(tripsOf([first, { ...second, flight: { ...second.flight, state: "PAID" } }], now)[1].warnings, []);
});
test("Umrah: the published group's dates in Sudan's time, only after the payment is confirmed", () => {
  const request = { id: "u", paymentStatus: "CONFIRMED", travelers: [], deliverables: [], progress: { umrah: { status: "بدأ التنفيذ", group: { name: "TEST فوج", departureAt: "2027-01-12T03:00:00Z", returnAt: "2027-01-22T10:00:00Z", events: [{ title: "التجمع", kindLabel: "التجمع", startsAt: "2027-01-12T00:00:00Z", place: null }] } } } };
  const trip = tripOf(request, now);
  assert.deepEqual([trip.departure.date, trip.departure.time, trip.program[0].at.time, trip.state], ["2027-01-12", "05:00", "02:00", "UPCOMING"]);
  assert.equal(tripOf({ ...request, paymentStatus: "AWAITING_TRANSFER" }, now), null);
});
test("documents: the current published files and the ready invoice, sorted by what they are", () => {
  const files = requestFiles({ id: "r", service: { name: "العمرة" }, travelers: [{ id: "a", fullName: "TEST أ" }], officialInvoice: { number: "N-1", ready: true }, deliverables: [{ id: "1", kind: "VISA", label: "تأشيرة", fileName: "v.pdf", travelerIds: ["a"] }, { id: "2", kind: "GENERAL", label: "تذكرة الطيران", fileName: "t.pdf", travelerIds: [] }, { id: "0", kind: "VISA", label: "قديمة", supersededAt: "2027-01-01", travelerIds: [] }] });
  assert.deepEqual(files.map((f) => f.type), ["VISA", "TICKET", "INVOICE"]);
  assert.deepEqual(files[0].travelers, ["TEST أ"]);
});
