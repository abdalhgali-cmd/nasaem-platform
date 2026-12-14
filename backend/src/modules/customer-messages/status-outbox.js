import { randomUUID } from "node:crypto";
import prisma from "../../config/database.js";
import { sendWhatsAppMessage, whatsAppAvailability } from "../../utils/whatsapp.js";

// WhatsApp status messages to a request's customer (document reviewed, payment
// confirmed, visa or ticket published, ...) through the same outbox as the
// request confirmation: one CustomerMessageDelivery row per message, claimed
// atomically before sending, retried with back-off on a provider failure,
// never re-sent automatically once the provider accepted it or when the
// outcome is unknown. Before this, these were fire-and-forget sends that were
// lost on any failure.
//
// kind = STATUS:<event>:<key>. The key makes one business event one message:
// queueing the same event twice (a retried staff click) is a no-op. Callers
// give a stable key (the document and its decision, the published file);
// without one every call is its own message.
//
// Content stays as before: the event and the reference only. Never passport
// or iqama numbers, prices beyond what the request page already says, codes or
// links carrying tokens (gap report §7). Staff see each row and its state in
// the request's message list (listCustomerMessages).

export const STATUS_PREFIX = "STATUS:";
// Same values as customer-messages.service.js (not imported: it imports this module).
const WHATSAPP = "WHATSAPP";
const MAX_AUTO_ATTEMPTS = 5;
// A status update is not worth sending after this long.
const STATUS_MAX_AGE_MS = 72 * 60 * 60 * 1000;
const STALE_SENDING_MS = 2 * 60 * 1000;
const RETRY_DELAYS_MS = [60_000, 5 * 60_000, 15 * 60_000, 60 * 60_000];
const retryDelay = (attempts) => RETRY_DELAYS_MS[Math.min(attempts, RETRY_DELAYS_MS.length) - 1] ?? RETRY_DELAYS_MS[0];

export function statusKind(event, key) {
  const safe = (value) => String(value).replace(/[^A-Za-z0-9_.-]/g, "_").slice(0, 80);
  return `${STATUS_PREFIX}${safe(event)}:${safe(key ?? randomUUID())}`;
}

/**
 * Records a WhatsApp status message for the request's customer and tries to
 * send it now. Never throws and is not meant to be awaited by a staff
 * response: the row is the durable record, the reconciler retries.
 */
export async function queueStatusWhatsApp(request, { event, key, text }) {
  try {
    if (!request?.id || !text) return null;
    const kind = statusKind(event, key);
    const recipient = request.phoneNormalized || "";
    const availability = whatsAppAvailability();
    const skipped = !recipient ? "NO_RECIPIENT" : availability !== "AVAILABLE" ? availability : null;
    const row = await prisma.customerMessageDelivery.upsert({
      where: { contactRequestId_kind_channel: { contactRequestId: request.id, kind, channel: WHATSAPP } },
      update: {},
      create: {
        contactRequestId: request.id, kind, channel: WHATSAPP, recipient, body: String(text).slice(0, 1000),
        ...(skipped ? { status: "SKIPPED", lastError: skipped } : {}),
      },
    });
    if (row.status !== "PENDING") return row;
    return await sendStatusMessage(row.id);
  } catch (error) {
    console.error("[customer-messages] status message not queued", error?.message);
    return null;
  }
}

/** Sends one status row if it is due (or, `manual`, any non-final state). */
export async function sendStatusMessage(id, { manual = false } = {}) {
  const now = new Date();
  const claimable = manual
    ? { status: { in: ["PENDING", "FAILED", "SKIPPED", "UNCERTAIN"] } }
    : { status: "PENDING", OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }] };
  const claimed = await prisma.customerMessageDelivery.updateMany({
    where: { id, kind: { startsWith: STATUS_PREFIX }, ...claimable },
    data: { status: "SENDING", attempts: { increment: 1 }, lastAttemptAt: now, nextAttemptAt: null },
  });
  if (claimed.count === 0) return prisma.customerMessageDelivery.findUnique({ where: { id } });
  const row = await prisma.customerMessageDelivery.findUnique({ where: { id } });
  const result = await sendWhatsAppMessage(row.recipient, row.body || "").catch((error) => ({ status: "FAILED", error: error?.message || "error" }));
  let data;
  if (result?.status === "ACCEPTED") data = { status: "ACCEPTED", providerMessageId: result.providerMessageId || null, lastError: null };
  else if (result?.status === "FAILED") {
    data = row.attempts >= MAX_AUTO_ATTEMPTS
      ? { status: "FAILED", lastError: result.error || "FAILED" }
      : { status: "PENDING", nextAttemptAt: new Date(Date.now() + retryDelay(row.attempts)), lastError: result.error || "FAILED" };
  } else data = { status: "SKIPPED", lastError: result?.status || "UNKNOWN" };
  await prisma.customerMessageDelivery.updateMany({ where: { id, status: "SENDING" }, data });
  return prisma.customerMessageDelivery.findUnique({ where: { id } });
}

/** Reconciler pass: abandoned sends become UNCERTAIN, old ones expire, due ones are sent. */
export async function processPendingStatusMessages({ limit = 20, now = Date.now() } = {}) {
  const status = { kind: { startsWith: STATUS_PREFIX } };
  const uncertain = await prisma.customerMessageDelivery.updateMany({
    where: { ...status, status: "SENDING", lastAttemptAt: { lt: new Date(now - STALE_SENDING_MS) } },
    data: { status: "UNCERTAIN", lastError: "Outcome unknown: the send was interrupted" },
  });
  const expired = await prisma.customerMessageDelivery.updateMany({
    where: { ...status, status: "PENDING", createdAt: { lt: new Date(now - STATUS_MAX_AGE_MS) } },
    data: { status: "FAILED", nextAttemptAt: null, lastError: "EXPIRED" },
  });
  const due = await prisma.customerMessageDelivery.findMany({
    where: { ...status, status: "PENDING", OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: new Date(now) } }] },
    orderBy: { createdAt: "asc" },
    take: limit,
    select: { id: true },
  });
  const outcomes = {};
  for (const row of due) {
    const result = await sendStatusMessage(row.id).catch(() => null);
    const key = result?.status || "ERROR";
    outcomes[key] = (outcomes[key] || 0) + 1;
  }
  return { uncertain: uncertain.count, expired: expired.count, processed: due.length, outcomes };
}

/**
 * Staff re-send of one status message of a request (audited by the caller).
 * A message the provider accepted is not re-sent (the customer has it); one
 * that failed, was skipped or whose outcome is unknown is sent again now —
 * a person decided a possible duplicate is acceptable.
 */
export async function resendStatusMessage(contactRequestId, messageId) {
  const row = await prisma.customerMessageDelivery.findFirst({ where: { id: messageId, contactRequestId, kind: { startsWith: STATUS_PREFIX } } });
  if (!row) return { error: "NOT_FOUND" };
  if (row.status === "ACCEPTED") return { error: "ALREADY_ACCEPTED" };
  if (row.status === "SENDING") return { error: "SENDING" };
  if (row.status === "PENDING") return { delivery: await sendStatusMessage(row.id, { manual: true }), previous: row.status };
  if (!row.recipient) return { error: "NO_RECIPIENT" };
  return { delivery: await sendStatusMessage(row.id, { manual: true }), previous: row.status };
}
