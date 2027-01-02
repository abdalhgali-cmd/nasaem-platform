// Transfer receipts carry the bank reference (owner brief 2026-12-13, phase 5):
// normalized and stored with the account paid into; the same transfer
// presented for another request on the same account blocks confirmation,
// which only an administrator may override with a written reason; the same
// reference on another account or in another service (an order payment) needs
// the confirmer's written check of the bank statement (owner review
// 2026-12-14); never across organizations; confirmation stays a
// finance action, decided once under the request's lock. Synthetic data.
import "./env.js";
import "./helpers/journeyLimits.js";
import { before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import prisma from "../src/config/database.js";
import { app, request, uniqueSuffix } from "./helpers/api.js";
import { createOrganization, createStaffUser, staffClient } from "./helpers/staff.js";
import { PDF } from "./helpers/workflow.js";
import { normalizeTransferReference } from "../src/modules/payment-settlement/transfer-reference.js";

const PRICE = 300;
let admin;
let accountant;
let employee;
let service;
let accountA;
let accountB;

before(async () => {
  admin = staffClient(await createStaffUser({ role: "ADMIN" }));
  accountant = staffClient(await createStaffUser({ role: "ACCOUNTANT" }));
  employee = staffClient(await createStaffUser({ role: "EMPLOYEE" }));
  const created = await admin.post("/api/services").send({
    code: `TEST-REF-${uniqueSuffix()}`, name: `TEST مرجع ${uniqueSuffix()}`, category: "qa-transfer-reference", basePrice: PRICE, currency: "SAR",
    active: true, pricingMode: "FIXED",
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  service = created.body.data;
  const account = async (n) => {
    const res = await admin.post("/api/payment-accounts").send({ name: `TEST-REF ${n} ${uniqueSuffix()}`, bankName: "TEST", accountName: "TEST", accountNumber: `9${uniqueSuffix().slice(-9)}`, currency: "SAR" });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    return res.body.data;
  };
  accountA = await account("A");
  accountB = await account("B");
});

async function newRequest() {
  const res = await request(app).post("/api/contact-requests").set("X-Requested-With", "XMLHttpRequest")
    .field("name", "TEST مرجع").field("phone", `+2499${uniqueSuffix().slice(-8)}`).field("serviceId", service.id).field("service", service.name)
    .field("message", "TEST طلب بسعر ثابت").field("acceptedTotal", String(PRICE)).field("acceptedCurrency", "SAR").field("submissionKey", randomUUID());
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return { id: res.body.data.id, token: res.body.data.paymentAccess.token };
}

async function uploadReceipt({ id, token }, { accountId = accountA.id, transferReference } = {}) {
  const summary = (await request(app).get(`/api/contact-requests/${id}/payment-access`).set("x-payment-access", token)).body.data;
  let req = request(app).post(`/api/contact-requests/${id}/payment-access/receipt`).set("x-payment-access", token).set("X-Requested-With", "XMLHttpRequest")
    .field("settlementAccountId", accountId).field("invoiceVersion", String(summary.invoiceVersion));
  if (transferReference !== undefined) req = req.field("transferReference", transferReference);
  return req.attach("file", PDF(), { filename: "receipt.pdf", contentType: "application/pdf" });
}

const receiptOf = (id) => prisma.contactRequestDocument.findFirst({ where: { contactRequestId: id, classification: "FINANCIAL_DOCUMENT", supersededAt: null }, orderBy: { createdAt: "desc" } });

describe("transfer reference", () => {
  test("normalized: case, spaces, dashes and Arabic digits; too short or empty is not a reference", () => {
    assert.equal(normalizeTransferReference(" ab-12 ٣٤ "), "AB1234");
    assert.equal(normalizeTransferReference("12"), null);
    assert.equal(normalizeTransferReference("!!--"), null);
  });

  test("stored with the account paid into; an unusable reference records nothing", async () => {
    const r = await newRequest();
    const bad = await uploadReceipt(r, { transferReference: "!!" });
    assert.equal(bad.status, 400, JSON.stringify(bad.body));
    assert.equal(bad.body.code, "TRANSFER_REFERENCE_INVALID");
    assert.equal(await receiptOf(r.id), null, "nothing recorded");
    assert.equal((await prisma.contactRequest.findUnique({ where: { id: r.id } })).paymentStatus, "AWAITING_TRANSFER");

    const ok = await uploadReceipt(r, { transferReference: "trx-7788 99" });
    assert.equal(ok.status, 201, JSON.stringify(ok.body));
    const receipt = await receiptOf(r.id);
    assert.equal(receipt.transferReference, "TRX778899");
    assert.equal(receipt.settlementAccountId, accountA.id);
    // Older clients may send none: still recorded for the accountant to check.
    const legacy = await newRequest();
    assert.equal((await uploadReceipt(legacy)).status, 201);
    assert.equal((await receiptOf(legacy.id)).transferReference, null);
  });

  test("the same transfer for another request: flagged, blocks the accountant, an administrator confirms only with a reason", async () => {
    const reference = `DUP${uniqueSuffix().slice(-8)}`;
    const first = await newRequest();
    const second = await newRequest();
    assert.equal((await uploadReceipt(first, { transferReference: reference })).status, 201);
    assert.equal((await uploadReceipt(second, { transferReference: reference.toLowerCase() })).status, 201);
    const flagged = await prisma.notification.findFirst({ where: { contactRequestId: second.id, type: "CONTACT_REQUEST_PAYMENT_RECEIPT_UPLOADED" }, orderBy: { createdAt: "desc" } });
    assert.match(flagged.message, /مستخدم في طلب آخر/);

    const byAccountant = await accountant.post(`/api/contact-requests/${second.id}/confirm-payment`).send({ duplicateOverrideReason: "تحققت من البنك" });
    assert.equal(byAccountant.status, 409, JSON.stringify(byAccountant.body));
    assert.equal(byAccountant.body.code, "DUPLICATE_TRANSFER_REFERENCE");
    assert.equal(byAccountant.body.details.requests[0].reference, first.id.slice(-8).toUpperCase());
    const noReason = await admin.post(`/api/contact-requests/${second.id}/confirm-payment`).send({});
    assert.equal(noReason.status, 409);
    assert.equal((await prisma.contactRequest.findUnique({ where: { id: second.id } })).paymentStatus, "UNDER_REVIEW", "not confirmed");

    const overridden = await admin.post(`/api/contact-requests/${second.id}/confirm-payment`).send({ duplicateOverrideReason: "وصل تحويلان منفصلان بنفس المرجع حسب كشف البنك" });
    assert.equal(overridden.status, 200, JSON.stringify(overridden.body));
    const audit = await prisma.activityLog.findFirst({ where: { entityId: second.id, action: "CONTACT_REQUEST_PAYMENT_CONFIRMED" }, orderBy: { createdAt: "desc" } });
    assert.deepEqual(audit.newValue.duplicateReferenceOverride.otherRequests, [first.id]);
    assert.match(audit.newValue.duplicateReferenceOverride.reason, /كشف البنك/);
  });

  test("the same reference on another account: ambiguous — the confirmer must write what the bank statement shows", async () => {
    const reference = `AMB${uniqueSuffix().slice(-8)}`;
    const a = await newRequest();
    const b = await newRequest();
    assert.equal((await uploadReceipt(a, { transferReference: reference })).status, 201);
    assert.equal((await uploadReceipt(b, { accountId: accountB.id, transferReference: reference })).status, 201);
    const flagged = await prisma.notification.findFirst({ where: { contactRequestId: b.id, type: "CONTACT_REQUEST_PAYMENT_RECEIPT_UPLOADED" }, orderBy: { createdAt: "desc" } });
    assert.match(flagged.message, /مستخدم في طلب آخر/, "flagged to the accountant at upload");
    const blind = await accountant.post(`/api/contact-requests/${b.id}/confirm-payment`).send({});
    assert.equal(blind.status, 409, JSON.stringify(blind.body));
    assert.equal(blind.body.code, "TRANSFER_REFERENCE_NEEDS_REVIEW");
    assert.equal(blind.body.details.matches[0].source, "CONTACT_REQUEST");
    assert.equal((await prisma.contactRequest.findUnique({ where: { id: b.id } })).paymentStatus, "UNDER_REVIEW");
    const reviewed = await accountant.post(`/api/contact-requests/${b.id}/confirm-payment`).send({ referenceReviewNote: "كشف بنك الحساب B يُظهر عملية منفصلة بنفس الرقم" });
    assert.equal(reviewed.status, 200, JSON.stringify(reviewed.body));
    const audit = await prisma.activityLog.findFirst({ where: { entityId: b.id, action: "CONTACT_REQUEST_PAYMENT_CONFIRMED" }, orderBy: { createdAt: "desc" } });
    assert.match(audit.newValue.referenceReview.note, /عملية منفصلة/);
    assert.deepEqual(audit.newValue.referenceReview.matches, [{ source: "CONTACT_REQUEST", id: a.id }]);
  });

  test("the same reference on an order payment (another service): ambiguous; a rejected receipt or payment, another organization: not counted", async () => {
    const reference = `ORD${uniqueSuffix().slice(-8)}`;
    const customer = await prisma.customer.create({ data: { customerNo: `C-REF-${uniqueSuffix()}`, fullName: "TEST عميل" } });
    const order = await prisma.order.create({ data: { orderNumber: `ORD-REF-${uniqueSuffix()}`, customerId: customer.id, totalAmount: 10, currency: "SAR" } });
    await prisma.payment.create({ data: { orderId: order.id, amount: 10, currency: "SAR", paymentMethod: "BANK_TRANSFER", referenceNumber: reference.toLowerCase().replace(/(\d{3})/, "$1-") } });
    const r = await newRequest();
    assert.equal((await uploadReceipt(r, { transferReference: reference })).status, 201);
    const blind = await accountant.post(`/api/contact-requests/${r.id}/confirm-payment`).send({});
    assert.equal(blind.body.code, "TRANSFER_REFERENCE_NEEDS_REVIEW", JSON.stringify(blind.body));
    assert.equal(blind.body.details.matches[0].source, "ORDER_PAYMENT");
    // The order payment is rejected: nothing left to review.
    await prisma.payment.updateMany({ where: { orderId: order.id }, data: { reviewStatus: "REJECTED" } });
    assert.equal((await accountant.post(`/api/contact-requests/${r.id}/confirm-payment`).send({})).status, 200);

    // A rejected receipt on the same account does not count.
    const fresh = `REJ${uniqueSuffix().slice(-8)}`;
    const x = await newRequest();
    const y = await newRequest();
    assert.equal((await uploadReceipt(x, { transferReference: fresh })).status, 201);
    assert.equal((await accountant.post(`/api/contact-requests/${x.id}/reject-payment`).send({ reason: "الإيصال غير واضح" })).status, 200);
    assert.equal((await uploadReceipt(y, { transferReference: fresh })).status, 201);
    assert.equal((await accountant.post(`/api/contact-requests/${y.id}/confirm-payment`).send({})).status, 200, "a rejected receipt does not count");

    // Another organization's receipt with the same reference is never matched.
    const otherOrg = await createOrganization("reference-isolation");
    const foreign = await prisma.contactRequest.create({ data: { name: "TEST", phone: "+249900000001", message: "TEST", organizationId: otherOrg.id } });
    const shared = `ISO${uniqueSuffix().slice(-8)}`;
    await prisma.contactRequestDocument.create({ data: { contactRequestId: foreign.id, label: "إشعار", classification: "FINANCIAL_DOCUMENT", transferReference: shared, settlementAccountId: accountA.id, fileName: "r.pdf", storagePath: "x", mimeType: "application/pdf", sizeBytes: 1 } });
    const z = await newRequest();
    assert.equal((await uploadReceipt(z, { transferReference: shared })).status, 201);
    assert.equal((await accountant.post(`/api/contact-requests/${z.id}/confirm-payment`).send({})).status, 200, "never across organizations");
  });

  test("confirmation: finance roles only, decided once when two accountants confirm together, the paid amount is the invoice", async () => {
    const r = await newRequest();
    assert.equal((await uploadReceipt(r, { transferReference: `ONE${uniqueSuffix().slice(-8)}` })).status, 201);
    const byEmployee = await employee.post(`/api/contact-requests/${r.id}/confirm-payment`).send({});
    assert.equal(byEmployee.status, 403, "an employee cannot confirm money");
    const otherOrg = await createOrganization("reference-tenant");
    const outsider = staffClient(await createStaffUser({ role: "ACCOUNTANT", organizationId: otherOrg.id }));
    const crossTenant = await outsider.post(`/api/contact-requests/${r.id}/confirm-payment`).send({});
    assert.ok([403, 404].includes(crossTenant.status), `another organization's accountant is refused (${crossTenant.status})`);

    const second = staffClient(await createStaffUser({ role: "ACCOUNTANT" }));
    const results = await Promise.all([accountant, second].map((who) => who.post(`/api/contact-requests/${r.id}/confirm-payment`).send({})));
    assert.deepEqual(results.map((x) => x.status).sort(), [200, 409], JSON.stringify(results.map((x) => x.body)));
    const receipts = await prisma.paymentReceipt.findMany({ where: { contactRequestId: r.id } });
    assert.equal(receipts.length, 1, "one paid receipt");
    assert.equal(Number(receipts[0].amount), PRICE, "the amount confirmed is the accepted invoice total");
    const confirmations = await prisma.activityLog.count({ where: { entityId: r.id, action: "CONTACT_REQUEST_PAYMENT_CONFIRMED" } });
    assert.equal(confirmations, 1);
  });
});
