import "./helpers/journeyLimits.js";
import "./env.js";
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import prisma from "../src/config/database.js";
import { app, request } from "./helpers/api.js";
import { createStaffUser, staffClient } from "./helpers/staff.js";
import { PDF, testPhone, trackingClient, claimFor } from "./helpers/workflow.js";
import { flightProviders, registerFlightProvider } from "../src/modules/flight-reservations/flight-providers.js";
import { expireReservations, flightWork, reserveThroughProvider } from "../src/modules/flight-reservations/flight-reservations.service.js";
import { backoff, planSync, runSync, syncInterval, syncSetting } from "../src/modules/flight-reservations/flight-sync.js";

// Flights (owner brief 2026-12-22, section 15). Every airline answer here is a
// test double or an employee's entry: no airline is contacted.
const day = (n) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const hours = (n) => new Date(Date.now() + n * 3_600_000).toISOString();
const NAME = "TEST-FLT عميل";
let admin; let employee; let accountant; let service; let rates; let serial = 0;
const flights = [];

async function flight(date, over = {}) {
  const res = await admin.post("/api/flights").send({ airline: "TARCO", flightNumber: `T${(serial += 1)}${Date.now() % 1000}`, originCode: "PZU", originName: "بورتسودان", destinationCode: "JED", destinationName: "جدة", departureAt: `${date}T08:00:00.000Z`, arrivalAt: `${date}T10:00:00.000Z`, price: 100000, currency: "SDG", ...over });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  flights.push(res.body.data.id);
  return `inv:${res.body.data.id}`;
}
const leg = (date, offerId = null, from = "PZU", to = "JED") => ({ from, to, date, offerId });
const person = (over = {}) => ({ fullName: "TEST مسافر", birthDate: "1990-01-01", nationality: "سوداني", passportNo: `SFL${(serial += 1)}${Date.now()}`.slice(0, 9 + 3), ...over });
const details = (legs) => ({ case: { legs: JSON.stringify(legs) }, travelers: [] });
const check = async (legs, travelers) => (await request(app).post(`/api/application-forms/${service.id}/check`).send({ details: details(legs), travelers })).body.data;
async function book(legs, travelers = [person()]) {
  const phone = testPhone();
  const res = await request(app).post("/api/contact-requests").send({ name: NAME, phone, message: "TEST حجز طيران", serviceId: service.id, travelers, travelerCount: travelers.length, applicationDetails: details(legs) });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  const id = res.body.data.id;
  await claimFor(employee, id);
  const tracking = trackingClient(phone);
  return {
    id, tracking, view: () => tracking.request(id),
    staff: (path, body) => employee.post(`/api/contact-requests/${id}/flight/${path}`).send(body),
    customer: (path, body = {}) => tracking.post(`/api/tracking/requests/${id}/flight/${path}`).send(body),
    declare: () => tracking.post(`/api/tracking/requests/${id}/mark-transfer-sent`).send({}),
  };
}
const pnr = () => `P${(serial += 1).toString(36).toUpperCase().padStart(2, "A")}${(Date.now() % 46656).toString(36).toUpperCase().padStart(3, "0")}`;
const reserve = (over = {}) => ({ pnr: pnr(), deadline: hours(12), total: "100000", currency: "SDG", seatsConfirmed: true, ...over });
const passBy = (id, to) => prisma.flightReservation.update({ where: { contactRequestId: id }, data: { deadline: new Date(to) } });

before(async () => {
  admin = staffClient(await createStaffUser({ role: "ADMIN" }));
  employee = staffClient(await createStaffUser({ role: "EMPLOYEE" }));
  accountant = staffClient(await createStaffUser({ role: "ACCOUNTANT" }));
  service = await prisma.service.findUnique({ where: { code: "SVC-FLIGHT" } });
  rates = (await admin.get("/api/flights/admin/rates")).body.data;
});
after(async () => {
  const own = await prisma.contactRequest.findMany({ where: { name: NAME }, select: { id: true } });
  await prisma.contactRequest.deleteMany({ where: { parentRequestId: { in: own.map((r) => r.id) } } });
  await prisma.contactRequest.deleteMany({ where: { id: { in: own.map((r) => r.id) } } });
  for (const id of flights) await prisma.$executeRawUnsafe(`DELETE FROM flight_inventory WHERE id = $1`, id);
  await prisma.supplierFare.deleteMany({ where: { account: "TEST-FLT" } });
  await prisma.botMarginRule.deleteMany({ where: { origin: "PZU", destination: "DOH" } });
  await prisma.flightSyncJob.deleteMany({});
  await prisma.flightProviderState.deleteMany({});
  await prisma.setting.deleteMany({ where: { key: { startsWith: "flights.sync" } } });
  void rates;
});

describe("search", () => {
  test("the day's stored flights; none on that day shows the nearest days; no supplier is called", async () => {
    // A route no other test file stores flights on (CI shares one database).
    const route = { originCode: "KSL", originName: "كسلا", destinationCode: "DMM", destinationName: "الدمام" };
    await flight(day(70), route);
    await flight(day(73), { ...route, price: 90000 });
    const on = (await request(app).get(`/api/flights/booking/offers?from=KSL&to=DMM&date=${day(70)}`)).body.data;
    assert.equal(on.offers.length, 1);
    assert.deepEqual([on.offers[0].prices, on.offers[0].conditions], [{ adult: "100000", child: "100000", infant: null }, null], "an unknown detail stays unknown");
    const off = (await request(app).get(`/api/flights/booking/offers?from=KSL&to=DMM&date=${day(71)}`)).body.data;
    assert.deepEqual([off.offers.length, off.alternatives.map((a) => a.date)], [0, [day(70), day(73)]]);
    const calendar = (await request(app).get(`/api/flights/booking/calendar?from=KSL&to=DMM&start=${day(69)}&days=7`)).body.data.days;
    assert.deepEqual(calendar.map((d) => [d.date, d.from]), [[day(70), "100000"], [day(73), "90000"]]);
    assert.equal((await request(app).get("/api/flights/booking/offers?from=??&to=JED&date=2030-01-01")).body.code, "ROUTE_UNKNOWN");
  });
  test("a monitor's fare is sold at the agency's price, by passenger type, and disappears when it is old", async () => {
    await prisma.botMarginRule.create({ data: { service: "FLIGHT", origin: "PZU", destination: "DOH", marginPercent: 10, minMarginSdg: 0, roundToSdg: 1000 } });
    const row = (passengerType, totalAmount, observedAt = new Date()) => ({ quoteKey: `TEST-FLT|${passengerType}|${totalAmount}`, source: "TARCO", account: "TEST-FLT", airlineCode: "3T", origin: "PZU", destination: "DOH", departDate: new Date(`${day(30)}T00:00:00Z`), flightNumber: "3T900", passengerType, totalAmount, currency: "SDG", observedAt, baggage: "30 كجم", departTime: "09:15" });
    await prisma.supplierFare.createMany({ data: [row("ADULT", 200000), row("INFANT", 20000)] });
    const search = async () => (await request(app).get(`/api/flights/booking/offers?from=PZU&to=DOH&date=${day(30)}`)).body.data.offers;
    const [offer] = await search();
    assert.deepEqual([offer.prices, offer.baggage, offer.departTime, offer.stops], [{ adult: "220000", child: null, infant: "22000" }, "30 كجم", "09:15", null]);
    assert.ok(!JSON.stringify(offer).includes("TEST-FLT") && !JSON.stringify(offer).includes("200000"), "the account and cost stay internal");
    await prisma.supplierFare.updateMany({ where: { account: "TEST-FLT" }, data: { observedAt: new Date(Date.now() - 48 * 3_600_000) } });
    assert.equal((await search()).length, 0);
  });
});

describe("kinds of trip", () => {
  test("a round trip is one request with both legs and one total; a connecting flight shows its stop", async () => {
    const go = await flight(day(62));
    const back = await flight(day(66), { originCode: "JED", originName: "جدة", destinationCode: "PZU", destinationName: "بورتسودان", price: 80000 });
    const legs = [leg(day(62), go), leg(day(66), back, "JED", "PZU")];
    const ok = await check(legs, [person()]);
    assert.deepEqual([ok.errors.length, ok.summary.at(-1).value], [0, "180,000 SDG"]);
    const view = await (await book(legs)).view();
    assert.deepEqual(view.flight.legs.map((l) => `${l.from}-${l.to}`), ["PZU-JED", "JED-PZU"]);
    await prisma.supplierFare.create({ data: { quoteKey: "TEST-FLT|CONNECT", source: "BADR", account: "TEST-FLT", airlineCode: "J4", origin: "PZU", destination: "AUH", departDate: new Date(`${day(31)}T00:00:00Z`), flightNumber: "J4 901", passengerType: "ADULT", totalAmount: 300000, currency: "SDG", observedAt: new Date(), stops: 1, connectionMinutes: 95 } });
    await prisma.botMarginRule.create({ data: { service: "FLIGHT", origin: "PZU", destination: "AUH", marginPercent: 0, minMarginSdg: 0, roundToSdg: 1000 } });
    try {
      const [offer] = (await request(app).get(`/api/flights/booking/offers?from=PZU&to=AUH&date=${day(31)}`)).body.data.offers;
      assert.deepEqual([offer.stops, offer.connectionMinutes], [1, 95]);
    } finally {
      await prisma.botMarginRule.deleteMany({ where: { origin: "PZU", destination: "AUH" } });
    }
  });
});

describe("passengers", () => {
  test("ages are taken on the day of the flight; an infant needs an adult; no passport twice", async () => {
    const offer = await flight(day(60));
    const legs = [leg(day(60), offer)];
    const adult = person();
    const ok = await check(legs, [adult, person({ birthDate: day(-365 * 6) })]);
    assert.deepEqual([ok.errors.length, ok.price, ok.summary.at(-1).value], [0, null, "200,000 SDG"]);
    assert.ok((await check(legs, [person({ birthDate: day(-365 * 6) })])).errors.some((e) => e.message.includes("بالغ واحد")));
    assert.ok((await check(legs, [adult, person({ birthDate: day(-100) }), person({ birthDate: day(-90) })])).errors.some((e) => e.message.includes("لكل رضيع")));
    assert.equal((await request(app).post("/api/contact-requests").send({ name: NAME, phone: testPhone(), message: "TEST حجز مكرر", serviceId: service.id, travelers: [adult, adult], applicationDetails: details(legs) })).body.code, "DUPLICATE_TRAVELER");
    assert.ok((await check([leg(day(61), offer)], [adult])).errors[0].message.includes("لا توافق التاريخ"));
  });
});

describe("the preliminary reservation", () => {
  test("payment is closed until reservation, price and seats are confirmed; the seen price then opens it", async () => {
    const trip = await book([leg(day(50), await flight(day(50)))]);
    let view = await trip.view();
    assert.deepEqual([view.flight.state, view.flight.stateText.startsWith("جاري تأكيد العملية"), view.flight.pnr, view.flight.paymentOpen], ["RESERVATION_PENDING", true, null, false]);
    // Even an agreed quote does not open it.
    assert.equal((await employee.post(`/api/contact-requests/${trip.id}/invoice`).send({ amount: 100000, currency: "SDG" })).status, 200);
    view = await trip.view();
    assert.equal((await trip.tracking.post(`/api/tracking/requests/${trip.id}/invoice/approve`).send({ invoiceVersion: view.invoice.version })).status, 200);
    const refused = await trip.declare();
    assert.equal(refused.status, 409, JSON.stringify(refused.body));
    assert.equal((await trip.staff("reserve", reserve({ seatsConfirmed: undefined }))).status, 400);
    assert.equal((await trip.staff("reserve", reserve({ deadline: hours(-1) }))).body.code, "DEADLINE_PASSED");
    const input = reserve();
    assert.equal((await trip.staff("reserve", input)).status, 200);
    view = await trip.view();
    assert.deepEqual([view.flight.state, view.flight.pnr, view.flight.paymentOpen, view.paymentStatus], ["AWAITING_PAYMENT", input.pnr, true, "AWAITING_TRANSFER"]);
    assert.equal((await trip.declare()).status, 200);
  });
  test("another price than the one shown: both are displayed and payment waits for the customer", async () => {
    const trip = await book([leg(day(51), await flight(day(51)))]);
    await trip.staff("reserve", reserve({ total: "130000" }));
    let view = await trip.view();
    assert.deepEqual([view.flight.previousPrice, view.flight.price, view.flight.paymentOpen], [{ total: "100000", currency: "SDG" }, { total: "130000", currency: "SDG" }, false]);
    assert.equal((await trip.declare()).status, 409);
    await trip.tracking.post(`/api/tracking/requests/${trip.id}/invoice/approve`).send({ invoiceVersion: view.invoice.version });
    view = await trip.view();
    assert.equal(view.flight.paymentOpen, true);
  });
  test("one live reservation: pressed twice, another reference, or a reference of another request", async () => {
    const trip = await book([leg(day(52))]);
    const input = reserve();
    const both = await Promise.all([trip.staff("reserve", input), trip.staff("reserve", input)]);
    assert.ok(both.every((r) => r.status === 200), JSON.stringify(both.map((r) => r.body)));
    assert.equal(await prisma.flightReservation.count({ where: { contactRequestId: trip.id } }), 1);
    assert.equal((await trip.staff("reserve", reserve())).body.code, "ALREADY_RESERVED");
    const other = await book([leg(day(52))]);
    assert.equal((await other.staff("reserve", input)).body.code, "PNR_IN_USE");
  });
  test("after the deadline payment closes and the reference is not shown; a receipt sent in time keeps the case", async () => {
    const late = await book([leg(day(53), await flight(day(53)))]);
    const intime = await book([leg(day(53), await flight(day(53), { price: 100000 }))]);
    await late.staff("reserve", reserve());
    await intime.staff("reserve", reserve());
    assert.equal((await intime.declare()).status, 200);
    for (const t of [late, intime]) await passBy(t.id, Date.now() - 1000);
    assert.equal((await late.declare()).status, 409, "closed at the deadline, before any worker runs");
    await expireReservations();
    await expireReservations();
    let view = await late.view();
    assert.deepEqual([view.flight.state, view.flight.pnr, view.flight.canRevalidate], ["EXPIRED", null, true]);
    const kept = await intime.view();
    assert.equal(kept.flight.state, "PAYMENT_REVIEW");
    assert.equal((await prisma.contactRequest.findUnique({ where: { id: intime.id } })).priority, "URGENT");
    assert.equal(await prisma.customerMessageDelivery.count({ where: { contactRequestId: late.id, body: { contains: "انتهت مهلة" } } }), 1, "told once");
    assert.equal((await late.customer("revalidate")).status, 200);
    view = await late.view();
    assert.deepEqual([view.flight.state, view.flight.paymentOpen], ["RESERVATION_PENDING", false]);
  });
  test("no seats: payment closed, alternatives offered, and another flight is priced again", async () => {
    const trip = await book([leg(day(54), await flight(day(54)))]);
    const other = await flight(day(55), { price: 120000 });
    await trip.staff("status", { status: "UNAVAILABLE", reason: "اكتملت المقاعد" });
    assert.equal((await trip.view()).flight.state, "UNAVAILABLE");
    const alternatives = await trip.tracking.get(`/api/tracking/requests/${trip.id}/flight/alternatives`);
    assert.ok(alternatives.body.data.legs[0].offers.length || alternatives.body.data.legs[0].alternatives.length);
    assert.equal((await trip.customer("reselect", { legs: [leg(day(55), other)] })).status, 200);
    const view = await trip.view();
    assert.deepEqual([view.flight.state, view.flight.indicative.total, view.flight.legs[0].date], ["RESERVATION_PENDING", "120000", day(55)]);
  });
  test("a conflict after payment: a person is called, nothing is charged, cancelled or replaced", async () => {
    const trip = await book([leg(day(56), await flight(day(56)))]);
    await trip.staff("reserve", reserve());
    await trip.declare();
    assert.equal((await accountant.post(`/api/contact-requests/${trip.id}/confirm-payment`).send({ reason: "مطابقة تجريبية مع الكشف" })).status, 200);
    assert.equal((await trip.staff("reserve", reserve({ total: "150000" }))).body.code, "PAYMENT_STARTED");
    assert.equal((await trip.staff("status", { status: "UNAVAILABLE", reason: "ألغت الشركة الرحلة" })).body.code, "PAYMENT_STARTED");
    assert.equal((await trip.staff("status", { status: "MANUAL_REVIEW", reason: "تغيّر السعر لدى الشركة" })).status, 200);
    const row = await prisma.contactRequest.findUnique({ where: { id: trip.id }, include: { invoice: true, flightReservation: true } });
    assert.deepEqual([row.paymentStatus, Number(row.invoice.amount), row.priority, row.status !== "CLOSED", Boolean(row.flightReservation.pnr)], ["CONFIRMED", 100000, "URGENT", true, true]);
  });
});

describe("tickets", () => {
  test("a no-show with the airline's fee, then the airline cancels: amounts recorded by staff, agreed to, each refunded once", async () => {
    const trip = await book([leg(day(58), await flight(day(58)))], [person(), person()]);
    await trip.staff("reserve", reserve({ total: "200000" }));
    await trip.declare();
    await accountant.post(`/api/contact-requests/${trip.id}/confirm-payment`).send({ reason: "مطابقة تجريبية مع الكشف" });
    await employee.post(`/api/contact-requests/${trip.id}/start-execution`).send({});
    const [absent, other] = (await trip.view()).travelers.map((t) => t.id);
    for (const travelerId of [absent, other]) assert.equal((await employee.post(`/api/contact-requests/${trip.id}/flight/ticket`).field("travelerId", travelerId).field("ticketNumber", `907${String(Date.now()).slice(-7)}${String((serial += 1)).padStart(3, "0")}`).attach("file", PDF(), { filename: "t.pdf", contentType: "application/pdf" })).status, 201);
    const cases = `/api/contact-requests/${trip.id}/ticket-cases`;
    const close = async (travelerId, reason, quote, refund) => {
      const { id } = (await employee.post(cases).send({ kind: "CANCEL", travelerIds: [travelerId], reason })).body.data;
      assert.equal((await employee.post(`${cases}/${id}/quote`).send({ base: "100000", ...quote })).status, 200);
      const agreed = await trip.tracking.post(`/api/tracking/requests/${trip.id}/ticket-cases/${id}/answer`).send({ accept: true, acceptedTotal: "0", acceptedRefund: refund, acceptedCurrency: "SDG", bank: { beneficiary: "TEST مستفيد", bankName: "TEST بنك", accountNumber: "1234567890" } });
      assert.equal(agreed.body.data?.status, "READY", JSON.stringify(agreed.body));
      assert.equal((await employee.post(`${cases}/${id}/complete`).send({ supplierReference: "TEST-REF" })).body.data.status, "REFUND_DUE");
      const pay = () => accountant.post(`${cases}/${id}/refund`).attach("file", PDF(), { filename: "transfer.pdf", contentType: "application/pdf" });
      assert.equal((await pay()).status, 200);
      assert.equal((await pay()).status, 409);
    };
    await close(absent, "عدم حضور الراكب", { lines: [{ label: "رسوم عدم الحضور لدى الشركة", amount: "70000" }], conditions: "شروط الشركة لعدم الحضور" }, "30000");
    await close(other, "ألغت شركة الطيران الرحلة", { conditions: "إلغاء من الشركة: يُعاد المبلغ كاملًا" }, "100000");
    const refunds = await prisma.contactRequestRefund.findMany({ where: { contactRequestId: trip.id } });
    assert.deepEqual(refunds.map((r) => Number(r.amount)).sort((a, b) => a - b), [30000, 100000]);
    assert.equal((await trip.view()).outcome, "CANCELLED");
  });

  test("a reference is not a ticket: each passenger's own number and file, then a change or cancellation", async () => {
    const trip = await book([leg(day(57), await flight(day(57)))], [person(), person()]);
    await trip.staff("reserve", reserve({ total: "200000" }));
    await trip.declare();
    await accountant.post(`/api/contact-requests/${trip.id}/confirm-payment`).send({ reason: "مطابقة تجريبية مع الكشف" });
    await employee.post(`/api/contact-requests/${trip.id}/start-execution`).send({});
    assert.equal((await trip.view()).flight.state, "AWAITING_TICKETING");
    const [a, b] = (await trip.view()).travelers.map((t) => t.id);
    const issue = (travelerId, ticketNumber) => employee.post(`/api/contact-requests/${trip.id}/flight/ticket`).field("travelerId", travelerId).field("ticketNumber", ticketNumber).attach("file", PDF(), { filename: "t.pdf", contentType: "application/pdf" });
    const number = () => `906${String(Date.now()).slice(-7)}${String((serial += 1)).padStart(3, "0")}`;
    assert.equal((await issue(a, "ABC123")).status, 400, "a PNR is refused as a ticket number");
    const first = number();
    assert.equal((await issue(a, first)).status, 201);
    assert.equal((await issue(b, first)).body.code, "TICKET_NUMBER_IN_USE");
    assert.equal((await trip.view()).flight.state, "AWAITING_TICKETING");
    assert.equal((await issue(b, number())).status, 201);
    const view = await trip.view();
    assert.deepEqual([view.flight.state, view.flight.tickets.length, view.outcome, view.ticketCases.canAsk], ["TICKETED", 2, "COMPLETED", true]);
    assert.equal((await trip.tracking.post(`/api/tracking/requests/${trip.id}/ticket-cases`).send({ kind: "MODIFY", travelerIds: [a], data: { date: day(80) } })).status, 201);
  });
});

describe("sources", () => {
  test("no live source is connected or claimed, and automatic ticketing cannot be turned on for one", async () => {
    const { providers } = (await admin.get("/api/flights/booking/providers")).body.data;
    assert.deepEqual(await flightWork(), { expired: 0, urgent: 0, done: 0, failed: 0 }, "the worker contacts nobody");
    for (const code of ["TARCO", "BADR", "GNS"]) {
      const p = providers.find((x) => x.code === code);
      assert.deepEqual([p.connected, p.autoTicketing, p.requirements.length > 0], [false, false, true]);
      assert.equal((await admin.put(`/api/flights/booking/providers/${code}/auto-ticketing`).send({ enabled: true })).body.code, "PROVIDER_NOT_CONNECTED");
    }
    assert.ok(!flightProviders().some((p) => p.testDouble), "a test double is never registered by the application");
  });

  // From here on: clearly named test doubles, registered by this file only.
  const calls = { reserve: 0, find: 0 };
  let mode = "OK";
  const made = new Map();
  test("a connected source: a lost answer is looked up and never sent again; an unknown one goes to a person", async () => {
    registerFlightProvider({ code: "TEST_DOUBLE", label: "بديل اختبار", testDouble: true, airlineCodes: ["ZZ"], connected: () => true, capabilities: { schedule: true, reserve: true, ticket: true },
      async reserve({ operationKey }) { calls.reserve += 1; made.set(operationKey, { state: "CONFIRMED", pnr: pnr(), deadline: hours(6), total: "100000", currency: "SDG" }); if (mode === "LOST") throw new Error("timeout"); return made.get(operationKey); },
      async findReservation({ operationKey }) { calls.find += 1; return mode === "BLIND" ? null : made.get(operationKey) || null; },
      async fetchSchedule() { if (mode === "DOWN") throw new Error("unavailable"); return []; } });
    const withAirline = async (n) => { const trip = await book([leg(day(n))]); const r = await prisma.flightReservation.findUnique({ where: { contactRequestId: trip.id } }); await prisma.flightReservation.update({ where: { id: r.id }, data: { legs: [{ ...r.legs[0], offer: { airlineCode: "ZZ" } }], indicativeTotal: 100000, indicativeCurrency: "SDG" } }); return trip; };
    const good = await withAirline(41);
    await reserveThroughProvider(good.id);
    assert.deepEqual([(await good.view()).flight.state, calls.reserve], ["AWAITING_PAYMENT", 1]);
    await reserveThroughProvider(good.id);
    assert.equal(calls.reserve, 1, "a confirmed reservation is continued, not repeated");

    mode = "LOST";
    const lost = await withAirline(42);
    await reserveThroughProvider(lost.id);
    assert.deepEqual([(await lost.view()).flight.state, calls.reserve], ["MANUAL_REVIEW", 2]);
    // Staff send it back for a check: the earlier operation is reconciled first.
    mode = "OK";
    await prisma.flightReservation.update({ where: { contactRequestId: lost.id }, data: { status: "RESERVATION_PENDING" } });
    await reserveThroughProvider(lost.id);
    assert.deepEqual([(await lost.view()).flight.state, calls.reserve, calls.find], ["AWAITING_PAYMENT", 2, 1]);

    mode = "LOST";
    const blind = await withAirline(43);
    await reserveThroughProvider(blind.id);
    mode = "BLIND";
    await prisma.flightReservation.update({ where: { contactRequestId: blind.id }, data: { status: "RESERVATION_PENDING" } });
    await reserveThroughProvider(blind.id);
    assert.deepEqual([(await blind.view()).flight.state, calls.reserve], ["MANUAL_REVIEW", 3], "never blindly repeated");
  });
  test("scheduled reads: near and high-demand more often, one row per route and week, a failing source pauses alone", async () => {
    const s = syncSetting.defaults;
    assert.deepEqual([syncInterval(s, day(3), false), syncInterval(s, day(20), false), syncInterval(s, day(50), false), syncInterval(s, day(50), true)], [60, 360, 1440, 60]);
    assert.deepEqual([1, 2, 3, 20].map(backoff), [2, 4, 8, 360]);
    assert.equal((await admin.put("/api/flights/booking/providers/settings").send({ ...s, horizonDays: 14, maxFailures: 2, routes: [{ origin: "PZU", destination: "JED", highDemand: false }] })).status, 200);
    assert.equal((await employee.put("/api/flights/booking/providers/settings").send(s)).status, 403);
    const organizationId = "org_nasaem_default";
    assert.equal(await planSync({ organizationId }), 2);
    assert.equal(await planSync({ organizationId }), 0, "the same reads are not queued twice");
    mode = "DOWN";
    registerFlightProvider({ code: "TEST_DOUBLE_2", label: "بديل اختبار 2", testDouble: true, connected: () => true, capabilities: { schedule: true, reserve: false, ticket: false }, fetchSchedule: async () => [] });
    assert.equal(await planSync({ organizationId }), 2);
    assert.deepEqual(await runSync({ organizationId, now: new Date(Date.now() + 1000) }), { done: 2, failed: 2 });
    const states = Object.fromEntries((await prisma.flightProviderState.findMany()).map((row) => [row.code, row]));
    assert.ok(states.TEST_DOUBLE.suspendedUntil > new Date());
    assert.equal(states.TEST_DOUBLE_2.suspendedUntil, null);
    assert.ok(states.TEST_DOUBLE_2.lastSuccessAt);
    mode = "OK";
    assert.equal((await runSync({ organizationId, now: new Date(Date.now() + 10 * 60_000) })).done, 0, "paused until its time");
  });
});
