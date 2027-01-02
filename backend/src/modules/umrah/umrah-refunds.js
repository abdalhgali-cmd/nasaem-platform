// Recording a refund of a confirmed contact-request payment (owner brief
// 2026-12-13): administrators only (the route), after the payment is
// confirmed, never more than what is left of the confirmed amount, in the
// receipt's currency, with a reason; under the request's row lock so two
// refunds at once cannot exceed it; a retried submission with the same key
// returns the refund already recorded. It records money returned by hand —
// nothing here moves money. The customer is told in the app.

import { z } from "zod";
import prismaPackage from "@prisma/client";
import prisma from "../../config/database.js";
import { refundState } from "./umrah-lifecycle.js";
import { notifyRequestCustomer } from "../../utils/notifications.js";

const { Prisma } = prismaPackage;
const refundBody = z.object({
  amount: z.coerce.number().positive().max(1_000_000_000),
  currency: z.string().trim().length(3).toUpperCase(),
  reason: z.string().trim().min(5, "اكتب سبب الاسترداد (5 أحرف على الأقل).").max(500),
  idempotencyKey: z.string().trim().regex(/^[A-Za-z0-9-]{16,64}$/).optional(),
});

const MESSAGES = {
  NOT_FOUND: [404, "الطلب غير موجود"],
  PAYMENT_NOT_CONFIRMED: [409, "لا يمكن تسجيل استرداد قبل تأكيد الدفع."],
  CURRENCY_MISMATCH: [409, "عملة الاسترداد يجب أن تطابق عملة المبلغ المدفوع."],
  REFUND_EXCEEDS_PAID: [409, "مبلغ الاسترداد أكبر من المتبقي من المبلغ المدفوع."],
  IDEMPOTENCY_KEY_REUSED: [409, "مفتاح الإرسال مستخدم لاسترداد مختلف؛ حدّث الصفحة."],
};

export async function recordRefund(contactRequestId, input, userId) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "ContactRequest" WHERE id = ${contactRequestId} FOR UPDATE`;
    if (input.idempotencyKey) {
      const previous = await tx.contactRequestRefund.findUnique({ where: { idempotencyKey: input.idempotencyKey } });
      if (previous) {
        const same = previous.contactRequestId === contactRequestId && Number(previous.amount) === input.amount && previous.currency === input.currency;
        return same ? { refund: previous, replayed: true } : { error: "IDEMPOTENCY_KEY_REUSED" };
      }
    }
    const request = await tx.contactRequest.findUnique({
      where: { id: contactRequestId },
      include: { paymentReceipt: true, refunds: true },
    });
    if (!request) return { error: "NOT_FOUND" };
    if (request.paymentStatus !== "CONFIRMED" || !request.paymentReceipt) return { error: "PAYMENT_NOT_CONFIRMED" };
    if (request.paymentReceipt.currency !== input.currency) return { error: "CURRENCY_MISMATCH" };
    const state = refundState(request);
    if (input.amount > state.remaining + 0.000001) return { error: "REFUND_EXCEEDS_PAID", details: { remaining: state.remaining, currency: request.paymentReceipt.currency } };

    const refund = await tx.contactRequestRefund.create({
      data: {
        contactRequestId, organizationId: request.organizationId, amount: input.amount, currency: input.currency,
        reason: input.reason, recordedByUserId: userId, idempotencyKey: input.idempotencyKey || null,
      },
    });
    const after = refundState({ ...request, refunds: [...request.refunds, refund] });
    await tx.activityLog.create({
      data: {
        userId, organizationId: request.organizationId, action: "CONTACT_REQUEST_REFUND_RECORDED", entity: "ContactRequest", entityId: contactRequestId,
        newValue: { refundId: refund.id, amount: String(refund.amount), currency: refund.currency, reason: refund.reason, paid: after.paid, refunded: after.refunded, fullyRefunded: after.fullyRefunded },
      },
    });
    return { refund, request, after };
  });
}

export async function postRefund(req, res, next) {
  try {
    const parsed = refundBody.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ success: false, message: parsed.error.issues[0]?.message || "بيانات الاسترداد غير صحيحة", errors: parsed.error.flatten() });
    }
    // A refund agreed in a ticket cancellation is executed there, once.
    if (await prisma.ticketCase.count({ where: { contactRequestId: req.params.id, status: { in: ["READY", "REFUND_DUE"] }, bank: { not: Prisma.AnyNull } } })) {
      return res.status(409).json({ success: false, code: "REFUND_IN_TICKET_CASE", message: "لهذا الطلب استرداد متفق عليه في «التعديل والإلغاء»؛ نفّذه من هناك." });
    }
    const result = await recordRefund(req.params.id, parsed.data, req.user.id);
    if (result.error) {
      const [status, message] = MESSAGES[result.error] || [400, "تعذر تسجيل الاسترداد"];
      return res.status(status).json({ success: false, code: result.error, message, details: result.details });
    }
    if (!result.replayed) {
      const amount = `${Number(result.refund.amount).toLocaleString("en-US")} ${result.refund.currency}`;
      await notifyRequestCustomer(result.request, {
        title: result.after.fullyRefunded ? "تم استرداد المبلغ" : "تم تسجيل استرداد جزئي",
        message: `سجّلت الوكالة استرداد ${amount} لطلبك. السبب: ${result.refund.reason}`,
        type: "CONTACT_REQUEST_REFUND_RECORDED",
      }).catch(() => undefined);
    }
    return res.status(result.replayed ? 200 : 201).json({ success: true, data: { refund: result.refund, replayed: Boolean(result.replayed) } });
  } catch (error) {
    next(error);
  }
}
