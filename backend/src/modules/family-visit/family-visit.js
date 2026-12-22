// The family visit's application form, prices and paid extras.
import prisma from "../../config/database.js";
import { registerApplicationForm } from "../application-forms/application-forms.js";
import { registerPriceCalculator } from "../contact-request-pricing/fixed-price.js";
import { registerAddon } from "../service-addons/addon-kinds.js";
import { definePriceCodes } from "../service-prices/price-codes.js";
import { fallbackPrice, loadPrices, pickPrice } from "../service-prices/service-prices.service.js";
import { FAMILY_VISIT, FAMILY_VISIT_CODE, ageOn, evidenceFor, familyVisitSetting } from "./family-visit-rules.js";
import { workingCalendar } from "../working-calendar/working-calendar.settings.js";
import { familyVisitView } from "./family-visit-view.js";
import { centersSetting } from "./biometric-centers.js";

export const FAMILY_VISIT_PRICE = "FAMILY_VISIT";
export const NO_SHOW_PRICE = "FAMILY_VISIT_NO_SHOW";
export const APPOINTMENT_CHANGE_PRICE = "FAMILY_VISIT_APPOINTMENT_CHANGE";
export const ASSISTANCE_PRICE = "FAMILY_VISIT_ASSISTANCE";
export const NO_SHOW_ADDON = "FV_NO_SHOW";
export const CHANGE_ADDON = "FV_APPOINTMENT_CHANGE";
export const ASSISTANCE_ADDON = "FV_ASSISTANCE";

definePriceCodes({
  [FAMILY_VISIT_PRICE]: { label: "الزيارة العائلية للسعودية", unit: "PER_TRAVELER", byAge: true, defaultCurrency: "SAR", note: "حدّد سعر كل فئة عمرية. من عمره بلا سعر يُسعَّر طلبه بعد المراجعة." },
  [NO_SHOW_PRICE]: { label: "عدم حضور موعد البصمة", unit: "PER_TRAVELER", defaultCurrency: "SAR", fallback: { amount: "285.00", currency: "SAR" }, note: "تُعرض على العميل قبل حجز موعد بديل، ولا تُفرض تلقائيًا." },
  [APPOINTMENT_CHANGE_PRICE]: { label: "تغيير موعد بصمة مؤكد", unit: "PER_TRAVELER", defaultCurrency: "SAR", note: "منفصلة عن رسوم عدم الحضور. بلا سعر: يراجع الموظف الطلب." },
  [ASSISTANCE_PRICE]: { label: "المساعدة في المستندات (زيارة عائلية)", unit: "PER_REQUEST", defaultCurrency: "SDG", variants: { "NATIONAL_NUMBER:OBTAIN": "استخراج الرقم الوطني", "NATIONAL_NUMBER:ATTEST": "توثيق الرقم الوطني", "MARRIAGE_CERTIFICATE:OBTAIN": "استخراج قسيمة الزواج", "MARRIAGE_CERTIFICATE:ATTEST": "توثيق قسيمة الزواج", "OTHER:OBTAIN": "استخراج مستند آخر", "OTHER:ATTEST": "توثيق مستند آخر" }, note: "بلا سعر: يصل العميل عرض من الوكالة." },
});
registerAddon(NO_SHOW_ADDON, { label: "رسوم عدم حضور موعد البصمة", paidMessage: "تأكد سداد رسوم عدم الحضور. يمكنك الآن طلب موعد بصمة جديد." });
registerAddon(CHANGE_ADDON, { label: "رسوم تغيير موعد البصمة", paidMessage: "تأكد سداد رسوم تغيير الموعد، وسيراجع الموظف الموعد المطلوب." });
// Paying starts this work rather than ending it.
registerAddon(ASSISTANCE_ADDON, { label: "المساعدة في المستندات", keepOpen: true, paidMessage: "تأكد سداد خدمة المستند، وبدأت الوكالة العمل عليها." });

/** Assistance prices are kept for the two named documents; the rest share one. */
export const assistanceVariant = (evidenceKey, type) => `${["NATIONAL_NUMBER", "MARRIAGE_CERTIFICATE"].includes(evidenceKey) ? evidenceKey : ["MATERNAL_CHAIN", "WIFE_NATIONAL_NUMBER"].includes(evidenceKey) ? "NATIONAL_NUMBER" : "OTHER"}:${type}`;

const DOCUMENTS = Object.freeze(["fv_invitation", "fv_passport", "fv_photo", "fv_inviter_passport", "fv_inviter_iqama"]);
const factsOf = (values, traveler) => ({ relation: values.relation, inviterIsFather: values.inviter === "FATHER", namesDiffer: values.namesDiffer === "true", birthDate: traveler?.birthDate });

registerApplicationForm(FAMILY_VISIT_CODE, {
  kind: FAMILY_VISIT,
  // Apps installed before this form keep sending the plain request.
  optional: true,
  maxTravelers: 6,
  basics: { passportNo: true, birthDate: true },
  tickets: ["AIR", "SEA"],
  async settings(_code, organizationId) {
    const [rules, biometrics, calendar, rows] = await Promise.all([familyVisitSetting.read(organizationId), centersSetting.read(organizationId), workingCalendar(organizationId), loadPrices(organizationId, [NO_SHOW_PRICE, APPOINTMENT_CHANGE_PRICE, ASSISTANCE_PRICE])]);
    const price = (code, variant = "") => pickPrice(rows.filter((row) => row.code === code), { variant }) || fallbackPrice(code);
    const assistance = Object.fromEntries([...new Set(rows.filter((row) => row.code === ASSISTANCE_PRICE).map((row) => row.variant))].map((variant) => [variant, price(ASSISTANCE_PRICE, variant)]));
    return { rules, biometrics, calendar, centers: biometrics.centers.filter((c) => c.active), prices: { noShow: price(NO_SHOW_PRICE), change: price(APPOINTMENT_CHANGE_PRICE), assistance } };
  },
  view: (context) => familyVisitView(context),
  // This form's own checklist; the older one stays for installed apps.
  requirements: (visaTypeId, select) => prisma.visaRequirement.findMany({ where: { visaTypeId, attachmentType: { in: [...DOCUMENTS] } }, orderBy: { sortOrder: "asc" }, select }),
  fields: ({ settings: { rules, centers } }) => [
    { key: "inviterName", label: "اسم صاحب الدعوة كما في الإقامة", scope: "CASE", type: "TEXT", required: true, maxLength: 120 },
    { key: "center", label: "مركز البصمة المفضل", scope: "CASE", type: "SELECT", required: true, options: centers.map((c) => ({ value: c.id, label: `${c.name} — ${c.city}` })) },
    { key: "relation", label: "صلة الزائر بصاحب الدعوة", scope: "TRAVELER", type: "SELECT", required: true, options: rules.relations.filter((r) => r.active).map((r) => ({ value: r.value, label: r.label })), hint: "الزائر هو … صاحب الدعوة." },
    { key: "inviter", label: "صاحب الدعوة هو", scope: "TRAVELER", type: "SELECT", required: true, showWhen: { relation: "SON_DAUGHTER" }, options: [{ value: "FATHER", label: "الأب" }, { value: "MOTHER", label: "الأم" }] },
    { key: "namesDiffer", label: "هل يختلف كتابة الاسم بين وثائق الزائر وصاحب الدعوة؟", scope: "TRAVELER", type: "YES_NO", required: true, hint: "مثل اختلاف الإملاء أو ترتيب الأسماء. الاختلاف البسيط لا يعني الرفض." },
  ],
  notices: () => [
    "يمكنك إرسال الطلب والدفع مع بقاء بعض مستندات القرابة، وتستكملها من صفحة المتابعة.",
    "الصور المرفوعة للمراجعة الأولية. ما يلزم أصله يُسلَّم في الفرع قبل موعد البصمة.",
    "رسوم الخدمة لا تشمل استخراج المستندات الناقصة أو توثيقها.",
  ],
  // The supporting documents of each visitor, told before sending.
  check({ details, travelers, ctx }) {
    const warnings = details.travelers.flatMap((values, index) => {
      if (!values.relation) return [];
      const { evidence, review } = evidenceFor(ctx.settings.rules, factsOf(values, travelers[index]));
      const who = travelers[index]?.fullName?.trim() || `المسافر ${index + 1}`;
      return [
        ...(evidence.length ? [`${who}: سنحتاج بعد الإرسال إلى ${evidence.map((e) => `${e.label}${e.attestations.length ? ` (موثقة من ${e.attestations.join(" و")})` : ""}`).join("، ")}.`] : []),
        ...(review ? [`${who}: يراجع الموظف إثبات صلة القرابة وقد يطلب مستندًا إضافيًا.`] : []),
      ];
    });
    return { errors: [], warnings };
  },
  // Written with the request, in its transaction.
  async onCreate({ tx, request, application, travelers, organizationId }) {
    const rules = await familyVisitSetting.read(organizationId, tx);
    const rows = request.travelers.flatMap((traveler, index) => evidenceFor(rules, factsOf(application.travelers[index] || {}, travelers[index])).evidence.map((e) => ({
      contactRequestId: request.id, travelerId: traveler.id, key: e.key, label: e.label, reason: e.reason, originalRequired: e.originalRequired,
      attestations: e.attestations.map((authority) => ({ authority, doneAt: null })),
    })));
    if (rows.length) await tx.supportingDocument.createMany({ data: rows });
  },
});

registerPriceCalculator(FAMILY_VISIT_CODE, async ({ data, travelers, organizationId, now, db }) => {
  // The plain request of an older app: the catalog decides, as before.
  if (!data.applicationDetails) return undefined;
  const rows = await loadPrices(organizationId, FAMILY_VISIT_PRICE, { db, at: now });
  const priced = travelers.map((t) => pickPrice(rows, { age: ageOn(t.birthDate) ?? -1, at: now }));
  if (!priced.length || priced.some((row) => !row) || new Set(priced.map((row) => row.currency)).size > 1) return null;
  const bands = [...new Set(priced)];
  return {
    currency: priced[0].currency,
    lines: bands.map((row) => ({ key: FAMILY_VISIT_PRICE, label: `الزيارة العائلية — من ${row.minAge ?? 0}${row.maxAge === null ? " سنة فأكثر" : ` إلى ${row.maxAge} سنة`}`, quantity: priced.filter((p) => p === row).length, unitPrice: row.amount })),
  };
});
