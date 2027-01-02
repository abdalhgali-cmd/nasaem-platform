import "./helpers/journeyLimits.js";
import "./env.js";
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import XLSX from "xlsx";
import prisma from "../src/config/database.js";
import { app, request } from "./helpers/api.js";
import { createStaffUser, staffClient } from "./helpers/staff.js";
import { PDF, testPhone, trackingClient, claimFor } from "./helpers/workflow.js";
import { ageCategory } from "../src/modules/ferries/ferry-fares.js";
import { readDate, readTime } from "../src/modules/ferries/ferry-import.js";
import { ferrySailings } from "../src/modules/whatsapp-bot/pricing.service.js";

// Ferries (owner brief 2026-12-22, section 14). Dates, fares and people are fixtures.
const day = (n) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const NAME = "TEST-FERRY عميل";
let admin; let desk; let outsider; let accountant; let service; let fleet; let kenzi; let deskUser;
const vessel = (key) => fleet.vessels.find((v) => v.key === key);

async function sail(key, date, over = {}) {
  const res = await desk.post("/api/ferries/desk/sailings").send({ vesselId: vessel(key).id, operatorId: kenzi.id, direction: "SUAKIN_JEDDAH", date, arriveBy: "14:00", departureTime: "18:00", ...over });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.data.sailing;
}
const fare = (key, classKey, over = {}) => desk.post("/api/ferries/desk/fares").send({ vesselId: vessel(key).id, direction: "SUAKIN_JEDDAH", classKey, adult: "300", child: "200", infant: "50", currency: "SAR", validFrom: day(0), ...over });
let serial = 0;
const person = (over = {}) => ({ fullName: "محمد أحمد علي حسن", birthDate: "1990-01-01", nationality: "سوداني", passportNo: `SF${Date.now()}${serial += 1}`.slice(-9), ...over });
const details = (sailing, classKey) => ({ case: { direction: sailing.direction, sailing: sailing.id, classKey }, travelers: [] });
const check = async (sailing, classKey, travelers) => (await request(app).post(`/api/application-forms/${service.id}/check`).send({ details: details(sailing, classKey), travelers })).body.data;
async function book(sailing, classKey, travelers, total) {
  const phone = testPhone();
  const res = await request(app).post("/api/contact-requests").send({ name: NAME, phone, message: "TEST حجز عبّارة", serviceId: service.id, travelers, travelerCount: travelers.length, applicationDetails: details(sailing, classKey), ...(total ? { acceptedTotal: total, acceptedCurrency: "SAR" } : {}) });
  // The ferry desk takes the booking before working it (OPS-02).
  if (res.status === 201) await claimFor(desk, res.body.data.id);
  return { res, id: res.body?.data?.id, tracking: trackingClient(phone), phone };
}
async function pay(id) {
  await prisma.contactRequest.update({ where: { id }, data: { paymentStatus: "UNDER_REVIEW" } });
  await prisma.contactRequestDocument.create({ data: { contactRequestId: id, label: "إيصال", fileName: "r.pdf", storagePath: "x/r.pdf", mimeType: "application/pdf", sizeBytes: 10, classification: "FINANCIAL_DOCUMENT" } });
  const res = await accountant.post(`/api/contact-requests/${id}/confirm-payment`).send({});
  assert.equal(res.status, 200, JSON.stringify(res.body));
}
async function paid(sailing, classKey, travelers, total) {
  const made = await book(sailing, classKey, travelers, total);
  assert.equal(made.res.status, 201, JSON.stringify(made.res.body));
  await pay(made.id);
  const start = await desk.post(`/api/contact-requests/${made.id}/start-execution`).send({});
  assert.equal(start.status, 200, JSON.stringify(start.body));
  const staff = `/api/contact-requests/${made.id}/ticket-cases`;
  return { ...made, view: () => made.tracking.request(made.id), ask: (body) => made.tracking.post(`/api/tracking/requests/${made.id}/ticket-cases`).send(body), answer: (caseId, body) => made.tracking.post(`/api/tracking/requests/${made.id}/ticket-cases/${caseId}/answer`).send(body),
    quote: (caseId, body) => desk.post(`${staff}/${caseId}/quote`).send(body), complete: (caseId, file) => { const r = desk.post(`${staff}/${caseId}/complete`).field("supplierReference", "CARRIER-1"); return file ? r.attach("file", PDF(), { filename: "new.pdf", contentType: "application/pdf" }) : r; }, staff };
}
const ticket = (id, travelerIds, label = "تذكرة") => desk.post(`/api/contact-requests/${id}/deliverables`).field("label", label).field("travelerIds", JSON.stringify(travelerIds)).field("publish", "true").attach("file", PDF(), { filename: "t.pdf", contentType: "application/pdf" });
const bank = { beneficiary: "TEST مستفيد", bankName: "TEST بنك", accountNumber: "1234567890" };

const clean = async () => {
  const own = await prisma.contactRequest.findMany({ where: { name: NAME }, select: { id: true } });
  await prisma.contactRequest.deleteMany({ where: { parentRequestId: { in: own.map((r) => r.id) } } });
  await prisma.contactRequest.deleteMany({ where: { id: { in: own.map((r) => r.id) } } });
  await prisma.ferrySchedule.deleteMany({ where: { vesselId: { not: null } } });
  await prisma.ferryFare.deleteMany({});
  await prisma.ferryScheduleImport.deleteMany({});
};

before(async () => {
  await clean(); // rows of an interrupted run
  admin = staffClient(await createStaffUser({ role: "ADMIN" }));
  outsider = staffClient(await createStaffUser({ role: "EMPLOYEE" }));
  accountant = staffClient(await createStaffUser({ role: "ACCOUNTANT" }));
  deskUser = await createStaffUser({ role: "EMPLOYEE" });
  desk = staffClient(deskUser);
  const row = deskUser;
  const department = await prisma.staffDepartment.upsert({ where: { organizationId_key: { organizationId: row.organizationId, key: "FERRY" } }, update: { active: true }, create: { organizationId: row.organizationId, key: "FERRY", name: "العبّارات" } });
  await prisma.staffDepartmentMember.create({ data: { departmentId: department.id, userId: row.id } });
  service = await prisma.service.findFirst({ where: { code: "SVC-FERRY" } });
  fleet = (await admin.get("/api/ferries/desk")).body.data;
  kenzi = fleet.operators.find((o) => o.name === "كنزي");
});
after(clean);

describe("fleet, fares and ages", () => {
  test("the approved vessels sell only their own classes; Al-Joudi's operator is not invented", async () => {
    assert.deepEqual(Object.fromEntries(fleet.vessels.map((v) => [v.key, v.classes])), { AL_JOUDI: ["BED"], OMAN: ["SEAT"], DALILA: ["FIRST_BED", "PULLMAN_SEAT"], MONT_EXPRESS: ["FIRST_BED", "PULLMAN_SEAT"] });
    assert.deepEqual(fleet.vessels.filter((v) => v.groupTicket).map((v) => v.key), ["AL_JOUDI"]);
    assert.equal((await fare("OMAN", "BED")).body.code, "CLASS_NOT_OFFERED");
  });
  test("infant under 2, child 2 to under 12, adult from 12: the birthday on the travel date counts", () => {
    const v = { infantBelow: 2, adultFrom: 12 };
    assert.deepEqual(["2028-06-02", "2028-06-01", "2018-06-02", "2018-06-01"].map((b) => ageCategory(b, "2030-06-01", v)), ["infant", "child", "child", "adult"]);
    assert.equal(ageCategory("2031-01-01", "2030-06-01", v), null);
  });
  test("only the ferry department and managers change fares and sailings", async () => {
    assert.equal((await outsider.post("/api/ferries/desk/fares").send({})).body.code, "FERRY_DESK_ONLY");
    assert.equal((await outsider.get("/api/ferries/desk")).status, 200);
    assert.equal((await desk.put(`/api/ferries/desk/vessels/${vessel("OMAN").id}`).send({})).status, 403);
  });
});

describe("booking", () => {
  test("price by class and age; no fare means a quote; a newer fare applies to new bookings and never to a recorded one", async () => {
    const sailing = await sail("DALILA", day(20));
    const family = [person(), person({ birthDate: day(-365 * 5) }), person({ birthDate: day(-200) })];
    assert.equal((await check(sailing, "FIRST_BED", family)).price, null, "no fare, no invented price");
    assert.equal((await fare("DALILA", "FIRST_BED")).status, 201);
    const priced = await check(sailing, "FIRST_BED", family);
    assert.deepEqual([priced.price.total, priced.price.lines.length, priced.errors.length], ["550", 3, 0]);
    assert.equal((await check(sailing, "PULLMAN_SEAT", family)).price, null);
    const booked = await paid(sailing, "FIRST_BED", family, "550");
    assert.equal((await fare("DALILA", "FIRST_BED", { adult: "400" })).status, 201);
    assert.equal((await book(sailing, "FIRST_BED", [person()], "300")).res.body.code, "PRICE_CHANGED");
    assert.equal((await check(sailing, "FIRST_BED", [person()])).price.total, "400");
    const view = await booked.view();
    assert.equal(Number(view.invoice.amount), 550);
    assert.deepEqual([view.application.ferry.vessel, view.application.ferry.arriveBy, view.application.ferry.supplierBooked], ["دليلة", "14:00", false]);
    // One sailing's own fare wins over the vessel's.
    assert.equal((await fare("DALILA", "FIRST_BED", { adult: "450", scheduleId: sailing.id })).status, 201);
    assert.equal((await check(sailing, "FIRST_BED", [person()])).price.total, "450");
  });
  test("Jeddah to Suakin has its own sailings and its own fare", async () => {
    const back = await sail("OMAN", day(21), { direction: "JEDDAH_SUAKIN" });
    assert.equal((await fare("OMAN", "SEAT")).status, 201);
    assert.equal((await check(back, "SEAT", [person()])).price, null, "the other direction's fare never applies");
    assert.equal((await fare("OMAN", "SEAT", { direction: "JEDDAH_SUAKIN", adult: "260" })).status, 201);
    assert.equal((await check(back, "SEAT", [person()])).price.total, "260");
  });
  test("four Arabic names, passport, birth date and nationality; nothing else is asked for", async () => {
    const sailing = await sail("OMAN", day(21));
    const errors = (await check(sailing, "SEAT", [{ fullName: "محمد أحمد" }])).errors.map((e) => e.key);
    assert.deepEqual(errors.sort(), ["birthDate", "fullName", "nationality", "passportNo"]);
    assert.equal((await check(sailing, "SEAT", [person({ fullName: "Mohamed Ahmed Ali Hassan" })])).errors[0].key, "fullName");
    assert.equal((await check(sailing, "SEAT", [person()])).errors.length, 0);
    assert.equal((await check(sailing, "FIRST_BED", [person()])).errors[0].key, "classKey", "a class the vessel does not have");
  });
  test("two vessels on one date are two sailings; postponing one moves its own passengers only and keeps their booking", async () => {
    const date = day(90);
    const [dalila, mont] = [await sail("DALILA", date), await sail("MONT_EXPRESS", date)];
    assert.equal((await fare("DALILA", "PULLMAN_SEAT", { adult: "310" })).status, 201);
    assert.equal((await fare("MONT_EXPRESS", "PULLMAN_SEAT", { adult: "330" })).status, 201);
    assert.deepEqual([(await check(dalila, "PULLMAN_SEAT", [person()])).price.total, (await check(mont, "PULLMAN_SEAT", [person()])).price.total], ["310", "330"]);
    const [a, b] = [await paid(dalila, "PULLMAN_SEAT", [person()], "310"), await paid(mont, "PULLMAN_SEAT", [person()], "330")];
    assert.equal((await desk.patch(`/api/ferries/desk/sailings/${dalila.id}`).send({ date: day(92), status: "POSTPONED" })).body.data?.booked, 1);
    const [moved, same] = [await a.view(), await b.view()];
    assert.deepEqual([moved.application.ferry.date, same.application.ferry.date], [day(92), date], JSON.stringify(moved.application.ferry));
    assert.deepEqual([moved.paymentStatus, moved.outcome], ["CONFIRMED", null]);
  });
  test("a closed class, a cancelled sailing: not offered, and an unpaid booking on it cannot be paid", async () => {
    const sailing = await sail("OMAN", day(22));
    await fare("OMAN", "SEAT");
    const made = await book(sailing, "SEAT", [person()], "300");
    assert.equal(made.res.status, 201, JSON.stringify(made.res.body));
    assert.equal((await desk.patch(`/api/ferries/desk/sailings/${sailing.id}`).send({ closedClasses: ["SEAT"] })).body.data.booked, 1);
    assert.ok((await check(sailing, "SEAT", [person()])).errors.length);
    const cancelled = await desk.patch(`/api/ferries/desk/sailings/${sailing.id}`).send({ status: "CANCELLED" });
    assert.deepEqual([cancelled.body.data.sailing.status, cancelled.body.data.sailing.arriveBy], ["CANCELLED", "14:00"], "only what was sent changes");
    const view = await made.tracking.request(made.id);
    assert.ok(!view.allowedActions.includes("UPLOAD_RECEIPT"), JSON.stringify(view.allowedActions));
  });
  test("tickets: one file each except Al-Joudi's group file; each is delivered at once and the last completes", async () => {
    const dalila = await sail("DALILA", day(23));
    const two = await paid(dalila, "FIRST_BED", [person(), person()], "800");
    assert.equal((await desk.post(`/api/contact-requests/${two.id}/ferry/booking`).send({ reference: "KNZ-77" })).status, 200);
    const [a, b] = (await two.view()).travelers.map((t) => t.id);
    assert.equal((await ticket(two.id, [a, b])).body.code, "TICKET_PER_PASSENGER");
    assert.equal((await ticket(two.id, [a])).status, 201);
    let view = await two.view();
    assert.deepEqual([view.deliverables.length, view.status !== "CLOSED", view.application.ferry.supplierBooked, "supplierReference" in view.application.ferry], [1, true, true, false]);
    assert.equal((await ticket(two.id, [b])).status, 201);
    view = await two.view();
    assert.deepEqual([view.status, view.outcome], ["CLOSED", "COMPLETED"]);
    // «رحلاتي»: this phone's own journey with both tickets; another phone sees neither.
    const mine = (await two.tracking.get("/api/tracking/trips")).body.data.trips.find((t) => t.id === two.id);
    assert.deepEqual([mine.kind, mine.state, mine.confirmed, mine.legs[0].vehicle, mine.legs[0].reportBy, mine.files.filter((f) => f.type === "TICKET").length], ["FERRY", "UPCOMING", true, "دليلة", "14:00", 2]);
    const stranger = trackingClient(testPhone());
    assert.deepEqual([(await stranger.get("/api/tracking/trips")).body.data.trips, (await stranger.get("/api/tracking/files")).body.data], [[], []]);
    assert.equal((await request(app).get("/api/tracking/trips")).status, 401);
    assert.equal((await request(app).get("/api/customer/trips")).status, 401);

    await fare("AL_JOUDI", "BED", { adult: "100" });
    const group = await paid(await sail("AL_JOUDI", day(23)), "BED", [person(), person()], "200");
    assert.equal((await ticket(group.id, (await group.view()).travelers.map((t) => t.id))).status, 201);
    assert.equal((await group.view()).outcome, "COMPLETED");
  });
  test("an installed app's plain request still works, and the assistant never quotes a price of zero", async () => {
    const res = await request(app).post("/api/contact-requests").send({ name: NAME, phone: testPhone(), message: "طلب عبّارة قديم", serviceId: service.id, travelerCount: 1, intakeData: { route: "سواكن → جدة" } });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    await sail("MONT_EXPRESS", day(24));
    const told = await ferrySailings({ days: 60 });
    assert.ok(told.length && told.every((s) => s.price === null || s.price > 0));
  });
});

describe("timetables", () => {
  const upload = (buffer, filename) => desk.post("/api/ferries/desk/imports").attach("file", buffer, { filename });
  test("dates and times are read day first; what is unclear is left for a person", () => {
    assert.deepEqual(["05/03/2030", "2030-3-5", "31/02/2030", "؟"].map(readDate), ["2030-03-05", "2030-03-05", null, null]);
    assert.deepEqual(["6:30 م", "18:30", 0.75, "صباحًا"].map(readTime), ["18:30", "18:30", "18:00", undefined]);
  });
  test("a sheet is reviewed before it is published; the same sheet again adds nothing", async () => {
    const rows = [["السفينة", "الشركة", "من", "إلى", "التاريخ", "الحضور", "المغادرة"], ["دليلة", "كنزي", "سواكن", "جدة", day(40), "14:00", "18:00"], ["عمان", "كنزي", "سواكن", "جدة", day(40), "14:00", "18:00"], ["سفينة مجهولة", "كنزي", "سواكن", "جدة", day(41), "", ""]];
    const book_ = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(book_, XLSX.utils.aoa_to_sheet(rows), "S");
    const file = XLSX.write(book_, { type: "buffer", bookType: "xlsx" });
    const before_ = await prisma.ferrySchedule.count();
    const draft = (await upload(file, "month.xlsx")).body.data.import;
    assert.deepEqual(draft.rows.map((r) => r.state), ["NEW", "NEW", "INVALID"], JSON.stringify(draft.rows));
    assert.ok(draft.rows[2].unread[0].includes("سفينة مجهولة"));
    assert.equal((await desk.post(`/api/ferries/desk/imports/${draft.id}/publish`).send({})).body.code, "ROWS_INVALID");
    assert.equal(await prisma.ferrySchedule.count(), before_, "nothing is sold before the review");
    const keep = draft.rows.slice(0, 2).map(({ state, problems, current, ...row }) => row);
    assert.equal((await desk.put(`/api/ferries/desk/imports/${draft.id}/rows`).send({ rows: keep })).status, 200);
    const both = await Promise.all([1, 2].map(() => desk.post(`/api/ferries/desk/imports/${draft.id}/publish`).send({})));
    assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]);
    assert.equal(await prisma.ferrySchedule.count(), before_ + 2);
    const again = (await upload(file, "month.xlsx")).body.data.import;
    assert.deepEqual(again.rows.slice(0, 2).map((r) => r.state), ["UNCHANGED", "UNCHANGED"]);
    const moved = again.rows.slice(0, 2).map(({ state, problems, current, ...row }, i) => ({ ...row, departureTime: i ? row.departureTime : "20:00" }));
    assert.deepEqual((await desk.put(`/api/ferries/desk/imports/${again.id}/rows`).send({ rows: moved })).body.data.import.rows.map((r) => r.state), ["CHANGED", "UNCHANGED"]);
    assert.deepEqual((await desk.post(`/api/ferries/desk/imports/${again.id}/publish`).send({ applyChanges: true })).body.data.result, { created: 0, changed: 1, unchanged: 1, skipped: 0 });
  });
  test("a CSV reads the same in UTF-8 and in the Arabic Windows encoding", async () => {
    const text = `السفينة,الشركة,من,إلى,التاريخ,المغادرة\nدليلة,كنزي,سواكن,جدة,${day(45)},18:00\n`;
    const letters = new Map(Array.from({ length: 256 }, (_, byte) => [new TextDecoder("windows-1256").decode(Uint8Array.of(byte)), byte]));
    for (const file of [Buffer.from(`\uFEFF${text}`), Buffer.from([...text].map((c) => letters.get(c)))]) {
      const [row] = (await upload(file, "month.csv")).body.data.import.rows;
      assert.deepEqual([row.state, row.date, row.departureTime, row.direction], ["NEW", day(45), "18:00", "SUAKIN_JEDDAH"]);
    }
  });
  test("a PDF is kept for the reviewer to type from; other files are refused", async () => {
    const pdf = (await upload(PDF(), "month.pdf")).body.data.import;
    assert.deepEqual([pdf.source, pdf.rows], ["DOCUMENT", []]);
    assert.equal((await desk.get(`/api/ferries/desk/imports/${pdf.id}/file`)).status, 200);
    assert.equal((await upload(Buffer.from("MZ not a schedule"), "x.exe")).body.code, "FILE_TYPE");
  });
});

describe("messages to a sailing", () => {
  test("one message reaches each booking once, shows no phone number, and is not called sent while WhatsApp is off", async () => {
    const sailing = await sail("DALILA", day(50));
    const trips = [await paid(sailing, "FIRST_BED", [person()], "400"), await paid(sailing, "FIRST_BED", [person()], "400")];
    const body = { event: "ARRIVE_BY", body: "الحضور الساعة 12 ظهرًا بدل 2.", idempotencyKey: randomUUID() };
    const url = `/api/ferries/desk/sailings/${sailing.id}/messages`;
    const sent = await Promise.all([desk.post(url).send(body), desk.post(url).send(body)]);
    assert.ok(sent.every((r) => r.status === 201 && r.body.data.recipients === 2), JSON.stringify(sent.map((r) => r.body)));
    const history = (await desk.get(url)).body.data.messages;
    assert.equal(history.length, 1);
    assert.equal(history[0].deliveries.length, 2);
    assert.ok(history[0].deliveries.every((d) => d.statusText.startsWith("لم تُرسل") || d.status === "PENDING"));
    assert.ok(!JSON.stringify(history).includes(trips[0].phone.slice(-8)));
    assert.equal((await trips[1].view()).application.ferry.messages[0].body, body.body);
    const empty = await sail("OMAN", day(51));
    assert.equal((await desk.post(`/api/ferries/desk/sailings/${empty.id}/messages`).send({ ...body, idempotencyKey: randomUUID() })).body.code, "NO_PASSENGERS");
  });
});

describe("changing and cancelling a ticket", () => {
  test("a change: quoted, accepted, paid, confirmed by the carrier, and only then the new ticket replaces the old", async () => {
    const [from, to] = [await sail("DALILA", day(60)), await sail("DALILA", day(61))];
    const trip = await paid(from, "FIRST_BED", [person()], "400");
    const [traveler] = (await trip.view()).travelers;
    await ticket(trip.id, [traveler.id], "التذكرة الأولى");
    const asked = await trip.ask({ kind: "MODIFY", data: { sailing: to.id, classKey: "FIRST_BED" } });
    assert.equal(asked.status, 201, JSON.stringify(asked.body));
    const caseId = asked.body.data.id;
    assert.equal((await trip.ask({ kind: "CANCEL" })).body.code, "CASE_ALREADY_OPEN");
    assert.equal((await trip.complete(caseId, true)).body.code, "CASE_STATE_CONFLICT");
    assert.equal((await desk.get(trip.staff)).body.data.suggestion.difference, "0");
    assert.equal((await trip.quote(caseId, { lines: [{ label: "رسوم التعديل", amount: "60" }], conditions: "تعديل واحد مسموح" })).status, 200);
    assert.equal((await trip.answer(caseId, { accept: true, acceptedTotal: "50", acceptedRefund: "0", acceptedCurrency: "SAR" })).body.code, "PRICE_CHANGED");
    const agreed = await trip.answer(caseId, { accept: true, acceptedTotal: "60", acceptedRefund: "0", acceptedCurrency: "SAR" });
    assert.equal(agreed.body.data.status, "ACCEPTED", JSON.stringify(agreed.body));
    assert.equal((await trip.complete(caseId, true)).body.code, "CASE_STATE_CONFLICT", "not before the payment");
    await pay(agreed.body.data.addonRequestId);
    assert.equal((await trip.complete(caseId)).body.code, "TICKET_REQUIRED");
    const done = await trip.complete(caseId, true);
    assert.equal(done.body.data?.status, "DONE", JSON.stringify(done.body));
    const view = await trip.view();
    assert.deepEqual([view.application.ferry.date, view.deliverables.length, view.deliverables[0].label], [day(61), 1, "التذكرة المعدّلة"]);
    assert.equal(await prisma.contactRequestDeliverable.count({ where: { contactRequestId: trip.id } }), 2, "the old ticket stays on record");
  });
  test("a cancellation: exact breakdown, the customer's agreement and account, one refund with its evidence", async () => {
    const trip = await paid(await sail("DALILA", day(62)), "FIRST_BED", [person(), person()], "800");
    const [first, second] = (await trip.view()).travelers;
    const caseId = (await trip.ask({ kind: "CANCEL", travelerIds: [first.id] })).body.data.id;
    assert.equal((await trip.quote(caseId, { base: "900", conditions: "خصم 25%" })).body.code, "BASE_EXCEEDS_PAID");
    assert.equal((await trip.quote(caseId, { base: "400", lines: [{ label: "رسوم الإلغاء", amount: "100" }], conditions: "خصم 25%" })).status, 200);
    const yes = { accept: true, acceptedTotal: "0", acceptedRefund: "300", acceptedCurrency: "SAR" };
    assert.equal((await trip.answer(caseId, yes)).body.code, "BANK_REQUIRED");
    assert.equal((await trip.answer(caseId, { ...yes, bank })).body.data.status, "READY");
    const view = JSON.stringify((await trip.view()).ticketCases) + JSON.stringify((await desk.get(trip.staff)).body) + JSON.stringify(await prisma.activityLog.findMany({ where: { entityId: trip.id } }));
    assert.ok(!view.includes(bank.accountNumber), "the account number is finance's only");
    assert.equal((await admin.post(`/api/contact-requests/${trip.id}/refunds`).send({ amount: 300, currency: "SAR", reason: "استرداد يدوي" })).body.code, "REFUND_IN_TICKET_CASE");
    assert.equal((await trip.complete(caseId)).body.data.status, "REFUND_DUE");
    const url = `${trip.staff}/${caseId}/refund`;
    assert.equal((await desk.post(url)).status, 403);
    assert.ok(JSON.stringify((await accountant.get(trip.staff)).body).includes(bank.accountNumber));
    assert.equal((await accountant.post(url)).body.code, "FILE_REQUIRED");
    const evidence = () => accountant.post(url).attach("file", PDF(), { filename: "transfer.pdf", contentType: "application/pdf" });
    const both = await Promise.all([evidence(), evidence()]);
    assert.deepEqual(both.map((r) => r.status).sort(), [200, 409], JSON.stringify(both.map((r) => r.body)));
    const refunds = await prisma.contactRequestRefund.findMany({ where: { contactRequestId: trip.id } });
    assert.deepEqual(refunds.map((r) => Number(r.amount)), [300]);
    assert.ok(!JSON.stringify(await prisma.ticketCase.findUnique({ where: { id: caseId } })).includes(bank.accountNumber), "masked once paid");
    // The other passenger's ticket alone now completes the request.
    assert.equal((await ticket(trip.id, [second.id])).status, 201);
    assert.equal((await trip.view()).outcome, "COMPLETED");
  });
  test("services after booking: off by default, on by a manager, priced, agreed, paid, then done by staff; the ticket is untouched", async () => {
    const trip = await paid(await sail("DALILA", day(75)), "FIRST_BED", [person()], "400");
    const [traveler] = (await trip.view()).travelers;
    const bags = { kind: "BAGGAGE", data: { pieces: 2, weightKg: 23, note: "TEST" } };
    assert.deepEqual((await trip.view()).ticketCases.extras, []);
    assert.equal((await trip.ask(bags)).body.code, "SERVICE_OFF");
    const settings = Object.fromEntries((await desk.get("/api/ticket-cases/services")).body.data.map(({ kind, terms }) => [kind, { enabled: ["BAGGAGE", "ASSISTANCE", "CHECK_IN"].includes(kind), fee: kind === "BAGGAGE" ? "30" : null, currency: "SAR", terms }]));
    assert.equal((await desk.put("/api/ticket-cases/services").send(settings)).status, 403);
    assert.equal((await admin.put("/api/ticket-cases/services").send({ ...settings, BAGGAGE: { ...settings.BAGGAGE, fee: "0" } })).status, 400);
    assert.equal((await admin.put("/api/ticket-cases/services").send(settings)).status, 200);
    try {
      // A ferry offers its own services only, whatever else is on.
      assert.deepEqual((await trip.view()).ticketCases.extras.map((e) => [e.kind, e.fee]), [["BAGGAGE", "30"], ["ASSISTANCE", null]]);
      assert.equal((await trip.ask({ kind: "CHECK_IN" })).body.code, "SERVICE_OFF");
      assert.match((await trip.ask({ kind: "BAGGAGE", data: { pieces: 0 } })).body.message, /عدد القطع/);
      const asked = await trip.ask(bags);
      assert.equal(asked.status, 201, JSON.stringify(asked.body));
      assert.equal((await trip.ask(bags)).body.code, "CASE_ALREADY_OPEN");
      const help = await trip.ask({ kind: "ASSISTANCE", data: { need: "WHEELCHAIR" } });
      assert.equal(help.status, 201, JSON.stringify(help.body));
      assert.equal((await trip.ask({ kind: "CANCEL" })).body.code, "CASE_ALREADY_OPEN");
      const [bagId, helpId] = [asked.body.data.id, help.body.data.id];
      assert.equal((await trip.quote(bagId, { lines: [{ label: "وزن إضافي", amount: "60" }], conditions: "حتى قطعتين", refundable: "5" })).status, 400);
      assert.equal((await trip.quote(bagId, { lines: [{ label: "وزن إضافي", amount: "60" }], conditions: "حتى قطعتين" })).status, 200);
      assert.equal((await trip.quote(helpId, { lines: [{ label: "كرسي", amount: "10" }], conditions: "حسب توفر الشركة" })).status, 200);
      const agreed = await trip.answer(bagId, { accept: true, acceptedTotal: "60", acceptedRefund: "0", acceptedCurrency: "SAR" });
      assert.ok(agreed.body.data.addonRequestId, JSON.stringify(agreed.body));
      const second = await trip.answer(helpId, { accept: true, acceptedTotal: "10", acceptedRefund: "0", acceptedCurrency: "SAR" });
      // Refusing one service cancels its own unpaid fees and leaves the other's.
      assert.equal((await desk.post(`${trip.staff}/${helpId}/reject`).send({ note: "الخدمة غير متاحة على هذه السفينة" })).status, 200);
      assert.deepEqual([(await trip.tracking.request(second.body.data.addonRequestId)).status, (await trip.tracking.request(agreed.body.data.addonRequestId)).paymentStatus], ["CLOSED", "AWAITING_TRANSFER"]);
      assert.equal((await trip.complete(bagId)).body.code, "CASE_STATE_CONFLICT"); // not before the payment
      await pay(agreed.body.data.addonRequestId);
      assert.equal((await trip.complete(bagId)).body.code, "OUTCOME_REQUIRED");
      const done = await desk.post(`${trip.staff}/${bagId}/complete`).field("supplierReference", "BAG-1").field("outcome", "أُضيفت قطعتان على الحجز").attach("file", PDF(), { filename: "bag.pdf", contentType: "application/pdf" });
      assert.equal(done.status, 200, JSON.stringify(done.body));
      const after = await trip.view();
      const item = after.ticketCases.cases.find((c) => c.id === bagId);
      assert.deepEqual([item.status, item.note, item.requested], ["DONE", "أُضيفت قطعتان على الحجز", "عدد القطع: 2 · وزن القطعة بالكيلوغرام: 23 · TEST"]);
      // Its file is there to download and is never taken for the ticket.
      assert.deepEqual([after.deliverables.length, after.status !== "CLOSED", after.travelers[0].id], [1, true, traveler.id]);
    } finally {
      await prisma.setting.deleteMany({ where: { key: "AFTER_BOOKING_SERVICES" } });
    }
  });
  test("the customer may refuse the amounts or withdraw; nothing changes; strangers see nothing", async () => {
    const trip = await paid(await sail("DALILA", day(63)), "FIRST_BED", [person()], "400");
    const one = (await trip.ask({ kind: "CANCEL" })).body.data.id;
    assert.equal((await trip.tracking.post(`/api/tracking/requests/${trip.id}/ticket-cases/${one}/withdraw`).send({})).body.data.status, "WITHDRAWN");
    const two = (await trip.ask({ kind: "CANCEL" })).body.data.id;
    await trip.quote(two, { base: "400", lines: [{ label: "رسوم", amount: "400" }], conditions: "غير قابلة للاسترداد" });
    assert.equal((await trackingClient(testPhone()).post(`/api/tracking/requests/${trip.id}/ticket-cases/${two}/answer`).send({ accept: false })).status, 404);
    assert.equal((await trip.answer(two, { accept: false })).body.data.status, "DECLINED");
    const view = await trip.view();
    assert.deepEqual([view.status !== "CLOSED", view.ticketCases.canAsk], [true, true]);
  });
  test("cancelling everyone closes the request as cancelled", async () => {
    const trip = await paid(await sail("DALILA", day(64)), "FIRST_BED", [person()], "400");
    const id = (await trip.ask({ kind: "CANCEL" })).body.data.id;
    await trip.quote(id, { base: "400", conditions: "إلغاء مجاني" });
    await trip.answer(id, { accept: true, acceptedTotal: "0", acceptedRefund: "400", acceptedCurrency: "SAR", bank });
    await trip.complete(id);
    const view = await trip.view();
    assert.deepEqual([view.status, view.outcome, view.ticketCases.cases[0].status], ["CLOSED", "CANCELLED", "REFUND_DUE"]);
  });
});
