// Umrah travel details (owner brief 2026-12-13, phase 8): for a flight or sea
// package only, staff record the trip the agency arranged — carrier, trip
// number, departure city/place and times, hotels in Makkah and Madinah,
// transport, meeting point, instructions and contact numbers. A visa-only
// request has no travel plan (409). The customer sees the plan in «رحلتي إلى
// الحرمين» (umrah-journey.js); nothing here books anything with a carrier or
// hotel: it is what the agency tells the pilgrims.

import { z } from "zod";
import prisma from "../../config/database.js";
import { auditInTransaction, refuseWith, sendRefusal, withLockedRequest } from "../contact-request-workflow/workflow-lock.js";
import { notifyRequestCustomer } from "../../utils/notifications.js";
import { isUmrahRequest } from "./umrah-delivery.js";
import { umrahObligations } from "./umrah-packages.js";

const text = (max) => z.string().trim().max(max).optional().nullable().transform((value) => (value ? value : null));
const when = z.string().trim().optional().nullable().transform((value, ctx) => {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "invalid date" });
    return z.NEVER;
  }
  return date;
});

const planBody = z.object({
  carrier: text(80),
  tripNumber: text(40),
  departureCity: text(80),
  departurePlace: text(160),
  departureAt: when,
  returnAt: when,
  makkahHotel: text(160),
  madinahHotel: text(160),
  transport: text(160),
  meetingPoint: text(200),
  instructions: text(2000),
  contactNumbers: text(200),
}).strict();

export const TRAVEL_PLAN_FIELDS = Object.freeze(Object.keys(planBody.shape));

export function validateTravelPlan(input) {
  const parsed = planBody.safeParse(input || {});
  if (!parsed.success) {
    return { error: { status: 400, code: "VALIDATION_ERROR", message: "بيانات الرحلة غير صحيحة. راجع الحقول والتواريخ.", details: { fields: parsed.error.issues.map((i) => i.path.join(".")) } } };
  }
  const plan = parsed.data;
  if (plan.departureAt && plan.returnAt && plan.returnAt < plan.departureAt) {
    return { error: { status: 400, code: "RETURN_BEFORE_DEPARTURE", message: "موعد العودة قبل موعد المغادرة." } };
  }
  return { data: plan };
}

/** A flight/sea Umrah request has a travel plan; a visa-only one does not. */
export function travelPlanApplies(request) {
  if (!request || !isUmrahRequest(request) || request.visaTypeId) return false;
  const kind = umrahObligations(request).kind;
  return kind === "AIR" || kind === "SEA";
}

/** What the customer sees: the plan's fields, without who edited it. */
export function travelPlanView(plan) {
  if (!plan) return null;
  const view = Object.fromEntries(TRAVEL_PLAN_FIELDS.map((field) => [field, plan[field] ?? null]));
  return { ...view, updatedAt: plan.updatedAt || null };
}

const NOT_APPLICABLE = { status: 409, code: "TRAVEL_PLAN_NOT_APPLICABLE", message: "تفاصيل الرحلة لباقات الطيران والبحر فقط؛ هذه باقة تأشيرة فقط." };

export async function saveTravelPlan(requestId, input, { userId, organizationId }) {
  const checked = validateTravelPlan(input);
  if (checked.error) return { refusal: checked.error };
  return withLockedRequest(requestId, { organizationId }, async (tx, request) => {
    if (!travelPlanApplies(request)) refuseWith(NOT_APPLICABLE);
    if (request.status === "CLOSED") refuseWith({ status: 409, code: "REQUEST_CLOSED", message: "الطلب مغلق؛ لا تُعدَّل تفاصيل الرحلة." });
    const before = await tx.umrahTravelPlan.findUnique({ where: { contactRequestId: requestId } });
    const data = { ...checked.data, updatedByUserId: userId || null };
    const plan = await tx.umrahTravelPlan.upsert({
      where: { contactRequestId: requestId },
      create: { contactRequestId: requestId, ...data },
      update: data,
    });
    await auditInTransaction(tx, {
      userId, action: "UMRAH_TRAVEL_PLAN_UPDATED", entityId: requestId, organizationId: request.organizationId,
      oldValue: before ? travelPlanView(before) : null,
      newValue: travelPlanView(plan),
    });
    return { plan, request };
  });
}

export async function readTravelPlan(requestId, organizationId) {
  const request = await prisma.contactRequest.findFirst({
    where: { id: requestId, ...(organizationId ? { organizationId } : {}) },
    select: { id: true, service: true, serviceId: true, visaTypeId: true, intakeData: true, serviceRef: { select: { category: true, features: true } }, umrahTravelPlan: true },
  });
  if (!request) return { error: "NOT_FOUND" };
  return { applies: travelPlanApplies(request), plan: travelPlanView(request.umrahTravelPlan) };
}

export async function putTravelPlan(req, res, next) {
  try {
    const result = await saveTravelPlan(req.params.id, req.body || {}, { userId: req.user.id, organizationId: req.user.organizationId });
    if (result.refusal) return sendRefusal(res, result.refusal);
    if (result.error === "NOT_FOUND") return res.status(404).json({ success: false, message: "الطلب غير موجود" });
    await notifyRequestCustomer(result.request, {
      title: "تفاصيل رحلتك",
      message: "أضافت الوكالة تفاصيل رحلة العمرة أو حدّثتها. راجعها في «رحلتي إلى الحرمين».",
      type: "UMRAH_TRAVEL_PLAN",
    }).catch(() => {});
    return res.json({ success: true, data: travelPlanView(result.plan) });
  } catch (error) {
    next(error);
  }
}

export async function getTravelPlan(req, res, next) {
  try {
    const result = await readTravelPlan(req.params.id, req.user.organizationId);
    if (result.error) return res.status(404).json({ success: false, message: "الطلب غير موجود" });
    return res.json({ success: true, data: result });
  } catch (error) {
    next(error);
  }
}
