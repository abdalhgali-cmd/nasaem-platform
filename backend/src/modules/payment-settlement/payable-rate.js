// The exchange rate of an open payment (owner rule 2026-12-22): the SDG
// amount follows the agency's current rate until the customer has sent a
// receipt, and never moves without the customer confirming the new amount.
//
//   CURRENT      the stored amount is at today's rate
//   LOCKED       a receipt was already sent for this amount: it is kept
//   CHANGED      today's rate gives another amount; the customer confirms first
//   UNAVAILABLE  the agency has no rate now: no SDG payment, try again later
import { multiply, sameMoney } from "../../utils/money.js";
import { getCurrencyRates } from "../flights/flights.service.js";
import { auditInTransaction, refuseWith, withLockedRequest } from "../contact-request-workflow/workflow-lock.js";
import { paymentLockReasons } from "../contact-request-workflow/workflow-policy.js";
import { payableOf } from "./payment-settlement.service.js";

export const rateBlocksSdg = (rate) => rate?.state === "CHANGED" || rate?.state === "UNAVAILABLE";

const MESSAGES = {
  CHANGED: "تغيّر سعر الصرف منذ إصدار الفاتورة. راجع المبلغ الجديد بالجنيه وأكّده قبل التحويل؛ سعر الخدمة الأصلي لم يتغيّر.",
  UNAVAILABLE: "تعذّر تحديث سعر الصرف الآن، لذلك أوقفنا الدفع بالجنيه مؤقتًا. بيانات طلبك محفوظة؛ أعد المحاولة بعد قليل.",
};

export function payableRate(payable, rates, documents = []) {
  if (!payable || payable.currency === "SDG") return null;
  const stored = Number(payable.exchangeRateToSdg) > 0 ? { rate: String(payable.exchangeRateToSdg), amountSdg: String(payable.amountSdg) } : null;
  // Money may already be on its way at the amount of a sent receipt, even one
  // staff asked to re-send because it was unclear.
  const sent = documents.some((d) => d.classification === "FINANCIAL_DOCUMENT" && d.paymentSettlement?.kind === "SDG_EQUIVALENT" && !d.paymentSettlement.notReceived && String(d.paymentSettlement.rate) === stored?.rate);
  if (stored && sent) return { state: "LOCKED", stored };
  const now = Number(rates?.[payable.currency]);
  if (!(now > 0)) return { state: "UNAVAILABLE", stored, message: MESSAGES.UNAVAILABLE };
  const current = { rate: String(now), amountSdg: String(multiply(payable.amount, now)) };
  if (stored && Number(stored.rate) === now && sameMoney(stored.amountSdg, current.amountSdg)) return { state: "CURRENT", stored };
  return { state: "CHANGED", stored, current, amount: String(payable.amount), currency: payable.currency, message: MESSAGES.CHANGED };
}

/** The customer confirms the SDG amount they were shown at the current rate. */
export async function confirmPayableRate(requestId, scope, { rate, amountSdg }) {
  return withLockedRequest(requestId, scope, async (tx, request) => {
    const payable = payableOf(request);
    if (request.status === "CLOSED" || request.paymentStatus !== "AWAITING_TRANSFER" || !payable || paymentLockReasons(request).length) {
      refuseWith({ status: 409, code: "PAYMENT_NOT_AWAITING", message: "لا ينتظر هذا الطلب تحويلًا الآن؛ حدّث الصفحة." });
    }
    const state = payableRate(payable, await getCurrencyRates(), request.documents);
    if (!state || state.state === "CURRENT" || state.state === "LOCKED") return { rate: state, request };
    if (state.state === "UNAVAILABLE") refuseWith({ status: 409, code: "EXCHANGE_RATE_UNAVAILABLE", message: state.message, details: { rate: state } });
    if (Number(rate) !== Number(state.current.rate) || !sameMoney(amountSdg || 0, state.current.amountSdg)) {
      refuseWith({ status: 409, code: "EXCHANGE_RATE_CHANGED", message: state.message, details: { rate: state } });
    }
    const now = new Date();
    const data = { exchangeRateToSdg: state.current.rate, amountSdg: state.current.amountSdg, rateFixedAt: now };
    // A new version: a receipt sent from a screen that still shows the old
    // amount is refused (INVOICE_CHANGED).
    if (request.invoice) await tx.invoice.update({ where: { id: request.invoice.id }, data: { ...data, rateConfirmedAt: now, version: { increment: 1 } } });
    else await tx.contactRequestOffer.update({ where: { id: request.selectedOfferId }, data });
    await auditInTransaction(tx, { action: "PAYMENT_RATE_CONFIRMED", entityId: requestId, organizationId: request.organizationId, oldValue: state.stored, newValue: { ...state.current, amount: state.amount, currency: state.currency } });
    return { rate: { state: "CURRENT", stored: state.current }, request };
  });
}
