import prisma from "../../config/database.js";
import fs from "fs";
import { sendWhatsAppMessage, whatsAppAvailability } from "../../utils/whatsapp.js";
import { isValidRecipient, sendCustomerEmail } from "../../utils/providerEmail.js";
import { EMAIL, PAYMENT_RECEIPT, generateReceiptPdf, getReceiptFile } from "../payment-receipts/payment-receipts.service.js";
import { processPendingEvents } from "./request-events.js";
import { processPendingOutbound } from "./outbox.js";

// Customer-facing transactional messages with a delivery record: the "we
// received your request" confirmation over WhatsApp and, when the customer
// gave an address, by e-mail (owner decision, AUDIT-00 G-11: e-mail stays
// optional; without one the e-mail row is SKIPPED NO_RECIPIENT). Each
// (request, kind, channel) has exactly one CustomerMessageDelivery row, so
// retrying never sends a second confirmation once the provider accepted one.

export const REQUEST_CONFIRMATION = "REQUEST_CONFIRMATION";
export const WHATSAPP = "WHATSAPP";
export const CONFIRMATION_CHANNELS = [WHATSAPP, EMAIL];

// Delivery states (CustomerMessageDelivery.status):
//   PENDING    to be sent (again) once nextAttemptAt has passed
//   SENDING    claimed by one worker right now
//   ACCEPTED   the provider accepted the message — final. Not proof that it
//              reached the phone (that needs provider status webhooks), so it
//              is never shown to anyone as "delivered".
//   UNCERTAIN  a send was started and its outcome never recorded (the process
//              died mid-send). The customer may or may not have it, so it is
//              never re-sent automatically; staff can re-send by hand.
//   FAILED     gave up after MAX_AUTO_ATTEMPTS, or too old to be useful
//   SKIPPED    nothing could be sent (WhatsApp not configured / switched off,
//              no usable number) — not retried automatically.
// A SENDING row older than this was abandoned (the provider call itself times
// out after 15 s).
export const STALE_SENDING_MS = 2 * 60 * 1000;
export const MAX_AUTO_ATTEMPTS = 5;
// Wait before automatic attempt n+1 after n failed ones.
const RETRY_DELAYS_MS = [60_000, 5 * 60_000, 15 * 60_000, 60 * 60_000];
// A "we received your request" message is pointless after this long.
const CONFIRMATION_MAX_AGE_MS = 48 * 60 * 60 * 1000;

// The e-mail confirmation row for an address (or its absence).
function emailConfirmationRow(email) {
  const address = String(email || "").trim();
  return address
    ? { kind: REQUEST_CONFIRMATION, channel: EMAIL, recipient: address }
    : { kind: REQUEST_CONFIRMATION, channel: EMAIL, recipient: "", status: "SKIPPED", lastError: "NO_RECIPIENT" };
}

// Nested-create payload for ContactRequest: both confirmations are recorded
// in the same insert as the request, so a crash right after the request is
// stored still leaves work that the reconciler picks up.
export function pendingConfirmationCreate(phoneNormalized, email) {
  return { create: [{ kind: REQUEST_CONFIRMATION, channel: WHATSAPP, recipient: phoneNormalized || "" }, emailConfirmationRow(email)] };
}

function serviceName(request) {
  return request.serviceRef?.name || request.visaType?.name || request.service || "خدمة سفر";
}

// Deliberately minimal: reference + service only. Never passports,
// documents, OTPs, prices or links carrying tokens.
export function buildRequestConfirmationText(request) {
  return [
    `نسائم الحرمين: تم استلام طلبك (${serviceName(request)}).`,
    `الرقم المرجعي: ${request.id}`,
    "سيتواصل معك فريقنا عند وجود تحديث، ويمكنك متابعة طلبك من التطبيق أو الموقع برقم هاتفك.",
  ].join("\n");
}

// Same content as the WhatsApp text, with a subject. No tracking token or
// link: the customer follows the request with their phone number.
export function buildRequestConfirmationEmail(request) {
  return {
    subject: `تم استلام طلبك (${serviceName(request)}) — نسائم الحرمين`,
    text: [`مرحبًا ${request.name || ""}،`.trim(), "", buildRequestConfirmationText(request), "", "هذه رسالة تلقائية؛ لا ترد عليها."].join("\n"),
  };
}

export function retryDelay(attempts) {
  return RETRY_DELAYS_MS[Math.min(attempts, RETRY_DELAYS_MS.length) - 1] ?? RETRY_DELAYS_MS[0];
}

/**
 * Sends the request confirmation if it is due, and records the outcome.
 * Safe to call any number of times, concurrently and from several server
 * instances: a row is claimed atomically before sending, ACCEPTED is final.
 *
 * Automatic callers (right after submission, the reconciler) only send a
 * PENDING row that is due. `manual: true` (staff "re-send") may also send a
 * FAILED, SKIPPED or UNCERTAIN row: a person decided a possible duplicate is
 * acceptable. Returns the delivery row.
 */
export async function sendRequestConfirmation(contactRequestId, { manual = false, channel = WHATSAPP } = {}) {
  if (channel === EMAIL) return sendRequestConfirmationEmail(contactRequestId, { manual });
  const request = await prisma.contactRequest.findUnique({
    where: { id: contactRequestId },
    select: {
      id: true,
      phoneNormalized: true,
      service: true,
      serviceRef: { select: { name: true } },
      visaType: { select: { name: true } },
    },
  });
  if (!request) return null;

  // Requests stored before the outbox existed have no row yet.
  const key = { contactRequestId_kind_channel: { contactRequestId, kind: REQUEST_CONFIRMATION, channel: WHATSAPP } };
  const delivery = await prisma.customerMessageDelivery.upsert({
    where: key,
    update: {},
    create: { contactRequestId, kind: REQUEST_CONFIRMATION, channel: WHATSAPP, recipient: request.phoneNormalized || "" },
  });
  if (delivery.status === "ACCEPTED") return delivery;

  const now = new Date();
  const claimable = manual
    ? { status: { in: ["PENDING", "FAILED", "SKIPPED", "UNCERTAIN"] } }
    : { status: "PENDING", OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }] };

  const availability = whatsAppAvailability();
  if (availability !== "AVAILABLE" || !request.phoneNormalized) {
    await prisma.customerMessageDelivery.updateMany({
      where: { id: delivery.id, ...claimable },
      data: { status: "SKIPPED", nextAttemptAt: null, lastError: request.phoneNormalized ? availability : "NO_RECIPIENT" },
    });
    return prisma.customerMessageDelivery.findUnique({ where: { id: delivery.id } });
  }

  // Claim the row; if it isn't due or someone else is sending, leave it alone.
  const claimed = await prisma.customerMessageDelivery.updateMany({
    where: { id: delivery.id, ...claimable },
    data: { status: "SENDING", attempts: { increment: 1 }, lastAttemptAt: now, nextAttemptAt: null },
  });
  if (claimed.count === 0) return prisma.customerMessageDelivery.findUnique({ where: { id: delivery.id } });

  const result = await sendWhatsAppMessage(request.phoneNormalized, buildRequestConfirmationText(request));
  const { attempts } = await prisma.customerMessageDelivery.findUnique({ where: { id: delivery.id }, select: { attempts: true } });
  let data;
  if (result?.status === "ACCEPTED") {
    data = { status: "ACCEPTED", providerMessageId: result.providerMessageId, lastError: null };
  } else if (result?.status === "FAILED") {
    data =
      attempts >= MAX_AUTO_ATTEMPTS
        ? { status: "FAILED", lastError: result.error || "FAILED" }
        : { status: "PENDING", nextAttemptAt: new Date(Date.now() + retryDelay(attempts)), lastError: result.error || "FAILED" };
  } else {
    data = { status: "SKIPPED", lastError: result?.status || "UNKNOWN" };
  }
  // Only the claimant (row still SENDING) records the outcome.
  await prisma.customerMessageDelivery.updateMany({ where: { id: delivery.id, status: "SENDING" }, data });
  return prisma.customerMessageDelivery.findUnique({ where: { id: delivery.id } });
}

// The e-mail confirmation: the same claim and states as the WhatsApp one,
// with the outcomes of sendCustomerEmail (ACCEPTED, SKIPPED, RETRY, FAILED,
// UNCERTAIN — a timed-out send is never re-sent automatically).
async function sendRequestConfirmationEmail(contactRequestId, { manual = false } = {}) {
  const request = await prisma.contactRequest.findUnique({
    where: { id: contactRequestId },
    select: { id: true, name: true, email: true, service: true, serviceRef: { select: { name: true } }, visaType: { select: { name: true } } },
  });
  if (!request) return null;
  // Requests stored before the e-mail confirmation existed have no row yet.
  const key = { contactRequestId_kind_channel: { contactRequestId, kind: REQUEST_CONFIRMATION, channel: EMAIL } };
  const delivery = await prisma.customerMessageDelivery.upsert({ where: key, update: {}, create: { contactRequestId, ...emailConfirmationRow(request.email) } });
  if (delivery.status === "ACCEPTED") return delivery;

  const now = new Date();
  const claimable = manual
    ? { status: { in: ["PENDING", "FAILED", "SKIPPED", "UNCERTAIN"] } }
    : { status: "PENDING", OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }] };
  if (!isValidRecipient(delivery.recipient)) {
    await prisma.customerMessageDelivery.updateMany({
      where: { id: delivery.id, ...claimable },
      data: { status: "SKIPPED", nextAttemptAt: null, lastError: delivery.recipient ? "INVALID_RECIPIENT" : "NO_RECIPIENT" },
    });
    return prisma.customerMessageDelivery.findUnique({ where: { id: delivery.id } });
  }
  const claimed = await prisma.customerMessageDelivery.updateMany({
    where: { id: delivery.id, ...claimable },
    data: { status: "SENDING", attempts: { increment: 1 }, lastAttemptAt: now, nextAttemptAt: null },
  });
  if (claimed.count === 0) return prisma.customerMessageDelivery.findUnique({ where: { id: delivery.id } });

  const { subject, text } = buildRequestConfirmationEmail(request);
  const result = await sendCustomerEmail({
    to: delivery.recipient,
    subject,
    text,
    idempotencyKey: manual ? `${delivery.id}:resend:${now.getTime()}` : delivery.id,
  }).catch((error) => ({ status: "UNCERTAIN", reason: String(error?.message || error).slice(0, 200) }));
  const { attempts } = await prisma.customerMessageDelivery.findUnique({ where: { id: delivery.id }, select: { attempts: true } });
  let data;
  if (result.status === "ACCEPTED") data = { status: "ACCEPTED", lastError: null };
  else if (result.status === "RETRY") {
    data = attempts >= MAX_AUTO_ATTEMPTS
      ? { status: "FAILED", lastError: result.reason }
      : { status: "PENDING", nextAttemptAt: new Date(Date.now() + retryDelay(attempts)), lastError: result.reason };
  } else data = { status: result.status, lastError: result.reason || null };
  await prisma.customerMessageDelivery.updateMany({ where: { id: delivery.id, status: "SENDING" }, data });
  return prisma.customerMessageDelivery.findUnique({ where: { id: delivery.id } });
}

// Right after a request is stored (not awaited by the submitter).
export function sendRequestConfirmations(contactRequestId) {
  return Promise.all(CONFIRMATION_CHANNELS.map((channel) => sendRequestConfirmation(contactRequestId, { channel })));
}

/**
 * Recovery pass, run periodically by the server (see server.js):
 *  1. SENDING rows abandoned by a crashed process become UNCERTAIN — never
 *     re-sent automatically, because the provider may already have taken them;
 *  2. PENDING confirmations older than CONFIRMATION_MAX_AGE_MS are given up;
 *  3. due PENDING confirmations are sent, one at a time.
 * Returns counts, for logs and tests.
 */
export async function processPendingConfirmations({ limit = 20 } = {}) {
  const now = Date.now();
  const uncertain = await prisma.customerMessageDelivery.updateMany({
    where: { kind: REQUEST_CONFIRMATION, status: "SENDING", lastAttemptAt: { lt: new Date(now - STALE_SENDING_MS) } },
    data: { status: "UNCERTAIN", lastError: "Outcome unknown: the send was interrupted" },
  });
  const expired = await prisma.customerMessageDelivery.updateMany({
    where: { kind: REQUEST_CONFIRMATION, status: "PENDING", createdAt: { lt: new Date(now - CONFIRMATION_MAX_AGE_MS) } },
    data: { status: "FAILED", nextAttemptAt: null, lastError: "EXPIRED" },
  });
  const due = await prisma.customerMessageDelivery.findMany({
    where: {
      kind: REQUEST_CONFIRMATION,
      status: "PENDING",
      OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: new Date(now) } }],
    },
    orderBy: { createdAt: "asc" },
    take: limit,
    select: { contactRequestId: true, channel: true },
  });
  const outcomes = {};
  for (const row of due) {
    const result = await sendRequestConfirmation(row.contactRequestId, { channel: row.channel }).catch(() => null);
    const status = result?.status || "ERROR";
    outcomes[status] = (outcomes[status] || 0) + 1;
  }
  return { uncertain: uncertain.count, expired: expired.count, processed: due.length, outcomes };
}

let reconcilerTimer = null;
export function startConfirmationReconciler({ intervalMs = 60_000 } = {}) {
  if (reconcilerTimer) return;
  let running = false;
  reconcilerTimer = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      const result = await processPendingConfirmations();
      if (result.processed || result.uncertain || result.expired) console.log("[customer-messages] reconcile", JSON.stringify(result));
      const events = await processPendingEvents();
      if (events.processed || events.uncertain || events.expired) console.log("[customer-messages] events", JSON.stringify(events));
      const receipts = await processPendingReceipts();
      if (receipts.pdfs || receipts.processed || receipts.uncertain) console.log("[customer-messages] receipts", JSON.stringify(receipts));
      const outbound = await processPendingOutbound();
      if (outbound.processed || outbound.uncertain || outbound.expired) console.log("[customer-messages] outbox", JSON.stringify(outbound));
    } catch (error) {
      console.error("[customer-messages] reconcile failed", error?.message);
    } finally {
      running = false;
    }
  }, intervalMs);
  reconcilerTimer.unref?.();
}

// What the submitting customer can honestly be told right after submitting:
// whether a confirmation is being attempted, never that it was delivered.
export function confirmationOutlook() {
  return whatsAppAvailability() === "AVAILABLE" ? "QUEUED" : "NOT_AVAILABLE";
}

export async function listCustomerMessages(contactRequestId) {
  return prisma.customerMessageDelivery.findMany({
    where: { contactRequestId },
    orderBy: { createdAt: "asc" },
    select: { id: true, kind: true, channel: true, status: true, attempts: true, providerMessageId: true, lastError: true, lastAttemptAt: true, nextAttemptAt: true, createdAt: true, body: true, deliveryStatus: true, deliveredAt: true },
  });
}

// ---- Paid receipt e-mail (kind PAYMENT_RECEIPT, channel EMAIL)
// Same delivery states and atomic claim as the confirmation above. The
// receipt has no expiry (it stays useful); a send that timed out is
// UNCERTAIN and only staff re-send it. Never blocks anything else: a missing
// address or an unconfigured mail API is SKIPPED, visible to staff.

function receiptEmailText(receipt) {
  return [
    `مرحبًا ${receipt.customerName}،`,
    "",
    `أكّدت نسائم الحرمين استلام مبلغ ${Number(receipt.amount).toLocaleString("en-US", { minimumFractionDigits: 2 })} ${receipt.currency} لطلبك (${receipt.serviceName}).`,
    `رقم الإيصال: ${receipt.receiptNo}`,
    `رقم الطلب: ${receipt.contactRequestId}`,
    "",
    "تجد إيصال السداد مرفقًا بصيغة PDF، ويمكنك تحميله أيضًا من صفحة متابعة الطلب.",
    "هذا إيصال سداد وليس فاتورة ضريبية.",
  ].join("\n");
}

export async function sendPaymentReceiptEmail(contactRequestId, { manual = false } = {}) {
  const key = { contactRequestId_kind_channel: { contactRequestId, kind: PAYMENT_RECEIPT, channel: EMAIL } };
  const delivery = await prisma.customerMessageDelivery.findUnique({ where: key });
  if (!delivery || delivery.status === "ACCEPTED") return delivery;
  const now = new Date();
  const claimable = manual
    ? { status: { in: ["PENDING", "FAILED", "SKIPPED", "UNCERTAIN"] } }
    : { status: "PENDING", OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }] };

  const receipt = await prisma.paymentReceipt.findUnique({ where: { contactRequestId } });
  if (!delivery.recipient || !receipt) {
    await prisma.customerMessageDelivery.updateMany({ where: { id: delivery.id, ...claimable }, data: { status: "SKIPPED", nextAttemptAt: null, lastError: "NO_RECIPIENT" } });
    return prisma.customerMessageDelivery.findUnique({ where: { id: delivery.id } });
  }
  // The PDF comes first; the e-mail waits for it (FAILED PDF: staff decide).
  if (receipt.pdfStatus !== "READY") {
    if (receipt.pdfStatus === "FAILED") {
      await prisma.customerMessageDelivery.updateMany({ where: { id: delivery.id, ...claimable }, data: { status: "FAILED", nextAttemptAt: null, lastError: "RECEIPT_PDF_FAILED" } });
    } else if (manual) {
      await prisma.customerMessageDelivery.updateMany({ where: { id: delivery.id, ...claimable }, data: { status: "PENDING", nextAttemptAt: new Date(now.getTime() + 60_000), lastError: "WAITING_FOR_PDF" } });
    }
    return prisma.customerMessageDelivery.findUnique({ where: { id: delivery.id } });
  }
  // Everything that can fail locally happens before the claim.
  const file = await getReceiptFile(contactRequestId);
  let content = null;
  try {
    content = file ? fs.readFileSync(file.absolutePath) : null;
  } catch {
    content = null;
  }
  if (!content) {
    await prisma.customerMessageDelivery.updateMany({ where: { id: delivery.id, ...claimable }, data: { status: "FAILED", nextAttemptAt: null, lastError: "RECEIPT_FILE_MISSING" } });
    return prisma.customerMessageDelivery.findUnique({ where: { id: delivery.id } });
  }

  const claimed = await prisma.customerMessageDelivery.updateMany({
    where: { id: delivery.id, ...claimable },
    data: { status: "SENDING", attempts: { increment: 1 }, lastAttemptAt: now, nextAttemptAt: null },
  });
  if (claimed.count === 0) return prisma.customerMessageDelivery.findUnique({ where: { id: delivery.id } });
  // The address as it is now that this worker owns the row (a correction
  // committed before the claim is used; none can happen while SENDING).
  const owned = await prisma.customerMessageDelivery.findUnique({ where: { id: delivery.id } });

  const result = await sendCustomerEmail({
    to: owned.recipient,
    subject: `إيصال سداد ${receipt.receiptNo} — نسائم الحرمين`,
    text: receiptEmailText(receipt),
    attachments: [{ filename: file.fileName, contentType: "application/pdf", content }],
    // Automatic attempts of one message share a key; a staff re-send is a
    // deliberate new message.
    idempotencyKey: manual ? `${owned.id}:resend:${now.getTime()}` : owned.id,
  }).catch((error) => ({ status: "UNCERTAIN", reason: String(error?.message || error).slice(0, 200) }));
  const { attempts } = await prisma.customerMessageDelivery.findUnique({ where: { id: delivery.id }, select: { attempts: true } });
  let data;
  if (result.status === "ACCEPTED") data = { status: "ACCEPTED", lastError: null };
  else if (result.status === "RETRY") {
    data = attempts >= MAX_AUTO_ATTEMPTS
      ? { status: "FAILED", lastError: result.reason }
      : { status: "PENDING", nextAttemptAt: new Date(Date.now() + retryDelay(attempts)), lastError: result.reason };
  } else data = { status: result.status, lastError: result.reason || null };
  await prisma.customerMessageDelivery.updateMany({ where: { id: delivery.id, status: "SENDING" }, data });
  return prisma.customerMessageDelivery.findUnique({ where: { id: delivery.id } });
}

// Staff re-send (audited by the caller): any state, including ACCEPTED (the
// customer asked again) — the row goes back to PENDING and is sent now.
// `recipient` may correct the address; it is validated.
export async function resendPaymentReceiptEmail(contactRequestId, { recipient } = {}) {
  const key = { contactRequestId_kind_channel: { contactRequestId, kind: PAYMENT_RECEIPT, channel: EMAIL } };
  const delivery = await prisma.customerMessageDelivery.findUnique({ where: key });
  if (!delivery) return { error: "NO_RECEIPT" };
  if (delivery.status === "SENDING") return { error: "SENDING" };
  if (recipient !== undefined && !isValidRecipient(recipient)) return { error: "INVALID_RECIPIENT" };
  // Compare-and-swap on the state just read: of two overlapping re-sends
  // only one resets the row; the other is told a send is in progress.
  const reset = await prisma.customerMessageDelivery.updateMany({
    where: { id: delivery.id, status: delivery.status, updatedAt: delivery.updatedAt },
    data: { status: "PENDING", nextAttemptAt: null, ...(recipient !== undefined ? { recipient: recipient.trim() } : {}) },
  });
  if (reset.count !== 1) return { error: "SENDING" };
  return { delivery: await sendPaymentReceiptEmail(contactRequestId, { manual: true }), previous: { status: delivery.status, recipient: delivery.recipient } };
}

// Reconciler pass for receipts: PDFs still to produce, abandoned sends made
// UNCERTAIN, and due e-mails sent.
export async function processPendingReceipts({ limit = 20 } = {}) {
  const now = Date.now();
  const pdfs = await prisma.paymentReceipt.findMany({
    where: { OR: [{ pdfStatus: "PENDING" }, { pdfStatus: "GENERATING", updatedAt: { lt: new Date(now - 2 * 60 * 1000) } }] },
    take: limit,
    select: { contactRequestId: true },
  });
  for (const row of pdfs) await generateReceiptPdf(row.contactRequestId).catch(() => null);
  const uncertain = await prisma.customerMessageDelivery.updateMany({
    where: { kind: PAYMENT_RECEIPT, status: "SENDING", lastAttemptAt: { lt: new Date(now - STALE_SENDING_MS) } },
    data: { status: "UNCERTAIN", lastError: "Outcome unknown: the send was interrupted" },
  });
  const due = await prisma.customerMessageDelivery.findMany({
    where: { kind: PAYMENT_RECEIPT, status: "PENDING", OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: new Date(now) } }] },
    orderBy: { createdAt: "asc" },
    take: limit,
    select: { contactRequestId: true },
  });
  const outcomes = {};
  for (const row of due) {
    const result = await sendPaymentReceiptEmail(row.contactRequestId).catch(() => null);
    const status = result?.status || "ERROR";
    outcomes[status] = (outcomes[status] || 0) + 1;
  }
  return { pdfs: pdfs.length, uncertain: uncertain.count, processed: due.length, outcomes };
}

// After a payment is confirmed (not awaited by the staff response).
export async function deliverPaymentReceipt(contactRequestId) {
  await generateReceiptPdf(contactRequestId);
  return sendPaymentReceiptEmail(contactRequestId);
}
