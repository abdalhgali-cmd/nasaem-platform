// Ethiopia, Uganda and South Sudan (owner brief 2026-12-22, section 12). One
// foundation; each country is its own service with its own price, airports,
// target and — Uganda only — the express option.
import { z } from "zod";
import { convert } from "../../utils/money.js";
import { defineJsonSetting } from "../../utils/json-setting.js";
import { registerApplicationForm } from "../application-forms/application-forms.js";
import { registerPriceCalculator } from "../contact-request-pricing/fixed-price.js";
import { calendarDaysUntil } from "../egypt-clearance/egypt-approval-rules.js";
import { getCurrencyRates } from "../flights/flights.service.js";
import { definePriceCodes } from "../service-prices/price-codes.js";
import { priceFor } from "../service-prices/service-prices.service.js";

export const COUNTRY_VISA = "COUNTRY_VISA";
export const COUNTRIES = Object.freeze({
  "VISA-ETHIOPIA": { key: "ethiopia", name: "إثيوبيا", priceCode: "VISA_ETHIOPIA", airports: ["أديس أبابا (ADD)", "دير داوا (DIR)", "بحر دار (BJR)"] },
  "VISA-UGANDA": { key: "uganda", name: "أوغندا", priceCode: "VISA_UGANDA", expressPriceCode: "VISA_UGANDA_EXPRESS", airports: ["عنتيبي (EBB)"] },
  "VISA-SOUTH-SUDAN": { key: "southSudan", name: "جنوب السودان", priceCode: "VISA_SOUTH_SUDAN", airports: ["جوبا (JUB)"] },
});
export const COUNTRY_VISA_CODES = Object.freeze(Object.keys(COUNTRIES));

definePriceCodes({
  ...Object.fromEntries(Object.values(COUNTRIES).map((c) => [c.priceCode, { label: `تأشيرة ${c.name}`, unit: "PER_TRAVELER", defaultCurrency: "USD" }])),
  VISA_UGANDA_EXPRESS: { label: "الإصدار السريع — تأشيرة أوغندا", unit: "PER_TRAVELER", defaultCurrency: "USD", fallback: { amount: "50.00", currency: "USD" }, note: "رسوم إضافية يختارها العميل. لأوغندا فقط." },
});

const country = z.object({ targetHours: z.number().int().min(24).max(720) }).strict();
export const countryVisaSetting = defineJsonSetting({
  name: "country-visas",
  auditAction: "COUNTRY_VISAS_UPDATED",
  defaults: { ethiopia: { targetHours: 72 }, uganda: { targetHours: 72, expressEnabled: true, expressHours: 24 }, southSudan: { targetHours: 72 } },
  schema: z.object({
    ethiopia: country, southSudan: country,
    uganda: z.object({ targetHours: country.shape.targetHours, expressEnabled: z.boolean(), expressHours: z.number().int().min(12).max(72) }).strict(),
  }).strict(),
  check: (value) => (value.uganda.expressHours < value.uganda.targetHours ? null : { code: "EXPRESS_NOT_FASTER", message: "مدة الإصدار السريع يجب أن تكون أقل من المدة المعتادة." }),
});

const expressOf = ({ code, settings }) => Boolean(COUNTRIES[code].expressPriceCode && settings.expressEnabled);
const isExpress = (details) => details.case.speed === "EXPRESS";

registerApplicationForm(COUNTRY_VISA_CODES, {
  kind: COUNTRY_VISA,
  settings: async (code, organizationId) => (await countryVisaSetting.read(organizationId))[COUNTRIES[code].key],
  fields: (ctx) => [
    { key: "option", label: "ماذا تحتاج؟", scope: "CASE", type: "SELECT", required: true, options: [{ value: "VISA_ONLY", label: "تأشيرة فقط" }, { value: "WITH_FLIGHT", label: "تأشيرة + تذكرة طيران" }] },
    ...(expressOf(ctx) ? [{ key: "speed", label: "سرعة الإصدار", scope: "CASE", type: "SELECT", required: true, options: [{ value: "STANDARD", label: `معتاد — خلال ${ctx.settings.targetHours} ساعة عمل (مستهدف)` }, { value: "EXPRESS", label: `سريع — خلال ${ctx.settings.expressHours} ساعة عمل (مستهدف، حسب التوفر)` }] }] : []),
    { key: "departureCity", label: "مدينة المغادرة", scope: "TRAVELER", type: "TEXT", required: true, shared: true, maxLength: 80 },
    { key: "arrivalAirport", label: "مطار الوصول", scope: "TRAVELER", type: "TEXT", required: true, shared: true, maxLength: 80, suggestions: COUNTRIES[ctx.code].airports },
    { key: "travelDate", label: "تاريخ السفر", scope: "TRAVELER", type: "DATE", required: true, shared: true, minToday: true },
  ],
  notices: ({ settings }) => [
    `نستهدف إنجاز الطلب خلال ${settings.targetHours} ساعة عمل بعد تأكيد السداد واكتمال المستندات. القرار ومدته للجهة المختصة.`,
    "تذكرة الطيران وحجز الفندق اختياريان، ولا يمنع غيابهما إرسال الطلب.",
  ],
  target: (details, { settings }) => (isExpress(details) ? { hours: settings.expressHours, speed: "EXPRESS" } : { hours: settings.targetHours, speed: "STANDARD" }),
  check({ details, target, ctx }) {
    const errors = [];
    const warnings = new Set();
    details.travelers.forEach((traveler, travelerIndex) => {
      if (traveler.travelDate) {
        if (calendarDaysUntil(traveler.travelDate, ctx.now) < 0) errors.push({ key: "travelDate", travelerIndex, message: `المسافر ${travelerIndex + 1} — تاريخ السفر في الماضي.` });
        else if (target.completesAt && new Date(target.completesAt) >= new Date(`${traveler.travelDate}T00:00:00+02:00`)) warnings.add(`موعد السفر ${traveler.travelDate} قريب: الموعد المستهدف للإنجاز ${target.completesAt.slice(0, 10)}. لا نضمن صدور التأشيرة قبله؛ أكّد مع الوكالة قبل شراء التذكرة.`);
      }
      const airport = traveler.arrivalAirport?.toUpperCase();
      if (airport && !COUNTRIES[ctx.code].airports.some((known) => known.toUpperCase() === airport || known.toUpperCase().includes(airport) || airport.includes(known.split(" (")[0]) || airport.includes(known.slice(-4, -1)))) {
        warnings.add(`تأكد أن مطار الوصول «${traveler.arrivalAirport}» في ${COUNTRIES[ctx.code].name}؛ سيراجعه الموظف.`);
      }
    });
    return { errors, warnings: [...warnings] };
  },
  // A chosen express fee is shown even while the visa itself has no price.
  extras: async (details, travelers, ctx) => {
    if (!isExpress(details)) return [];
    const express = await priceFor(ctx.organizationId, COUNTRIES[ctx.code].expressPriceCode, { at: ctx.now });
    return express ? [{ key: "express", label: "رسوم الإصدار السريع لكل مسافر", amount: String(express.amount), currency: express.currency }] : [];
  },
});

registerPriceCalculator(COUNTRY_VISA_CODES, async ({ item, data, travelers, organizationId, now, db }) => {
  const config = COUNTRIES[item.code];
  const visa = await priceFor(organizationId, config.priceCode, { at: now, db });
  if (!visa) return null;
  const quantity = Math.max(1, travelers.length);
  const lines = [{ key: config.priceCode, label: `تأشيرة ${config.name}`, quantity, unitPrice: visa.amount }];
  if (data.applicationDetails && isExpress(data.applicationDetails)) {
    const express = config.expressPriceCode ? await priceFor(organizationId, config.expressPriceCode, { at: now, db }) : null;
    if (!express) return null;
    const unitPrice = convert(express.amount, express.currency, visa.currency, await getCurrencyRates());
    if (!unitPrice) return { error: "PRICE_UNAVAILABLE" };
    lines.push({ key: config.expressPriceCode, label: "رسوم الإصدار السريع", quantity, unitPrice });
  }
  return { currency: visa.currency, lines };
});
