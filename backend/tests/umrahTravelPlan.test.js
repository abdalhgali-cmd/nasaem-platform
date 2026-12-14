// Umrah flight/sea packages (owner brief 2026-12-13, phases 1 and 8): package
// dates, duration, terms and seats; a submission holds one seat per pilgrim and
// the last seat goes to exactly one of two simultaneous submissions; a
// cancelled request gives its seats back; staff record the trip (carrier,
// hotels, meeting point …) for flight/sea requests only, and the customer sees
// it in «رحلتي إلى الحرمين». Synthetic data only.
import "./env.js";
import "./helpers/journeyLimits.js";
import { before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import prisma from "../src/config/database.js";
import { registerCustomer, uniqueSuffix } from "./helpers/api.js";
import { createOrganization, createStaffUser, staffClient } from "./helpers/staff.js";
import { PDF } from "./helpers/workflow.js";

const PRICE = 200;
const inDays = (n) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
let admin;

before(async () => {
  admin = staffClient(await createStaffUser({ role: "ADMIN" }));
});

async function createPackage(kind, extra = {}) {
  const res = await admin.post("/api/services").send({
    code: `TEST-TRIP-${uniqueSuffix()}`, name: `TEST باقة ${kind} ${uniqueSuffix()}`, category: "UMRAH_PACKAGE", basePrice: PRICE, currency: "SAR",
    active: true, pricingMode: "FIXED", priceUnit: "PER_TRAVELER", features: [`KIND: ${kind}`], ...extra,
  });
  return res;
}

async function requirementsOf(service) {
  const rows = await prisma.visaRequirement.findMany({ where: { serviceId: service.id, active: true } });
  return { passport: rows.find((r) => r.scope === "TRAVELER"), residence: rows.find((r) => r.scope === "GUARANTOR") };
}

async function submit(service, pilgrims, agent) {
  const { passport, residence } = await requirementsOf(service);
  const travelers = Array.from({ length: pilgrims }, (_, i) => ({ fullName: `TEST معتمر ${i + 1}` }));
  let req = agent.post("/api/contact-requests").set("X-Requested-With", "XMLHttpRequest")
    .field("name", "TEST رحلة").field("phone", `+2499${uniqueSuffix().slice(-8)}`).field("serviceId", service.id).field("service", service.name)
    .field("message", "TEST مقاعد").field("travelerCount", String(pilgrims)).field("travelers", JSON.stringify(travelers))
    .field("guarantors", JSON.stringify([{ fullName: "TEST ضامن", phone: "+966 50 000 3434", iqamaNumber: `2${uniqueSuffix().slice(-9).padStart(9, "4")}`, iqamaExpiry: inDays(365) }]))
    .field("preferredTravelDate", inDays(30))
    .field("acceptedTotal", String(PRICE * pilgrims)).field("acceptedCurrency", "SAR").field("submissionKey", randomUUID())
    .field("documentLabels", JSON.stringify([...travelers.map(() => passport.name), residence.name]))
    .field("documentRequirementIds", JSON.stringify([...travelers.map(() => passport.id), residence.id]))
    .field("documentTravelerIndexes", JSON.stringify([...travelers.map((_, i) => String(i)), ""]))
    .field("documentGuarantorIndexes", JSON.stringify([...travelers.map(() => ""), "0"]));
  for (let i = 0; i < pilgrims; i += 1) req = req.attach("documents", PDF(), { filename: `p${i}.pdf`, contentType: "application/pdf" });
  return req.attach("documents", PDF(), { filename: "res.pdf", contentType: "application/pdf" });
}

const reserved = async (service) => (await prisma.service.findUnique({ where: { id: service.id }, select: { seatsReserved: true } })).seatsReserved;

describe("package details", () => {
  test("dates, duration, terms and seats are stored and public; a return before departure or seats below the reserved ones are refused", async () => {
    const bad = await createPackage("AIR", { departureDate: inDays(40), returnDate: inDays(30) });
    assert.equal(bad.status, 400);
    assert.equal(bad.body.code, "INVALID_PACKAGE_DETAILS");

    const created = await createPackage("AIR", { departureDate: inDays(30), returnDate: inDays(44), durationDays: 14, terms: "TEST شروط الباقة", seatsTotal: 2 });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const service = created.body.data;
    assert.equal(service.seatsTotal, 2);
    assert.equal(service.durationDays, 14);

    const { agent } = await registerCustomer();
    assert.equal((await submit(service, 2, agent)).status, 201);
    const lowered = await admin.patch(`/api/services/${service.id}`).send({ seatsTotal: 1 });
    assert.equal(lowered.status, 400, JSON.stringify(lowered.body));
    assert.equal(lowered.body.code, "INVALID_PACKAGE_DETAILS");
    const reversed = await admin.patch(`/api/services/${service.id}`).send({ returnDate: inDays(10) });
    assert.equal(reversed.body.code, "INVALID_PACKAGE_DETAILS", "the stored departure date is compared too");
  });
});

describe("seats", () => {
  test("one seat per pilgrim; the last seat goes to exactly one of two simultaneous submissions; a cancellation gives the seats back", async () => {
    const service = (await createPackage("AIR", { seatsTotal: 3 })).body.data;
    const { agent } = await registerCustomer();
    const first = await submit(service, 2, agent);
    assert.equal(first.status, 201, JSON.stringify(first.body));
    assert.equal(await reserved(service), 2);
    assert.equal((await prisma.contactRequest.findUnique({ where: { id: first.body.data.id } })).seatsHeld, 2);

    const [a, b] = await Promise.all([submit(service, 1, (await registerCustomer()).agent), submit(service, 1, (await registerCustomer()).agent)]);
    assert.deepEqual([a.status, b.status].sort(), [201, 409], `${a.status} ${b.status}`);
    const refused = a.status === 409 ? a : b;
    assert.equal(refused.body.code, "SEATS_UNAVAILABLE");
    assert.equal(refused.body.details.seatsLeft, 0);
    assert.equal(await reserved(service), 3, "never oversold");

    const cancelled = await admin.patch(`/api/contact-requests/${first.body.data.id}/status`).send({ status: "CLOSED", outcome: "CANCELLED", outcomeNote: "TEST إلغاء" });
    assert.equal(cancelled.status, 200, JSON.stringify(cancelled.body));
    assert.equal(await reserved(service), 1);
    const audit = await prisma.activityLog.findFirst({ where: { entityId: first.body.data.id, action: "CONTACT_REQUEST_STATUS_CHANGED" }, orderBy: { createdAt: "desc" } });
    assert.equal(audit.newValue.seatsReleased, 2);
    assert.equal((await submit(service, 2, agent)).status, 201, "the released seats can be taken again");
  });

  test("a package without a seat count is unlimited and holds nothing; a visa-only package never holds seats", async () => {
    const open = (await createPackage("SEA")).body.data;
    const visaOnly = (await createPackage("VISA_ONLY", { seatsTotal: 1 })).body.data;
    const { agent } = await registerCustomer();
    const sea = await submit(open, 3, agent);
    assert.equal(sea.status, 201, JSON.stringify(sea.body));
    assert.equal(await reserved(open), 0);
    const visa = await submit(visaOnly, 2, agent);
    assert.equal(visa.status, 201, JSON.stringify(visa.body));
    assert.equal(await reserved(visaOnly), 0);
  });
});

describe("travel plan", () => {
  test("staff record it for a flight package; the customer sees it; visa-only refused; date order checked; another organization refused", async () => {
    const service = (await createPackage("AIR")).body.data;
    const { agent } = await registerCustomer();
    const created = await submit(service, 1, agent);
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const id = created.body.data.id;

    const empty = await admin.get(`/api/contact-requests/${id}/umrah/travel-plan`);
    assert.equal(empty.status, 200);
    assert.deepEqual(empty.body.data, { applies: true, plan: null });

    const reversed = await admin.put(`/api/contact-requests/${id}/umrah/travel-plan`).send({ departureAt: "2027-02-10T08:00:00Z", returnAt: "2027-02-01T08:00:00Z" });
    assert.equal(reversed.body.code, "RETURN_BEFORE_DEPARTURE");
    const unknown = await admin.put(`/api/contact-requests/${id}/umrah/travel-plan`).send({ price: 1 });
    assert.equal(unknown.status, 400, "unknown fields are refused");

    const plan = {
      carrier: "TEST طيران", tripNumber: "TS 123", departureCity: "TEST الخرطوم", departurePlace: "TEST صالة 1",
      departureAt: "2027-02-01T08:00:00Z", returnAt: "2027-02-15T08:00:00Z", makkahHotel: "TEST فندق مكة", madinahHotel: "TEST فندق المدينة",
      transport: "TEST حافلة", meetingPoint: "TEST مكتب الوكالة", instructions: "TEST احضر قبل 3 ساعات", contactNumbers: "+249 000 000 000",
    };
    const saved = await admin.put(`/api/contact-requests/${id}/umrah/travel-plan`).send(plan);
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    assert.equal(saved.body.data.makkahHotel, "TEST فندق مكة");
    assert.ok(await prisma.activityLog.findFirst({ where: { entityId: id, action: "UMRAH_TRAVEL_PLAN_UPDATED" } }));

    const mine = (await agent.get(`/api/customer/requests/${id}`)).body.data;
    assert.equal(mine.progress.umrah.travelPlan.tripNumber, "TS 123");
    assert.equal(mine.progress.umrah.travelPlan.updatedByUserId, undefined, "who edited it stays internal");
    const notice = await prisma.notification.findFirst({ where: { contactRequestId: id, type: "UMRAH_TRAVEL_PLAN" } });
    assert.ok(notice, "the customer is notified");

    const otherOrg = await createOrganization("travel-plan-tenant");
    const outsider = staffClient(await createStaffUser({ role: "ADMIN", organizationId: otherOrg.id }));
    assert.ok([403, 404].includes((await outsider.get(`/api/contact-requests/${id}/umrah/travel-plan`)).status));
    assert.ok([403, 404].includes((await outsider.put(`/api/contact-requests/${id}/umrah/travel-plan`).send(plan)).status));

    const visaOnly = (await createPackage("VISA_ONLY")).body.data;
    const visa = await submit(visaOnly, 1, agent);
    const refused = await admin.put(`/api/contact-requests/${visa.body.data.id}/umrah/travel-plan`).send(plan);
    assert.equal(refused.status, 409);
    assert.equal(refused.body.code, "TRAVEL_PLAN_NOT_APPLICABLE");
    const visaMine = (await agent.get(`/api/customer/requests/${visa.body.data.id}`)).body.data;
    assert.equal(visaMine.progress.umrah.travelPlan, undefined, "no travel section for visa-only");
  });
});
