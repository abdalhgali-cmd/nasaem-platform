// The Umrah lifecycle (owner brief 2026-12-13, phase 6): one stage derived
// from recorded facts, the guarded transitions that move it (skipping a
// financial or document step is refused), and refunds — administrators only,
// after a confirmed payment, never above the confirmed amount, decided once
// under concurrency. Synthetic data.
import "./env.js";
import "./helpers/journeyLimits.js";
import { before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import prisma from "../src/config/database.js";
import { app, registerCustomer, request, uniqueSuffix } from "./helpers/api.js";
import { createOrganization, createStaffUser, staffClient } from "./helpers/staff.js";
import { PDF } from "./helpers/workflow.js";
import { UMRAH_STAGES, umrahLifecycleStage } from "../src/modules/umrah/umrah-lifecycle.js";

const PRICE = 200;
const DAY = 86_400_000;
const later = () => new Date(Date.now() + 365 * DAY).toISOString().slice(0, 10);

describe("stage derivation (unit)", () => {
  const passport = { id: "req-pass", name: "جواز", type: "DOCUMENT", scope: "TRAVELER", required: true, active: true };
  const base = () => ({
    id: "r1", status: "NEW", serviceRef: { category: "UMRAH_PACKAGE", features: ["KIND: VISA_ONLY"] }, intakeData: { umrahContacts: { guarantorPhone: "+966500000000" } },
    requirementsSnapshot: [passport], travelers: [{ id: "t1", fullName: "أ" }, { id: "t2", fullName: "ب" }],
    documents: [], deliverables: [], pricingMode: "FIXED", paymentStatus: "AWAITING_TRANSFER",
  });
  const doc = (travelerId, status) => ({ id: `d-${travelerId}`, requirementId: passport.id, travelerId, status, supersededAt: null, classification: "CUSTOMER_DOCUMENT" });
  const visa = (travelerIds) => ({ id: `v-${travelerIds.join("")}`, kind: "VISA", publishedAt: new Date().toISOString(), travelerIds });

  test("every stage of the brief is reachable from facts, in order", () => {
    const r = base();
    assert.equal(umrahLifecycleStage(r).key, "AWAITING_DOCUMENTS");
    r.documents = [doc("t1", "PENDING"), doc("t2", "PENDING")];
    assert.equal(umrahLifecycleStage(r).key, "DOCUMENT_REVIEW");
    r.documents = [doc("t1", "ACCEPTED"), doc("t2", "REJECTED")];
    assert.equal(umrahLifecycleStage(r).key, "AWAITING_DOCUMENTS", "a rejected file sends it back to the customer");
    r.documents = [doc("t1", "ACCEPTED"), doc("t2", "ACCEPTED")];
    assert.equal(umrahLifecycleStage({ ...r, pricingMode: "QUOTE", invoice: { status: "PENDING" } }).key, "AWAITING_PRICE");
    assert.equal(umrahLifecycleStage(r).key, "AWAITING_PAYMENT");
    assert.equal(umrahLifecycleStage({ ...r, paymentStatus: "UNDER_REVIEW" }).key, "PAYMENT_REVIEW");
    r.paymentStatus = "CONFIRMED";
    assert.equal(umrahLifecycleStage(r).key, "PAID");
    r.executionStartedAt = new Date().toISOString();
    assert.equal(umrahLifecycleStage(r).key, "IN_EXECUTION");
    r.deliverables = [visa(["t1"])];
    assert.equal(umrahLifecycleStage(r).key, "VISAS_PARTIAL");
    r.deliverables = [visa(["t1"]), visa(["t2"])];
    assert.equal(umrahLifecycleStage(r).key, "READY_FOR_DELIVERY", "visa only: every visa issued is ready to deliver");
    const air = { ...r, serviceRef: { category: "UMRAH_PACKAGE", features: ["KIND: AIR"] } };
    assert.equal(umrahLifecycleStage(air).key, "VISAS_COMPLETE", "flight package: visas done, services not yet");
    assert.equal(umrahLifecycleStage({ ...r, status: "CLOSED", outcome: "COMPLETED" }).key, "COMPLETED");
    assert.equal(umrahLifecycleStage({ ...r, status: "CLOSED", outcome: "CANCELLED" }).key, "CANCELLED");
    assert.equal(umrahLifecycleStage({ ...r, status: "CLOSED", outcome: "REJECTED" }).key, "REJECTED");
    assert.equal(umrahLifecycleStage({ ...r, paymentReceipt: { amount: 400 }, refunds: [{ amount: 400 }] }).key, "REFUNDED");
    assert.equal(umrahLifecycleStage({ ...r, paymentReceipt: { amount: 400 }, refunds: [{ amount: 100 }] }).key, "READY_FOR_DELIVERY", "a partial refund does not end the request");
    assert.equal(Object.keys(UMRAH_STAGES).length, 15, "13 stages of the brief + draft + the three end states split");
  });
});

describe("transitions and refunds (API)", () => {
  let admin;
  let accountant;
  let employee;
  let service;
  let account;
  before(async () => {
    admin = staffClient(await createStaffUser({ role: "ADMIN" }));
    accountant = staffClient(await createStaffUser({ role: "ACCOUNTANT" }));
    employee = staffClient(await createStaffUser({ role: "EMPLOYEE" }));
    const created = await admin.post("/api/services").send({
      code: `TEST-LIFE-${uniqueSuffix()}`, name: `TEST دورة ${uniqueSuffix()}`, category: "UMRAH_PACKAGE", basePrice: PRICE, currency: "SAR",
      active: true, pricingMode: "FIXED", priceUnit: "PER_TRAVELER", features: ["KIND: VISA_ONLY"],
    });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    service = created.body.data;
    const acc = await admin.post("/api/payment-accounts").send({ name: `TEST-LIFE ${uniqueSuffix()}`, bankName: "TEST", accountName: "TEST", accountNumber: `8${uniqueSuffix().slice(-9)}`, currency: "SAR" });
    assert.equal(acc.status, 201);
    account = acc.body.data;
  });

  async function paidRequest() {
    const requirements = await prisma.visaRequirement.findMany({ where: { serviceId: service.id, active: true } });
    const passport = requirements.find((r) => r.scope === "TRAVELER");
    // A signed-in customer: the in-app inbox is theirs (a guest is reached by WhatsApp).
    const { agent } = await registerCustomer();
    const res = await agent.post("/api/contact-requests").set("X-Requested-With", "XMLHttpRequest")
      .field("name", "TEST دورة").field("phone", `+2499${uniqueSuffix().slice(-8)}`).field("serviceId", service.id).field("service", service.name)
      .field("message", "TEST دورة حياة الطلب").field("travelerCount", "1").field("travelers", JSON.stringify([{ fullName: "TEST معتمر" }]))
      .field("guarantors", JSON.stringify([{ fullName: "TEST ضامن", phone: "+966 50 000 9999", iqamaNumber: `2${uniqueSuffix().slice(-9).padStart(9, "1")}`, iqamaExpiry: later() }]))
      .field("acceptedTotal", String(PRICE)).field("acceptedCurrency", "SAR").field("submissionKey", randomUUID())
      .field("documentLabels", JSON.stringify([passport.name])).field("documentRequirementIds", JSON.stringify([passport.id])).field("documentTravelerIndexes", JSON.stringify(["0"]))
      .attach("documents", PDF(), { filename: "p.pdf", contentType: "application/pdf" });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const id = res.body.data.id;
    const token = res.body.data.paymentAccess.token;
    // Skipping the payment step: execution cannot start before it is confirmed.
    const early = await employee.post(`/api/contact-requests/${id}/start-execution`).send({});
    assert.equal(early.status, 409, `execution before payment is refused: ${JSON.stringify(early.body)}`);
    const summary = (await request(app).get(`/api/contact-requests/${id}/payment-access`).set("x-payment-access", token)).body.data;
    const receipt = await request(app).post(`/api/contact-requests/${id}/payment-access/receipt`).set("x-payment-access", token).set("X-Requested-With", "XMLHttpRequest")
      .field("settlementAccountId", account.id).field("invoiceVersion", String(summary.invoiceVersion)).attach("file", PDF(), { filename: "r.pdf", contentType: "application/pdf" });
    assert.equal(receipt.status, 201, JSON.stringify(receipt.body));
    // A refund before the payment is confirmed is refused.
    const tooEarly = await admin.post(`/api/contact-requests/${id}/refunds`).send({ amount: 10, currency: "SAR", reason: "اختبار مبكر" });
    assert.equal(tooEarly.status, 409);
    assert.equal(tooEarly.body.code, "PAYMENT_NOT_CONFIRMED");
    assert.equal((await accountant.post(`/api/contact-requests/${id}/confirm-payment`).send({})).status, 200);
    return id;
  }

  const stageOf = async (id) => (await admin.get(`/api/contact-requests/${id}`)).body.data;

  test("refunds: administrators only, not above the confirmed amount, same currency, retried once, the customer told; full refund → «مسترد»", async () => {
    const id = await paidRequest();
    assert.equal((await accountant.post(`/api/contact-requests/${id}/refunds`).send({ amount: 10, currency: "SAR", reason: "محاولة المحاسب" })).status, 403, "the accountant who confirms payments cannot refund");
    assert.equal((await employee.post(`/api/contact-requests/${id}/refunds`).send({ amount: 10, currency: "SAR", reason: "محاولة الموظف" })).status, 403);
    const otherOrg = await createOrganization("refund-tenant");
    const outsider = staffClient(await createStaffUser({ role: "ADMIN", organizationId: otherOrg.id }));
    const cross = await outsider.post(`/api/contact-requests/${id}/refunds`).send({ amount: 10, currency: "SAR", reason: "مؤسسة أخرى" });
    assert.ok([403, 404].includes(cross.status), `another organization's admin is refused (${cross.status})`);

    assert.equal((await admin.post(`/api/contact-requests/${id}/refunds`).send({ amount: 10, currency: "USD", reason: "عملة خاطئة" })).body.code, "CURRENCY_MISMATCH");
    const over = await admin.post(`/api/contact-requests/${id}/refunds`).send({ amount: PRICE + 1, currency: "SAR", reason: "أكثر من المدفوع" });
    assert.equal(over.status, 409);
    assert.equal(over.body.code, "REFUND_EXCEEDS_PAID");

    const key = randomUUID();
    const first = await admin.post(`/api/contact-requests/${id}/refunds`).send({ amount: 50, currency: "SAR", reason: "إلغاء جزء من الخدمة", idempotencyKey: key });
    assert.equal(first.status, 201, JSON.stringify(first.body));
    const retry = await admin.post(`/api/contact-requests/${id}/refunds`).send({ amount: 50, currency: "SAR", reason: "إلغاء جزء من الخدمة", idempotencyKey: key });
    assert.equal(retry.status, 200);
    assert.equal(retry.body.data.replayed, true);
    assert.equal(await prisma.contactRequestRefund.count({ where: { contactRequestId: id } }), 1, "a retry records nothing new");
    const notice = await prisma.notification.findFirst({ where: { contactRequestId: id, type: "CONTACT_REQUEST_REFUND_RECORDED" } });
    assert.ok(notice, "the customer is told");

    // Two refunds of the remaining 150 at once: one is recorded, the other refused.
    const [a, b] = await Promise.all([1, 2].map(() => admin.post(`/api/contact-requests/${id}/refunds`).send({ amount: 150, currency: "SAR", reason: "استرداد المتبقي" })));
    assert.deepEqual([a.status, b.status].sort(), [201, 409], JSON.stringify([a.body, b.body]));
    const refunds = await prisma.contactRequestRefund.findMany({ where: { contactRequestId: id } });
    assert.equal(refunds.reduce((sum, r) => sum + Number(r.amount), 0), PRICE, "never more than paid");
    const detail = await stageOf(id);
    assert.equal(detail.progress?.umrah?.lifecycle?.key ?? null, "REFUNDED");
    assert.equal(await prisma.activityLog.count({ where: { entityId: id, action: "CONTACT_REQUEST_REFUND_RECORDED" } }), 2);
  });

  test("full payment before execution (owner review 2026-12-14): the receipt is the full price; a refund before execution blocks it; the refund audit names who, how much and why", async () => {
    const id = await paidRequest();
    const receipt = await prisma.paymentReceipt.findUnique({ where: { contactRequestId: id } });
    assert.equal(Number(receipt.amount), PRICE, "confirmed at the full accepted total");
    assert.equal(receipt.currency, "SAR");

    const refunded = await admin.post(`/api/contact-requests/${id}/refunds`).send({ amount: 25, currency: "SAR", reason: "خصم قبل التنفيذ" });
    assert.equal(refunded.status, 201, JSON.stringify(refunded.body));
    const audit = await prisma.activityLog.findFirst({ where: { entityId: id, action: "CONTACT_REQUEST_REFUND_RECORDED" }, include: { user: { select: { role: true } } } });
    assert.equal(audit.user?.role, "ADMIN", "the administrator who recorded it");
    assert.equal(Number(audit.newValue.amount), 25);
    assert.equal(audit.newValue.currency, "SAR");
    assert.match(audit.newValue.reason, /قبل التنفيذ/);

    const blocked = await admin.post(`/api/contact-requests/${id}/start-execution`).send({});
    assert.equal(blocked.status, 409, JSON.stringify(blocked.body));
    assert.ok(JSON.stringify(blocked.body).includes("PAYMENT_NOT_FULL"), JSON.stringify(blocked.body));
    assert.equal((await prisma.contactRequest.findUnique({ where: { id } })).executionStartedAt, null);
  });

  test("the request's stage follows its facts on the staff detail", async () => {
    const id = await paidRequest();
    const detail = await stageOf(id);
    assert.ok(["PAID", "DOCUMENT_REVIEW", "AWAITING_DOCUMENTS"].includes(detail.progress?.umrah?.lifecycle?.key), JSON.stringify(detail.progress?.umrah?.lifecycle));
  });
});
