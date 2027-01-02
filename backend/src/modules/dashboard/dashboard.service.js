import prisma from "../../config/database.js";
import { safeCustomerSelect } from "../../utils/safeSelects.js";
import { hasCurrentReceipt } from "../contact-request-workflow/workflow-policy.js";
import { withMaskedCustomer } from "../../utils/passportMask.js";

// `organizationId` scopes every query tied (directly or via a relation) to
// Customer/Order/User/ContactRequest — mirrors the pattern already used in
// orders.service.js/payments.service.js/documents.service.js/
// finance.service.js. `Offer` and `Service` stay unscoped on purpose: they
// are shared content/catalog models with no organizationId column at all
// (see the inventory in docs/STAGING_READINESS_CHECKLIST.md), not an
// oversight.
export async function getDashboardStats(organizationId) {
  const orgWhere = organizationId ? { organizationId } : {};
  const orderOrgWhere = organizationId ? { order: { organizationId } } : {};
  const [customers, orders, payments, offers, documents, users] = await Promise.all([
    prisma.customer.count({ where: orgWhere }),
    prisma.order.count({ where: orgWhere }),
    prisma.payment.count({ where: orderOrgWhere }),
    prisma.offer.count(),
    prisma.document.count({ where: orderOrgWhere }),
    prisma.user.count({ where: orgWhere }),
  ]);
  const [salesByCurrency, paidByCurrency, serviceSales, latestOrders] = await Promise.all([
    prisma.order.groupBy({ by: ["currency"], where: orgWhere, _sum: { totalAmount: true }, _count: { _all: true } }),
    // Confirmed money in, per currency (refunds and pending reviews excluded;
    // refundsByCurrency below is the money returned).
    prisma.payment.groupBy({ by: ["currency", "status"], where: { status: "PAID", kind: "PAYMENT", ...orderOrgWhere }, _sum: { amount: true }, _count: { _all: true } }),
    prisma.orderItem.groupBy({ by: ["serviceId"], where: orderOrgWhere, _sum: { total: true }, _count: { _all: true } }),
    prisma.order.findMany({ where: orgWhere, orderBy: { createdAt: "desc" }, take: 5, include: { customer: { select: safeCustomerSelect } } }),
  ]);
  const serviceIds = serviceSales.map((row) => row.serviceId);
  const services = serviceIds.length ? await prisma.service.findMany({ where: { id: { in: serviceIds } }, select: { id: true, code: true, name: true, category: true } }) : [];
  const serviceMap = new Map(services.map((service) => [service.id, service]));
  return { customers, orders, payments, offers, documents, users, financial: { salesByCurrency, paidByCurrency, serviceSales: serviceSales.map((row) => ({ ...row, service: serviceMap.get(row.serviceId) || null })) }, latestOrders: latestOrders.map(withMaskedCustomer) };
}

function contactNextAction(request) {
  if (request.status === "CLOSED") return { key: "DONE", label: "مكتمل" };
  if (request.paymentStatus === "UNDER_REVIEW") return { key: "CONFIRM_PAYMENT", label: "مراجعة الدفع" };
  if (request.paymentStatus === "AWAITING_TRANSFER") return { key: "FOLLOW_PAYMENT", label: "متابعة الدفع" };
  if (!request.invoice && request.offers.length === 0) return { key: "QUOTE", label: "إضافة سعر" };
  if (request.invoice?.status === "PENDING" && request.documents.some((doc) => doc.status === "PENDING")) return { key: "DOCUMENTS_OR_QUOTE", label: "مراجعة المستندات" };
  if (request.invoice?.status === "PENDING" || (request.offers.length > 0 && !request.selectedOfferId)) return { key: "CUSTOMER_DECISION", label: "بانتظار العميل" };
  if (request.paymentStatus === "CONFIRMED" && !request.executionStartedAt && request.deliverables.length === 0) return { key: "START_EXECUTION", label: "بدء التنفيذ" };
  if (request.paymentStatus === "CONFIRMED" && request.deliverables.length === 0) return { key: "DELIVER", label: "إصدار وتسليم" };
  return { key: "PROCESS", label: "معالجة الطلب" };
}

function orderNextAction(order) {
  if (["COMPLETED", "CANCELLED", "REJECTED"].includes(order.status)) return { key: "DONE", label: "مغلق" };
  if (order.payments?.length > 0) return { key: "CONFIRM_PAYMENT", label: "مراجعة الدفع" };
  if (order.paymentStatus === "UNPAID") return { key: "PAYMENT", label: "متابعة الدفع" };
  if (order.status === "NEW") return { key: "REVIEW", label: "بدء المعالجة" };
  if (order.status === "WAITING_DOCUMENTS") return { key: "DOCUMENTS", label: "طلب المستندات" };
  if (order.status === "PROCESSING") return { key: "ISSUE", label: "إكمال التنفيذ" };
  if (order.status === "APPROVED") return { key: "CLOSE", label: "إغلاق الطلب" };
  return { key: "REVIEW", label: "مراجعة الطلب" };
}

// Draft (unpublished) final files are not delivery.
const CONTACT_OPERATIONS_INCLUDE = {
  invoice: { select: { status: true, amount: true, currency: true } },
  offers: { select: { id: true, carrier: true, amount: true, currency: true } },
  documents: { select: { id: true, label: true, status: true, classification: true, createdAt: true, supersededAt: true, paymentSettlement: true, transferReference: true, receiptReading: true } },
  deliverables: { where: { publishedAt: { not: null } }, select: { id: true }, take: 1 },
};

// The transfer receipt staff are reviewing: the latest financial document.
function latestReceipt(request) {
  const receipts = (request.documents || []).filter((document) => document.classification === "FINANCIAL_DOCUMENT");
  receipts.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  return receipts[0] ?? null;
}

// What the customer says they transferred, and to which account, as checked
// by the server at upload (payment-settlement.service.js). Shown so staff
// look for the right amount in the right account.
function transferClaim(receipt) {
  const s = receipt?.paymentSettlement;
  if (!s) return null;
  return {
    reference: receipt.transferReference ?? null,
    reading: receipt.receiptReading ?? null,
    kind: s.kind,
    payAmount: s.payAmount,
    payCurrency: s.payCurrency,
    rate: s.rate ?? null,
    accountChosen: Boolean(s.accountId),
    bankName: s.account?.bankName ?? null,
    accountNumber: s.account?.accountNumber || s.account?.iban || null,
  };
}

export async function getOperationsCenter(organizationId, viewerId) {
  const orgFilter = organizationId ? { organizationId } : {};
  const orderOrgFilter = organizationId ? { order: { organizationId } } : {};
  const [contactRequests, orders, pendingContactPayments, pendingOrderPayments, unassignedOrders, waitingDocs] = await Promise.all([
    prisma.contactRequest.findMany({ where: { status: { not: "CLOSED" }, ...orgFilter }, orderBy: { updatedAt: "asc" }, take: 50, include: CONTACT_OPERATIONS_INCLUDE }),
    prisma.order.findMany({ where: { status: { notIn: ["COMPLETED", "CANCELLED", "REJECTED"] }, ...orgFilter }, orderBy: { updatedAt: "asc" }, take: 50, include: { customer: { select: { fullName: true, phone: true } }, assignedUser: { select: { id: true, fullName: true } }, items: { include: { service: { select: { id: true, name: true } } }, take: 1 }, payments: { where: { reviewStatus: "PENDING" }, orderBy: [{createdAt:"asc"}, {id:"asc"}], select: { id: true, amount: true, currency: true, createdByUserId: true } } } }),
    prisma.contactRequest.count({ where: { paymentStatus: "UNDER_REVIEW", ...orgFilter } }),
    prisma.payment.count({ where: { reviewStatus: "PENDING", ...orderOrgFilter } }),
    prisma.order.count({ where: { assignedUserId: null, status: { notIn: ["COMPLETED", "CANCELLED", "REJECTED"] }, ...orgFilter } }),
    prisma.order.count({ where: { status: "WAITING_DOCUMENTS", ...orgFilter } }),
  ]);
  // Every payment waiting for review is listed, however recent: the 50
  // stalest open records above would otherwise hide a fresh receipt from
  // the payment-review screen on a busy day.
  const [reviewRequests, reviewOrders] = await Promise.all([
    prisma.contactRequest.findMany({ where: { status: { not: "CLOSED" }, paymentStatus: "UNDER_REVIEW", ...orgFilter }, orderBy: { updatedAt: "asc" }, take: 200, include: CONTACT_OPERATIONS_INCLUDE }),
    prisma.order.findMany({ where: { status: { notIn: ["COMPLETED", "CANCELLED", "REJECTED"] }, payments: { some: { reviewStatus: "PENDING" } }, ...orgFilter }, orderBy: { updatedAt: "asc" }, take: 200, include: { customer: { select: { fullName: true, phone: true } }, assignedUser: { select: { id: true, fullName: true } }, items: { include: { service: { select: { id: true, name: true } } }, take: 1 }, payments: { where: { reviewStatus: "PENDING" }, orderBy: [{createdAt:"asc"}, {id:"asc"}], select: { id: true, amount: true, currency: true, createdByUserId: true } } } }),
  ]);
  for (const request of reviewRequests) if (!contactRequests.some((r) => r.id === request.id)) contactRequests.push(request);
  for (const order of reviewOrders) if (!orders.some((o) => o.id === order.id)) orders.push(order);

  const now = Date.now();
  const stalledHours = 24;
  const contactItems = contactRequests.map((request) => ({ source: "contact_request", id: request.id, reference: request.id, customerName: request.name, phone: request.phone, service: request.service || "استفسار", status: request.status, paymentStatus: request.paymentStatus, amount: request.invoice?.amount ?? null, currency: request.invoice?.currency ?? null, updatedAt: request.updatedAt, ageHours: Math.floor((now - new Date(request.updatedAt).getTime()) / 3600000), nextAction: contactNextAction(request), hasPaymentUnderReview: request.paymentStatus === "UNDER_REVIEW", receiptDocumentId: request.paymentStatus === "UNDER_REVIEW" ? latestReceipt(request)?.id ?? null : null, transferClaim: request.paymentStatus === "UNDER_REVIEW" ? transferClaim(latestReceipt(request)) : null, needsConfirmReason: request.paymentStatus === "UNDER_REVIEW" && !hasCurrentReceipt(request) }));
  // A submitter's own pending item must not hide another staff member's submission.
  for (const order of orders) {
    order.payments.sort((a,b) => Number(a.createdByUserId === viewerId) - Number(b.createdByUserId === viewerId));
  }
  const orderItems = orders.map((order) => ({ source: "order", id: order.id, reference: order.orderNumber, customerName: order.customer?.fullName || "بدون اسم", phone: order.customer?.phone || "", service: order.items?.[0]?.service?.name || "طلب", serviceId: order.items?.[0]?.service?.id || null, status: order.status, paymentStatus: order.paymentStatus, amount: order.totalAmount, currency: order.currency, updatedAt: order.updatedAt, assignedUser: order.assignedUser?.fullName || null, assignedUserId: order.assignedUserId || null, ageHours: Math.floor((now - new Date(order.updatedAt).getTime()) / 3600000), nextAction: orderNextAction(order), hasPaymentUnderReview: order.payments.length > 0, pendingPayment: order.payments[0] ? { id: order.payments[0].id, amount: order.payments[0].amount, currency: order.payments[0].currency, ownSubmission: Boolean(viewerId && viewerId === order.payments[0].createdByUserId), count: order.payments.length } : null }));
  const items = [...contactItems, ...orderItems].sort((a, b) => new Date(a.updatedAt).getTime() - new Date(b.updatedAt).getTime());
  const stalled = items.filter((item) => item.ageHours >= stalledHours).length;
  const reviewItems = items.filter((item) => item.hasPaymentUnderReview);
  const otherItems = items.filter((item) => !item.hasPaymentUnderReview).slice(0, 80);
  return { queues: { newRequests: contactRequests.filter((r) => r.status === "NEW").length, waitingPaymentReview: pendingContactPayments + pendingOrderPayments, unassignedOrders, waitingDocuments: waitingDocs, waitingCustomer: contactRequests.filter((r) => contactNextAction(r).key === "CUSTOMER_DECISION").length, readyToDeliver: contactRequests.filter((r) => ["START_EXECUTION", "DELIVER"].includes(contactNextAction(r).key)).length, stalled }, items: [...reviewItems, ...otherItems] };
}

export async function getDashboardSummary(organizationId) {
  const orgFilter = organizationId ? { organizationId } : {};
  const orderOrgFilter = organizationId ? { order: { organizationId } } : {};
  const now = new Date();
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const startWeek = new Date(startToday); startWeek.setDate(startWeek.getDate() - 6);
  const startMonth = new Date(now.getFullYear(), now.getMonth(), 1);
  const [todayOrders, weekOrders, monthOrders, todayPayments, weekPayments, monthPayments, openRequests] = await Promise.all([
    prisma.order.count({ where: { createdAt: { gte: startToday }, ...orgFilter } }),
    prisma.order.count({ where: { createdAt: { gte: startWeek }, ...orgFilter } }),
    prisma.order.count({ where: { createdAt: { gte: startMonth }, ...orgFilter } }),
        // Only PAID counts as actually collected — a payment awaiting
        // review (status stays UNPAID until confirmed, see
        // payments.service.js) must not inflate "paid" before staff have
        // actually confirmed it, same fix as recalculateOrderPaymentStatus.
        // Grouped by currency: amounts in different currencies are never
        // added together. Refunds (kind REFUND) are not money collected.
        prisma.payment.groupBy({ by: ["currency"], where: { createdAt: { gte: startToday }, status: "PAID", kind: "PAYMENT", ...orderOrgFilter }, _sum: { amount: true } }),
        prisma.payment.groupBy({ by: ["currency"], where: { createdAt: { gte: startWeek }, status: "PAID", kind: "PAYMENT", ...orderOrgFilter }, _sum: { amount: true } }),
        prisma.payment.groupBy({ by: ["currency"], where: { createdAt: { gte: startMonth }, status: "PAID", kind: "PAYMENT", ...orderOrgFilter }, _sum: { amount: true } }),
    prisma.contactRequest.count({ where: { status: { not: "CLOSED" }, ...orgFilter } }),
  ]);
  // `paid` stays a single number only when one currency is involved (its
  // currency in `paidCurrency`); with several it is null and `paidByCurrency`
  // carries the amounts.
  const period = (orders, groups) => {
    const paidByCurrency = groups.map((g) => ({ currency: g.currency, amount: g._sum.amount || 0 }));
    return {
      orders,
      paid: paidByCurrency.length > 1 ? null : paidByCurrency[0]?.amount || 0,
      paidCurrency: paidByCurrency.length === 1 ? paidByCurrency[0].currency : null,
      paidByCurrency,
    };
  };
  return { periods: { today: period(todayOrders, todayPayments), last7Days: period(weekOrders, weekPayments), month: period(monthOrders, monthPayments) }, openContactRequests: openRequests, profit: null, profitNote: "لا يتم احتساب الربح حتى تتوفر تكلفة المورد الفعلية للطلب." };
}
