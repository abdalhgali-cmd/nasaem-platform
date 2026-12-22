import test from "node:test";
import assert from "node:assert/strict";
import { egyptChangesHtml, egyptEmergencyHtml, validityText } from "../www/js/egypt-journey.js";
import { egyptTicketWanted, validateEgyptTicket } from "../www/js/egypt-view.js";

const esc = (value) => String(value ?? "").replace(/</g, "&lt;");
const price = { perTraveler: "100", travelers: 2, total: "200", currency: "USD" };

test("validity: from the issue date, and the warning when travel is after it", () => {
  assert.match(validityText({ months: 3, endsOn: null }), /3 أشهر من تاريخ إصدارها/);
  assert.match(validityText({ months: 1, endsOn: "2027-01-01", travelAfterExpiry: true }), /بعد انتهاء الصلاحية/);
  assert.equal(validityText(undefined), "", "an older server sends none");
});

test("emergency: price shown, agreement required, never offered outside its state", () => {
  const html = egyptEmergencyHtml({ state: "AVAILABLE", standardHours: 72, targetHours: 24, price }, esc);
  assert.match(html, /200 USD/);
  assert.match(html, /id="egyptEmergencyBtn" disabled/);
  assert.doesNotMatch(html, /checked/);
  assert.match(html, /لا نضمن/);
  assert.equal(egyptEmergencyHtml({ state: "NONE" }, esc), "");
  assert.doesNotMatch(egyptEmergencyHtml({ state: "NEEDS_REVIEW", standardHours: 72, price }, esc), /USD/, "no fee when only a review is possible");
});

test("changes: the server's label and waiting text", () => {
  const html = egyptChangesHtml({ circularChange: null, changes: [{ id: "c", label: "تغيير موعد التعميم", status: "CHANGE_REQUESTED", statusText: "في انتظار موافقة الوكالة على تغيير موعد التعميم", canCancel: true, original: { entryDate: "2027-01-01" }, requested: { entryDate: "2027-01-05" } }] }, esc);
  assert.match(html, /في انتظار موافقة الوكالة على تغيير موعد التعميم/);
  assert.match(html, /data-cancel-change="c"/);
  assert.doesNotMatch(html, /egyptChangeBtn/);
});

test("a ticket asks for the trip; the approval alone does not", () => {
  assert.equal(egyptTicketWanted("AIR", { flightChoice: "LATER" }), false);
  assert.deepEqual(validateEgyptTicket("AIR", { flightChoice: "REQUEST", ticketDate: "2027-01-01" }), []);
  assert.equal(validateEgyptTicket("BORDER", { busTicket: true }).length, 2);
  assert.deepEqual(validateEgyptTicket("BORDER", {}), []);
});
