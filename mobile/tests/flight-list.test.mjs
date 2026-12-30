import { test } from "node:test";
import assert from "node:assert/strict";
import { arrange, durationText, flightView, freshText, listTools, nextDay, stopsText } from "../www/js/flight-list.js";

const own = { airline: "تاركو", flightNumber: "3T1", origin: { code: "PZU", name: "بورتسودان" }, destination: { code: "JED", name: "جدة" }, departureAt: "2027-01-10T06:00:00.000Z", departureLocal: { date: "2027-01-10", time: "08:00" }, arrivalLocal: { date: "2027-01-10", time: "11:00" }, durationMinutes: 120, stops: 0, baggage: "30 كجم", price: 300, currency: "SAR", priceSdg: 90000 };
const offer = { airline: "بدر", from: "PZU", to: "JED", date: "2027-01-10", departTime: "22:30", arriveTime: "01:10", arriveDate: "2027-01-11", durationMinutes: 100, stops: null, baggage: null, prices: { adult: "80000" }, priceUpdatedAt: "2027-01-09T10:00:00Z" };

test("both sources read alike, on each airport's own clock, and a missing detail stays missing", () => {
  const [a, b] = [own, offer].map(flightView);
  assert.deepEqual([a.departTime, a.arriveTime, a.price, a.stops], ["08:00", "11:00", 90000, 0]);
  assert.deepEqual([b.departTime, b.stops, b.baggage, b.price, nextDay(b)], ["22:30", null, "", 80000, "+١"]);
  assert.equal(flightView({ ...offer, departTime: null, arriveTime: null }).departTime, "");
  assert.equal(stopsText(null), "");
  assert.equal(durationText(135), "٢ س ١٥ د");
});
test("orders and filters are offered only when they change something", () => {
  const views = [own, offer].map(flightView);
  const tools = listTools(views);
  assert.deepEqual(tools.sorts.map(([key]) => key), ["cheapest", "fastest", "earliest"]);
  assert.deepEqual([tools.direct, tools.baggage, tools.airlines.length, tools.parts.length], [true, true, 2, 2]);
  assert.deepEqual(arrange(views), [1, 0]);
  assert.deepEqual(arrange(views, { sort: "earliest" }), [0, 1]);
  assert.deepEqual(arrange(views, { direct: true }), [0]); // unknown stops are not called direct
  assert.deepEqual(arrange(views, { part: "evening", airline: "تاركو" }), []);
  const same = listTools([own, own].map(flightView));
  assert.deepEqual([same.sorts.length, same.direct, same.airlines.length], [1, false, 0]);
});
test("a flight without a price comes last, and the price says how old it is", () => {
  const views = [{ ...offer, prices: { adult: null } }, offer].map(flightView);
  assert.deepEqual(arrange(views), [1, 0]);
  assert.equal(freshText("2027-01-09T10:00:00Z", Date.parse("2027-01-09T12:30:00Z")), "حُدّث السعر قبل ساعتين");
  assert.equal(freshText("", 0), "");
});
