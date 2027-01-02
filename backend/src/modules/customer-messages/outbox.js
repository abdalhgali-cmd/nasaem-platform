// Outbox for WhatsApp messages that have no ContactRequest (audit S-05):
// order status changes, order payment confirmed/rejected/refunded, and the
// staff alert for a new website request. queueOutbound() records the row
// (awaited, one insert, idempotent by dedupeKey) and attempts it in the
// background; the reconciler retries with backoff up to MAX_AUTO_ATTEMPTS
// and then leaves it FAILED (dead letter) for a manager to resend by hand.
import prisma from "../../config/database.js";
import { normalizePhone } from "../../utils/phone.js";
import { sendWhatsAppMessage, whatsAppAvailability } from "../../utils/whatsapp.js";
import { MAX_AUTO_ATTEMPTS, STALE_SENDING_MS, retryDelay } from "./customer-messages.service.js";

const MAX_BODY = 1000;
const MAX_AGE_MS = 72 * 60 * 60 * 1000;
// Provider answers that will not get better by retrying.
const PERMANENT = new Set(["INVALID_RECIPIENT"]);

export async function queueOutbound({ organizationId = null, dedupeKey, topic, recipient, body }) {
  try {
    const to = normalizePhone(recipient || "") || "";
    const row = await prisma.outboundMessage.upsert({
      where: { dedupeKey },
      update: {},
      create: { organizationId, dedupeKey, topic, recipient: to, body: String(body || "").slice(0, MAX_BODY) },
    });
    const sent = sendOutbound(row.id).catch((error) => { console.error("[outbox] not sent", error?.message); return null; });
    return { row, sent };
  } catch (error) {
    console.error("[outbox] not queued", error?.message);
    return null;
  }
}

export async function sendOutbound(id, { manual = false } = {}) {
  const row = await prisma.outboundMessage.findUnique({ where: { id } });
  if (!row || row.status === "ACCEPTED") return row;
  const now = new Date();
  const claimable = manual
    ? { status: { in: ["PENDING", "FAILED", "SKIPPED", "UNCERTAIN"] } }
    : { status: "PENDING", OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }] };
  const availability = whatsAppAvailability();
  if (availability !== "AVAILABLE" || !row.recipient) {
    await prisma.outboundMessage.updateMany({ where: { id, ...claimable },
      data: { status: "SKIPPED", nextAttemptAt: null, lastError: row.recipient ? availability : "NO_RECIPIENT" } });
    return prisma.outboundMessage.findUnique({ where: { id } });
  }
  const claimed = await prisma.outboundMessage.updateMany({ where: { id, ...claimable },
    data: { status: "SENDING", attempts: { increment: 1 }, lastAttemptAt: now, nextAttemptAt: null } });
  if (claimed.count === 0) return prisma.outboundMessage.findUnique({ where: { id } });
  const result = await sendWhatsAppMessage(row.recipient, row.body);
  const attempts = row.attempts + 1;
  let data;
  if (result?.status === "ACCEPTED" && result.providerMessageId) data = { status: "ACCEPTED", providerMessageId: result.providerMessageId, lastError: null };
  else if (PERMANENT.has(result?.status)) data = { status: "FAILED", lastError: result.status };
  else if (result?.status === "FAILED" || result?.status === "ACCEPTED") {
    const error = result.error || "NO_PROVIDER_MESSAGE_ID";
    data = attempts >= MAX_AUTO_ATTEMPTS ? { status: "FAILED", lastError: error }
      : { status: "PENDING", nextAttemptAt: new Date(Date.now() + retryDelay(attempts)), lastError: error };
  } else data = { status: "SKIPPED", lastError: result?.status || "UNKNOWN" };
  await prisma.outboundMessage.updateMany({ where: { id, status: "SENDING" }, data });
  return prisma.outboundMessage.findUnique({ where: { id } });
}

export async function processPendingOutbound({ limit = 20, now = Date.now() } = {}) {
  const uncertain = await prisma.outboundMessage.updateMany({
    where: { status: "SENDING", lastAttemptAt: { lt: new Date(now - STALE_SENDING_MS) } },
    data: { status: "UNCERTAIN", lastError: "Outcome unknown: the send was interrupted" },
  });
  const expired = await prisma.outboundMessage.updateMany({
    where: { status: "PENDING", createdAt: { lt: new Date(now - MAX_AGE_MS) } },
    data: { status: "FAILED", lastError: "EXPIRED" },
  });
  const due = await prisma.outboundMessage.findMany({
    where: { status: "PENDING", OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: new Date(now) } }] },
    orderBy: { createdAt: "asc" }, take: limit, select: { id: true },
  });
  for (const { id } of due) await sendOutbound(id);
  return { uncertain: uncertain.count, expired: expired.count, processed: due.length };
}

// Managers: failed/uncertain/skipped messages of their agency, and a resend.
export async function listOutbound(req, res, next) {
  try {
    const status = ["FAILED", "UNCERTAIN", "SKIPPED", "PENDING", "ACCEPTED"].includes(req.query.status) ? req.query.status : "FAILED";
    const rows = await prisma.outboundMessage.findMany({ where: { organizationId: req.user.organizationId, status },
      orderBy: { createdAt: "desc" }, take: 100,
      select: { id: true, topic: true, status: true, attempts: true, lastError: true, createdAt: true, lastAttemptAt: true, recipient: true } });
    const masked = rows.map((r) => ({ ...r, recipient: r.recipient ? `…${r.recipient.slice(-4)}` : "" }));
    res.set("Cache-Control", "private, no-store").json({ success: true, data: masked });
  } catch (error) { next(error); }
}

export async function resendOutbound(req, res, next) {
  try {
    const row = await prisma.outboundMessage.findFirst({ where: { id: req.params.id, organizationId: req.user.organizationId } });
    if (!row) return res.status(404).json({ success: false, message: "الرسالة غير موجودة" });
    if (row.status === "ACCEPTED") return res.status(409).json({ success: false, message: "قبِلها مزوّد الخدمة سابقاً" });
    const after = await sendOutbound(row.id, { manual: true });
    await prisma.activityLog.create({ data: { organizationId: req.user.organizationId, userId: req.user.id, entity: "OutboundMessage",
      entityId: row.id, action: "OUTBOUND_MESSAGE_RESENT", oldValue: { status: row.status }, newValue: { status: after?.status } } });
    res.json({ success: true, data: { status: after?.status } });
  } catch (error) { next(error); }
}
