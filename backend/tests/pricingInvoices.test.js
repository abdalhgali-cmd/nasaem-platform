// Prices, the exchange rate at payment, transfers that do not match, and the
// official invoice (owner brief 2026-12-22, sections 07–09). Synthetic data.
import "./env.js";
import "./helpers/journeyLimits.js";
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import prisma from "../src/config/database.js";
import { convert, multiply, sameMoney, sum } from "../src/utils/money.js";
import { UPLOAD_ROOT } from "../src/config/uploadRoot.js";
import { registerPriceCalculator } from "../src/modules/contact-request-pricing/fixed-price.js";
import { definePriceCodes } from "../src/modules/service-prices/price-codes.js";
import { ageGaps, loadPrices, pickPrice } from "../src/modules/service-prices/service-prices.service.js";
import { publicPrice } from "../src/modules/payment-settlement/public-price.js";
import { generateReceiptPdf } from "../src/modules/payment-receipts/payment-receipts.service.js";
import { app, registerCustomer, request, uniqueSuffix } from "./helpers/api.js";
import { createOrganization, createStaffUser, staffClient } from "./helpers/staff.js";
import { PDF, testPhone, trackingClient } from "./helpers/workflow.js";

const ORG = "org_nasaem_default";
let admin, accountant, employee, sdgAccount, usdAccount, previousRates;

before(async () => {
  admin = staffClient(await createStaffUser({ role: "ADMIN" }));
  accountant = staffClient(await createStaffUser({ role: "ACCOUNTANT" }));
  employee = staffClient(await createStaffUser({ role: "EMPLOYEE" }));
  previousRates = (await admin.get("/api/flights/admin/rates")).body.data;
  const account = (currency, extra) => prisma.paymentAccount.create({ data: { name: `TEST ${currency} ${uniqueSuffix()}`, bankName: "TEST بنك", accountName: "TEST", accountNumber: uniqueSuffix(), currency, active: true, ...extra } });
  sdgAccount = await account("SDG", { acceptsForeignInvoices: true });
  usdAccount = await account("USD", {});
  definePriceCodes({
    TEST_AGE: { label: "TEST حسب العمر", byAge: true },
    TEST_VISA: { label: "TEST تأشيرة", variants: { NORMAL: "عادي", FAST: "سريع" }, terms: z.object({ months: z.number().int() }).strict() },
  });
});
after(async () => {
  await admin.patch("/api/flights/admin/rates").send(previousRates);
  await prisma.paymentAccount.updateMany({ where: { id: { in: [sdgAccount.id, usdAccount.id] } }, data: { active: false } });
  await prisma.servicePrice.deleteMany({ where: { code: { in: ["TEST_AGE", "TEST_VISA"] } } });
});
const setRate = async (USD) => assert.equal((await accountant.patch("/api/flights/admin/rates").send({ USD })).status, 200);

async function visa(extra = {}) {
  return prisma.visaType.create({ data: { code: `TEST-PI-${uniqueSuffix()}`, name: "TEST تأشيرة", country: "TEST", basePrice: 85, currency: "USD", active: true, pricingMode: "FIXED", ...extra } });
}
async function submit(visaType, { total = 85, currency = "USD", fields = {} } = {}) {
  const phone = testPhone();
  const res = await request(app).post("/api/contact-requests").set("X-Requested-With", "XMLHttpRequest").send({
    name: "TEST عميل", phone, message: "TEST طلب", visaTypeId: visaType.id, travelers: [{ fullName: "TEST مسافر" }], ...(total === null ? {} : { acceptedTotal: total, acceptedCurrency: currency }), ...fields,
  });
  return { res, id: res.body.data?.id, token: res.body.data?.paymentAccess?.token, phone };
}
const pay = (r) => ({
  summary: async () => (await request(app).get(`/api/contact-requests/${r.id}/payment-access`).set("X-Payment-Access", r.token)).body.data,
  confirmRate: (rate) => request(app).post(`/api/contact-requests/${r.id}/payment-access/rate`).set("X-Payment-Access", r.token).set("X-Requested-With", "XMLHttpRequest").send(rate),
  receipt: (accountId, version) => request(app).post(`/api/contact-requests/${r.id}/payment-access/receipt`).set("X-Payment-Access", r.token).set("X-Requested-With", "XMLHttpRequest")
    .field("settlementAccountId", accountId).field("invoiceVersion", String(version)).attach("file", PDF(), { filename: "t.pdf", contentType: "application/pdf" }),
  confirm: (body = {}) => accountant.post(`/api/contact-requests/${r.id}/confirm-payment`).send(body),
});

describe("money", () => {
  test("exact decimals and conversion through SDG", () => {
    assert.equal(String(multiply("0.1", 3)), "0.3");
    assert.equal(String(sum(["0.1", "0.2"])), "0.3");
    assert.equal(String(multiply("1.005", 1)), "1.01");
    assert.ok(sameMoney("10", 10.0));
    assert.equal(String(convert(50, "USD", "SAR", { USD: 3000, SAR: 800 })), "187.5");
    assert.equal(convert(50, "USD", "OMR", { USD: 3000 }), null, "no rate, no price");
  });
});

describe("dated service prices", () => {
  const post = (client, body) => client.post("/api/service-prices").send(body);

  test("a new price closes the previous one; a promotion wins until it ends; costs are for finance only", async () => {
    const first = await post(accountant, { code: "TEST_VISA", variant: "NORMAL", amount: "100.00", currency: "USD", supplierCost: "70", terms: { months: 3 } });
    assert.equal(first.status, 201, JSON.stringify(first.body));
    assert.equal((await post(employee, { code: "TEST_VISA", variant: "NORMAL", amount: 1, currency: "USD", terms: { months: 3 } })).status, 403);
    assert.equal((await post(admin, { code: "TEST_VISA", variant: "NORMAL", amount: 120, currency: "USD", terms: { months: 3 } })).status, 201);
    const rows = await loadPrices(ORG, "TEST_VISA");
    assert.equal(rows.length, 1, "only the new price is in force");
    assert.equal(String((await prisma.servicePrice.findUnique({ where: { id: first.body.data.id } })).amount), "100", "the old row is kept as it was");
    assert.equal((await post(admin, { code: "TEST_VISA", variant: "NORMAL", kind: "PROMO", amount: 60, currency: "USD", terms: { months: 1 } })).body.code, "PROMO_END_REQUIRED");
    assert.equal((await post(admin, { code: "TEST_VISA", variant: "NORMAL", kind: "PROMO", amount: 60, currency: "USD", terms: { months: 1 }, validTo: "2099-01-01" })).status, 201);
    const all = await loadPrices(ORG, "TEST_VISA");
    assert.equal(String(pickPrice(all, { variant: "NORMAL" }).amount), "60");
    assert.equal(String(pickPrice(all, { variant: "NORMAL", at: new Date("2099-02-01") }).amount), "120");
    assert.equal(pickPrice(all, { variant: "FAST" }), null, "a price that was never set does not exist");
    const seenBy = async (client) => (await client.get("/api/service-prices")).body.data.find((c) => c.code === "TEST_VISA").prices[0];
    assert.ok("supplierCost" in (await seenBy(accountant)));
    assert.ok(!("supplierCost" in (await seenBy(employee))));
  });

  test("age bands never overlap and gaps are reported", async () => {
    const band = (minAge, maxAge, amount) => post(admin, { code: "TEST_AGE", minAge, maxAge, amount, currency: "SAR" });
    assert.equal((await band(0, 49, 100)).status, 201);
    assert.equal((await band(49, 60, 200)).body.code, "AGE_BANDS_OVERLAP");
    assert.equal((await band(60, null, 300)).status, 201);
    const rows = await loadPrices(ORG, "TEST_AGE");
    assert.deepEqual(ageGaps(rows), [[50, 59]]);
    assert.equal(pickPrice(rows, { age: 55 }), null);
    assert.equal(String(pickPrice(rows, { age: 49 }).amount), "100");
    assert.equal(pickPrice(rows, { age: null }), null, "an unknown age has no price");
    const two = await Promise.all([band(50, 59, 150), band(50, 59, 160)]);
    assert.deepEqual(two.map((r) => r.status), [201, 201]);
    assert.equal((await loadPrices(ORG, "TEST_AGE")).filter((r) => r.minAge === 50).length, 1, "concurrent saves leave one price in force");
  });
});

describe("rule-based prices at submission", () => {
  test("itemised, recomputed by the server, frozen on the request; no rate means nothing is created", async () => {
    const item = await visa({ pricingMode: "QUOTE", basePrice: 0 });
    let mode = "ok";
    registerPriceCalculator(item.code, ({ travelers }) => (mode === "down" ? { error: "PRICE_UNAVAILABLE" } : mode === "none" ? null : {
      currency: "USD", terms: { months: 3 }, lines: [{ key: "VISA", label: "TEST رسوم", quantity: travelers.length, unitPrice: "100.10" }, { key: "FAST", label: "TEST سريع", quantity: travelers.length, unitPrice: 50 }],
    }));
    const wrong = await submit(item, { total: 1 });
    assert.equal(wrong.res.body.code, "PRICE_CHANGED");
    assert.equal(wrong.res.body.details.total, 150.1);
    const ok = await submit(item, { total: 150.1 });
    assert.equal(ok.res.status, 201, JSON.stringify(ok.res.body));
    const invoice = await prisma.invoice.findUnique({ where: { contactRequestId: ok.id } });
    assert.deepEqual(invoice.lines.map((l) => l.total), ["100.1", "50"]);
    assert.equal(String(invoice.amount), "150.1");
    mode = "down";
    const before = await prisma.contactRequest.count();
    const down = await submit(item, { total: 150.1 });
    assert.deepEqual([down.res.status, down.res.body.code], [409, "PRICE_UNAVAILABLE"]);
    assert.equal(await prisma.contactRequest.count(), before);
    mode = "none";
    const quote = await submit(item, { total: null });
    assert.equal((await prisma.contactRequest.findUnique({ where: { id: quote.id } })).pricingMode, "QUOTE");
  });
});

describe("exchange rate at payment", () => {
  test("a changed rate waits for the customer; the new amount is a new invoice version; a sent receipt keeps its amount", async () => {
    await setRate(9000);
    const r = await submit(await visa());
    const p = pay(r);
    let s = await p.summary();
    assert.equal(s.paymentRate.state, "CURRENT");
    assert.ok(s.settlementOptions.some((o) => o.accountId === sdgAccount.id));
    const oldVersion = s.invoiceVersion;

    await setRate(9500);
    s = await p.summary();
    assert.equal(s.paymentRate.state, "CHANGED");
    assert.deepEqual([s.paymentRate.stored.amountSdg, s.paymentRate.current.amountSdg], ["765000", "807500"]);
    assert.ok(!s.settlementOptions.some((o) => o.kind === "SDG_EQUIVALENT"), "no SDG transfer before the customer confirms");
    assert.ok(s.settlementOptions.some((o) => o.accountId === usdAccount.id), "paying in the original currency is unaffected");
    assert.equal((await p.receipt(sdgAccount.id, oldVersion)).body.code, "EXCHANGE_RATE_CHANGED");
    assert.equal((await p.confirmRate({ rate: 9000, amountSdg: "765000" })).body.code, "EXCHANGE_RATE_CHANGED", "the old amount cannot be confirmed");
    assert.equal((await p.confirmRate({ rate: "9500", amountSdg: "807500" })).status, 200);
    s = await p.summary();
    assert.equal(s.invoiceVersion, oldVersion + 1);
    assert.equal(s.amount, "85", "the service price itself never moves");
    assert.equal((await p.receipt(sdgAccount.id, oldVersion)).body.code, "INVOICE_CHANGED", "a stale screen cannot pay the old amount");
    assert.equal((await p.receipt(sdgAccount.id, s.invoiceVersion)).status, 201);

    await setRate(9900);
    const document = await prisma.contactRequestDocument.findFirst({ where: { contactRequestId: r.id, classification: "FINANCIAL_DOCUMENT" } });
    assert.equal(document.paymentSettlement.payAmount, "807500");
    const reject = (body) => accountant.post(`/api/contact-requests/${r.id}/reject-payment`).send(body);
    assert.equal((await reject({ reason: "TEST صورة غير واضحة" })).status, 200);
    assert.equal((await p.summary()).paymentRate.state, "LOCKED", "money may already be on its way at the old amount");
    assert.equal((await p.receipt(sdgAccount.id, s.invoiceVersion)).status, 201);
    assert.equal((await reject({ reason: "TEST لم يصل المبلغ", notReceived: true })).status, 200);
    const still = (await prisma.contactRequestDocument.findMany({ where: { contactRequestId: r.id } })).length;
    assert.equal(still, 2, "both receipts stay on record");
    await prisma.contactRequestDocument.updateMany({ where: { id: document.id }, data: { paymentSettlement: { ...document.paymentSettlement, notReceived: true } } });
    assert.equal((await p.summary()).paymentRate.state, "CHANGED");
  });

  test("no rate: SDG payment stops with an explanation and nothing is lost", async () => {
    await setRate(9000);
    const r = await submit(await visa());
    await setRate(null);
    const s = await pay(r).summary();
    assert.equal(s.paymentRate.state, "UNAVAILABLE");
    assert.match(s.paymentRate.message, /أعد المحاولة/);
    assert.equal((await pay(r).receipt(sdgAccount.id, s.invoiceVersion)).body.code, "EXCHANGE_RATE_UNAVAILABLE");
    assert.equal((await pay(r).confirmRate({ rate: 1, amountSdg: 1 })).status, 409);
    await setRate(9000);
    assert.equal((await pay(r).summary()).paymentRate.state, "CURRENT");
  });

  test("another customer, another phone or a wrong token cannot confirm the amount", async () => {
    await setRate(9000);
    const r = await submit(await visa());
    await setRate(9100);
    const body = { rate: 9100, amountSdg: "773500" };
    assert.equal((await pay({ ...r, token: "x".repeat(43) }).confirmRate(body)).status, 404);
    assert.equal((await trackingClient(testPhone()).post(`/api/tracking/requests/${r.id}/payment-rate`).send(body)).status, 404);
    assert.equal((await (await registerCustomer()).agent.post(`/api/customer/requests/${r.id}/payment-rate`).send(body)).status, 404);
    const mine = trackingClient(r.phone);
    assert.equal((await mine.get("/api/tracking/requests")).body.data.find((x) => x.id === r.id).paymentRate.state, "CHANGED");
    assert.equal((await mine.post(`/api/tracking/requests/${r.id}/payment-rate`).send(body)).status, 200);
  });
});

describe("transfers that do not match", () => {
  async function underReview() {
    const r = await submit(await visa());
    const s = await pay(r).summary();
    assert.equal((await pay(r).receipt(usdAccount.id, s.invoiceVersion)).status, 201);
    return r;
  }
  const status = async (id) => (await prisma.contactRequest.findUnique({ where: { id } })).paymentStatus;
  const usd = (amount) => ({ received: { amount, currency: "USD" } });

  test("less than owed is never confirmed: it opens one case that must be settled first", async () => {
    const r = await underReview();
    const p = pay(r);
    const both = await Promise.all([p.confirm(usd(80)), p.confirm(usd(80))]);
    assert.deepEqual(both.map((x) => x.status), [409, 409]);
    assert.ok(both.some((x) => x.body.code === "PAYMENT_AMOUNT_MISMATCH"));
    assert.equal(await prisma.paymentReconciliation.count({ where: { contactRequestId: r.id } }), 1);
    assert.equal((await p.confirm()).body.code, "RECONCILIATION_OPEN");
    const row = (await accountant.get("/api/finance/reconciliations")).body.data.find((x) => x.contactRequestId === r.id);
    assert.deepEqual([row.kind, Number(row.expectedAmount), Number(row.receivedAmount)], ["UNDERPAID", 85, 80]);
    const resolve = (body) => accountant.post(`/api/contact-requests/${r.id}/reconciliations/${row.id}/resolve`).send(body);
    assert.equal((await resolve({ resolution: "OVERPAID_ACCEPTED", note: "TEST ملاحظة" })).body.code, "RESOLUTION_NOT_ALLOWED");
    assert.equal((await employee.post(`/api/contact-requests/${r.id}/reconciliations/${row.id}/resolve`).send({ resolution: "VERIFIED_FULL", note: "TEST ملاحظة" })).status, 403);
    assert.equal((await resolve({ resolution: "RETURN_TO_CUSTOMER", note: "TEST المبلغ ناقص" })).status, 200);
    assert.equal(await status(r.id), "AWAITING_TRANSFER");
    assert.equal(await prisma.paymentReceipt.count({ where: { contactRequestId: r.id } }), 0);
  });

  test("more than owed: confirmed for the owed amount only after finance decides", async () => {
    const r = await underReview();
    const first = await pay(r).confirm(usd("90.00"));
    assert.equal(first.body.code, "PAYMENT_AMOUNT_MISMATCH");
    const id = first.body.details.reconciliation.id;
    assert.equal((await accountant.post(`/api/contact-requests/${r.id}/reconciliations/${id}/resolve`).send({ resolution: "OVERPAID_ACCEPTED", note: "TEST تعاد الزيادة يدويًا" })).status, 200);
    assert.equal((await pay(r).confirm(usd("90.00"))).status, 200);
    assert.equal(String((await prisma.paymentReceipt.findUnique({ where: { contactRequestId: r.id } })).amount), "85");
  });

  test("another currency is a mismatch; the exact amount is confirmed", async () => {
    const r = await underReview();
    assert.equal((await pay(r).confirm({ received: { amount: 85, currency: "SAR" } })).body.details.reconciliation.kind, "CURRENCY_MISMATCH");
    const q = await underReview();
    assert.equal((await pay(q).confirm(usd("85"))).status, 200);
    assert.equal(await status(q.id), "CONFIRMED");
  });
});

describe("official invoice", () => {
  async function invoiced() {
    const r = await submit(await visa());
    const s = await pay(r).summary();
    await pay(r).receipt(usdAccount.id, s.invoiceVersion);
    const both = await Promise.all([pay(r).confirm(), pay(r).confirm()]);
    assert.deepEqual(both.map((x) => x.status).sort(), [200, 409]);
    for (let i = 0; i < 60; i += 1) {
      const row = await prisma.paymentReceipt.findUnique({ where: { contactRequestId: r.id } });
      if (row?.pdfStatus === "READY") return { ...r, invoice: row };
      await generateReceiptPdf(r.id);
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assert.fail("invoice PDF was not produced");
  }

  test("one invoice per approved payment, itemised, downloadable by its owner and finance only", async () => {
    const r = await invoiced();
    assert.equal(r.invoice.orderReference, r.id);
    assert.deepEqual(r.invoice.lines.map((l) => [l.quantity, l.total]), [[1, "85"]]);
    const mine = await trackingClient(r.phone).get(`/api/tracking/requests/${r.id}/payment-receipt/file`);
    assert.equal(mine.headers["content-type"], "application/pdf");
    assert.equal((await trackingClient(testPhone()).get(`/api/tracking/requests/${r.id}/payment-receipt/file`)).status, 404);
    const listed = await accountant.get(`/api/finance/invoices?search=${r.invoice.receiptNo}`);
    assert.equal(listed.body.data.length, 1);
    assert.ok(!("storagePath" in listed.body.data[0]));
    assert.equal((await employee.get("/api/finance/invoices")).status, 403);
    const outsider = staffClient(await createStaffUser({ role: "ACCOUNTANT", organizationId: (await createOrganization("inv")).id }));
    assert.equal((await outsider.get(`/api/finance/invoices/${r.invoice.id}/file`)).status, 404);
  });

  test("a correction is a numbered copy: the original stays, amounts cannot be corrected", async () => {
    const r = await invoiced();
    const original = fs.readFileSync(path.join(UPLOAD_ROOT, r.invoice.storagePath));
    const url = `/api/finance/invoices/${r.invoice.id}/corrections`;
    assert.equal((await accountant.post(url).send({ amount: 1, reason: "TEST سبب" })).status, 400);
    const fixed = await accountant.post(url).send({ customerName: "TEST الاسم الصحيح", reason: "TEST خطأ إملائي" });
    assert.equal(fixed.status, 201, JSON.stringify(fixed.body));
    assert.equal((await accountant.post(url).send({ customerName: "TEST الاسم الصحيح", reason: "TEST مكرر" })).body.code, "NOTHING_TO_CORRECT");
    const after = await prisma.paymentReceipt.findUnique({ where: { id: r.invoice.id } });
    assert.equal(after.customerName, r.invoice.customerName);
    assert.ok(fs.readFileSync(path.join(UPLOAD_ROOT, after.storagePath)).equals(original));
    assert.match((await accountant.get(`/api/finance/invoices/${r.invoice.id}/file`)).headers["content-disposition"], /-C1\.pdf/);
    assert.doesNotMatch((await accountant.get(`/api/finance/invoices/${r.invoice.id}/file?original=true`)).headers["content-disposition"], /-C1/);
  });

  test("the signature is only an uploaded image, managed by administrators", async () => {
    const org = await createOrganization("sign");
    const boss = staffClient(await createStaffUser({ role: "ADMIN", organizationId: org.id }));
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
    const put = (client, file, signerName) => client.put("/api/finance/invoice-signature").field("signerName", signerName).attach("file", file, "s.png");
    assert.equal((await boss.get("/api/finance/invoice-signature")).body.data.uploaded, false);
    assert.equal((await put(accountant, png, "TEST")).status, 403);
    assert.equal((await put(boss, Buffer.from("not an image"), "TEST")).body.code, "SIGNATURE_INVALID");
    assert.equal((await put(boss, png, "TEST المدير")).body.data.uploaded, true);
    assert.equal((await boss.delete("/api/finance/invoice-signature")).body.data.uploaded, false);
  });

  test("an order's confirmed payment gets its own single invoice", async () => {
    const { agent, customer } = await registerCustomer();
    const service = await prisma.service.create({ data: { code: `TEST-PI-${uniqueSuffix()}`, name: "TEST خدمة", category: "package", pricingMode: "FIXED", basePrice: 125, currency: "SAR" } });
    const order = (await agent.post("/api/customer/orders").send({ serviceId: service.id, submissionKey: randomUUID(), acceptedTotal: 125, acceptedCurrency: "SAR" })).body.data;
    assert.equal((await agent.get(`/api/customer/orders/${order.id}/invoice`)).status, 404);
    const paid = await accountant.post("/api/payments").send({ orderId: order.id, amount: 125, paymentMethod: "BANK_TRANSFER", pendingReview: true });
    assert.equal(await prisma.paymentReceipt.count({ where: { paymentId: paid.body.data.id } }), 0, "nothing before approval");
    assert.equal((await accountant.post(`/api/payments/${paid.body.data.id}/confirm`)).status, 200);
    const invoice = await prisma.paymentReceipt.findUnique({ where: { paymentId: paid.body.data.id } });
    assert.deepEqual([invoice.orderReference, String(invoice.amount), invoice.lines[0].total], [order.orderNumber, "125", "125"]);
    assert.equal((await agent.get(`/api/customer/orders/${order.id}/invoice`)).headers["content-type"], "application/pdf");
    assert.equal((await (await registerCustomer()).agent.get(`/api/customer/orders/${order.id}/invoice`)).status, 404);
    assert.equal(customer.id, order.customerId);
  });
});

describe("how a price was worked out stays with the staff", () => {
  test("cost, rate and margin are not in anything the customer receives — new prices and old ones", async () => {
    const phone = testPhone();
    const created = await request(app).post("/api/contact-requests").set("X-Requested-With", "XMLHttpRequest").send({ name: "TEST سعر", phone, message: "TEST طلب", service: "TEST" });
    const id = created.body.data.id;
    const priced = await admin.post(`/api/contact-requests/${id}/pricing-invoice`).send({ sourceAmount: 100, exchangeRate: 6, marginPercent: 5, currency: "SDG", description: "TEST تذكرة" });
    assert.equal(priced.status, 201, JSON.stringify(priced.body));
    const seen = JSON.stringify((await trackingClient(phone).get("/api/tracking/requests")).body);
    assert.match(seen, /TEST تذكرة/);
    assert.doesNotMatch(seen, /هامش|التكلفة|internalNote/);
    assert.match((await prisma.invoice.findUnique({ where: { contactRequestId: id } })).internalNote, /هامش الوكالة: 5%/);
    assert.deepEqual(publicPrice({ amount: 1, description: "التكلفة الأصلية: 100 | سعر الصرف: 6 | هامش الوكالة: 5%\nTEST قديم" }), { amount: 1, description: "TEST قديم" });
  });
});
