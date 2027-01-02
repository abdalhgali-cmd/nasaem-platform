// A transfer receipt's picture gives its reference and amount (owner order
// 2027-01-02, section 2): a help to the reviewer and a way to find a transfer
// presented twice, never proof of settlement. Synthetic receipts only.
import "./env.js";
import "./helpers/journeyLimits.js";
import { before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import prisma from "../src/config/database.js";
import { compareAmount, parseReceiptText, readPendingReceipts, readReceipt } from "../src/modules/payment-settlement/receipt-reading.js";
import { app, request, uniqueSuffix } from "./helpers/api.js";
import { createOrganization, createStaffUser, staffClient } from "./helpers/staff.js";

const RECEIPT = fs.readFileSync(path.join(import.meta.dirname, "fixtures", "documents", "receipt-en-specimen.jpg"));
const REFERENCE = "FT26123ABC99"; // printed on the specimen, with SAR 1,250.00
// The same picture with other bytes (a JPEG may be followed by anything).
const copyOf = (buffer) => Buffer.concat([buffer, Buffer.from(randomUUID())]);

describe("reading the words of a receipt", () => {
  test("labelled values in Arabic and English, on either side or on the next line", () => {
    assert.deepEqual(parseReceiptText("إشعار تحويل\nرقم العملية: ٢٠٢٦١٢٣٤٥٦٧\nالتاريخ: 02-01-2027\nمن حساب: 1234567\nالمبلغ: 120,000.00 SDG"), { reference: "20261234567", amount: "120000", currency: "SDG" });
    assert.deepEqual(parseReceiptText("Transaction ID\nFT26123ABC99\nAmount SAR 1,250.50"), { reference: "FT26123ABC99", amount: "1250.5", currency: "SAR" });
    assert.equal(parseReceiptText("778899001 :الرقم المرجعي").reference, "778899001");
  });
  test("an unlabelled number, a date or an account is never taken for a reference", () => {
    assert.deepEqual(parseReceiptText("Account 1234567890\nDate 02-01-2027"), { reference: null, amount: null, currency: null });
    assert.equal(parseReceiptText("Reference 02-01-2027").reference, null);
  });
  test("the amount is compared with the accepted price and currency", () => {
    const owed = { payAmount: "1250.00", payCurrency: "SAR" };
    assert.equal(compareAmount({ amount: "1250", currency: "SAR" }, owed), "MATCH");
    assert.equal(compareAmount({ amount: "1250", currency: "SDG" }, owed), "DIFFERENT");
    assert.equal(compareAmount({ amount: "125", currency: null }, owed), "DIFFERENT");
    assert.equal(compareAmount({ amount: null }, owed), "UNREAD");
  });
});

describe("a fixed price, paid and reviewed", () => {
  let owner;
  let accountant;
  let service;
  let account;
  before(async () => {
    owner = staffClient(await createStaffUser({ role: "SUPER_ADMIN" }));
    accountant = staffClient(await createStaffUser({ role: "ACCOUNTANT" }));
    const created = await owner.post("/api/services").send({ code: `TEST-RCP-${uniqueSuffix()}`, name: `TEST إيصال ${uniqueSuffix()}`, category: "qa-receipt-reading", basePrice: 1250, currency: "SAR", active: true, pricingMode: "FIXED" });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    service = created.body.data;
    account = (await owner.post("/api/payment-accounts").send({ name: `TEST-RCP ${uniqueSuffix()}`, bankName: "TEST", accountName: "TEST", accountNumber: `9${uniqueSuffix().slice(-9)}`, currency: "SAR" })).body.data;
  });

  async function newRequest(extra = {}) {
    const form = { name: "TEST إيصال", phone: `+2499${uniqueSuffix().slice(-8)}`, serviceId: service.id, service: service.name, message: "TEST طلب بسعر ثابت", acceptedTotal: "1250", acceptedCurrency: "SAR", submissionKey: randomUUID(), ...extra };
    let req = request(app).post("/api/contact-requests").set("X-Requested-With", "XMLHttpRequest");
    for (const [key, value] of Object.entries(form)) req = req.field(key, value);
    return req;
  }
  async function pay(file, { transferReference } = {}) {
    const created = await newRequest();
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const { id, paymentAccess: { token } } = created.body.data;
    const summary = (await request(app).get(`/api/contact-requests/${id}/payment-access`).set("x-payment-access", token)).body.data;
    let req = request(app).post(`/api/contact-requests/${id}/payment-access/receipt`).set("x-payment-access", token).set("X-Requested-With", "XMLHttpRequest").field("settlementAccountId", account.id).field("invoiceVersion", String(summary.invoiceVersion));
    if (transferReference) req = req.field("transferReference", transferReference);
    const sent = await req.attach("file", file, { filename: "receipt.jpg", contentType: "image/jpeg" });
    assert.equal(sent.status, 201, JSON.stringify(sent.body));
    for (let i = 0; i < 300; i += 1) {
      const document = await prisma.contactRequestDocument.findFirst({ where: { contactRequestId: id, classification: "FINANCIAL_DOCUMENT" } });
      if (document.receiptReading.status !== "PENDING") return { id, document };
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error("the receipt was not read");
  }
  const received = { amount: "1250", currency: "SAR" };
  const confirm = (client, id, body = {}) => client.post(`/api/contact-requests/${id}/confirm-payment`).send({ received, ...body });
  const state = async (id) => (await prisma.contactRequest.findUnique({ where: { id } })).paymentStatus;

  test("the price cannot be changed by the customer, and accepting it needs no staff step before payment review", async () => {
    const changed = await newRequest({ acceptedTotal: "1" });
    assert.equal(changed.status, 409);
    assert.equal(changed.body.code, "PRICE_CHANGED");
    const { id, document } = await pay(copyOf(RECEIPT));
    assert.equal(await state(id), "UNDER_REVIEW", "straight to payment review");
    assert.equal(document.transferReference, REFERENCE, "filled from the picture");
    assert.deepEqual({ amount: document.receiptReading.amount, check: document.receiptReading.amountCheck }, { amount: "1250", check: "MATCH" });
    assert.equal(await prisma.activityLog.count({ where: { entityId: id, action: "CONTACT_REQUEST_PAYMENT_CONFIRMED" } }), 0, "a receipt that matches is still not a confirmed payment");
  });

  test("the same transfer is found although nobody typed its reference; the accountant cannot confirm it, and it is listed in the ledger", async () => {
    const [first, second] = [await pay(copyOf(RECEIPT)), await pay(copyOf(RECEIPT))];
    for (const { id } of [first, second]) {
      const refused = await confirm(accountant, id);
      assert.equal(refused.status, 409, JSON.stringify(refused.body));
      assert.equal(refused.body.code, "DUPLICATE_TRANSFER_REFERENCE");
      assert.equal(await state(id), "UNDER_REVIEW");
    }
    const ledger = await accountant.get(`/api/finance/transfers?duplicates=1&search=${REFERENCE}`);
    assert.equal(ledger.status, 200, JSON.stringify(ledger.body));
    const row = ledger.body.data.find((r) => r.parentId === first.id);
    assert.equal(row.reference, REFERENCE);
    assert.ok(row.usedElsewhere.some((other) => other.parentId === second.id && other.sameFile === false));
    assert.equal(row.reading.amountCheck, "MATCH");
  });

  test("the very same file is a duplicate whatever reference was typed", async () => {
    const file = copyOf(RECEIPT);
    const first = await pay(file, { transferReference: `AAA-${uniqueSuffix()}` });
    const second = await pay(file, { transferReference: `BBB-${uniqueSuffix()}` });
    assert.match(second.document.transferReference, /^BBB/, "what the customer typed is kept");
    const refused = await confirm(accountant, second.id);
    assert.equal(refused.body.code, "DUPLICATE_TRANSFER_REFERENCE", JSON.stringify(refused.body));
    assert.equal((await confirm(owner, second.id, { duplicateOverrideReason: "TEST تحويل واحد للطلبين بعد مراجعة الكشف" })).status, 200);
    assert.equal(await state(first.id), "UNDER_REVIEW");
  });

  test("finance corrects the reference from the bank statement; the corrected one is checked too", async () => {
    const a = await pay(copyOf(RECEIPT), { transferReference: `CCC-${uniqueSuffix()}` });
    const b = await pay(copyOf(RECEIPT), { transferReference: `DDD-${uniqueSuffix()}` });
    assert.equal((await confirm(accountant, b.id, { transferReference: "!" })).body.code, "TRANSFER_REFERENCE_INVALID");
    assert.equal((await confirm(accountant, b.id, { transferReference: a.document.transferReference })).body.code, "DUPLICATE_TRANSFER_REFERENCE");
    const own = `EEE${uniqueSuffix()}`;
    assert.equal((await confirm(accountant, b.id, { transferReference: own })).status, 200);
    assert.equal((await prisma.contactRequestDocument.findUnique({ where: { id: b.document.id } })).transferReference, own.toUpperCase().replace(/[^A-Z0-9]/g, ""));
  });

  test("two requests corrected to one reference at the same moment: only one is confirmed", async () => {
    const [a, b] = [await pay(copyOf(RECEIPT), { transferReference: `GGG-${uniqueSuffix()}` }), await pay(copyOf(RECEIPT), { transferReference: `HHH-${uniqueSuffix()}` })];
    const transferReference = `RACE${uniqueSuffix()}`;
    const answers = await Promise.all([a, b].map(({ id }) => confirm(accountant, id, { transferReference })));
    assert.deepEqual(answers.map((r) => r.status).sort(), [200, 409], JSON.stringify(answers.map((r) => r.body.code)));
  });

  test("a payment confirmed before its picture was read still keeps the reference", async () => {
    const { id, document } = await pay(copyOf(RECEIPT), { transferReference: `III-${uniqueSuffix()}` });
    await prisma.contactRequestDocument.update({ where: { id: document.id }, data: { transferReference: null, status: "ACCEPTED", receiptReading: { status: "PENDING" } } });
    await readReceipt(document.id);
    assert.equal((await prisma.contactRequestDocument.findUnique({ where: { id: document.id } })).transferReference, REFERENCE, id);
  });

  test("an interrupted reading is finished by the worker; a failing one stops after three tries", async () => {
    const { document } = await pay(copyOf(RECEIPT), { transferReference: `FFF-${uniqueSuffix()}` });
    await prisma.contactRequestDocument.update({ where: { id: document.id }, data: { receiptReading: { status: "PENDING" }, createdAt: new Date(Date.now() - 3_600_000) } });
    assert.ok((await readPendingReceipts()) >= 1);
    assert.equal((await prisma.contactRequestDocument.findUnique({ where: { id: document.id } })).receiptReading.status, "READ");
    await prisma.contactRequestDocument.update({ where: { id: document.id }, data: { receiptReading: { status: "PENDING" } } });
    const broken = { read: async () => { throw new Error("TEST"); } };
    assert.deepEqual([(await readReceipt(document.id, broken)).status, (await readReceipt(document.id, broken)).status, (await readReceipt(document.id, broken)).status], ["PENDING", "PENDING", "NOT_READABLE"]);
  });

  test("the ledger is finance only and never crosses organizations", async () => {
    const employee = staffClient(await createStaffUser({ role: "EMPLOYEE" }));
    assert.equal((await employee.get("/api/finance/transfers")).status, 403);
    const other = staffClient(await createStaffUser({ role: "ACCOUNTANT", organizationId: (await createOrganization()).id }));
    assert.equal((await other.get("/api/finance/transfers")).body.meta.total, 0);
  });
});
