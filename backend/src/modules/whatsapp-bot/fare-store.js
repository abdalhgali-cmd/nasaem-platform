// Stores what the Tarco / Badr monitors read (POST /fares/ingest) and holds
// implausible prices for review.
//
// - One row per quote key (source, account, airline, route, day, flight,
//   cabin, passenger type): re-importing the same reading never duplicates,
//   and an older reading never overwrites a newer one.
// - The original amount, currency, observation time, flight number, cabin and
//   seats are kept as read.
// - A reading older than INGEST_MAX_AGE_DAYS is refused (an old export, an APK
//   snapshot); the quote path also skips anything past the freshness limit.
// - After each batch, fares far from the other accounts for the same flight
//   are marked QUARANTINED (kept, never quoted) until staff approve or reject.
//   A new price for a fare clears an earlier review.
import prisma from "../../config/database.js";
import { getCurrencyRates } from "../flights/flights.service.js";
import { comparisonKey, detectOutliers } from "./fare-quote.js";
import { botConfig } from "./config.js";

export const INGEST_MAX_AGE_DAYS = 7;

export function quoteKey(f) {
  const base = [f.source, f.account, f.airlineCode, f.origin, f.destination, f.departDate, f.flightNumber || "-", f.cabin || "-"];
  // ADULT keeps the original key format, so rows stored before passenger
  // types existed are still updated in place, not duplicated.
  if (f.passengerType && f.passengerType !== "ADULT") base.push(f.passengerType);
  return base.join("|").toUpperCase();
}

const sameNumber = (a, b) => (a === null || a === undefined ? null : Number(a)) === (b === null || b === undefined ? null : Number(b));

export async function ingestFares(fares, { now = new Date(), db = prisma, rates = null, config = botConfig() } = {}) {
  const summary = { received: fares.length, stored: 0, unchanged: 0, ignoredOlder: 0, rejectedStale: 0, rejectedFuture: 0, quarantined: 0 };
  const touched = new Set();
  const oldest = now.getTime() - INGEST_MAX_AGE_DAYS * 86400_000;
  for (const f of fares) {
    const observedAt = new Date(f.observedAt);
    if (observedAt.getTime() > now.getTime() + 10 * 60_000) { summary.rejectedFuture += 1; continue; }
    if (observedAt.getTime() < oldest) { summary.rejectedStale += 1; continue; }
    const key = quoteKey(f);
    const data = {
      source: f.source, account: f.account, airlineCode: f.airlineCode, origin: f.origin, destination: f.destination,
      departDate: new Date(`${f.departDate}T00:00:00.000Z`), flightNumber: f.flightNumber || null, cabin: f.cabin || null,
      passengerType: f.passengerType || "ADULT",
      baseAmount: f.baseAmount ?? null, taxAmount: f.taxAmount ?? null, totalAmount: f.totalAmount, netAmount: f.netAmount ?? null,
      currency: f.currency, seatsAvailable: f.seatsAvailable ?? null, available: f.available !== false, observedAt,
      // Kept from an earlier reading when this one did not carry them.
      ...Object.fromEntries(["departTime", "arriveTime", "durationMinutes", "stops", "connectionMinutes", "baggage", "conditions"].filter((key) => f[key] !== undefined && f[key] !== null).map((key) => [key, f[key]])),
    };
    const existing = await db.supplierFare.findUnique({ where: { quoteKey: key }, select: { observedAt: true, totalAmount: true, netAmount: true, currency: true } });
    if (existing && existing.observedAt >= observedAt) {
      if (existing.observedAt.getTime() === observedAt.getTime()) summary.unchanged += 1; else summary.ignoredOlder += 1;
      continue;
    }
    const priceChanged = !existing || existing.currency !== data.currency || !sameNumber(existing.totalAmount, data.totalAmount) || !sameNumber(existing.netAmount, data.netAmount);
    const review = priceChanged ? { reviewStatus: "ACTIVE", reviewReason: null, reviewedById: null, reviewedAt: null } : {};
    await db.supplierFare.upsert({ where: { quoteKey: key }, update: { ...data, ...review }, create: { quoteKey: key, ...data } });
    summary.stored += 1;
    touched.add(`${data.origin}|${data.destination}|${f.departDate}`);
  }
  if (touched.size) summary.quarantined = await reviewOutliers([...touched], { now, db, rates, config });
  return summary;
}

// Re-checks every flight on the given route-days. Only ACTIVE fares are
// quarantined; APPROVED / REJECTED are staff decisions and stay as they are.
export async function reviewOutliers(routeDays, { now = new Date(), db = prisma, rates = null, config = botConfig() } = {}) {
  const rateMap = rates || await getCurrencyRates();
  let count = 0;
  for (const rd of routeDays) {
    const [origin, destination, day] = rd.split("|");
    const fares = await db.supplierFare.findMany({ where: { origin, destination, departDate: new Date(`${day}T00:00:00.000Z`) } });
    const outliers = detectOutliers(fares, rateMap, { now, maxAgeHours: config.fareMaxAgeHours });
    for (const fare of fares) {
      const hit = outliers.get(fare.id);
      if (!hit || fare.reviewStatus !== "ACTIVE") continue;
      await db.supplierFare.update({
        where: { id: fare.id },
        data: { reviewStatus: "QUARANTINED", reviewReason: `OUTLIER ${hit.ratio}x median ${Math.round(hit.medianSdg)} SDG (${comparisonKey(fare)})` },
      });
      count += 1;
    }
  }
  return count;
}
