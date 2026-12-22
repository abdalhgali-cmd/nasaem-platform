// The agency's Egypt terms: how long an approval is valid, how early the
// circular must be submitted, and what the emergency circular aims for.
//
// The validity a customer buys is copied into the request's price record at
// submission (pricingSnapshot.terms). Changing the terms or ending an offer
// afterwards never touches it. It counts from the issue date written on the
// approval — never from the payment.
import { Router } from "express";
import { z } from "zod";
import { requireAuth, requireRole } from "../../middleware/auth.middleware.js";
import { defineJsonSetting, jsonSettingHandlers } from "../../utils/json-setting.js";
import { publicOrganizationId } from "../../utils/publicOrganization.js";
import { definePriceCodes } from "../service-prices/price-codes.js";
import { registerPriceTerms } from "../contact-request-pricing/fixed-price.js";
import { approvalCoverage, dateOnlyString, parseDateOnly, requestTravelDate, todayInKhartoum } from "./egypt-approval-rules.js";
import { EGYPT_CLEARANCE_CODE, EGYPT_CLEARANCE_VARIANTS } from "./egypt-clearance-variants.js";

export const STANDARD_VALIDITY_MONTHS = 3;
const months = z.number().int().min(1).max(24);

export const egyptTermsSetting = defineJsonSetting({
  name: "egypt.terms",
  auditAction: "EGYPT_TERMS_UPDATED",
  defaults: { validityMonths: STANDARD_VALIDITY_MONTHS, promotion: null, circularLeadHours: 72, emergencyTargetHours: 24 },
  schema: z.object({
    validityMonths: months,
    promotion: z.object({ label: z.string().trim().min(2).max(80), validityMonths: months, until: z.string().refine((value) => Boolean(parseDateOnly(value)), "تاريخ غير صحيح") }).strict().nullable(),
    circularLeadHours: z.number().int().min(24).max(336),
    emergencyTargetHours: z.number().int().min(6).max(72),
  }).strict(),
  check: (value) => (value.emergencyTargetHours < value.circularLeadHours ? null : { code: "EMERGENCY_TARGET_INVALID", message: "مدة الطارئ يجب أن تكون أقل من المدة المعتادة." }),
});

export const egyptTerms = (organizationId, db) => egyptTermsSetting.read(organizationId, db);

export const EGYPT_PAYMENT_NOTICE = "رسوم الموافقة الأمنية غير قابلة للاسترداد بعد السداد.";

/** What is sold today. */
export function offeredTerms(terms, today = todayInKhartoum()) {
  const promotion = terms.promotion && terms.promotion.until >= today ? terms.promotion : null;
  return { validityMonths: promotion ? promotion.validityMonths : terms.validityMonths, ...(promotion ? { promotion: promotion.label } : {}) };
}
registerPriceTerms([EGYPT_CLEARANCE_CODE, ...EGYPT_CLEARANCE_VARIANTS.map((variant) => variant.code)], async (organizationId) => offeredTerms(await egyptTerms(organizationId)));

export const EMERGENCY_PRICE = "EGYPT_CIRCULAR_EMERGENCY";
definePriceCodes({
  [EMERGENCY_PRICE]: { label: "التعميم الطارئ لمصر", unit: "PER_TRAVELER", defaultCurrency: "USD", fallback: { amount: "100.00", currency: "USD" }, note: "يختاره العميل صراحةً عندما يبقى أقل من المدة المعتادة قبل السفر. لا يُضاف تلقائيًا أبدًا." },
});

// The last valid day: the same day `count` months later (or that month's last
// day when it is shorter), minus one.
export function addMonths(dateString, count) {
  const parsed = parseDateOnly(dateString);
  if (!parsed) return null;
  const lastDay = new Date(Date.UTC(parsed.year, parsed.month - 1 + count + 1, 0)).getUTCDate();
  return new Date(Date.UTC(parsed.year, parsed.month - 1 + count, Math.min(parsed.day, lastDay))).toISOString().slice(0, 10);
}
const dayBefore = (dateString) => new Date(Date.parse(`${dateString}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

/** Validity of the issued approval, or what was bought while it is not issued. */
export function approvalValidity(request, today = todayInKhartoum()) {
  const bought = request?.pricingSnapshot?.terms?.validityMonths ?? STANDARD_VALIDITY_MONTHS;
  const files = approvalCoverage(request).approvals.filter((file) => file.issuedOn);
  if (!files.length) return { months: bought, startsOn: null, endsOn: null, expired: false, travelAfterExpiry: false };
  // The end written on the document itself wins; several files: the earliest end.
  const [first] = files.map((file) => {
    const startsOn = dateOnlyString(file.issuedOn);
    return { startsOn, endsOn: dateOnlyString(file.validUntil) || dayBefore(addMonths(startsOn, bought)) };
  }).sort((a, b) => a.endsOn.localeCompare(b.endsOn));
  const travelDate = requestTravelDate(request);
  return { months: bought, ...first, expired: first.endsOn < today, travelAfterExpiry: Boolean(travelDate && travelDate > first.endsOn) };
}

const router = Router();
const { get, put } = jsonSettingHandlers(egyptTermsSetting);
// What the intake form says before payment (nothing internal).
router.get("/public", async (req, res, next) => {
  try {
    const terms = await egyptTerms(publicOrganizationId());
    return res.json({ success: true, data: { ...offeredTerms(terms), circularLeadHours: terms.circularLeadHours, paymentNotice: EGYPT_PAYMENT_NOTICE } });
  } catch (error) {
    next(error);
  }
});
router.get("/", requireAuth, requireRole("SUPER_ADMIN", "ADMIN", "EMPLOYEE", "ACCOUNTANT"), get);
router.put("/", requireAuth, requireRole("SUPER_ADMIN", "ADMIN"), put);
export default router;
