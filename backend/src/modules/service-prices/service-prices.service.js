// Dated service prices. Setting a price never edits a row: it closes the one
// in force and starts a new one, so a paid order's price can always be traced
// and a promotion simply ends on its date. PROMO rows win over PRICE rows
// while they last.
import prismaPackage from "@prisma/client";
import prisma from "../../config/database.js";
import { dec } from "../../utils/money.js";
import { priceCode, priceCodes } from "./price-codes.js";

const { Prisma } = prismaPackage;

const ageMatches = (row, age) =>
  (row.minAge === null && row.maxAge === null) || (Number.isInteger(age) && age >= (row.minAge ?? 0) && age <= (row.maxAge ?? 200));
const agesOverlap = (a, b) => (a.minAge ?? 0) <= (b.maxAge ?? 200) && (b.minAge ?? 0) <= (a.maxAge ?? 200);
const sameAges = (a, b) => (a.minAge ?? null) === (b.minAge ?? null) && (a.maxAge ?? null) === (b.maxAge ?? null);

/** The price in force from already loaded rows (promotion first, then newest). */
export function pickPrice(rows, { variant = "", age = null, at = new Date() } = {}) {
  return rows
    .filter((row) => row.variant === variant && row.validFrom <= at && (!row.validTo || row.validTo > at) && ageMatches(row, age))
    .sort((a, b) => (a.kind === b.kind ? b.validFrom - a.validFrom : a.kind === "PROMO" ? -1 : 1))[0] || null;
}

export async function loadPrices(organizationId, codes, { db = prisma, at = new Date() } = {}) {
  return db.servicePrice.findMany({ where: { organizationId, code: { in: [].concat(codes) }, validFrom: { lte: at }, OR: [{ validTo: null }, { validTo: { gt: at } }] } });
}

export function fallbackPrice(code) {
  const fallback = priceCode(code)?.fallback;
  return fallback ? { ...fallback, code, variant: "", kind: "PRICE", label: null, terms: null, validTo: null, fallback: true } : null;
}

export async function priceFor(organizationId, code, options = {}) {
  return pickPrice(await loadPrices(organizationId, code, options), options) || fallbackPrice(code);
}

/** What a customer may see of a price row: never the cost. */
export function publicPrice(row) {
  return row && { amount: String(row.amount), currency: row.currency, label: row.label, promotion: row.kind === "PROMO", validTo: row.kind === "PROMO" ? row.validTo : null, terms: row.terms ?? null };
}

/** Ages no price covers, for an age-based code that has at least one band. */
export function ageGaps(rows) {
  const bands = rows.filter((row) => row.kind === "PRICE").map((row) => [row.minAge ?? 0, row.maxAge ?? 200]).sort((a, b) => a[0] - b[0]);
  if (!bands.length) return [];
  const gaps = [];
  let next = 0;
  for (const [from, to] of bands) {
    if (from > next) gaps.push([next, from - 1]);
    next = Math.max(next, to + 1);
  }
  if (next <= 120) gaps.push([next, null]);
  return gaps;
}

export async function setPrice(organizationId, input, { userId, now = new Date() } = {}) {
  const definition = priceCode(input.code);
  if (!definition) return { error: "PRICE_CODE_UNKNOWN", message: "بند السعر غير معروف." };
  const variant = input.variant || "";
  if (definition.variants ? !(variant in definition.variants) : variant) return { error: "PRICE_VARIANT_UNKNOWN", message: "اختر نوع السعر من القائمة." };
  if (!definition.byAge && (input.minAge != null || input.maxAge != null)) return { error: "AGE_NOT_APPLICABLE", message: "هذا البند لا يعتمد على العمر." };
  if (definition.byAge && input.minAge == null) return { error: "AGE_REQUIRED", message: "حدّد بداية الفئة العمرية (0 للرضع)." };
  let terms = null;
  if (definition.terms) {
    const parsed = definition.terms.safeParse(input.terms ?? {});
    if (!parsed.success) return { error: "TERMS_INVALID", message: "شروط السعر غير صحيحة.", details: parsed.error.flatten() };
    terms = parsed.data;
  }
  const validFrom = input.validFrom && input.validFrom > now ? input.validFrom : now;
  const validTo = input.validTo || null;
  if (validTo && validTo <= validFrom) return { error: "PRICE_PERIOD_INVALID", message: "نهاية الفترة قبل بدايتها." };
  if (input.kind === "PROMO" && !validTo) return { error: "PROMO_END_REQUIRED", message: "العرض الترويجي يحتاج تاريخ انتهاء." };

  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`service-price:${organizationId}:${input.code}:${variant}`}))`;
    const rows = await tx.servicePrice.findMany({ where: { organizationId, code: input.code, variant, kind: input.kind, OR: [{ validTo: null }, { validTo: { gt: validFrom } }] } });
    const band = { minAge: input.minAge ?? null, maxAge: input.maxAge ?? null };
    // Two different age bands must never both apply to one traveler.
    if (rows.some((row) => agesOverlap(row, band) && !sameAges(row, band))) return { error: "AGE_BANDS_OVERLAP", message: "هذه الفئة العمرية تتداخل مع فئة أخرى. أنهِ الفئة القديمة أو عدّل الحدود." };
    const closed = [];
    for (const row of rows.filter((candidate) => sameAges(candidate, band))) {
      // A row that has not started yet is replaced outright (it never applied).
      await tx.servicePrice.update({ where: { id: row.id }, data: { validTo: row.validFrom >= validFrom ? row.validFrom : validFrom } });
      closed.push(row);
    }
    const price = await tx.servicePrice.create({ data: {
      organizationId, code: input.code, variant, kind: input.kind, label: input.label || null, amount: dec(input.amount), currency: input.currency, ...band,
      supplierCost: input.supplierCost ?? null, supplierCurrency: input.supplierCost != null ? input.supplierCurrency || input.currency : null,
      terms: terms ?? Prisma.JsonNull, validFrom, validTo, createdByUserId: userId,
    } });
    await tx.activityLog.create({ data: { userId, organizationId, action: "SERVICE_PRICE_SET", entity: "ServicePrice", entityId: price.id,
      ...(closed.length ? { oldValue: closed.map((row) => ({ id: row.id, amount: String(row.amount), currency: row.currency })) } : {}),
      newValue: { code: price.code, variant, kind: price.kind, amount: String(price.amount), currency: price.currency, ...band, validFrom, validTo } } });
    return { price };
  });
}

export async function endPrice(organizationId, id, { userId, now = new Date() } = {}) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "ServicePrice" WHERE id = ${id} FOR UPDATE`;
    const row = await tx.servicePrice.findFirst({ where: { id, organizationId } });
    if (!row) return { error: "NOT_FOUND" };
    if (row.validTo && row.validTo <= now) return { price: row };
    const price = await tx.servicePrice.update({ where: { id }, data: { validTo: row.validFrom > now ? row.validFrom : now } });
    await tx.activityLog.create({ data: { userId, organizationId, action: "SERVICE_PRICE_ENDED", entity: "ServicePrice", entityId: id, oldValue: { validTo: row.validTo }, newValue: { validTo: price.validTo } } });
    return { price };
  });
}

/** The staff price list: every code, its rows in force or scheduled, and age gaps. */
export async function listPrices(organizationId, { now = new Date(), showCost = false } = {}) {
  const rows = await prisma.servicePrice.findMany({ where: { organizationId, OR: [{ validTo: null }, { validTo: { gt: now } }] }, orderBy: [{ minAge: "asc" }, { validFrom: "asc" }] });
  return priceCodes().map((entry) => {
    const own = rows.filter((row) => row.code === entry.code);
    return {
      ...entry,
      prices: own.map(({ supplierCost, supplierCurrency, ...row }) => ({ ...row, amount: String(row.amount), inForce: row.validFrom <= now, ...(showCost ? { supplierCost: supplierCost === null ? null : String(supplierCost), supplierCurrency } : {}) })),
      ageGaps: entry.byAge ? ageGaps(own) : [],
    };
  });
}
