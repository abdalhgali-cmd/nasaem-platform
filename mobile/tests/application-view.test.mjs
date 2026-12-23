import test from "node:test";
import assert from "node:assert/strict";
import { flightReservationHtml, timeLeft, ferryTripHtml, ticketCaseFormHtml, ticketCasesHtml, withValue, applicationHtml, biometricFormHtml, familyVisitHtml, detailsOf, fieldHtml, fieldShown, filesWithoutTraveler, summaryHtml, fillFromPassport } from "../www/js/application-view.js";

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
  const application = { rows: [], travelers: [{ id: "1", name: "أ", rows: [], visa: { issued: true, label: "صدرت التأشيرة" } }], changes: [], availableChanges: [], target: { dueAt: null, hours: 72 }, tickets: [{ mode: "AIR", label: "تذكرة طيران", state: "OFFERED" }] };
  assert.match(applicationHtml(application, esc), /data-application-ticket="AIR"/);
  assert.doesNotMatch(applicationHtml({ ...application, tickets: [] }, esc), /data-application-ticket/);
  assert.equal(applicationHtml(null, esc), "");
});

const visit = {
  documents: [{ id: "d1", label: "قسيمة الزواج", reason: "إثبات", hint: "", traveler: "أ", state: "MISSING", stateLabel: "لم يُرفع بعد", attestations: [{ authority: "الخارجية", done: false }], originalRequired: true, note: null, canUpload: true, assistance: [{ type: "ATTEST", label: "وثّقوه", price: null, request: null }] }],
  appointment: null, canRequest: true, noShowFee: null, changeFee: null, preferredCenter: "p", centers: [{ id: "p", name: "مركز", city: "بورتسودان", suggested: ["2027-01-03"] }], arriveBeforeHours: 2, embassyReceipts: [], yellowCard: null,
};

test("family visit: documents, the appointment request, and nothing imposed", () => {
  const html = familyVisitHtml(visit, esc);
  assert.match(html, /data-supporting-upload="d1"/);
  assert.match(html, /biometricRequestBtn/);
  assert.doesNotMatch(html, /noShowBtn|data-yellow-card/);
  const missed = familyVisitHtml({ ...visit, canRequest: false, noShowFee: { perPerson: "285", people: 2, total: "570", currency: "SAR", request: null } }, esc);
  assert.match(missed, /285 SAR × 2 = 570 SAR/);
  assert.match(missed, /id="noShowBtn" disabled/);
  assert.match(familyVisitHtml(visit, esc, { issued: true }), /data-yellow-card="no"/);
});

test("changing an appointment shows its fee, or says a person reviews it", () => {
  assert.match(biometricFormHtml(visit, esc, { change: true, tomorrow: "2027-01-01" }), /يراجع موظف طلبك أولًا/);
  assert.match(biometricFormHtml({ ...visit, changeFee: { perPerson: "100", people: 1, total: "100", currency: "SAR" } }, esc, { change: true, tomorrow: "2027-01-01" }), /name="agree" required/);
});

test("an answer that depended on the changed one is dropped", () => {
  const fields = [{ key: "direction" }, { key: "sailing", showWhen: { direction: "A" } }, { key: "classKey", showWhen: { sailing: "s1" } }];
  assert.deepEqual(withValue(fields, { direction: "A", sailing: "s1", classKey: "BED" }, "direction", "B"), { direction: "B" });
  assert.deepEqual(withValue(fields, { direction: "A", sailing: "s1", classKey: "BED" }, "direction", "A"), { direction: "A", sailing: "s1", classKey: "BED" });
});

const trip = { vessel: "دليلة", classLabel: "درجة أولى بسرير", status: "SCHEDULED", statusText: "في موعدها", origin: "سواكن", destination: "جدة", date: "2027-02-01", arriveBy: "14:00", supplierBooked: false, messages: [{ id: "m", title: "تغيير موعد الحضور", body: "<b>الساعة 12</b>", at: "2027-01-20T00:00:00Z" }] };
test("a sailing is booked only when the carrier confirmed; its messages are escaped", () => {
  assert.match(ferryTripHtml(trip, esc), /لم يتأكد الحجز لدى شركة النقل بعد/);
  assert.match(ferryTripHtml({ ...trip, supplierBooked: true }, esc), /أكدت شركة النقل الحجز/);
  assert.doesNotMatch(ferryTripHtml(trip, esc), /<b>الساعة/);
});

test("a cancellation shows every amount, asks for the account and for agreement", () => {
  const quoted = { id: "c", kind: "CANCEL", label: "إلغاء التذكرة", status: "QUOTED", statusText: "بانتظار موافقتك", travelers: ["أ"], canWithdraw: false, quote: { base: "400", lines: [{ label: "رسوم", amount: "100" }], total: "0", refundable: "300", currency: "SAR", conditions: "خصم" } };
  const html = ticketCasesHtml({ cases: [quoted], canAsk: false, travelers: [] }, esc);
  for (const part of [/400 SAR/, /- 100 SAR/, /300 SAR/, /name="accountNumber"/, /name="agree" required/]) assert.match(html, part);
  assert.doesNotMatch(ticketCasesHtml({ cases: [{ ...quoted, quote: { ...quoted.quote, refundable: "0" } }], canAsk: false, travelers: [] }, esc), /accountNumber/);
  assert.equal(ticketCasesHtml({ cases: [], canAsk: false, travelers: [] }, esc), "");
  assert.match(ticketCaseFormHtml("MODIFY", { travelers: [{ id: "1", name: "أ" }, { id: "2", name: "ب" }], wholeRequest: true }, [{ id: "s", directionLabel: "من سواكن إلى جدة", date: "2027-02-01", vessel: "دليلة", classes: [{ key: "BED", label: "سرير" }] }], esc), /value="s\|BED"/);
});

const reserved = { state: "AWAITING_PAYMENT", stateText: "تم الحجز المبدئي", legs: [{ from: "PZU", to: "JED", date: "2027-02-01", offer: null }], pnr: "ABC123", deadline: "2027-01-02T00:00:00Z", paymentLock: null, indicative: null, previousPrice: null, price: { total: "100000", currency: "SDG" }, canRevalidate: false, canReselect: false, tickets: [] };
test("a reservation: its deadline counts down and its reference is not called a ticket", () => {
  assert.equal(timeLeft("2027-01-02T00:00:00Z", Date.parse("2026-12-31T21:58:57Z")), "1 يوم و 02:01:03");
  assert.equal(timeLeft("2027-01-02T00:00:00Z", Date.parse("2027-01-02T00:00:00Z")), null);
  const html = flightReservationHtml(reserved, esc, Date.parse("2027-01-01T23:00:00Z"));
  assert.match(html, /01:00:00/);
  assert.match(html, /ليس تذكرة بعد/);
  const expired = flightReservationHtml({ ...reserved, state: "EXPIRED", pnr: null, deadline: null, paymentLock: "انتهت مهلة الحجز المبدئي", canRevalidate: true, canReselect: true }, esc);
  assert.doesNotMatch(expired, /flightCountdown|ABC123/);
  assert.match(expired, /flightRevalidateBtn/);
});

test("a booked flight is no longer one the agency will propose", () => {
  const legs = [{ from: "PZU", to: "JED", date: "2027-01-02", offer: null }];
  assert.match(flightReservationHtml({ ...reserved, legs, pnr: null }, esc), /تقترح الوكالة الرحلة/);
  const booked = flightReservationHtml({ ...reserved, legs, state: "TICKETED" }, esc);
  assert.match(booked, /حجزتها الوكالة/);
  assert.doesNotMatch(booked, /تقترح الوكالة/);
});

test("a changed price shows both amounts", () => {
  const html = flightReservationHtml({ ...reserved, state: "RESERVED", previousPrice: { total: "90000", currency: "SDG" } }, esc);
  assert.match(html, /90,000 SDG.*100,000 SDG/s);
});

test("a passport reading fills only what is empty, and never the Arabic name", () => {
  const read = { latinName: "AHMED ALI", passportNo: "P1", birthDate: "1990-01-01", nationality: "سوداني" };
  const empty = () => ({ fullName: "", passportNo: "", birthDate: "", nationality: "" });
  assert.deepEqual(fillFromPassport(empty(), read, { nationality: true }), { fullName: "AHMED ALI", passportNo: "P1", birthDate: "1990-01-01", nationality: "سوداني" });
  assert.deepEqual(fillFromPassport({ ...empty(), passportNo: "X9" }, read, { arabicFourNames: true }), { fullName: "", passportNo: "X9", birthDate: "1990-01-01", nationality: "" });
});
