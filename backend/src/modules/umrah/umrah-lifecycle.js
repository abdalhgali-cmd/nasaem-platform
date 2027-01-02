// The Umrah request lifecycle (owner brief 2026-12-13, phase 6): one stage,
// DERIVED from facts the system already records — never a second status
// column that could disagree with them:
//   documents (checklist readiness), price (pricing mode / invoice), payment
//   (paymentStatus, refunds), execution (executionStartedAt), visas and
//   services (published files per pilgrim), and the outcome of a closed
//   request.
//
// The transitions between stages are the existing guarded actions
// (contact-request-workflow/workflow-policy.js checkAction): execution
// cannot start before every required document is accepted and the payment
// confirmed; a visa cannot be published or a pilgrim's visa state set before
// execution; payment is confirmed only from a receipt under review, by the
// finance roles; a refund only after a confirmed payment, by an
// administrator (umrah-refunds.js). UMRAH_TRANSITIONS documents that matrix
// for screens and tests.

import { evaluateReadiness } from "../contact-request-workflow/workflow-policy.js";
import { evaluateUmrahDelivery } from "./umrah-delivery.js";

export const UMRAH_STAGES = Object.freeze({
  DRAFT: "مسودة",
  AWAITING_DOCUMENTS: "بانتظار المستندات",
  DOCUMENT_REVIEW: "مراجعة المستندات",
  AWAITING_PRICE: "بانتظار تحديد أو اعتماد السعر",
  AWAITING_PAYMENT: "بانتظار الدفع",
  PAYMENT_REVIEW: "مراجعة الدفع",
  PAID: "مدفوع",
  IN_EXECUTION: "جاري تنفيذ إجراءات العمرة",
  VISAS_PARTIAL: "إصدار جزئي للتأشيرات",
  VISAS_COMPLETE: "إصدار مكتمل للتأشيرات",
  READY_FOR_DELIVERY: "جاهز للتسليم",
  COMPLETED: "مكتمل",
  CANCELLED: "ملغى",
  REJECTED: "مرفوض",
  REFUNDED: "مسترد",
});

// Who moves a request out of each stage, and with which guarded action.
export const UMRAH_TRANSITIONS = Object.freeze([
  { from: "AWAITING_DOCUMENTS", to: "DOCUMENT_REVIEW", by: "CUSTOMER", action: "UPLOAD_DOCUMENT" },
  { from: "DOCUMENT_REVIEW", to: "AWAITING_DOCUMENTS", by: "WORK", action: "REVIEW_DOCUMENT", note: "a document rejected with a reason" },
  { from: "AWAITING_PRICE", to: "AWAITING_PAYMENT", by: "CUSTOMER", action: "APPROVE_QUOTE", note: "after staff issue the quote (ISSUE_QUOTE)" },
  { from: "AWAITING_PAYMENT", to: "PAYMENT_REVIEW", by: "CUSTOMER", action: "UPLOAD_RECEIPT" },
  { from: "PAYMENT_REVIEW", to: "PAID", by: "FINANCE", action: "CONFIRM_PAYMENT" },
  { from: "PAYMENT_REVIEW", to: "AWAITING_PAYMENT", by: "FINANCE", action: "REJECT_PAYMENT" },
  { from: "PAID", to: "IN_EXECUTION", by: "WORK", action: "START_EXECUTION", note: "every required document accepted and the payment confirmed" },
  { from: "IN_EXECUTION", to: "VISAS_PARTIAL", by: "WORK", action: "PUBLISH_DELIVERABLE" },
  { from: "VISAS_PARTIAL", to: "VISAS_COMPLETE", by: "WORK", action: "PUBLISH_DELIVERABLE" },
  { from: "VISAS_COMPLETE", to: "READY_FOR_DELIVERY", by: "WORK", action: "PUBLISH_DELIVERABLE", note: "flight/sea services delivered" },
  { from: "READY_FOR_DELIVERY", to: "COMPLETED", by: "WORK", action: "COMPLETE" },
  { from: "*", to: "CANCELLED", by: "WORK", action: "CLOSE", note: "with outcome CANCELLED" },
  { from: "*", to: "REJECTED", by: "WORK", action: "CLOSE", note: "with outcome REJECTED" },
  { from: "PAID+", to: "REFUNDED", by: "ADMIN", action: "RECORD_REFUND", note: "the refunds reach the confirmed amount" },
]);

const DOCUMENT_ACTION_CODES = new Set(["DOCUMENTS_MISSING", "DOCUMENTS_REJECTED", "TRAVELERS_MISSING", "TRAVELER_INFO_MISSING", "ANSWERS_MISSING"]);

function money(value) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.round(number * 100) / 100 : 0;
}

/** Confirmed amount, refunded amount and whether the payment is fully refunded. */
export function refundState(request) {
  const paid = request.paymentReceipt ? money(request.paymentReceipt.amount) : 0;
  const refunded = money((request.refunds || []).reduce((sum, refund) => sum + money(refund.amount), 0));
  return { paid, refunded, remaining: money(paid - refunded), fullyRefunded: paid > 0 && refunded >= paid };
}

function priced(request) {
  if (request.pricingMode === "FIXED") return true;
  return request.invoice?.status === "APPROVED" || Boolean(request.selectedOfferId);
}

/** { key, label } of the request's current stage. */
export function umrahLifecycleStage(request) {
  const stage = (key) => ({ key, label: UMRAH_STAGES[key] });
  if (refundState(request).fullyRefunded) return stage("REFUNDED");
  if (request.status === "CLOSED") {
    if (request.outcome === "CANCELLED") return stage("CANCELLED");
    if (request.outcome === "REJECTED") return stage("REJECTED");
    return stage("COMPLETED");
  }

  const travelers = request.travelers || [];
  if (request.executionStartedAt) {
    const delivery = evaluateUmrahDelivery(request);
    const covered = delivery.visas.coveredTravelerIds.length;
    const all = Math.max(travelers.length, 1);
    if (delivery.complete) return stage("READY_FOR_DELIVERY");
    if (delivery.visas.complete || covered >= all) return stage("VISAS_COMPLETE");
    if (covered > 0) return stage("VISAS_PARTIAL");
    return stage("IN_EXECUTION");
  }

  // Before execution: the first gate not passed, in the order of the brief.
  const reasons = evaluateReadiness(request).reasons || [];
  if (reasons.some((reason) => DOCUMENT_ACTION_CODES.has(reason.code))) return stage("AWAITING_DOCUMENTS");
  if (reasons.some((reason) => reason.code === "DOCUMENTS_UNDER_REVIEW")) return stage("DOCUMENT_REVIEW");
  if (!priced(request)) return stage("AWAITING_PRICE");
  if (request.paymentStatus === "UNDER_REVIEW") return stage("PAYMENT_REVIEW");
  if (request.paymentStatus === "CONFIRMED") return stage("PAID");
  return stage("AWAITING_PAYMENT");
}
