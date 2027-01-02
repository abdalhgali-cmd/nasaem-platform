// The emergency circular: a paid service the customer chooses explicitly, at
// a price shown first, when less than the standard time is left. It is never
// added by itself, aims for a target and guarantees nothing. When the time is
// too short even for that, the customer can only ask the agency to look.
import { z } from "zod";
import prisma from "../../config/database.js";
import { money, multiply } from "../../utils/money.js";
import { auditInTransaction, refuseWith, sendRefusal, withLockedRequest } from "../contact-request-workflow/workflow-lock.js";
import { notifyAdmins } from "../contact-requests/contact-requests.service.js";
import { registerAddon } from "../service-addons/addon-kinds.js";
import { addonOf, openAddon } from "../service-addons/service-addons.service.js";
import { priceFor } from "../service-prices/service-prices.service.js";
import { OPEN_CHANGE_STATUSES, availableChangeKinds, changeView } from "../service-changes/service-changes.service.js";
import { egyptOverview, isEgyptRequest } from "./egypt-approval-rules.js";
import { CIRCULAR_CHANGE } from "./egypt-circular-change.js";
import { circularTiming } from "./egypt-circular-timing.js";
import { EGYPT_PAYMENT_NOTICE, EMERGENCY_PRICE, approvalValidity, egyptTerms } from "./egypt-terms.js";

export const EMERGENCY_ADDON = "EGYPT_EMERGENCY";

const tripRef = (request) => String(request.travelScheduleRevision ?? 0);

registerAddon(EMERGENCY_ADDON, {
  label: "التعميم الطارئ لمصر",
  paidMessage: "تأكد سداد خدمة التعميم الطارئ، وبدأت الوكالة العمل على طلبك بأولوية. المدة مستهدفة وليست مضمونة.",
  async onPaid({ tx, addon, parent, now, userId }) {
    const { emergencyTargetHours } = await egyptTerms(parent.organizationId, tx);
    const emergency = { trip: String(addon.linkKind).split(":")[1], addonId: addon.id, paidAt: now.toISOString(), targetAt: new Date(now.getTime() + emergencyTargetHours * 3_600_000).toISOString() };
    await tx.contactRequest.update({ where: { id: parent.id }, data: { priority: "URGENT", dueAt: new Date(emergency.targetAt), intakeData: { ...(parent.intakeData || {}), egyptEmergency: emergency } } });
    await auditInTransaction(tx, { userId, action: "EGYPT_EMERGENCY_STARTED", entityId: parent.id, organizationId: parent.organizationId, newValue: emergency });
  },
});

// What the emergency would cost now, and whether it can be chosen.
export function emergencyView(request, { terms, price }, now = new Date()) {
  const timing = circularTiming(request, terms, now);
  // One emergency per trip date: a moved trip needs its own explicit choice.
  const addon = addonOf(request, EMERGENCY_ADDON, tripRef(request));
  const count = Math.max(1, request.travelers?.length || 1);
  const stored = request.intakeData?.egyptEmergency?.trip === tripRef(request) ? request.intakeData.egyptEmergency : {};
  const review = stored.reviewRequestedAt || null;
  const state = addon ? (addon.paymentStatus === "CONFIRMED" ? "PAID" : "AWAITING_PAYMENT")
    : timing.state === "EMERGENCY" && timing.preparationComplete && price ? "AVAILABLE"
      : timing.state === "REVIEW" ? (review ? "REVIEW_REQUESTED" : "NEEDS_REVIEW") : "NONE";
  return {
    state, hoursLeft: timing.hoursLeft, standardHours: terms.circularLeadHours, targetHours: terms.emergencyTargetHours,
    price: price ? { perTraveler: String(money(price.amount)), travelers: count, total: String(multiply(price.amount, count)), currency: price.currency } : null,
    addonRequestId: addon?.id || null, targetAt: stored.targetAt || null,
  };
}

/** Terms, price and open change of each Egypt request, for the customer and staff views. */
export async function withEgyptOptions(requests, db = prisma) {
  const own = requests.filter(isEgyptRequest);
  if (!own.length) return requests;
  const [terms, price, changes] = await Promise.all([
    egyptTerms(own[0].organizationId, db), priceFor(own[0].organizationId, EMERGENCY_PRICE, { db }),
    db.serviceChangeRequest.findMany({ where: { contactRequestId: { in: own.map((r) => r.id) } }, orderBy: { createdAt: "desc" } }),
  ]);
  return requests.map((request) => (isEgyptRequest(request) ? { ...request, egyptOptions: { terms, price, changes: changes.filter((c) => c.contactRequestId === request.id) } } : request));
}

const body = z.union([
  z.object({ acceptedTotal: z.union([z.number(), z.string()]), acceptedCurrency: z.string().trim().length(3), acceptFee: z.literal(true) }).strict(),
  z.object({ review: z.literal(true) }).strict(),
]);

export async function requestEmergency(requestId, scope, input, now = new Date()) {
  const result = await withLockedRequest(requestId, scope, async (tx, request) => {
    if (!isEgyptRequest(request)) refuseWith({ status: 409, code: "WRONG_SERVICE", message: "هذا الإجراء خاص بطلبات الموافقة الأمنية لمصر." });
    const view = emergencyView(request, { terms: await egyptTerms(request.organizationId, tx), price: await priceFor(request.organizationId, EMERGENCY_PRICE, { db: tx, at: now }) }, now);
    if (view.addonRequestId) return { request, addonId: view.addonRequestId, created: false };
    if (input.review) {
      if (view.state === "REVIEW_REQUESTED") return { request, review: true, created: false };
      if (view.state !== "NEEDS_REVIEW") refuseWith({ status: 409, code: "REVIEW_NOT_NEEDED", message: "لا يحتاج موعدك إلى مراجعة خاصة الآن؛ حدّث الصفحة." });
      await tx.contactRequest.update({ where: { id: requestId }, data: { priority: "URGENT", intakeData: { ...(request.intakeData || {}), egyptEmergency: { trip: tripRef(request), reviewRequestedAt: now.toISOString() } } } });
      await auditInTransaction(tx, { action: "EGYPT_SHORT_NOTICE_REVIEW_REQUESTED", entityId: requestId, organizationId: request.organizationId, newValue: { hoursLeft: view.hoursLeft } });
      return { request, review: true, created: true };
    }
    if (view.state === "NEEDS_REVIEW" || view.state === "REVIEW_REQUESTED") refuseWith({ status: 409, code: "EMERGENCY_NEEDS_REVIEW", message: "الوقت المتبقي أقصر من مدة الخدمة الطارئة. اطلب مراجعة الوكالة قبل أي دفع." });
    if (view.state !== "AVAILABLE") refuseWith({ status: 409, code: "EMERGENCY_NOT_AVAILABLE", message: "الخدمة الطارئة غير متاحة لهذا الطلب الآن. تأكد من اكتمال بيانات السفر وحدّث الصفحة." });
    const opened = await openAddon(tx, request, {
      kind: EMERGENCY_ADDON, ref: tripRef(request), label: "التعميم الطارئ لمصر", currency: view.price.currency, accepted: { total: input.acceptedTotal, currency: input.acceptedCurrency },
      lines: [{ key: EMERGENCY_PRICE, label: "التعميم الطارئ (لكل مسافر)", quantity: view.price.travelers, unitPrice: view.price.perTraveler }],
    });
    if (opened.refusal) refuseWith(opened.refusal);
    return { request, addonId: opened.addon.id, created: opened.created };
  });
  if (result.created) {
    await notifyAdmins({
      organizationId: result.request.organizationId, contactRequestId: requestId, alsoRoles: ["EMPLOYEE"], type: "EGYPT_EMERGENCY",
      title: result.review ? "موعد سفر قريب جدًا يحتاج مراجعة" : "اختار عميل التعميم الطارئ",
      message: result.review ? `طلب ${result.request.name} مراجعة موعد سفره القريب (${requestId}).` : `اختار ${result.request.name} التعميم الطارئ، بانتظار السداد (${result.addonId}).`,
    });
  }
  return result;
}

export function emergencyHandler(scopeOf) {
  return async (req, res, next) => {
    try {
      const parsed = body.safeParse(req.body || {});
      if (!parsed.success) return res.status(400).json({ success: false, code: "VALIDATION_ERROR", message: "وافق على الرسوم الظاهرة قبل المتابعة." });
      const result = await requestEmergency(req.params.id, scopeOf(req), parsed.data);
      if (result.refusal) return sendRefusal(res, result.refusal);
      if (result.error) return res.status(404).json({ success: false, message: "الطلب غير موجود" });
      return res.status(result.created ? 201 : 200).json({ success: true, data: { addonRequestId: result.addonId || null, reviewRequested: Boolean(result.review) } });
    } catch (error) {
      next(error);
    }
  };
}

/** What the customer sees of an Egypt request (the journey plus its terms). */
export function egyptCustomerView(request, { receipt = null } = {}) {
  const overview = egyptOverview(request, { receipt });
  const options = request.egyptOptions;
  if (!overview || !options) return overview;
  const [available] = availableChangeKinds(request, { customer: true }).filter((entry) => entry.kind === CIRCULAR_CHANGE);
  const open = options.changes.some((change) => OPEN_CHANGE_STATUSES.includes(change.status));
  return {
    ...overview,
    validity: approvalValidity(request),
    emergency: emergencyView(request, options),
    changes: options.changes.map((change) => changeView(change)),
    circularChange: available && !open ? { ...available, freeHours: options.terms.circularLeadHours } : null,
    paymentNotice: EGYPT_PAYMENT_NOTICE,
  };
}
