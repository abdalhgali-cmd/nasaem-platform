// WhatsApp messages about a request's events (owner brief 2026-12-13, phase
// 10): payment open/confirmed/rejected, a document needed or reviewed, a
// file or visa ready, execution started, the request closed, a refund, the
// travel plan. They used to be fire-and-forget with no record; now each one
// is a CustomerMessageDelivery row (kind "EVENT:<name>:<ref>", channel
// WHATSAPP, the text in `body`) with the same states, atomic claim and
// retries as the request confirmation (customer-messages.service.js):
//
//   SKIPPED   WhatsApp not configured / switched off, or no number — never
//             shown as sent;
//   ACCEPTED  the provider accepted it (has a message id) — still NOT shown
//             as delivered;
//   deliveryStatus delivered/read — only from the provider's status webhook
//             (recordDeliveryStatus below).
//
// Queuing never blocks or fails the staff action that caused it.

import { randomUUID } from "node:crypto";
import prisma from "../../config/database.js";
import { sendWhatsAppMessage, whatsAppAvailability } from "../../utils/whatsapp.js";
import { MAX_AUTO_ATTEMPTS, STALE_SENDING_MS, WHATSAPP, retryDelay } from "./customer-messages.service.js";

export const EVENT_PREFIX = "EVENT:";
// An event message is useless after this long (the customer sees the state
// on the tracking screen anyway).
const EVENT_MAX_AGE_MS = 72 * 60 * 60 * 1000;
const MAX_BODY = 1000;

export function eventKind(event, ref = randomUUID()) {
  return `${EVENT_PREFIX}${String(event).replace(/[^A-Z0-9_]/gi, "_").slice(0, 60)}:${ref}`;
}

/**
 * Records one event message for the request's phone (awaited: one insert,
 * so the row exists — and the reconciler can finish it — even if the process
 * stops right after), then sends it in the background: the provider never
 * delays the staff action. Never rejects. Resolves to
 * { delivery, sent } where `sent` resolves to the row after the attempt.
 */
export async function queueRequestWhatsApp(contactRequestId, event, text, { ref } = {}) {
  try {
    const request = await prisma.contactRequest.findUnique({ where: { id: contactRequestId }, select: { phoneNormalized: true } });
    if (!request) return null;
    const body = String(text || "").slice(0, MAX_BODY);
    const kind = eventKind(event, ref);
    const delivery = await prisma.customerMessageDelivery.upsert({
      where: { contactRequestId_kind_channel: { contactRequestId, kind, channel: WHATSAPP } },
      update: {},
      create: { contactRequestId, kind, channel: WHATSAPP, recipient: request.phoneNormalized || "", body },
    });
    const sent = sendEventMessage(delivery.id).catch((error) => {
      console.error("[customer-messages] event not sent", error?.message);
      return null;
    });
    return { delivery, sent };
  } catch (error) {
    console.error("[customer-messages] event not queued", error?.message);
    return null;
  }
}

/** Claims a due row (or, manual, a failed/skipped/uncertain one) and sends it. */
export async function sendEventMessage(deliveryId, { manual = false } = {}) {
  const delivery = await prisma.customerMessageDelivery.findUnique({ where: { id: deliveryId } });
  if (!delivery || !delivery.kind.startsWith(EVENT_PREFIX) || delivery.status === "ACCEPTED") return delivery;
  const now = new Date();
  const claimable = manual
    ? { status: { in: ["PENDING", "FAILED", "SKIPPED", "UNCERTAIN"] } }
    : { status: "PENDING", OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }] };

  const availability = whatsAppAvailability();
  if (availability !== "AVAILABLE" || !delivery.recipient) {
    await prisma.customerMessageDelivery.updateMany({
      where: { id: delivery.id, ...claimable },
      data: { status: "SKIPPED", nextAttemptAt: null, lastError: delivery.recipient ? availability : "NO_RECIPIENT" },
    });
    return prisma.customerMessageDelivery.findUnique({ where: { id: delivery.id } });
  }
  const claimed = await prisma.customerMessageDelivery.updateMany({
    where: { id: delivery.id, ...claimable },
    data: { status: "SENDING", attempts: { increment: 1 }, lastAttemptAt: now, nextAttemptAt: null },
  });
  if (claimed.count === 0) return prisma.customerMessageDelivery.findUnique({ where: { id: delivery.id } });

  const result = await sendWhatsAppMessage(delivery.recipient, delivery.body || "");
  const attempts = delivery.attempts + 1;
  let data;
  if (result?.status === "ACCEPTED" && result.providerMessageId) {
    data = { status: "ACCEPTED", providerMessageId: result.providerMessageId, lastError: null };
  } else if (result?.status === "FAILED" || result?.status === "ACCEPTED") {
    // An "accepted" answer without a message id is not a confirmation.
    const error = result.error || "NO_PROVIDER_MESSAGE_ID";
    data = attempts >= MAX_AUTO_ATTEMPTS
      ? { status: "FAILED", lastError: error }
      : { status: "PENDING", nextAttemptAt: new Date(Date.now() + retryDelay(attempts)), lastError: error };
  } else {
    data = { status: "SKIPPED", lastError: result?.status || "UNKNOWN" };
  }
  await prisma.customerMessageDelivery.updateMany({ where: { id: delivery.id, status: "SENDING" }, data });
  return prisma.customerMessageDelivery.findUnique({ where: { id: delivery.id } });
}

/** Reconciler pass for event messages (same rules as the confirmation). */
export async function processPendingEvents({ limit = 20 } = {}) {
  const now = Date.now();
  const event = { kind: { startsWith: EVENT_PREFIX } };
  const uncertain = await prisma.customerMessageDelivery.updateMany({
    where: { ...event, status: "SENDING", lastAttemptAt: { lt: new Date(now - STALE_SENDING_MS) } },
    data: { status: "UNCERTAIN", lastError: "Outcome unknown: the send was interrupted" },
  });
  const expired = await prisma.customerMessageDelivery.updateMany({
    where: { ...event, status: "PENDING", createdAt: { lt: new Date(now - EVENT_MAX_AGE_MS) } },
    data: { status: "FAILED", nextAttemptAt: null, lastError: "EXPIRED" },
  });
  const due = await prisma.customerMessageDelivery.findMany({
    where: { ...event, status: "PENDING", OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: new Date(now) } }] },
    orderBy: { createdAt: "asc" },
    take: limit,
    select: { id: true },
  });
  for (const row of due) await sendEventMessage(row.id).catch(() => null);
  return { uncertain: uncertain.count, expired: expired.count, processed: due.length };
}

const PROVIDER_STATUSES = new Set(["sent", "delivered", "read", "failed"]);

/**
 * The provider's status webhook for a message we sent (any kind). Only
 * moves forward (sent → delivered → read); "failed" is recorded as such.
 */
export async function recordDeliveryStatus(providerMessageId, status, at = new Date()) {
  if (!providerMessageId || !PROVIDER_STATUSES.has(status)) return 0;
  const rank = { sent: 1, delivered: 2, read: 3 };
  const rows = await prisma.customerMessageDelivery.findMany({ where: { providerMessageId }, select: { id: true, deliveryStatus: true } });
  let updated = 0;
  for (const row of rows) {
    if (status !== "failed" && (rank[row.deliveryStatus] || 0) >= rank[status]) continue;
    await prisma.customerMessageDelivery.update({
      where: { id: row.id },
      data: { deliveryStatus: status, ...(status === "delivered" || status === "read" ? { deliveredAt: at } : {}) },
    });
    updated += 1;
  }
  return updated;
}
