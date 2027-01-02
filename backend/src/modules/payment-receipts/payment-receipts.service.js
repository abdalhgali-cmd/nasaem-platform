// Official invoices of confirmed payments («فاتورة وإيصال سداد»). The receipt row and its e-mail outbox row
// are written inside the same locked transaction that confirms the payment
// (contact-requests.service.js confirmContactRequestPayment): a confirmed
// payment always has exactly one receipt, and a repeated or concurrent
// confirmation can never create a second one (unique contactRequestId and
// receiptNo). The PDF and the e-mail happen after commit and are retried by
// the reconciler; neither can undo or block the payment confirmation.
import fs from "fs";
import path from "path";
import prisma from "../../config/database.js";
import { resolveStoredUploadPath, resolveUploadPath } from "../../config/uploadRoot.js";
import { buildPaginationMeta } from "../../utils/pagination.js";
import { isValidRecipient } from "../../utils/providerEmail.js";
import { renderReceiptPdf } from "./receipt-pdf.js";
import { readSignature } from "./invoice-signature.js";

export const PAYMENT_RECEIPT = "PAYMENT_RECEIPT";
export const EMAIL = "EMAIL";
const RECEIPT_DIR = "payment-receipts";
// A PDF claimed for this long without finishing was abandoned (crash).
const STALE_GENERATING_MS = 2 * 60 * 1000;

function serviceName(request) {
  return request.serviceRef?.name || request.visaType?.name || request.service || "خدمة سفر";
}

// What was actually accepted: the approved invoice, or the offer the
// customer chose. Nothing else is a confirmed amount; without one no
// receipt is issued (an amount is never invented).
export function confirmedAmount(request) {
  if (request.invoice) {
    const { amount, currency, exchangeRateToSdg, amountSdg, rateFixedAt, lines } = request.invoice;
    return { amount, currency, exchangeRateToSdg, amountSdg, rateFixedAt, lines: lines ?? null };
  }
  const offer = (request.offers || []).find((candidate) => candidate.id === request.selectedOfferId);
  if (offer) return { amount: offer.amount, currency: offer.currency, exchangeRateToSdg: offer.exchangeRateToSdg ?? null, amountSdg: offer.amountSdg ?? null, rateFixedAt: offer.rateFixedAt ?? null };
  return null;
}

async function nextReceiptNo(tx, paidAt) {
  const year = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Khartoum", year: "numeric" }).format(paidAt);
  const counter = await tx.counter.upsert({
    where: { key: `PAYMENT_RECEIPT_${year}` },
    create: { key: `PAYMENT_RECEIPT_${year}`, value: 1 },
    update: { value: { increment: 1 } },
  });
  return `NR-${year}-${String(counter.value).padStart(6, "0")}`;
}

// Inside the payment-confirmation transaction (request row locked).
export async function createReceiptInTransaction(tx, request, { userId, paidAt, settlement = null }) {
  const existing = await tx.paymentReceipt.findUnique({ where: { contactRequestId: request.id }, select: { id: true } });
  if (existing) return existing;
  const amount = confirmedAmount(request);
  if (!amount) return null;
  const email = isValidRecipient(request.email) ? request.email.trim() : null;
  const receipt = await tx.paymentReceipt.create({
    data: {
      contactRequestId: request.id,
      receiptNo: await nextReceiptNo(tx, paidAt),
      amount: amount.amount,
      currency: amount.currency,
      exchangeRateToSdg: amount.exchangeRateToSdg,
      amountSdg: amount.amountSdg,
      rateFixedAt: amount.rateFixedAt,
      customerName: request.name,
      customerEmail: email,
      serviceName: serviceName(request),
      organizationId: request.organizationId,
      orderReference: request.id,
      lines: amount.lines ?? undefined,
      travelerCount: Math.max(1, request.travelers?.length || request.travelerCount || 1),
      paidAt,
      // Settled in another currency than the invoice (the frozen SDG equivalent).
      ...(settlement && settlement.payCurrency && settlement.payCurrency !== amount.currency
        ? { settlementCurrency: settlement.payCurrency, settlementAmount: settlement.payAmount }
        : {}),
      confirmedByUserId: userId || null,
    },
  });
  await tx.customerMessageDelivery.createMany({
    data: [{ contactRequestId: request.id, kind: PAYMENT_RECEIPT, channel: EMAIL, recipient: email || "" }],
    skipDuplicates: true,
  });
  return receipt;
}

// One confirmed payment of an order (also a flight booking's): one invoice,
// written with the confirmation. Called inside its transaction.
export async function createReceiptForPayment(tx, paymentId, { userId = null } = {}) {
  const existing = await tx.paymentReceipt.findUnique({ where: { paymentId }, select: { id: true } });
  if (existing) return existing;
  const payment = await tx.payment.findUnique({ where: { id: paymentId }, include: { order: { include: { customer: true, items: { include: { service: { select: { name: true } } } } } } } });
  if (!payment || payment.kind !== "PAYMENT" || payment.status !== "PAID") return null;
  const { order } = payment;
  const paidAt = payment.paidAt || new Date();
  const items = order.items || [];
  const itemised = items.length > 0 && String(payment.amount) === String(order.totalAmount) && !Number(order.discountAmount || 0) && items.every((item) => !Number(item.discount || 0));
  return tx.paymentReceipt.create({ data: {
    paymentId, organizationId: order.organizationId, orderReference: order.orderNumber,
    receiptNo: await nextReceiptNo(tx, paidAt), amount: payment.amount, currency: payment.currency,
    customerName: order.customer?.fullName || "عميل", customerEmail: isValidRecipient(order.customer?.email) ? order.customer.email.trim() : null,
    serviceName: [...new Set(items.map((item) => item.service?.name).filter(Boolean))].join("، ").slice(0, 200) || "خدمة سفر",
    travelerCount: Math.max(1, ...items.map((item) => item.quantity || 1)),
    ...(itemised ? { lines: items.map((item) => ({ key: null, label: item.service?.name || "خدمة", quantity: item.quantity, unitPrice: String(item.unitPrice), total: String(item.total) })) } : {}),
    paidAt, confirmedByUserId: userId,
  } });
}

async function agencyProfile() {
  const profile = await prisma.companyProfile.findFirst({ orderBy: { createdAt: "asc" } }).catch(() => null);
  return { name: profile?.name || "نسائم الحرمين", phone: profile?.phone || null, email: profile?.email || null, address: profile?.address || null };
}

// Produces the PDF once (PENDING -> GENERATING -> READY | FAILED after 5
// attempts). The file is written and checked on disk before the row says
// READY; a crash in between leaves GENERATING, re-claimed after a while.
export async function generateReceiptPdf(contactRequestId) {
  return generatePdf({ contactRequestId });
}
export async function generatePaymentReceiptPdf(paymentId) {
  return generatePdf({ paymentId });
}

const documentOptions = async (receipt) => ({ agency: await agencyProfile(), signature: await readSignature(receipt.organizationId) });

async function generatePdf(key) {
  const now = new Date();
  const claimed = await prisma.paymentReceipt.updateMany({
    where: {
      ...key,
      OR: [{ pdfStatus: "PENDING" }, { pdfStatus: "GENERATING", updatedAt: { lt: new Date(now.getTime() - STALE_GENERATING_MS) } }],
    },
    data: { pdfStatus: "GENERATING", pdfAttempts: { increment: 1 } },
  });
  const receipt = await prisma.paymentReceipt.findUnique({ where: key });
  if (!receipt || claimed.count !== 1) return receipt;
  try {
    const { agency, signature } = await documentOptions(receipt);
    const buffer = await renderReceiptPdf(receipt, agency, { signature });
    const fileName = `${receipt.receiptNo}-${receipt.id}.pdf`;
    storePdf(fileName, buffer);
    return await prisma.paymentReceipt.update({
      where: { id: receipt.id },
      data: { pdfStatus: "READY", storagePath: path.posix.join(RECEIPT_DIR, fileName), sizeBytes: buffer.length, lastError: null },
    });
  } catch (error) {
    const failed = receipt.pdfAttempts >= 5;
    return prisma.paymentReceipt.update({ where: { id: receipt.id }, data: { pdfStatus: failed ? "FAILED" : "PENDING", lastError: String(error?.message || error).slice(0, 300) } });
  }
}

function storePdf(fileName, buffer) {
  const directory = resolveUploadPath(RECEIPT_DIR);
  fs.mkdirSync(directory, { recursive: true });
  const absolute = path.join(directory, fileName);
  fs.writeFileSync(absolute, buffer);
  if (fs.statSync(absolute).size !== buffer.length) throw new Error("STORED_SIZE_MISMATCH");
}

// The file to hand out: the latest correction, else the original. `original`
// (staff) always returns the invoice as first issued.
async function receiptFile(key, { original = false } = {}) {
  const receipt = await prisma.paymentReceipt.findUnique({ where: key, include: { corrections: { orderBy: { version: "desc" }, take: 1 } } });
  if (!receipt || receipt.pdfStatus !== "READY" || !receipt.storagePath) return null;
  const correction = original ? null : receipt.corrections[0];
  const absolutePath = resolveStoredUploadPath(correction?.storagePath || receipt.storagePath);
  if (!fs.existsSync(absolutePath)) return null;
  return { absolutePath, fileName: `${receipt.receiptNo}${correction ? `-C${correction.version}` : ""}.pdf`, mimeType: "application/pdf", receipt };
}
export const getReceiptFile = (contactRequestId, options) => receiptFile({ contactRequestId }, options);
export const getReceiptFileById = (id, options) => receiptFile({ id }, options);
export const getPaymentReceiptFile = (paymentId, options) => receiptFile({ paymentId }, options);

/**
 * A corrected copy of an issued invoice: the customer's or the service's name
 * only. The original row and file never change, the copy says which version it
 * is, and the amount is out of reach here (that is a refund).
 */
export async function correctReceipt(receiptId, organizationId, { customerName, serviceName: service, reason }, userId) {
  const receipt = await prisma.paymentReceipt.findFirst({ where: { id: receiptId, organizationId } });
  if (!receipt) return { error: "NOT_FOUND" };
  if (receipt.pdfStatus !== "READY") return { error: "RECEIPT_NOT_READY" };
  const { agency, signature } = await documentOptions(receipt);
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "PaymentReceipt" WHERE id = ${receiptId} FOR UPDATE`;
    const last = await tx.paymentReceiptCorrection.findFirst({ where: { receiptId }, orderBy: { version: "desc" } });
    const current = { customerName: last?.customerName ?? receipt.customerName, serviceName: last?.serviceName ?? receipt.serviceName };
    const next = { customerName: customerName || current.customerName, serviceName: service || current.serviceName };
    if (next.customerName === current.customerName && next.serviceName === current.serviceName) return { error: "NOTHING_TO_CORRECT" };
    const version = (last?.version ?? 0) + 1;
    const buffer = await renderReceiptPdf({ ...receipt, ...next }, agency, { signature, correction: { version, reason } });
    const fileName = `${receipt.receiptNo}-${receipt.id}-C${version}.pdf`;
    storePdf(fileName, buffer);
    const correction = await tx.paymentReceiptCorrection.create({ data: { receiptId, version, ...next, reason, createdByUserId: userId, storagePath: path.posix.join(RECEIPT_DIR, fileName), sizeBytes: buffer.length } });
    await tx.activityLog.create({ data: { userId, organizationId, action: "INVOICE_CORRECTED", entity: "PaymentReceipt", entityId: receiptId, oldValue: current, newValue: { ...next, version, reason } } });
    return { correction };
  }, { timeout: 15_000 });
}

/** The finance list of issued invoices, newest first. */
export async function listReceipts({ organizationId, search, page, limit, skip }) {
  const where = { organizationId, ...(search ? { OR: ["receiptNo", "customerName", "orderReference"].map((field) => ({ [field]: { contains: search, mode: "insensitive" } })) } : {}) };
  const [rows, total] = await Promise.all([
    prisma.paymentReceipt.findMany({ where, orderBy: { paidAt: "desc" }, skip, take: limit, include: { corrections: { select: { version: true, customerName: true, serviceName: true, reason: true, createdAt: true }, orderBy: { version: "asc" } } } }),
    prisma.paymentReceipt.count({ where }),
  ]);
  return { data: rows.map(({ storagePath, ...row }) => row), meta: buildPaginationMeta(page, limit, total) };
}

export async function getReceiptSummary(contactRequestId) {
  return prisma.paymentReceipt.findUnique({
    where: { contactRequestId },
    select: { receiptNo: true, pdfStatus: true, amount: true, currency: true, paidAt: true, customerEmail: true },
  });
}
