import "./helpers/journeyLimits.js";
import "./env.js";
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import prisma from "../src/config/database.js";
import { app, request } from "./helpers/api.js";
import { createStaffUser, staffClient } from "./helpers/staff.js";
import { PDF, testPhone, trackingClient, claimFor } from "./helpers/workflow.js";
import { fieldShown, readDetails } from "../src/modules/application-forms/application-forms.js";
import { applicationWarnings } from "../src/modules/application-forms/application-requests.js";
import { addWorkingHours } from "../src/modules/working-calendar/working-calendar.js";

// Ethiopia, Uganda, South Sudan (owner brief 2026-12-22, section 12).
// Prices below are fixtures; the services ship without one.
const day = (n) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const phones = [];
let admin; let employee; let accountant; let visas;
const PNG = () => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]);

const trip = (over = {}) => ({ departureCity: "بورتسودان", arrivalAirport: "أديس أبابا (ADD)", travelDate: day(30), ...over });
async function apply(code, { caseValues = { option: "VISA_ONLY" }, travelers = 2, trips = [trip()], skip = [], accepted = null, details } = {}) {
  const visa = visas[code];
  const phone = testPhone();
  phones.push(phone);
  const docs = visa.requirements.filter((r) => r.scope === "TRAVELER").flatMap((r) => Array.from({ length: travelers }, (_, i) => ({ r, i }))).filter(({ r, i }) => !skip.includes(`${r.attachmentType}:${i}`));
  let req = request(app).post("/api/contact-requests").field("name", "TEST-CV عميل").field("phone", phone).field("message", "TEST-CV طلب").field("visaTypeId", visa.id)
    .field("travelers", JSON.stringify(Array.from({ length: travelers }, (_, i) => ({ fullName: `TEST-CV مسافر ${i + 1}`, isPrimary: i === 0 }))))
    .field("travelerCount", String(travelers))
    .field("documentLabels", JSON.stringify(docs.map(({ r }) => r.name))).field("documentRequirementIds", JSON.stringify(docs.map(({ r }) => r.id))).field("documentTravelerIndexes", JSON.stringify(docs.map(({ i }) => String(i))));
  if (details !== null) req = req.field("applicationDetails", JSON.stringify(details || { case: caseValues, travelers: trips }));
  if (accepted) req = req.field("acceptedTotal", String(accepted.total)).field("acceptedCurrency", accepted.currency);
  for (const { r, i } of docs) req = req.attach("documents", PNG(), { filename: `${r.attachmentType}-${i}.png`, contentType: "image/png" });
  const res = await req;
  if (res.status === 201) await claimFor(employee, res.body.data.id);
  return { res, phone, tracking: trackingClient(phone), id: res.body?.data?.id };
}
const check = (code, body) => request(app).post(`/api/application-forms/${visas[code].id}/check`).send(body);
const setPrice = (code, amount, currency = "USD") => admin.post("/api/service-prices").send({ code, amount: String(amount), currency });
async function pay(id) {
  await prisma.contactRequest.update({ where: { id }, data: { paymentStatus: "UNDER_REVIEW" } });
  await prisma.contactRequestDocument.create({ data: { contactRequestId: id, label: "إيصال", fileName: "r.pdf", storagePath: "x/r.pdf", mimeType: "application/pdf", sizeBytes: 10, classification: "FINANCIAL_DOCUMENT" } });
  const res = await accountant.post(`/api/contact-requests/${id}/confirm-payment`).send({});
  assert.equal(res.status, 200, JSON.stringify(res.body));
}

before(async () => {
  admin = staffClient(await createStaffUser({ role: "ADMIN" }));
  employee = staffClient(await createStaffUser({ role: "EMPLOYEE" }));
  accountant = staffClient(await createStaffUser({ role: "ACCOUNTANT" }));
  const rows = await prisma.visaType.findMany({ where: { code: { in: ["VISA-ETHIOPIA", "VISA-UGANDA", "VISA-SOUTH-SUDAN"] } }, include: { requirements: true } });
  visas = Object.fromEntries(rows.map((row) => [row.code, row]));
  assert.equal(rows.length, 3, "seeded, each its own service");
});
after(async () => {
  await prisma.servicePrice.deleteMany({ where: { code: { startsWith: "VISA_" } } });
  const own = await prisma.contactRequest.findMany({ where: { name: "TEST-CV عميل" }, select: { id: true } });
  await prisma.contactRequest.deleteMany({ where: { parentRequestId: { in: own.map((r) => r.id) } } });
  await prisma.contactRequest.deleteMany({ where: { id: { in: own.map((r) => r.id) } } });
  await prisma.setting.deleteMany({ where: { key: { startsWith: "country-visas" } } });
});

describe("the form the server describes", () => {
  test("express is Uganda's only, and follows the setting", async () => {
    const keys = async (code) => (await request(app).get(`/api/application-forms/${visas[code].id}`)).body.data.fields.map((f) => f.key);
    assert.ok((await keys("VISA-UGANDA")).includes("speed"));
    for (const code of ["VISA-ETHIOPIA", "VISA-SOUTH-SUDAN"]) assert.ok(!(await keys(code)).includes("speed"), code);
    const settings = (await admin.get("/api/country-visas")).body.data.settings;
    assert.equal((await employee.put("/api/country-visas").send(settings)).status, 403);
    assert.equal((await admin.put("/api/country-visas").send({ ...settings, uganda: { ...settings.uganda, expressEnabled: false } })).status, 200);
    assert.ok(!(await keys("VISA-UGANDA")).includes("speed"));
    assert.equal((await admin.put("/api/country-visas").send(settings)).status, 200);
    assert.equal((await request(app).get(`/api/application-forms/${(await prisma.visaType.findUnique({ where: { code: "VISA-INTERNATIONAL" } })).id}`)).status, 404);
  });

  test("shared trip: later travelers use the first one's unless they give their own; unknown and hidden values are dropped", () => {
    const fields = [{ key: "a", label: "أ", scope: "CASE", type: "YES_NO" }, { key: "b", label: "ب", scope: "CASE", type: "TEXT", showWhen: { a: "true" } }, { key: "city", label: "المدينة", scope: "TRAVELER", type: "TEXT", required: true, shared: true }];
    const { details, errors } = readDetails(fields, { case: { a: "false", b: "x", evil: "y" }, travelers: [{ city: "عطبرة" }, {}, { city: "كسلا" }] }, 3);
    assert.deepEqual([details, errors], [{ case: { a: "false" }, travelers: [{ city: "عطبرة" }, { city: "عطبرة" }, { city: "كسلا" }] }, []]);
    assert.equal(fieldShown(fields[1], { a: "true" }), true);
  });

  test("a live check: past date refused, near date and a foreign airport only warned", async () => {
    const travelers = [{ fullName: "TEST مسافر" }];
    const past = await check("VISA-ETHIOPIA", { travelers, details: { case: { option: "VISA_ONLY" }, travelers: [trip({ travelDate: day(-2) })] } });
    assert.ok(past.body.data.errors.some((e) => e.key === "travelDate"));
    const near = await check("VISA-ETHIOPIA", { travelers, details: { case: { option: "VISA_ONLY" }, travelers: [trip({ travelDate: day(2), arrivalAirport: "نيروبي" })] } });
    assert.deepEqual(near.body.data.errors, []);
    assert.equal(near.body.data.warnings.length, 2);
    assert.equal(near.body.data.price, null, "no price is invented");
  });
});

describe("applying", () => {
  test("without a price: a quote request, no invoice; an older app without the trip is told to update", async () => {
    const { res, id, tracking } = await apply("VISA-SOUTH-SUDAN", { trips: [trip({ arrivalAirport: "جوبا (JUB)" })] });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const row = await prisma.contactRequest.findUnique({ where: { id }, include: { invoice: true } });
    assert.deepEqual([row.pricingMode, row.invoice, row.intakeData.application.travelers.length], ["QUOTE", null, 2]);
    const mine = await tracking.request(id);
    assert.equal(mine.application.travelers[1].rows.find((r) => r.key === "arrivalAirport").value, "جوبا (JUB)");
    assert.equal(mine.application.travelers[0].visa.label, "في انتظار صدور التأشيرة");
    assert.equal((await apply("VISA-ETHIOPIA", { details: null })).res.body.code, "APPLICATION_DETAILS_REQUIRED");
  });

  test("one traveler without a photo: refused naming the traveler; tickets and hotel stay optional", async () => {
    const { res } = await apply("VISA-ETHIOPIA", { skip: ["personal_photo:1"] });
    assert.equal(res.body.code, "APPLICATION_INCOMPLETE");
    assert.deepEqual(res.body.details.errors.map((e) => e.travelerIndex), [1]);
  });

  test("Uganda express: price lines and total are the server's; a tampered total creates nothing", async () => {
    await setPrice("VISA_UGANDA", 90);
    const details = { case: { option: "VISA_ONLY", speed: "EXPRESS" }, travelers: [trip({ arrivalAirport: "عنتيبي (EBB)" })] };
    const live = await check("VISA-UGANDA", { travelers: [{ fullName: "TEST أ" }, { fullName: "TEST ب" }], details });
    assert.equal(live.body.data.price.total, "280", "(90 + 50) × 2");
    assert.equal((await apply("VISA-UGANDA", { caseValues: details.case, trips: details.travelers, accepted: { total: 180, currency: "USD" } })).res.body.code, "PRICE_CHANGED");
    const { res, id, tracking } = await apply("VISA-UGANDA", { caseValues: details.case, trips: details.travelers, accepted: { total: 280, currency: "USD" } });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.ok(res.body.data.paymentAccess, "straight to payment");
    await pay(id);
    const row = await prisma.contactRequest.findUnique({ where: { id } });
    const { processing } = row.intakeData.application;
    assert.equal(processing.hours, 24);
    assert.equal(processing.dueAt, addWorkingHours(processing.startedAt, 24).toISOString(), "working hours, from the payment");
    assert.equal(row.priority, "HIGH");
    assert.equal((await tracking.request(id)).application.target.dueAt, processing.dueAt);
  });
});

describe("processing", () => {
  test("partial issuance keeps the request open; then the flight is offered once", async () => {
    await setPrice("VISA_ETHIOPIA", 70);
    const { id, res, tracking } = await apply("VISA-ETHIOPIA", { accepted: { total: 140, currency: "USD" } });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const flight = () => tracking.post(`/api/tracking/requests/${id}/application/ticket`).send({});
    assert.equal((await flight()).body.code, "FLIGHT_NOT_OFFERED");
    await pay(id);
    await prisma.contactRequestDocument.updateMany({ where: { contactRequestId: id }, data: { status: "ACCEPTED" } });
    await prisma.contactRequest.update({ where: { id }, data: { executionStartedAt: new Date() } });
    const [first, second] = (await prisma.traveler.findMany({ where: { contactRequestId: id }, orderBy: { sortOrder: "asc" } })).map((t) => t.id);
    assert.equal((await employee.patch(`/api/contact-requests/${id}/travelers/${second}/visa-state`).send({ state: "EXTERNAL_AUTHORITY" })).status, 200);
    const publish = (traveler) => employee.post(`/api/contact-requests/${id}/deliverables`).field("label", "التأشيرة").field("travelerIds", JSON.stringify([traveler])).field("publish", "true").attach("file", PDF(), { filename: "visa.pdf", contentType: "application/pdf" });
    const issued = await publish(first);
    assert.equal(issued.status, 201, JSON.stringify(issued.body));
    let mine = await tracking.request(id);
    assert.deepEqual(mine.application.travelers.map((t) => t.visa.label), ["صدرت التأشيرة", "لدى الجهة المختصة"]);
    assert.notEqual(mine.status, "CLOSED", "the group is not complete");
    assert.equal(mine.application.tickets[0].state, "OFFERED");
    const [a, b] = await Promise.all([flight(), flight()]);
    assert.equal(a.body.data.inquiryId, b.body.data.inquiryId);
    assert.equal(await prisma.contactRequest.count({ where: { parentRequestId: id } }), 1);
    await publish(second);
    mine = await tracking.request(id);
    assert.deepEqual([mine.status, mine.outcome], ["CLOSED", "COMPLETED"]);
  });

  test("visa with a flight: the inquiry opens with the request, and carries each trip", async () => {
    const { id, res } = await apply("VISA-SOUTH-SUDAN", { caseValues: { option: "WITH_FLIGHT" }, trips: [trip(), trip({ departureCity: "عطبرة" })] });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const inquiry = await prisma.contactRequest.findFirst({ where: { parentRequestId: id } });
    assert.deepEqual([inquiry.linkKind, inquiry.pricingMode], ["APPLICATION_FLIGHT", "QUOTE"]);
    assert.match(inquiry.message, /عطبرة/);
  });

  test("moving one traveler's date needs the agency; staff see dates that cannot be met", async () => {
    const { id, tracking } = await apply("VISA-SOUTH-SUDAN");
    const [first] = (await tracking.request(id)).application.travelers;
    const asked = await tracking.post(`/api/tracking/requests/${id}/changes`).send({ kind: "APPLICATION_TRAVEL_DATE", data: { travelDate: day(40), travelerIds: [first.id] } });
    assert.equal(asked.status, 201, JSON.stringify(asked.body));
    const dates = async () => (await prisma.contactRequest.findUnique({ where: { id } })).intakeData.application.travelers.map((t) => t.travelDate);
    assert.deepEqual(await dates(), [day(30), day(30)]);
    assert.equal((await employee.patch(`/api/contact-requests/${id}/changes/${asked.body.data.id}`).send({ decision: "APPROVE" })).status, 200);
    assert.deepEqual(await dates(), [day(40), day(30)]);
    const staff = await employee.get(`/api/contact-requests/${id}/application`);
    assert.equal(staff.body.data.changes[0].decisions.includes("COMPLETE"), true);
    const row = { status: "NEW", visaType: { code: "VISA-ETHIOPIA" }, deliverables: [], travelers: [{ id: "t", fullName: "أ" }], intakeData: { application: { travelers: [{ travelDate: day(10) }], processing: { dueAt: new Date(Date.now() + 12 * 86_400_000).toISOString() } } } };
    assert.deepEqual(applicationWarnings(row).map((w) => w.code), ["TRAVEL_BEFORE_TARGET"]);
  });
});
