// Umrah per pilgrim (phase 8): the travel staff confirmed for each pilgrim of
// a flight/sea package — recorded after execution starts, for one pilgrim or
// several, validated and audited; shown to the customer beside that pilgrim
// only once their tickets are published. Visa-only packages and other
// organizations are refused.
import "./env.js";
import "./helpers/journeyLimits.js";
import { before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import prisma from "../src/config/database.js";
import { registerCustomer, request, app, uniqueSuffix } from "./helpers/api.js";
import { createOrganization, createStaffUser, staffClient } from "./helpers/staff.js";
import { PDF, acceptAllDocuments } from "./helpers/workflow.js";
import { validatePilgrimTravel } from "../src/modules/umrah/umrah-pilgrim-travel.js";

const PRICE = 150;
const later = () => new Date(Date.now() + 365 * 86_400_000).toISOString().slice(0, 10);
let admin;
let accountant;
let service;
let account;
let passport;
let residence;

before(async () => {
  admin = staffClient(await createStaffUser({ role: "ADMIN" }));
  accountant = staffClient(await createStaffUser({ role: "ACCOUNTANT" }));
  const created = await admin.post("/api/services").send({
    code: `TEST-TRIP-${uniqueSuffix()}`, name: `TEST تأشيرة ${uniqueSuffix()}`, category: "UMRAH_PACKAGE", basePrice: PRICE, currency: "SAR",
    active: true, pricingMode: "FIXED", priceUnit: "PER_TRAVELER", features: ["KIND: AIR"],
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  service = created.body.data;
  const rows = await prisma.visaRequirement.findMany({ where: { serviceId: service.id, active: true } });
  passport = rows.find((r) => r.scope === "TRAVELER");
  residence = rows.find((r) => r.scope === "GUARANTOR");
  const acc = await admin.post("/api/payment-accounts").send({ name: `TEST-TRIP ${uniqueSuffix()}`, bankName: "TEST", accountName: "TEST", accountNumber: `7${uniqueSuffix().slice(-9)}`, currency: "SAR" });
  account = acc.body.data;
});

async function executingRequest() {
  const { agent } = await registerCustomer();
  const res = await agent.post("/api/contact-requests").set("X-Requested-With", "XMLHttpRequest")
    .field("name", "TEST تأشيرة").field("phone", `+2499${uniqueSuffix().slice(-8)}`).field("serviceId", service.id).field("service", service.name)
    .field("message", "TEST رقم التأشيرة").field("travelerCount", "2").field("travelers", JSON.stringify([{ fullName: "TEST أول" }, { fullName: "TEST ثان" }]))
    .field("guarantors", JSON.stringify([{ fullName: "TEST ضامن", phone: "+966 50 000 1212", iqamaNumber: `2${uniqueSuffix().slice(-9).padStart(9, "3")}`, iqamaExpiry: later() }]))
    .field("acceptedTotal", String(PRICE * 2)).field("acceptedCurrency", "SAR").field("submissionKey", randomUUID())
    .field("documentLabels", JSON.stringify([passport.name, passport.name, residence.name]))
    .field("documentRequirementIds", JSON.stringify([passport.id, passport.id, residence.id]))
    .field("documentTravelerIndexes", JSON.stringify(["0", "1", ""])).field("documentGuarantorIndexes", JSON.stringify(["", "", "0"]))
    .attach("documents", PDF(), { filename: "p1.pdf", contentType: "application/pdf" })
    .attach("documents", PDF(), { filename: "p2.pdf", contentType: "application/pdf" })
    .attach("documents", PDF(), { filename: "res.pdf", contentType: "application/pdf" });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  const id = res.body.data.id;
  const token = res.body.data.paymentAccess.token;
  return { id, token, agent };
}

async function payAndStart({ id, token }) {
  await acceptAllDocuments(admin, id);
  const summary = (await request(app).get(`/api/contact-requests/${id}/payment-access`).set("x-payment-access", token)).body.data;
  const receipt = await request(app).post(`/api/contact-requests/${id}/payment-access/receipt`).set("x-payment-access", token).set("X-Requested-With", "XMLHttpRequest")
    .field("settlementAccountId", account.id).field("invoiceVersion", String(summary.invoiceVersion)).attach("file", PDF(), { filename: "r.pdf", contentType: "application/pdf" });
  assert.equal(receipt.status, 201, JSON.stringify(receipt.body));
  assert.equal((await accountant.post(`/api/contact-requests/${id}/confirm-payment`).send({})).status, 200);
  const started = await admin.post(`/api/contact-requests/${id}/start-execution`).send({});
  assert.equal(started.status, 200, JSON.stringify(started.body));
}


const TRIP = { carrier: "طيران تجريبي", tripNumber: "xy 123", bookingRef: "abc123", from: "الخرطوم", to: "جدة", departureAt: "2027-01-10T09:30", returnAt: "2027-01-24T18:00" };

describe("validatePilgrimTravel", () => {
  test("normalizes numbers, reads a zone-less time as Saudi time, refuses a return before departure", () => {
    const ok = validatePilgrimTravel({ ...TRIP, travelerIds: ["a", "a", "b"] });
    assert.deepEqual(ok.travelerIds, ["a", "b"]);
    assert.equal(ok.data.tripNumber, "XY123");
    assert.equal(ok.data.tripBookingRef, "ABC123");
    assert.equal(ok.data.tripDepartureAt.toISOString(), "2027-01-10T06:30:00.000Z");
    assert.equal(validatePilgrimTravel({ ...TRIP, travelerIds: ["a"], returnAt: "2027-01-09" }).error.code, "RETURN_BEFORE_DEPARTURE");
    assert.equal(validatePilgrimTravel({ ...TRIP, travelerIds: ["a"], tripNumber: "!" }).error.code, "TRIP_NUMBER_INVALID");
    assert.equal(validatePilgrimTravel({ ...TRIP, travelerIds: [] }).error.code, "VALIDATION_ERROR");
    assert.equal(validatePilgrimTravel({ ...TRIP, travelerIds: ["a"], departureAt: "2027-02-30" }).error?.code ?? "accepted", "DEPARTURE_INVALID");
  });
});

describe("a pilgrim's confirmed travel", () => {
  test("refused before execution; recorded for several pilgrims; hidden until that pilgrim's tickets are published; other organizations refused", async () => {
    const r = await executingRequest();
    const travelers = await prisma.traveler.findMany({ where: { contactRequestId: r.id }, orderBy: { sortOrder: "asc" } });
    const ids = travelers.map((t) => t.id);
    const early = await admin.put(`/api/contact-requests/${r.id}/umrah/pilgrim-travel`).send({ ...TRIP, travelerIds: ids });
    assert.equal(early.status, 409, "before execution");
    await payAndStart(r);

    const foreign = await admin.put(`/api/contact-requests/${r.id}/umrah/pilgrim-travel`).send({ ...TRIP, travelerIds: [ids[0], "not-a-pilgrim"] });
    assert.equal(foreign.body.code, "TRAVELER_NOT_FOUND");
    const otherOrg = await createOrganization("pilgrim-travel-tenant");
    const outsider = staffClient(await createStaffUser({ role: "ADMIN", organizationId: otherOrg.id }));
    const cross = await outsider.put(`/api/contact-requests/${r.id}/umrah/pilgrim-travel`).send({ ...TRIP, travelerIds: ids });
    assert.ok([403, 404].includes(cross.status), `cross-organization refused (${cross.status})`);
    const denied = await accountant.put(`/api/contact-requests/${r.id}/umrah/pilgrim-travel`).send({ ...TRIP, travelerIds: ids });
    assert.equal(denied.status, 403, "accountants do not record travel");

    const ok = await admin.put(`/api/contact-requests/${r.id}/umrah/pilgrim-travel`).send({ ...TRIP, travelerIds: ids });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(ok.body.data.length, 2);
    assert.ok(ok.body.data.every((t) => t.tripNumber === "XY123"));
    // The second pilgrim returns on another flight.
    const second = await admin.put(`/api/contact-requests/${r.id}/umrah/pilgrim-travel`).send({ ...TRIP, tripNumber: "XY999", travelerIds: [ids[1]] });
    assert.equal(second.status, 200, JSON.stringify(second.body));

    let mine = (await r.agent.get(`/api/customer/requests/${r.id}`)).body.data;
    assert.equal(mine.progress.umrah.pilgrims[0].travel, undefined, "not shown before the tickets are published");
    const services = await admin.post(`/api/contact-requests/${r.id}/deliverables`)
      .field("label", "تذكرة المعتمر الأول").field("kind", "SERVICE").field("travelerIds", JSON.stringify([ids[0]])).field("publish", "true")
      .attach("file", PDF(), { filename: "ticket.pdf", contentType: "application/pdf" });
    assert.equal(services.status, 201, JSON.stringify(services.body));
    mine = (await r.agent.get(`/api/customer/requests/${r.id}`)).body.data;
    const shown = mine.progress.umrah.pilgrims[0].travel;
    assert.equal(shown.tripNumber, "XY123");
    assert.equal(shown.bookingRef, "ABC123");
    assert.equal(shown.to, "جدة");
    assert.equal(mine.progress.umrah.pilgrims[1].travel, undefined, "only beside the pilgrim whose tickets are published");

    const audits = await prisma.activityLog.findMany({ where: { entityId: r.id, action: "UMRAH_PILGRIM_TRAVEL_RECORDED" } });
    assert.equal(audits.length, 2);
  });

  test("a visa-only package has no included travel", async () => {
    const created = await admin.post("/api/services").send({
      code: `TEST-TRIPV-${uniqueSuffix()}`, name: `TEST تأشيرة فقط ${uniqueSuffix()}`, category: "UMRAH_PACKAGE", basePrice: PRICE, currency: "SAR",
      active: true, pricingMode: "FIXED", priceUnit: "PER_TRAVELER", features: ["KIND: VISA_ONLY"],
    });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const saved = service;
    service = created.body.data;
    const rows = await prisma.visaRequirement.findMany({ where: { serviceId: service.id, active: true } });
    const savedReq = [passport, residence];
    passport = rows.find((x) => x.scope === "TRAVELER");
    residence = rows.find((x) => x.scope === "GUARANTOR");
    try {
      const r = await executingRequest();
      await payAndStart(r);
      const ids = (await prisma.traveler.findMany({ where: { contactRequestId: r.id } })).map((t) => t.id);
      const refused = await admin.put(`/api/contact-requests/${r.id}/umrah/pilgrim-travel`).send({ ...TRIP, travelerIds: ids });
      assert.equal(refused.status, 409);
      assert.equal(refused.body.code, "TRAVEL_NOT_INCLUDED");
    } finally {
      service = saved;
      [passport, residence] = savedReq;
    }
  });
});
