// Loads what «نسيم» may quote, from the existing data only:
// - flights: SupplierFare rows (Tarco / Badr monitors, staff) priced with
//   fare-quote.js; the published website inventory (flight_inventory, already
//   a customer price) is used only when no supplier fare exists for the day;
// - Umrah packages, visas and security approvals: the catalog price the
//   agency set (Service / VisaType, FIXED pricing only, same rule as the
//   website through catalogPricing). A QUOTE item has no price to give.
// Exchange rates are the existing admin rates (flights.service FX keys).
import prisma from "../../config/database.js";
import { bookableSailings } from "../ferries/ferry-sailings.js";
import { getCurrencyRates } from "../flights/flights.service.js";
import { catalogPricing } from "../contact-request-pricing/fixed-price.js";
import { computeSdgSnapshot } from "../finance/fx-snapshot.js";
import { SERVICE_CATEGORIES, SERVICE_NAME_MATCH } from "./knowledge.js";
import { normalizeArabic } from "./dialect.js";
import { EGYPT_CLEARANCE_CODE } from "../egypt-clearance/egypt-clearance-variants.js";
import { quoteFare } from "./fare-quote.js";
import { botConfig } from "./config.js";

function dayRange(isoDay) {
  const start = new Date(`${isoDay}T00:00:00.000Z`);
  const end = new Date(start);
  end.setUTCDate(end.getUTCDate() + 1);
  return { start, end };
}

export async function supplierFaresFor({ origin, destination, date, airlineCode = null }) {
  return prisma.supplierFare.findMany({
    where: {
      origin, destination,
      departDate: new Date(`${date}T00:00:00.000Z`),
      ...(airlineCode ? { airlineCode } : {}),
    },
    orderBy: { observedAt: "desc" },
    take: 200,
  });
}

async function publishedInventory({ origin, destination, date }) {
  const { start, end } = dayRange(date);
  const rows = await prisma.$queryRawUnsafe(
    `SELECT id, airline_name, flight_number, price, currency, price_sdg, departure_at, updated_at
       FROM flight_inventory
      WHERE active = true AND departure_at >= $1 AND departure_at < $2
        AND UPPER(origin_code) = $3 AND UPPER(destination_code) = $4
        AND price_sdg IS NOT NULL
      ORDER BY price_sdg ASC LIMIT 1`,
    start, end, origin, destination,
  );
  return rows[0] || null;
}

// The cheapest days around a date (for «ما في رحلات يوم 10، في يوم 11»).
async function nearbyDates({ origin, destination, date, airlineCode }, config, rates, rules, now) {
  const center = new Date(`${date}T00:00:00.000Z`);
  const from = new Date(center); from.setUTCDate(from.getUTCDate() - 3);
  const to = new Date(center); to.setUTCDate(to.getUTCDate() + 3);
  const fares = await prisma.supplierFare.findMany({
    where: { origin, destination, departDate: { gte: from, lte: to, not: center }, ...(airlineCode ? { airlineCode } : {}) },
    take: 300,
  });
  const byDay = new Map();
  for (const fare of fares) {
    const key = fare.departDate.toISOString().slice(0, 10);
    if (!byDay.has(key)) byDay.set(key, []);
    byDay.get(key).push(fare);
  }
  const out = [];
  for (const [day, dayFares] of byDay) {
    const q = quoteFare(dayFares, rates, rules, { now, maxAgeHours: config.fareMaxAgeHours, defaultMarginPercent: config.defaultMarginPercent });
    if (q.ok) out.push({ date: day, perTravelerSdg: q.sale.perTravelerSdg });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date)).slice(0, 4);
}

export async function quoteFlight({ origin, destination, date, travelers = 1, airlineCode = null }, { now = new Date(), config = botConfig() } = {}) {
  const [fares, rates, rules] = await Promise.all([
    supplierFaresFor({ origin, destination, date, airlineCode }),
    getCurrencyRates(),
    prisma.botMarginRule.findMany({ where: { active: true } }),
  ]);
  const quote = quoteFare(fares, rates, rules, { now, maxAgeHours: config.fareMaxAgeHours, travelers, defaultMarginPercent: config.defaultMarginPercent });
  if (quote.ok) return { ...quote, kind: "SUPPLIER" };
  if (quote.reason === "NO_FARES") {
    const published = await publishedInventory({ origin, destination, date });
    if (published) {
      const per = Math.ceil(Number(published.price_sdg));
      const count = Math.max(1, Math.min(9, Number(travelers) || 1));
      return {
        ok: true,
        kind: "PUBLISHED",
        sale: { perTravelerSdg: per, travelers: count, totalSdg: per * count, airlineCode: null, airlineName: published.airline_name, flightNumber: published.flight_number, departDate: date, origin, destination, observedAt: published.updated_at },
        internal: { inventoryId: published.id, note: "Published website price (already a customer price, no margin added)." },
      };
    }
  }
  const alternatives = quote.reason === "NO_FARES" || quote.reason === "STALE_FARES"
    ? await nearbyDates({ origin, destination, date, airlineCode }, config, rates, rules, now)
    : [];
  return { ...quote, alternatives };
}

// Child and infant fares of the same day: never inferred from the adult
// fare (airlines price them separately); without one, staff confirm it.
export async function quotePassengerType({ origin, destination, date, airlineCode = null, passengerType, count }, { now = new Date(), config = botConfig() } = {}) {
  const [fares, rates, rules] = await Promise.all([
    supplierFaresFor({ origin, destination, date, airlineCode }),
    getCurrencyRates(),
    prisma.botMarginRule.findMany({ where: { active: true } }),
  ]);
  return quoteFare(fares, rates, rules, { now, maxAgeHours: config.fareMaxAgeHours, travelers: count, defaultMarginPercent: config.defaultMarginPercent, passengerType });
}

function priced(item, rates) {
  const pricing = catalogPricing(item);
  if (pricing.mode !== "FIXED") return { id: item.id, code: item.code, name: item.name, mode: "QUOTE" };
  const sdg = computeSdgSnapshot(pricing.currency, pricing.unitPrice, rates);
  return {
    id: item.id, code: item.code, name: item.name, mode: "FIXED",
    unitPrice: pricing.unitPrice, currency: pricing.currency, priceUnit: pricing.priceUnit,
    // SDG equivalent at today's rate; null (not zero) without an active rate.
    unitPriceSdg: sdg.amountSdg,
  };
}

// Fields shared by Service (Umrah) and VisaType (visas, Egypt approval):
// `features` exists on Service only and made every visa query fail.
const SELECT = { id: true, code: true, name: true, basePrice: true, currency: true, pricingMode: true, priceUnit: true, paymentAfterDocumentReview: true, category: true };

export async function catalogFor(intent, { entryMode = null } = {}) {
  const rates = await getCurrencyRates();
  // Umrah, Hajj, hotels and tour programmes: the service catalog, by the
  // categories staff give them (knowledge.js).
  if (SERVICE_CATEGORIES[intent]) {
    const byName = (SERVICE_NAME_MATCH[intent] || []).map((text) => ({ name: { contains: text, mode: "insensitive" } }));
    const items = await prisma.service.findMany({ where: { active: true, OR: [{ category: { in: [...SERVICE_CATEGORIES[intent]] } }, ...byName] }, orderBy: [{ sortOrder: "asc" }, { name: "asc" }], select: SELECT, take: 10 });
    return items.map((item) => priced(item, rates));
  }
  if (intent === "SECURITY_APPROVAL") {
    const codes = entryMode ? [`${EGYPT_CLEARANCE_CODE}-${entryMode}`] : [`${EGYPT_CLEARANCE_CODE}-AIR`, `${EGYPT_CLEARANCE_CODE}-BORDER`, EGYPT_CLEARANCE_CODE];
    const items = await prisma.visaType.findMany({ where: { active: true, code: { in: codes } }, orderBy: [{ sortOrder: "asc" }], select: SELECT });
    // The original item is only a fallback for catalogs without variants.
    const variants = items.filter((item) => item.code !== EGYPT_CLEARANCE_CODE);
    return (variants.length ? variants : items).map((item) => priced(item, rates));
  }
  if (intent === "VISA") {
    const items = await prisma.visaType.findMany({
      where: { active: true, NOT: { code: { startsWith: EGYPT_CLEARANCE_CODE } } },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }], select: SELECT, take: 8,
    });
    return items.map((item) => priced(item, rates));
  }
  return [];
}

// Upcoming ferry sailings (admin «البواخر»), the ones whose ports the
// customer named first. Prices are the schedule's own, with the SDG
// equivalent at today's rate; nothing is inferred.
export async function ferrySailings({ text = "", now = new Date(), days = 60, from = null } = {}) {
  const todayIso = new Date(now.getTime() + 2 * 3600 * 1000).toISOString().slice(0, 10);
  const today = new Date(`${from && from > todayIso ? from : todayIso}T00:00:00Z`);
  const until = new Date(today); until.setUTCDate(until.getUTCDate() + days);
  const [rows, rates] = await Promise.all([
    prisma.ferrySchedule.findMany({
      where: { active: true, status: { in: ["SCHEDULED", "POSTPONED"] }, travelDate: { gte: today, lte: until }, operator: { active: true } },
      orderBy: [{ travelDate: "asc" }, { sortOrder: "asc" }], take: 40,
      select: { id: true, origin: true, destination: true, travelDate: true, departureTime: true, basePrice: true, currency: true, vesselId: true, operator: { select: { name: true } } },
    }),
    getCurrencyRates(),
  ]);
  const said = normalizeArabic(text);
  const named = (port) => {
    const p = normalizeArabic(port).replace(/^ال/, "");
    return p.length >= 3 && said.includes(p);
  };
  const matching = rows.filter((r) => named(r.origin) || named(r.destination));
  const both = matching.filter((r) => named(r.origin) && named(r.destination));
  const list = (both.length ? both : matching.length ? matching : rows).slice(0, 5);
  // A sailing with a vessel is sold by its fares: the lowest adult one, or no
  // price at all until one is set.
  const own = list.filter((r) => r.vesselId);
  if (own.length) {
    const bookable = await bookableSailings({ now });
    for (const row of own) {
      const lowest = (bookable.find((s) => s.id === row.id)?.open || []).map((c) => c.fare).filter(Boolean).sort((a, b) => Number(a.adult) - Number(b.adult))[0];
      Object.assign(row, lowest ? { basePrice: lowest.adult, currency: lowest.currency } : { unpriced: true });
    }
  }
  return list.map((r) => (r.unpriced ? { id: r.id, operator: r.operator.name, origin: r.origin, destination: r.destination, date: r.travelDate.toISOString().slice(0, 10), time: r.departureTime || null, price: null, currency: null, priceSdg: null } : {
    id: r.id, operator: r.operator.name, origin: r.origin, destination: r.destination,
    date: r.travelDate.toISOString().slice(0, 10), time: r.departureTime || null,
    price: Number(r.basePrice), currency: r.currency,
    priceSdg: r.currency === "SDG" ? Number(r.basePrice) : computeSdgSnapshot(r.currency, Number(r.basePrice), rates).amountSdg,
  }));
}
