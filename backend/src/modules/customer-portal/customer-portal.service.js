import { expediteView, withExpedite } from "../request-expedite/request-expedite.service.js";
import { createHash } from "node:crypto";
import { deriveRequestProgress } from "../contact-request-progress/request-progress.js";
import { allowedActions, publishedDeliverables } from "../contact-request-workflow/workflow-policy.js";
import { WORKFLOW_INCLUDE } from "../contact-request-workflow/workflow-lock.js";
import {  } from "../egypt-clearance/egypt-approval-rules.js";
import { buildCustomerChecklist, buildCustomerNextActions } from "../contact-request-tracking/customer-checklist.js";
import { isPaymentOpen } from "../contact-request-tracking/contact-request-tracking.service.js";
import { CUSTOMER_GROUP_SELECT } from "../umrah-groups/umrah-group-schedule.js";
import { publicPrice } from "../payment-settlement/public-price.js";
import { loadSettlement, payableOf } from "../payment-settlement/payment-settlement.service.js";
import prisma from "../../config/database.js";
import { buildPaginationMeta } from "../../utils/pagination.js";
import { getSystemActorId } from "../../utils/systemActor.js";
import { createOrder } from "../orders/orders.service.js";
import { getContactRequestDeliverableFile } from "../contact-request-deliverables/contact-request-deliverables.service.js";
import { confirmReceipt, markCustomerDownload } from "../contact-request-deliverables/receipt.js";
import { createContactRequestDocument } from "../contact-request-documents/contact-request-documents.service.js";
import { COUPON_ERROR_MESSAGES } from "../coupons/coupons.service.js";
import { applicationView, withApplicationContext } from "../application-forms/application-requests.js";
import { flightView } from "../flight-reservations/flight-reservations.service.js";
import { ticketCasesView, withTicketCases } from "../ticket-cases/ticket-cases.service.js";
import { egyptCustomerView, withEgyptOptions } from "../egypt-clearance/egypt-emergency.js";
import { withUmrahTicketServices } from "../umrah/umrah-ticket-services.js";
import { catalogPricing } from "../contact-request-pricing/fixed-price.js";
import { newApplicationRefusal } from "../service-scope/intake-scope.js";
import { guarantorView } from "../umrah/umrah-guarantors.js";
import { isFeatureEnabled } from "../feature-flags/feature-flags.service.js";
import { SERVICE_CATEGORY_FEATURE_FLAGS } from "../feature-flags/feature-flags.constants.js";

const ACTIVE_ORDER_STATUSES = ["NEW", "UNDER_REVIEW", "WAITING_DOCUMENTS", "PAYMENT_PENDING", "PROCESSING", "APPROVED"];

const ORDER_LIST_SELECT = {
  id: true,
  orderNumber: true,
  status: true,
  paymentStatus: true,
  totalAmount: true,
  originalAmount: true,
  discountAmount: true,
  couponCode: true,
  currency: true,
  createdAt: true,
  updatedAt: true,
  items: { select: { id: true, quantity: true, unitPrice: true, total: true, service: { select: { id: true, name: true, category: true } } } },
};

// Every query in this module is scoped to `customerId` taken from the
// authenticated Customer session (req.customer.id, set by
// requireCustomerAuth) — never from a route param or request body — so a
// customer can never read another customer's orders/documents by guessing
// an id (IDOR/BOLA). getMyOrderById below is the one place an id *does*
// come from the URL, and it guards with `customerId` in the `where`
// itself rather than fetching by id and checking ownership after.

export async function getMyOverview(customerId) {
  const activeWhere = { customerId, status: { in: ACTIVE_ORDER_STATUSES } };
  const [recentOrders, activeOrdersCount, attentionOrdersCount, documents, activeRequestsCount, latestOrder, latestRequest] = await Promise.all([
    prisma.order.findMany({ where: { customerId }, orderBy: { createdAt: "desc" }, take: 5, select: ORDER_LIST_SELECT }),
    prisma.order.count({ where: activeWhere }),
    prisma.order.count({ where: { ...activeWhere, items: { some: {} } } }),
    prisma.document.count({ where: { customerId } }),
    prisma.contactRequest.count({ where: { customerId, status: { not: "CLOSED" } } }),
    prisma.order.findFirst({ where: { customerId }, orderBy: { updatedAt: "desc" }, select: { updatedAt: true } }),
    prisma.contactRequest.findFirst({ where: { customerId }, orderBy: { updatedAt: "desc" }, select: { updatedAt: true } }),
  ]);
  const availableCoupons = await countAvailableCoupons(customerId);
  const latestUpdateAt = [latestOrder?.updatedAt, latestRequest?.updatedAt].filter(Boolean).sort((a, b) => b.getTime() - a.getTime())[0] || null;
  return { activeOrdersCount, recentOrders, documentsCount: documents, ordersNeedingAttention: attentionOrdersCount, activeRequestsCount, latestUpdateAt, availableCouponsCount: availableCoupons };
}

export async function listMyOrders(customerId, { page, limit, skip }) {
  const where = { customerId };
  const [data, total] = await Promise.all([
    prisma.order.findMany({ where, orderBy: { createdAt: "desc" }, skip, take: limit, select: ORDER_LIST_SELECT }),
    prisma.order.count({ where }),
  ]);
  return { data, meta: buildPaginationMeta(page, limit, total) };
}

export async function getMyOrderById(customerId, orderId) {
  // customerId is part of the WHERE, not a post-fetch check: a mismatched
  // id returns null exactly like a nonexistent one, so this endpoint can
  // never distinguish "not yours" from "doesn't exist" to the caller.
  return prisma.order.findFirst({
    where: { id: orderId, customerId },
    include: {
      items: { include: { service: true } },
      documents: true,
      payments: { select: { id: true, amount: true, currency: true, paymentMethod: true, status: true, paidAt: true, createdAt: true } },
      history: { orderBy: { changedAt: "desc" } },
    },
  });
}

export async function listMyDocuments(customerId) {
  return prisma.document.findMany({
    where: { customerId },
    orderBy: { createdAt: "desc" },
    select: { id: true, type: true, fileName: true, mimeType: true, sizeBytes: true, createdAt: true, orderId: true, order: { select: { orderNumber: true } } },
  });
}

async function countAvailableCoupons(customerId) {
  const { available } = await listMyCoupons(customerId);
  return available.length;
}

// Not a security boundary (coupon codes still have to pass
// validateCouponForCustomer at redemption time), just a dashboard
// convenience: a coupon restricted to a different customer is excluded
// entirely rather than shown-then-rejected, so a customer only ever sees
// coupons that are actually theirs to try.
export async function listMyCoupons(customerId) {
  const now = new Date();
  const visibleWhere = { archived: false, OR: [{ customerId: null }, { customerId }] };

  const [candidates, usages, priorOrderCount] = await Promise.all([
    prisma.coupon.findMany({
      where: visibleWhere,
      include: { service: { select: { id: true, name: true } }, visaType: { select: { id: true, name: true } } },
      orderBy: { createdAt: "desc" },
    }),
    prisma.couponUsage.findMany({ where: { customerId }, select: { couponId: true } }),
    prisma.order.count({ where: { customerId } }),
  ]);

  const usedCouponIds = new Set(usages.map((usage) => usage.couponId));
  const usageCountByCoupon = new Map();
  for (const usage of usages) usageCountByCoupon.set(usage.couponId, (usageCountByCoupon.get(usage.couponId) || 0) + 1);

  const available = [];
  const used = [];
  const expired = [];

  for (const coupon of candidates) {
    const isExpired = coupon.expiryDate && coupon.expiryDate < now;
    const notStarted = coupon.startDate && coupon.startDate > now;
    const myUsageCount = usageCountByCoupon.get(coupon.id) || 0;
    const perCustomerExhausted = coupon.usageLimitPerCustomer !== null && myUsageCount >= coupon.usageLimitPerCustomer;
    const ineligibleNewCustomerOnly = coupon.newCustomersOnly && priorOrderCount > 0;

    const summary = {
      code: coupon.code,
      description: coupon.description,
      discountType: coupon.discountType,
      discountValue: Number(coupon.discountValue),
      expiryDate: coupon.expiryDate,
      minOrderAmount: coupon.minOrderAmount ? Number(coupon.minOrderAmount) : null,
      service: coupon.service,
      visaType: coupon.visaType,
    };

    if (isExpired) {
      expired.push(summary);
    } else if (usedCouponIds.has(coupon.id) && perCustomerExhausted) {
      used.push(summary);
    } else if (coupon.active && !notStarted && !perCustomerExhausted && !ineligibleNewCustomerOnly) {
      available.push(summary);
    }
  }

  return { available, used, expired };
}

export async function createSelfOrder(customerId, { serviceId, visaTypeId, quantity = 1, couponCode, submissionKey, acceptedTotal, acceptedCurrency }) {
  const normalizedCoupon = couponCode?.trim().toUpperCase() || null;
  const fingerprint = createHash("sha256").update(JSON.stringify({
    serviceId, visaTypeId: visaTypeId || null, quantity, couponCode: normalizedCoupon,
    acceptedTotal: acceptedTotal ?? null, acceptedCurrency: acceptedCurrency ?? null,
  })).digest("hex");
  try {
    return await prisma.$transaction(async (tx) => {
      // Serialize this customer's submissions across workers. A retry checks
      // the durable identity before reading today's catalog or using a coupon.
      await tx.$queryRaw`SELECT id FROM "Customer" WHERE id = ${customerId} FOR UPDATE`;
      if (submissionKey) {
        const previous = await tx.order.findUnique({
          where: { customerId_selfSubmissionKey: { customerId, selfSubmissionKey: submissionKey } },
          include: { items: { include: { service: true } }, history: true },
        });
        if (previous) {
          if (previous.selfSubmissionFingerprint !== fingerprint) return { error: "IDEMPOTENCY_CONFLICT" };
          return { order: previous, replayed: true };
        }
      }

      // FOR SHARE conflicts with ordinary catalog UPDATEs, including price,
      // currency, mode and active changes. Read only AFTER acquiring each lock;
      // hold both selected rows through order/coupon/notification commit.
      await tx.$queryRaw`SELECT id FROM "Service" WHERE id = ${serviceId} FOR SHARE`;
      if (visaTypeId) await tx.$queryRaw`SELECT id FROM "VisaType" WHERE id = ${visaTypeId} FOR SHARE`;
      // The existing scope policy governs NEW orders. An owned committed
      // attempt can still be recovered after the service has been withdrawn.
      const scopeRefusal = await newApplicationRefusal({ serviceId, visaTypeId }, { db: tx });
      if (scopeRefusal) return scopeRefusal;
      const service = await tx.service.findUnique({ where: { id: serviceId } });
      if (!service || !service.active) return { error: "SERVICE_NOT_FOUND" };
      // Same category gate as contact-request intake (HOTEL_SEARCH, SECURITY_APPROVAL),
      // also under PUBLIC_INTAKE_SCOPE=ALL: a switched-off capability never gets a new order.
      const flagKey = SERVICE_CATEGORY_FEATURE_FLAGS[service.category];
      if (flagKey) {
        // Ported from #223: hold the switch too, so turning a capability off
        // cannot race with a checkout that has already passed the check.
        await tx.$queryRaw`SELECT key FROM "FeatureFlag" WHERE key = ${flagKey} FOR SHARE`;
        if (!(await isFeatureEnabled(flagKey, tx))) return { error: "FEATURE_DISABLED" };
      }
      let priceItem = service;
      if (visaTypeId) {
        const visa = await tx.visaType.findUnique({ where: { id: visaTypeId } });
        if (!visa || !visa.active || visa.serviceId !== serviceId) return { error: "VISA_TYPE_NOT_FOUND" };
        priceItem = visa;
      }

      // Narrow port of #215 / 4ab206f7: a QUOTE amount is never a checkout
      // price, even when nonzero. The selected linked visa owns its pricing.
      const pricing = catalogPricing(priceItem);
      if (pricing.mode !== "FIXED") return { error: "SERVICE_REQUIRES_INTAKE", details: {
        serviceId: service.id, code: service.code, category: service.category, pricingMode: "QUOTE",
        ...(visaTypeId ? { visaTypeId } : {}),
      } };
      if (!submissionKey) return { error: "SUBMISSION_KEY_REQUIRED" };
      const total = Math.round(pricing.unitPrice * quantity * 100) / 100;
      const details = { pricingMode: "FIXED", total, currency: pricing.currency, unitPrice: pricing.unitPrice };
      if (acceptedTotal == null || !acceptedCurrency) return { error: "PRICE_CONFIRMATION_REQUIRED", details };
      if (acceptedTotal !== total || acceptedCurrency !== pricing.currency) return { error: "PRICE_CHANGED", details };

      const actorUserId = await getSystemActorId(tx);
      const order = await createOrder({
        customerId,
        currency: pricing.currency,
        items: [{ serviceId, quantity, unitPrice: pricing.unitPrice, discount: 0 }],
        couponCode: normalizedCoupon,
        visaTypeId: visaTypeId || null,
        selfSubmissionKey: submissionKey,
        selfSubmissionFingerprint: fingerprint,
      }, actorUserId, null, tx);
      // Persist confirmation atomically. An ambiguous response/retry must not
      // duplicate it or leave a committed order without its confirmation.
      await tx.notification.create({ data: {
        customerId,
        title: "تم إنشاء طلبك",
        message: `تم إنشاء الطلب ${order.orderNumber} ويمكنك متابعة حالته من حسابك.`,
        type: "ORDER_CREATED",
        orderId: order.id,
      } });
      return { order, replayed: false };
    });
  } catch (error) {
    if (error.statusCode === 400) return { error: "COUPON_ERROR", message: error.message };
    throw error;
  }
}

export { COUPON_ERROR_MESSAGES };

const CUSTOMER_REQUEST_INCLUDE = {
  serviceRef: { select: { id: true, code: true, name: true, category: true, features: true } },
  ferrySchedule: WORKFLOW_INCLUDE.ferrySchedule,
  flightReservation: true,
  visaType: { select: { id: true, code: true, name: true, country: true, category: true } },
  invoice: { select: { id: true, amount: true, currency: true, exchangeRateToSdg: true, amountSdg: true, description: true, lines: true, status: true, version: true, createdAt: true, updatedAt: true, decidedAt: true } },
  offers: { select: { id: true, carrier: true, description: true, amount: true, currency: true, exchangeRateToSdg: true, amountSdg: true, createdAt: true }, orderBy: { createdAt: "desc" } },
  documents: { select: { id: true, label: true, fileName: true, mimeType: true, sizeBytes: true, status: true, reviewNote: true, travelerId: true, guarantorId: true, requirementId: true, supersededAt: true, classification: true, createdAt: true }, orderBy: { createdAt: "desc" } },
  travelers: { select: { id: true, fullName: true, isPrimary: true, sortOrder: true, guarantorId: true, visaState: true, visaStateReason: true, visaFollowUpAt: true, visaNumber: true, visaIssuedAt: true, tripCarrier: true, tripNumber: true, tripBookingRef: true, tripFrom: true, tripTo: true, tripDepartureAt: true, tripReturnAt: true }, orderBy: { sortOrder: "asc" } },
  guarantors: { select: { id: true, fullName: true, phone: true, iqamaNumber: true, iqamaExpiry: true, sortOrder: true }, orderBy: { sortOrder: "asc" } },
  refunds: { select: { amount: true, currency: true, createdAt: true }, orderBy: { createdAt: "asc" } },
  supportingDocuments: { orderBy: { createdAt: "asc" } },
  biometricAppointments: { orderBy: { createdAt: "desc" } },
  umrahTravelPlan: true,
  umrahGroup: { select: CUSTOMER_GROUP_SELECT },
  // For the completion policy only (Egypt travel tasks); not returned.
  tasks: { where: { status: "OPEN", source: "SYSTEM" }, select: { id: true, title: true, status: true, source: true, systemKey: true } },
  // Drafts are filtered out in toCustomerRequest (publishedAt null).
  deliverables: { select: { id: true, kind: true, version: true, issuedOn: true, validUntil: true, supersededAt: true, label: true, fileName: true, mimeType: true, sizeBytes: true, publishedAt: true, travelerIds: true, ticketNumber: true, firstDownloadedAt: true, customerConfirmedAt: true, createdAt: true }, orderBy: { createdAt: "desc" } },
  // Egypt approval: the linked flight inquiry's tickets and the paid receipt.
  linkedRequests: WORKFLOW_INCLUDE.linkedRequests,
  paymentReceipt: { select: { receiptNo: true, pdfStatus: true, amount: true, currency: true } },
};

function getRequestNextAction(request) {
  if (request.outcome === "COMPLETED") return "طلبك مكتمل ولا يوجد إجراء مطلوب منك حاليًا.";
  if (request.outcome === "REJECTED" || request.outcome === "CANCELLED") return "راجع الملاحظة الظاهرة وتواصل مع الدعم عند الحاجة.";
  if (request.documents.some((document) => document.status === "REJECTED")) return "راجع ملاحظة المستند المرفوض وأعد رفعه من صفحة الطلب.";
  if (request.paymentStatus === "UNDER_REVIEW") return "تم استلام إثبات التحويل، وسيراجعه فريقنا.";
  if (request.paymentStatus === "AWAITING_TRANSFER") return "أكمل التحويل وفق تعليمات الدفع الظاهرة في طلبك.";
  if (request.invoice?.status === "PENDING") return "راجع الفاتورة واتخذ الإجراء المطلوب.";
  if (request.offers.length > 0 && !request.selectedOfferId) return "راجع العروض المتاحة واختر العرض المناسب.";
  if (request.documents.some((document) => document.status === "PENDING")) return "انتظر مراجعة المستندات المرفوعة.";
  return "سنخبرك عند الحاجة إلى إجراء جديد.";
}

function toCustomerRequest(request) {
  const checklist = buildCustomerChecklist(request);
  const progress = deriveRequestProgress(request);
  return {
    progress,
    statusLabel: progress.label,
    allowedActions: allowedActions(request, { audience: "customer" }),
    checklist,
    nextActions: buildCustomerNextActions(request, checklist),
    id: request.id,
    requestNumber: request.id,
    service: request.serviceRef || (request.service ? { name: request.service, category: null } : null),
    visaType: request.visaType,
    status: request.status,
    outcome: request.outcome,
    paymentStatus: request.paymentStatus,
    paymentRejection: request.paymentStatus === "AWAITING_TRANSFER" && request.paymentRejectionReason ? { reason: request.paymentRejectionReason, at: request.paymentRejectedAt } : null,
    travelers: request.travelers,
    guarantors: (request.guarantors || []).map((g) => guarantorView(g, request.travelers || [])),
    createdAt: request.createdAt,
    updatedAt: request.updatedAt,
    latestUpdateAt: request.updatedAt,
    nextAction: getRequestNextAction(request),
    notes: request.outcomeNote || null,
    invoice: publicPrice(request.invoice),
    offers: (request.offers || []).map(publicPrice),
    officialInvoice: request.paymentReceipt ? { number: request.paymentReceipt.receiptNo, ready: request.paymentReceipt.pdfStatus === "READY" } : null,
    selectedOfferId: request.selectedOfferId,
    documents: request.documents,
    deliverables: publishedDeliverables(request),
    application: applicationView(request),
      ticketCases: ticketCasesView(request),
      flight: flightView(request),
    expedite: expediteView(request, progress),
      egypt: egyptCustomerView(request, { receipt: request.paymentReceipt }),
  };
}

export async function listMyRequests(customerId, { page, limit, skip }) {
  const where = { customerId };
  const [requests, total] = await Promise.all([
    prisma.contactRequest.findMany({ where, orderBy: { createdAt: "desc" }, skip, take: limit, include: CUSTOMER_REQUEST_INCLUDE }),
    prisma.contactRequest.count({ where }),
  ]);
  return { data: (await withExpedite(await withApplicationContext(await withTicketCases(await withEgyptOptions(await withUmrahTicketServices(requests)))))).map(toCustomerRequest), meta: buildPaginationMeta(page, limit, total) };
}

// The request history a customer sees, in their words.
const CUSTOMER_TIMELINE = Object.freeze({
  CONTACT_REQUEST_RECEIVED: "تم استلام طلبك",
  CONTACT_REQUEST_STATUS_CHANGED: "تم تحديث حالة الطلب",
  CONTACT_REQUEST_DOCUMENT_UPLOADED: "تم رفع مستند",
  CONTACT_REQUEST_DOCUMENT_REVIEWED: "تمت مراجعة مستند",
  CONTACT_REQUEST_INVOICE_SET: "تم إرسال السعر من الوكالة",
  CONTACT_REQUEST_INVOICE_APPROVED: "تمت الموافقة على السعر",
  CONTACT_REQUEST_INVOICE_REJECTED: "تم رفض السعر",
  CONTACT_REQUEST_OFFER_ADDED: "تمت إضافة عرض جديد",
  CONTACT_REQUEST_OFFER_SELECTED: "تم اختيار عرض",
  CONTACT_REQUEST_PAYMENT_RECEIPT_UPLOADED: "تم رفع إثبات الدفع",
  CONTACT_REQUEST_PAYMENT_CONFIRMED: "تم تأكيد الدفع",
  CONTACT_REQUEST_PAYMENT_REJECTED: "تم رفض إيصال الدفع",
  CONTACT_REQUEST_EXECUTION_STARTED: "بدأ تنفيذ طلبك",
  CONTACT_REQUEST_TRANSFER_MARKED_SENT: "تم إعلام الوكالة بالتحويل",
  CONTACT_REQUEST_DELIVERABLE_UPLOADED: "تم رفع ملف نهائي",
  CONTACT_REQUEST_AUTO_COMPLETED: "تم إكمال الطلب",
  EGYPT_CLEARANCE_TRAVEL_PLAN_UPDATED: "تم حفظ بيانات السفر",
  REQUEST_EXPEDITE_REQUESTED: "طلبت تسريع الطلب",
});

export async function getMyRequestById(customerId, requestId) {
  const request = await prisma.contactRequest.findFirst({ where: { id: requestId, customerId }, include: CUSTOMER_REQUEST_INCLUDE });
  if (!request) return null;
  const timeline = await prisma.activityLog.findMany({
    // Only what happened for the customer: assignments, priorities, notes and
    // other internal actions are never sent.
    where: { entity: "ContactRequest", entityId: requestId, action: { in: Object.keys(CUSTOMER_TIMELINE) } },
    orderBy: { createdAt: "asc" },
    select: { action: true, createdAt: true },
  });
  // How an open payment may be settled (same options as phone tracking).
  const settlement = request.paymentStatus === "AWAITING_TRANSFER" && isPaymentOpen(request)
    ? await loadSettlement(prisma, payableOf(request), await prisma.contactRequestDocument.findMany({ where: { contactRequestId: requestId, classification: "FINANCIAL_DOCUMENT" }, select: { classification: true, paymentSettlement: true } }))
    : { options: [], rate: null };
  const [withServices] = await withExpedite(await withApplicationContext(await withTicketCases(await withEgyptOptions(await withUmrahTicketServices([request])))));
  return { ...toCustomerRequest(withServices), timeline: timeline.map((entry) => ({ ...entry, label: CUSTOMER_TIMELINE[entry.action] })), paymentSettlementOptions: settlement.options, paymentRate: settlement.rate };
}

export async function uploadMyRequestDocument(customerId, requestId, { label, file, requirementId, travelerId, guarantorId, quality }) {
  const request = await prisma.contactRequest.findFirst({ where: { id: requestId, customerId }, select: { id: true } });
  if (!request) return { error: "NOT_FOUND" };
  return createContactRequestDocument(requestId, { label, file, requirementId, travelerId, guarantorId, quality });
}

export async function getMyRequestDeliverableFile(customerId, requestId, deliverableId) {
  const request = await prisma.contactRequest.findFirst({ where: { id: requestId, customerId }, select: { id: true } });
  if (!request) return null;
  const file = await getContactRequestDeliverableFile(requestId, deliverableId, { publishedOnly: true });
  if (file) await markCustomerDownload(deliverableId);
  return file;
}

export function confirmMyRequestDeliverableReceipt(customerId, requestId, deliverableId) {
  return confirmReceipt({ customerId }, requestId, deliverableId, "PORTAL");
}

export { getRequestNextAction };

export async function listMyNotifications(customerId, { page, limit, skip }) {
  const where = { customerId };
  const [data, total, unreadCount] = await Promise.all([
    prisma.notification.findMany({ where, orderBy: { createdAt: "desc" }, skip, take: limit, select: { id: true, title: true, message: true, type: true, orderId: true, contactRequestId: true, requirementId: true, travelerId: true, readAt: true, createdAt: true } }),
    prisma.notification.count({ where }),
    prisma.notification.count({ where: { customerId, readAt: null } }),
  ]);
  return { data, meta: { ...buildPaginationMeta(page, limit, total), unreadCount } };
}

export async function markMyNotificationRead(customerId, notificationId) {
  const notification = await prisma.notification.findFirst({ where: { id: notificationId, customerId }, select: { id: true } });
  if (!notification) return null;
  return prisma.notification.update({ where: { id: notificationId }, data: { readAt: new Date() }, select: { id: true, title: true, message: true, type: true, orderId: true, contactRequestId: true, requirementId: true, travelerId: true, readAt: true, createdAt: true } });
}
