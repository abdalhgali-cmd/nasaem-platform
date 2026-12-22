import test from "node:test";
import assert from "node:assert/strict";
import { applicationHtml, detailsOf, fieldHtml, fieldShown, filesWithoutTraveler, summaryHtml } from "../www/js/application-view.js";

const esc = (value) => String(value ?? "").replace(/</g, "&lt;");
const form = { fields: [{ key: "option", scope: "CASE" }, { key: "city", scope: "TRAVELER", shared: true }, { key: "relation", scope: "TRAVELER" }] };

test("a later traveler sends shared fields only when their trip differs", () => {
  const travelers = [{ values: { city: "أ", relation: "x" } }, { values: { city: "ب", relation: "y" } }, { own: true, values: { city: "ج" } }];
  assert.deepEqual(detailsOf(form, { case: { option: "V" }, travelers }).travelers, [{ city: "أ", relation: "x" }, { relation: "y" }, { city: "ج", relation: "" }]);
});

test("removing a traveler keeps every file with its owner", () => {
  const files = new Map([["p::0", "a"], ["p::1", "b"], ["p::2", "c"], ["hotel::", "h"]]);
  assert.deepEqual([...filesWithoutTraveler(files, 1)], [["p::0", "a"], ["p::1", "c"], ["hotel::", "h"]]);
});

test("fields: conditions, escaping, required mark", () => {
  assert.equal(fieldShown({ showWhen: { a: ["1", "2"] } }, { a: "2" }), true);
  assert.equal(fieldShown({ showWhen: { a: "1" } }, {}), false);
  assert.match(fieldHtml({ key: "k", label: "<b>", type: "TEXT", required: true }, "n", "<i>", esc), /&lt;b> \*.*value="&lt;i>"/s);
});

test("the total needs a confirmation; without a price nothing looks payable", () => {
  const price = { currency: "USD", total: "280", amountSdg: null, lines: [{ label: "تأشيرة", quantity: 2, total: "180" }] };
  assert.match(summaryHtml({ price }, false, esc), /280 USD/);
  assert.doesNotMatch(summaryHtml({ price }, false, esc), /checked/);
  assert.match(summaryHtml({ price: null }, false, esc), /السعر بعد المراجعة/);
});

test("the request view: each traveler's visa, and the flight only when offered", () => {
  const application = { rows: [], travelers: [{ id: "1", name: "أ", rows: [], visa: { issued: true, label: "صدرت التأشيرة" } }], changes: [], availableChanges: [], target: { dueAt: null, hours: 72 }, flight: { state: "OFFERED" } };
  assert.match(applicationHtml(application, esc), /applicationFlightBtn/);
  assert.doesNotMatch(applicationHtml({ ...application, flight: { state: "NONE" } }, esc), /applicationFlightBtn/);
  assert.equal(applicationHtml(null, esc), "");
});
