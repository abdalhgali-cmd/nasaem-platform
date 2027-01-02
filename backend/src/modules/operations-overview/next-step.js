// What an open request waits for now, in the staff's words: who must act, what
// to do and where, what is missing, and where its payment stands. Derived from
// the same rules that allow or refuse each action (workflow-policy.js).
import { evaluateReadiness } from "../contact-request-workflow/workflow-policy.js";

const PAYMENT = Object.freeze({ NOT_REQUIRED: "لم يُفتح الدفع بعد", AWAITING_TRANSFER: "بانتظار التحويل", UNDER_REVIEW: "إشعار للمراجعة", CONFIRMED: "مدفوع ومؤكد" });
const ORDER_PAYMENT = Object.freeze({ UNPAID: "غير مدفوع", PARTIAL: "مدفوع جزئيًا", PAID: "مدفوع", REFUNDED: "مسترد" });

const staff = (label, tab) => ({ owner: "STAFF", label, tab });
const customer = (label, tab) => ({ owner: "CUSTOMER", label, tab });

function nextAction(request, progress, readiness) {
  switch (progress.stage) {
    case "PAYMENT_REVIEW": return staff("راجع إشعار التحويل وأكّد الدفع", "money");
    case "QUOTE_PENDING": return customer("العميل يعتمد السعر", "money");
    case "QUOTE_REJECTED": return staff("رفض العميل السعر: أصدر عرضًا جديدًا", "money");
    case "AWAITING_RESERVATION": return staff("سجّل الحجز المبدئي", "flight");
    case "PAYMENT_ACCEPTED": if (progress.canStartExecution) return staff("ابدأ التنفيذ", "workflow"); break;
    case "IN_EXECUTION": return staff("أكمل التنفيذ وارفع الملف النهائي", "workflow");
    case "DELIVERED": return staff(progress.completionBlockers[0]?.message || "أغلق الطلب المكتمل", "workflow");
    default:
  }
  if (readiness.documentsUnderReview) return staff("راجع المستندات المرفوعة", "documents");
  if (readiness.documentsRejected || !readiness.documentsComplete) return customer("العميل يستكمل المستندات", "documents");
  if (progress.stage === "AWAITING_PAYMENT") return customer("العميل يحوّل المبلغ ويرفع الإشعار", "money");
  if (progress.stage === "REVIEW" && progress.pricingMode !== "FIXED") return staff("حدّد السعر", "money");
  return staff(progress.blockers[0]?.message || "راجع الطلب", "overview");
}

export function nextStepOf(request, progress) {
  const readiness = evaluateReadiness(request);
  const next = nextAction(request, progress, readiness);
  return {
    next: { owner: next.owner, label: next.label, href: `/admin/cases?requestId=${encodeURIComponent(request.id)}${next.tab === "overview" ? "" : `&tab=${next.tab}`}` },
    missing: readiness.reasons.filter((r) => r.code !== "DOCUMENTS_UNDER_REVIEW").map((r) => r.message),
    payment: { status: request.paymentStatus, label: PAYMENT[request.paymentStatus] || request.paymentStatus },
  };
}

const ORDER_STATUS = Object.freeze({ NEW: "جديد", UNDER_REVIEW: "قيد المراجعة", PAYMENT_PENDING: "بانتظار الدفع", WAITING_DOCUMENTS: "بانتظار المستندات", PROCESSING: "قيد التنفيذ", APPROVED: "معتمد" });
export function orderRow(order) {
  const pending = order.payments.length > 0;
  const next = pending ? staff("راجع الدفعة")
    : order.status === "WAITING_DOCUMENTS" ? customer("العميل يستكمل المستندات")
      : order.paymentStatus === "UNPAID" ? customer("العميل يدفع قيمة الطلب")
        : staff(order.status === "APPROVED" ? "أغلق الطلب المكتمل" : "أكمل تنفيذ الطلب");
  return {
    id: order.id, source: "order", name: order.customer?.fullName || "بدون اسم", service: order.items[0]?.service?.name || "طلب", kind: "ORDER", department: "طلبات الكتالوج",
    reference: order.orderNumber, stage: order.status, label: ORDER_STATUS[order.status] || order.status, priority: "NORMAL", dueAt: null, createdAt: order.createdAt,
    assignedTo: order.assignedUser?.fullName || null, travelers: 0, expeditedAt: null, reservationDeadline: null,
    next: { owner: next.owner, label: next.label, href: pending ? "/admin/payment-review" : `/admin/tools/orders?id=${encodeURIComponent(order.id)}` },
    missing: [], payment: { status: pending ? "UNDER_REVIEW" : order.paymentStatus, label: pending ? PAYMENT.UNDER_REVIEW : ORDER_PAYMENT[order.paymentStatus] || order.paymentStatus },
  };
}
