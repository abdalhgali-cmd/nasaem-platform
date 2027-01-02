import { test } from "node:test";
import assert from "node:assert/strict";
import { EIGHT_SERVICES, FINDER_PLACES, FINDER_PURPOSES, finderResult, searchServices, withPublished } from "../www/js/service-finder.js";
import { SERVICE_ART } from "../www/js/service-art.js";
import { arabicNumber, railHtml, stepCountText } from "../www/js/step-rail.js";
import { applicationSteps, emptyInStep, stepErrors, stepOfError } from "../www/js/application-steps.js";
import { directionSwap, monthDay, sailingCalendar, sailingDays, sailingFieldHtml } from "../www/js/ferry-choice.js";
import { groupRequests, NO_ACTION_NOW, requestTurn } from "../www/js/request-list-view.js";

const esc = (value) => String(value ?? "");
const best = (query) => searchServices(query)[0]?.service.key;

test("everyday words find the right service", () => {
  for (const [query, key] of [["مصر", "egypt"], ["تعميم", "egypt"], ["باخرة", "ferry"], ["عبارة", "ferry"], ["العبّارات", "ferry"], ["زيارة", "family"], ["يوغندا", "uganda"], ["أوغندا", "uganda"], ["عمرة", "umrah"], ["العُمرة", "umrah"], ["اثيوبيا", "ethiopia"], ["جوبا", "south-sudan"], ["تذكرة طيران", "flight"], ["سواكن", "ferry"]]) assert.equal(best(query), key, query);
  assert.deepEqual(searchServices("ققق"), []);
  assert.deepEqual(searchServices("ا"), []);
});

test("the eight services have a picture, a page and a start of their own", () => {
  assert.equal(EIGHT_SERVICES.length, 8);
  for (const service of EIGHT_SERVICES) assert.ok(SERVICE_ART[service.key] && service.href.startsWith("/") && service.start, service.key);
  assert.equal(new Set(EIGHT_SERVICES.map((service) => service.start)).size, 8);
});

test("an unpublished service is named but has nothing to open", () => {
  const catalog = { services: [{ id: "f", code: "SVC-FERRY" }, { id: "s", code: "SVC-FAMILY-VISIT" }], visaTypes: [{ id: "v", code: "VISA-FAMILY-VISIT", applicationForm: true }, { id: "u", code: "VISA-UGANDA", active: false }] };
  const by = Object.fromEntries(withPublished(catalog).map((service) => [service.key, service.item?.id ?? null]));
  assert.equal(by.ferry, "f");
  assert.equal(by.family, "v");
  assert.equal(by.uganda, null);
});

test("every answer of the guided choice leads to a service with a reason", () => {
  for (const place of FINDER_PLACES) {
    const purposes = FINDER_PURPOSES[place.key] || [{ key: "" }];
    for (const purpose of purposes) {
      const result = finderResult(place.key, purpose.key);
      assert.ok(result?.service && result.why && result.others.every(Boolean), `${place.key}/${purpose.key}`);
    }
  }
  assert.equal(finderResult("saudi", ""), null);
});

test("the rail says what is done, now and later; only done steps can be opened", () => {
  const steps = [{ key: "a", title: "أ" }, { key: "b", title: "ب" }, { key: "c", title: "ج" }];
  const html = railHtml(steps, "b", new Set(["a"]), esc);
  assert.deepEqual([...html.matchAll(/data-state="(\w+)"/g)].map((match) => match[1]), ["done", "current", "next"]);
  assert.deepEqual([...html.matchAll(/data-go-step="(\w+)"/g)].map((match) => match[1]), ["a"]);
  assert.match(html, /aria-current="step"/);
  assert.equal(stepCountText(1, 5), "الخطوة ٢ من ٥");
  assert.equal(arabicNumber(10), "١٠");
});

const form = {
  kind: "COUNTRY_VISA", maxTravelers: 6, basics: { passportNo: true }, requirements: [{ id: "p" }],
  fields: [{ key: "option", label: "ماذا تحتاج؟", scope: "CASE", required: true, type: "SELECT" }, { key: "legs", scope: "CASE", type: "HIDDEN", required: true }, { key: "city", label: "المدينة", scope: "TRAVELER", shared: true, required: true, type: "TEXT" }],
};
const values = { case: {}, travelers: [{ fullName: "أ", passportNo: "", own: false, values: {} }, { fullName: "", passportNo: "P1", own: false, values: {} }] };

test("the steps follow what the server asks for", () => {
  assert.deepEqual(applicationSteps(form, null, values).map((step) => step.key), ["choice", "travelers", "documents", "contact", "review"]);
  assert.deepEqual(applicationSteps(form, { documents: [] }, values).map((step) => step.key), ["choice", "travelers", "contact", "review"]);
  const flight = { ...form, fields: [form.fields[1]] };
  assert.deepEqual(applicationSteps(flight, { documents: [] }, values, { countGiven: true }).map((step) => step.key), ["travelers", "contact", "review"]);
});

test("each problem waits at the step that can fix it", () => {
  assert.equal(stepOfError({ key: "option", travelerIndex: null }, form), "choice");
  assert.equal(stepOfError({ key: "travelers", travelerIndex: null }, form), "travelers");
  assert.equal(stepOfError({ key: "legs", travelerIndex: null }, form), "review");
  const check = { errors: [{ key: "city", travelerIndex: 0, message: "أ" }, { key: "fullName", travelerIndex: 1, message: "ب" }, { key: "travelers", travelerIndex: null, message: "ج" }] };
  assert.deepEqual(stepErrors("travelers", check, form, { traveler: 0, last: false }), ["أ"]);
  assert.deepEqual(stepErrors("travelers", check, form, { traveler: 1, last: true }), ["ب", "ج"]);
  assert.deepEqual(emptyInStep("choice", form, values), ["ماذا تحتاج؟: مطلوب."]);
  assert.deepEqual(emptyInStep("travelers", form, values, 0), ["رقم الجواز: مطلوب.", "المدينة: مطلوب."]);
  assert.deepEqual(emptyInStep("travelers", form, values, 1), ["الاسم: مطلوب."]); // the shared city is the first traveler's
});

test("sailings are grouped by day in order; the direction can be swapped", () => {
  const days = sailingDays([{ value: "2", label: "الأربعاء 2027-01-06 — دليلة — الإبحار 18:00" }, { value: "1", label: "الأحد 2027-01-03 — الجودي" }, { value: "3", label: "الأحد 2027-01-03 — عمان (مؤجلة)" }]);
  assert.deepEqual(days.map((day) => [day.day, day.rows.map((row) => row.text)]), [["2027-01-03", ["الجودي", "عمان (مؤجلة)"]], ["2027-01-06", ["دليلة · الإبحار 18:00"]]]);
  const field = { options: [{ value: "A", label: "ذهاب" }, { value: "B", label: "إياب" }] };
  assert.match(directionSwap(field, "A", esc), /data-swap="B"/);
  assert.equal(directionSwap(field, "", esc), "");
});

test("the ferry calendar opens on the chosen or first sailing, counts each day and moves between months", () => {
  const options = [["1", "2027-01-03"], ["2", "2027-01-03"], ["3", "2027-01-20"], ["4", "2027-03-01"]].map(([value, day]) => ({ value, label: `يوم ${day} — سفينة ${value}`, note: "الناقل: س" }));
  const first = sailingCalendar(options);
  assert.equal(first.day, "2027-01-03");
  assert.deepEqual(first.months.map((month) => month.key), ["2027-01", "2027-03"]);
  assert.deepEqual(first.months[0].cells.filter((cell) => cell.count).map((cell) => [cell.day, cell.count]), [["2027-01-03", 2], ["2027-01-20", 1]]);
  assert.equal(first.months[0].cells.length, 31);
  assert.equal(first.months[0].lead, 6); // 1 January 2027 is a Friday; the week starts on Saturday
  assert.equal(monthDay(first, 1), "2027-03-01");
  assert.equal(monthDay(first, -1), "");
  assert.equal(sailingCalendar(options, "4").day, "2027-03-01");
  assert.equal(sailingCalendar(options, "4", "2027-01-20").day, "2027-01-20");
  const html = sailingFieldHtml({ key: "sailing", label: "الرحلة", options }, "", esc);
  assert.equal((html.match(/type="radio"/g) || []).length, 4);
  assert.equal((html.match(/data-cal-rows="[^"]+" hidden/g) || []).length, 2);
  // An older server without a date in the label still lists its sailings.
  assert.equal(sailingCalendar([{ value: "x", label: "رحلة خاصة" }]).months.length, 0);
});

test("whose turn it is comes from the server's own list", () => {
  assert.equal(requestTurn({ status: "NEW", nextActions: [], progress: { label: "قيد المراجعة" } }).title, NO_ACTION_NOW);
  assert.equal(requestTurn({ status: "NEW", nextActions: [{ code: "AWAIT_DOCUMENT_REVIEW", label: "ينتظر" }] }).kind, "waiting");
  const turn = requestTurn({ status: "NEW", nextActions: [{ code: "SEND_TRANSFER", label: "تحويل المبلغ" }, { code: "UPLOAD_DOCUMENT", label: "رفع" }] });
  assert.deepEqual([turn.kind, turn.title, turn.more], ["action", "تحويل المبلغ", 1]);
  assert.equal(requestTurn({ status: "NEW", progress: { stage: "IN_EXECUTION" }, deliverables: [{}] }).kind, "ready");
  assert.equal(requestTurn({ status: "CLOSED", nextActions: [{ code: "SEND_TRANSFER", label: "x" }] }).kind, "done");
  assert.deepEqual(Object.values(groupRequests([{ status: "CLOSED" }, { status: "NEW" }, { status: "NEW", nextActions: [{ code: "REVIEW_INVOICE", label: "y" }] }])).map((rows) => rows.length), [1, 1, 1]);
});
