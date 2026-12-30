import test from "node:test";
import assert from "node:assert/strict";
import { dayRange, instantOf, localOf, zoneOf } from "../src/utils/airport-time.js";

test("one instant, two clocks: Port Sudan and Jeddah differ by an hour", () => {
  assert.deepEqual(localOf("2027-01-10T08:00:00+02:00", "pzu"), { date: "2027-01-10", time: "08:00", zone: "Africa/Khartoum" });
  assert.equal(localOf("2027-01-10T10:00:00+02:00", "JED").time, "11:00");
  assert.equal(localOf("2027-01-10T21:30:00Z", "JED").date, "2027-01-11");
});
test("a place without a listed zone has no local time", () => {
  assert.equal(zoneOf("XXX"), null);
  assert.equal(localOf("2027-01-10T08:00:00Z", "XXX"), null);
  assert.equal(instantOf("2027-01-10", "08:00", "XXX"), null);
  assert.equal(instantOf("2027-01-10", "", "JED"), null);
});
test("a local time gives its instant back, also when Cairo is on summer time", () => {
  assert.equal(instantOf("2027-01-10", "09:15", "PZU").toISOString(), "2027-01-10T07:15:00.000Z");
  assert.equal(instantOf("2027-07-10", "09:00", "CAI").toISOString(), "2027-07-10T06:00:00.000Z");
  assert.equal(instantOf("2027-01-10", "9:00", "CAI").toISOString(), "2027-01-10T07:00:00.000Z");
});
test("a day is counted at the departure airport", () => {
  const { start, end } = dayRange("2027-01-10", "PZU");
  assert.deepEqual([start.toISOString(), end.toISOString()], ["2027-01-09T22:00:00.000Z", "2027-01-10T22:00:00.000Z"]);
  assert.equal(dayRange("2027-01-10", "مدينة").start.toISOString(), start.toISOString());
});
