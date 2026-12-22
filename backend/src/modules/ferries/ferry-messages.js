// Staff write one message to everyone booked on a sailing. Each customer gets
// their own copy (inbox and WhatsApp); nobody sees another's number, and
// nobody is shown as reached before the provider says so.
import { z } from "zod";
import prisma from "../../config/database.js";
import { notifyRequestCustomer } from "../../utils/notifications.js";
import { eventKind, queueRequestWhatsApp, sendEventMessage } from "../customer-messages/request-events.js";
import { SAILING_EVENTS, day } from "./ferry-catalog.js";

const EVENT = "FERRY_SAILING";
export const messageBody = z.object({ event: z.enum(Object.keys(SAILING_EVENTS)), body: z.string().trim().min(5, "اكتب نص الرسالة.").max(700), idempotencyKey: z.string().regex(/^[A-Za-z0-9-]{16,64}$/) }).strict();

// Everyone whose place is paid or still being arranged on this sailing.
const passengers = (scheduleId) => ({ ferryScheduleId: scheduleId, OR: [{ outcome: null }, { outcome: "COMPLETED" }] });

export async function sendSailingMessage(scheduleId, input, { userId, organizationId }) {
  const sailing = await prisma.ferrySchedule.findUnique({ where: { id: scheduleId }, include: { vessel: true } });
  if (!sailing) return { error: "NOT_FOUND" };
  const earlier = await prisma.ferrySailingMessage.findUnique({ where: { idempotencyKey: input.idempotencyKey } });
  if (earlier) return earlier.scheduleId === scheduleId ? { message: earlier, replayed: true } : { error: "IDEMPOTENCY_KEY_REUSED", message: "حدّث الصفحة ثم أعد الإرسال." };
  const requests = await prisma.contactRequest.findMany({ where: { ...passengers(scheduleId), organizationId }, select: { id: true, customerId: true } });
  if (!requests.length) return { error: "NO_PASSENGERS", message: "لا توجد حجوزات على هذه الرحلة." };
  let message;
  try {
    message = await prisma.$transaction(async (tx) => {
      const created = await tx.ferrySailingMessage.create({ data: { scheduleId, event: input.event, body: input.body, recipients: requests.length, idempotencyKey: input.idempotencyKey, createdByUserId: userId } });
      await tx.activityLog.create({ data: { userId, organizationId, action: "FERRY_SAILING_MESSAGE", entity: "FerrySchedule", entityId: scheduleId, newValue: { messageId: created.id, event: input.event, body: input.body, recipients: requests.length } } });
      return created;
    });
  } catch (error) {
    if (error?.code !== "P2002") throw error; // the same send, pressed twice
    return { message: await prisma.ferrySailingMessage.findUnique({ where: { idempotencyKey: input.idempotencyKey } }), replayed: true };
  }
  const title = `${SAILING_EVENTS[input.event]}: ${sailing.vessel?.name || "رحلتك البحرية"} ${day(sailing.travelDate)}`;
  for (const request of requests) {
    await notifyRequestCustomer(request, { title, message: input.body, type: EVENT }).catch(() => {});
    await queueRequestWhatsApp(request.id, EVENT, `${title}\n${input.body}`, { ref: message.id });
  }
  return { message };
}

const STATE = { ACCEPTED: "قبلها المزوّد", PENDING: "بانتظار الإرسال", SENDING: "جارٍ الإرسال", FAILED: "لم تُرسل", SKIPPED: "لم تُرسل: واتساب غير مفعّل", UNCERTAIN: "النتيجة غير مؤكدة" };
/** What was sent for a sailing and where each customer's copy stands (no numbers). */
export async function sailingMessages(scheduleId, organizationId) {
  const messages = await prisma.ferrySailingMessage.findMany({ where: { scheduleId }, orderBy: { createdAt: "desc" }, take: 50 });
  const rows = await prisma.customerMessageDelivery.findMany({ where: { kind: { in: messages.map((m) => eventKind(EVENT, m.id)) }, contactRequest: { organizationId } }, select: { id: true, kind: true, status: true, deliveryStatus: true, attempts: true, contactRequest: { select: { id: true, name: true, customerId: true } } } });
  return messages.map((m) => ({
    id: m.id, event: m.event, eventLabel: SAILING_EVENTS[m.event], body: m.body, createdAt: m.createdAt,
    deliveries: rows.filter((r) => r.kind === eventKind(EVENT, m.id)).map((r) => ({
      id: r.id, requestId: r.contactRequest.id, name: r.contactRequest.name, inApp: Boolean(r.contactRequest.customerId), attempts: r.attempts,
      status: r.status, statusText: r.deliveryStatus === "read" ? "قُرئت" : r.deliveryStatus === "delivered" ? "وصلت" : r.deliveryStatus === "failed" ? "لم تصل" : STATE[r.status] || r.status, canRetry: ["FAILED", "SKIPPED", "UNCERTAIN"].includes(r.status),
    })),
  }));
}
export async function retrySailingDelivery(scheduleId, deliveryId, organizationId) {
  const row = await prisma.customerMessageDelivery.findFirst({ where: { id: deliveryId, kind: { startsWith: `EVENT:${EVENT}:` }, contactRequest: { organizationId, ferryScheduleId: scheduleId } }, select: { id: true } });
  if (!row) return { error: "NOT_FOUND" };
  const sent = await sendEventMessage(row.id, { manual: true });
  return { status: sent?.status, statusText: STATE[sent?.status] };
}
