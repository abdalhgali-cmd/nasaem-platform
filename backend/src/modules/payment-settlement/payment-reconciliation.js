// Transfers that do not match what was owed. There is no partial payment and
// no automatic acceptance: finance records what actually arrived, the case
// waits here, the payment cannot be confirmed meanwhile, and the receipt and
// both amounts stay on record whatever the outcome.
//
//   VERIFIED_FULL       the full amount is in the account after all (e.g. the
//                       rest arrived, or it was misread): confirm normally
//   OVERPAID_ACCEPTED   more than owed arrived: confirm the owed amount; the
//                       excess is on record to be returned by hand
//   RETURN_TO_CUSTOMER  the receipt goes back to the customer with the reason
import prisma from "../../config/database.js";
import { money, sameMoney } from "../../utils/money.js";
import { auditInTransaction, refuseWith, withLockedRequest } from "../contact-request-workflow/workflow-lock.js";
import { payableOf, settlementBeingConfirmed } from "./payment-settlement.service.js";

export const RECONCILIATION_KINDS = Object.freeze({
  UNDERPAID: "المبلغ المحوَّل أقل من المطلوب",
  OVERPAID: "المبلغ المحوَّل أكثر من المطلوب",
  CURRENCY_MISMATCH: "التحويل بعملة مختلفة",
  WRONG_ACCOUNT: "التحويل إلى حساب آخر",
  UNCLEAR: "الإشعار غير واضح",
});
export const RESOLUTIONS = Object.freeze(["VERIFIED_FULL", "OVERPAID_ACCEPTED", "RETURN_TO_CUSTOMER"]);

/** What the receipt under review should have paid. */
export function expectedTransfer(request) {
  const settlement = settlementBeingConfirmed(request);
  if (settlement?.payAmount != null) return { amount: settlement.payAmount, currency: settlement.payCurrency };
  const payable = payableOf(request);
  return payable ? { amount: String(payable.amount), currency: payable.currency } : null;
}

/** null when it matches, otherwise the reconciliation kind. */
export function transferMismatch(expected, received) {
  if (received.currency !== expected.currency) return "CURRENCY_MISMATCH";
  if (sameMoney(received.amount, expected.amount)) return null;
  return money(received.amount).lessThan(money(expected.amount)) ? "UNDERPAID" : "OVERPAID";
}

const currentReceiptId = (request) => (request.documents || []).find((d) => d.classification === "FINANCIAL_DOCUMENT" && d.status === "PENDING" && !d.supersededAt)?.id ?? null;

/** Inside the request's lock: keeps one open case per request. */
export async function openReconciliation(tx, request, { kind, received = {}, note = null, userId = null }) {
  const open = await tx.paymentReconciliation.findFirst({ where: { contactRequestId: request.id, status: "OPEN" } });
  if (open) return open;
  const expected = expectedTransfer(request);
  if (!expected) refuseWith({ status: 409, code: "QUOTE_MISSING", message: "لم يُحدَّد سعر لهذا الطلب بعد." });
  const row = await tx.paymentReconciliation.create({ data: {
    organizationId: request.organizationId, contactRequestId: request.id, documentId: currentReceiptId(request), kind,
    expectedAmount: expected.amount, expectedCurrency: expected.currency, receivedAmount: received.amount ?? null, receivedCurrency: received.currency ?? null, note, openedByUserId: userId,
  } });
  await auditInTransaction(tx, { userId, action: "PAYMENT_RECONCILIATION_OPENED", entityId: request.id, organizationId: request.organizationId, newValue: { reconciliationId: row.id, kind, expected, received, ...(note ? { note } : {}) } });
  return row;
}

/**
 * Called by the payment confirmation, inside its lock: refuses while a case is
 * open and compares what finance says arrived with what was owed. Returns the
 * new case when they differ (the caller commits it and confirms nothing).
 */
export async function reconcileBeforeConfirm(tx, request, { received, userId }) {
  const latest = await tx.paymentReconciliation.findFirst({ where: { contactRequestId: request.id }, orderBy: { createdAt: "desc" } });
  if (latest?.status === "OPEN") refuseWith({ status: 409, code: "RECONCILIATION_OPEN", message: `لا يمكن تأكيد الدفع قبل تسوية الفرق: ${RECONCILIATION_KINDS[latest.kind]}.`, details: { reconciliationId: latest.id } });
  if (!received) return null;
  const kind = transferMismatch(expectedTransfer(request), received);
  if (!kind) return null;
  // The same receipt was already settled by finance with this outcome.
  if (latest?.status === "RESOLVED" && latest.documentId === currentReceiptId(request) && latest.resolution === "OVERPAID_ACCEPTED" && kind === "OVERPAID") return null;
  return openReconciliation(tx, request, { kind, received, userId });
}

export async function reportMismatch(requestId, organizationId, { kind, received, note }, userId) {
  return withLockedRequest(requestId, { organizationId }, async (tx, request) => {
    if (request.paymentStatus !== "UNDER_REVIEW") refuseWith({ status: 409, code: "PAYMENT_NOT_UNDER_REVIEW", message: "لا يوجد إيصال دفع قيد المراجعة لهذا الطلب." });
    return { reconciliation: await openReconciliation(tx, request, { kind, received, note, userId }) };
  });
}

export async function resolveReconciliation(requestId, id, organizationId, { resolution, note }, userId) {
  return withLockedRequest(requestId, { organizationId }, async (tx, request) => {
    const row = await tx.paymentReconciliation.findFirst({ where: { id, contactRequestId: requestId } });
    if (!row) return { error: "NOT_FOUND" };
    if (row.status !== "OPEN") refuseWith({ status: 409, code: "RECONCILIATION_CLOSED", message: "سُوّيت هذه الحالة بالفعل؛ حدّث الصفحة." });
    if (resolution === "OVERPAID_ACCEPTED" && row.kind !== "OVERPAID") refuseWith({ status: 409, code: "RESOLUTION_NOT_ALLOWED", message: "هذا الخيار لحالات الزيادة فقط. لا يُقبل سداد ناقص." });
    const reconciliation = await tx.paymentReconciliation.update({ where: { id }, data: { status: "RESOLVED", resolution, resolutionNote: note, resolvedByUserId: userId, resolvedAt: new Date() } });
    await auditInTransaction(tx, { userId, action: "PAYMENT_RECONCILIATION_RESOLVED", entityId: requestId, organizationId: request.organizationId, newValue: { reconciliationId: id, kind: row.kind, resolution, note } });
    return { reconciliation };
  });
}

export async function listReconciliations({ organizationId, status = "OPEN" }) {
  const rows = await prisma.paymentReconciliation.findMany({ where: { organizationId, status }, orderBy: { createdAt: status === "OPEN" ? "asc" : "desc" }, take: 200, include: { contactRequest: { select: { id: true, name: true, service: true } } } });
  return rows.map((row) => ({ ...row, kindLabel: RECONCILIATION_KINDS[row.kind] || row.kind }));
}
