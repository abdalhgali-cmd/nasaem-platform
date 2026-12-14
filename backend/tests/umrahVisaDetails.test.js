// Umrah per pilgrim (owner brief 2026-12-13, phases 4 and 7): the visa number
// and issue date recorded after execution starts and shown to the customer
// beside the right pilgrim once the visa is issued; a document's history keeps
// every version and each review decision. Staff of the organization only.
import "./env.js";
import "./helpers/journeyLimits.js";
import { before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import prisma from "../src/config/database.js";
import { registerCustomer, request, app, uniqueSuffix } from "./helpers/api.js";
import { createOrganization, createStaffUser, staffClient } from "./helpers/staff.js";
import { PDF, acceptAllDocuments, deliverable } from "./helpers/workflow.js";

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
    code: `TEST-VISAD-${uniqueSuffix()}`, name: `TEST تأشيرة ${uniqueSuffix()}`, category: "UMRAH_PACKAGE", basePrice: PRICE, currency: "SAR",
    active: true, pricingMode: "FIXED", priceUnit: "PER_TRAVELER", features: ["KIND: VISA_ONLY"],
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  service = created.body.data;
  const rows = await prisma.visaRequirement.findMany({ where: { serviceId: service.id, active: true } });
  passport = rows.find((r) => r.scope === "TRAVELER");
  residence = rows.find((r) => r.scope === "GUARANTOR");
  const acc = await admin.post("/api/payment-accounts").send({ name: `TEST-VISAD ${uniqueSuffix()}`, bankName: "TEST", accountName: "TEST", accountNumber: `7${uniqueSuffix().slice(-9)}`, currency: "SAR" });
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

describe("a pilgrim's visa number and date", () => {
  test("refused before execution; validated; shown to the customer beside the right pilgrim once issued; other organizations refused", async () => {
    const r = await executingRequest();
    const travelers = await prisma.traveler.findMany({ where: { contactRequestId: r.id }, orderBy: { sortOrder: "asc" } });
    const early = await admin.patch(`/api/contact-requests/${r.id}/travelers/${travelers[0].id}/visa-details`).send({ visaNumber: "V123456", visaIssuedAt: "2026-12-01" });
    assert.equal(early.status, 409, "before execution");
    await payAndStart(r);

    const bad = await admin.patch(`/api/contact-requests/${r.id}/travelers/${travelers[0].id}/visa-details`).send({ visaNumber: "!!", visaIssuedAt: "2026-12-01" });
    assert.equal(bad.body.code, "VISA_NUMBER_INVALID");
    const future = await admin.patch(`/api/contact-requests/${r.id}/travelers/${travelers[0].id}/visa-details`).send({ visaNumber: "V123456", visaIssuedAt: "2999-01-01" });
    assert.equal(future.body.code, "VISA_ISSUED_AT_FUTURE");
    const otherOrg = await createOrganization("visa-details-tenant");
    const outsider = staffClient(await createStaffUser({ role: "ADMIN", organizationId: otherOrg.id }));
    const cross = await outsider.patch(`/api/contact-requests/${r.id}/travelers/${travelers[0].id}/visa-details`).send({ visaNumber: "V123456", visaIssuedAt: "2026-12-01" });
    assert.ok([403, 404].includes(cross.status), `cross-organization refused (${cross.status})`);

    const ok = await admin.patch(`/api/contact-requests/${r.id}/travelers/${travelers[0].id}/visa-details`).send({ visaNumber: "v 123 456", visaIssuedAt: "2026-12-01" });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(ok.body.data.visaNumber, "V123456");

    // Not shown until the visa file is published for that pilgrim.
    let mine = (await r.agent.get(`/api/customer/requests/${r.id}`)).body.data;
    assert.equal(mine.progress.umrah.pilgrims[0].visaNumber, undefined);
    const published = await deliverable(admin, r.id, { label: "تأشيرة المعتمر الأول", travelerIds: [travelers[0].id], publish: true });
    assert.equal(published.status, 201, JSON.stringify(published.body));
    mine = (await r.agent.get(`/api/customer/requests/${r.id}`)).body.data;
    assert.equal(mine.progress.umrah.pilgrims[0].visaNumber, "V123456");
    assert.equal(mine.progress.umrah.pilgrims[1].visaNumber, undefined, "only beside the right pilgrim");
    assert.equal(mine.progress.umrah.lifecycle.key, "VISAS_PARTIAL");
    const audit = await prisma.activityLog.findFirst({ where: { entityId: r.id, action: "UMRAH_VISA_DETAILS_RECORDED" } });
    assert.ok(audit);
  });
});

describe("a document's history", () => {
  test("every version and each review decision are kept; another organization cannot read it", async () => {
    const r = await executingRequest();
    const [t1] = await prisma.traveler.findMany({ where: { contactRequestId: r.id }, orderBy: { sortOrder: "asc" } });
    const first = await prisma.contactRequestDocument.findFirst({ where: { contactRequestId: r.id, requirementId: passport.id, travelerId: t1.id } });
    const rejected = await admin.patch(`/api/contact-requests/${r.id}/documents/${first.id}/status`).send({ status: "REJECTED", reviewNote: "الصورة غير واضحة" });
    assert.equal(rejected.status, 200, JSON.stringify(rejected.body));
    const replaced = await r.agent.post(`/api/customer/requests/${r.id}/documents`).set("X-Requested-With", "XMLHttpRequest")
      .field("label", passport.name).field("requirementId", passport.id).field("travelerId", t1.id)
      .attach("file", PDF(), { filename: "p1-new.pdf", contentType: "application/pdf" });
    assert.equal(replaced.status, 201, JSON.stringify(replaced.body));
    const second = replaced.body.data;
    assert.equal((await admin.patch(`/api/contact-requests/${r.id}/documents/${second.id}/status`).send({ status: "ACCEPTED" })).status, 200);

    const history = await admin.get(`/api/contact-requests/${r.id}/documents/${second.id}/history`);
    assert.equal(history.status, 200, JSON.stringify(history.body));
    assert.deepEqual(history.body.data.versions.map((v) => v.id), [first.id, second.id]);
    assert.ok(history.body.data.versions[0].supersededAt, "the rejected version is kept, superseded");
    assert.equal(history.body.data.versions[0].reviewNote, "الصورة غير واضحة");
    assert.deepEqual(history.body.data.reviews.map((x) => x.status), ["REJECTED", "ACCEPTED"]);

    const otherOrg = await createOrganization("history-tenant");
    const outsider = staffClient(await createStaffUser({ role: "ADMIN", organizationId: otherOrg.id }));
    const cross = await outsider.get(`/api/contact-requests/${r.id}/documents/${second.id}/history`);
    assert.ok([403, 404].includes(cross.status), `cross-organization refused (${cross.status})`);
  });
});
