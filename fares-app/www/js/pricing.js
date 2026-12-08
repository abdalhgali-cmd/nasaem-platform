// Pricing rules of «نسائم-أسعار الطيران». They mirror the server
// (backend/src/modules/whatsapp-bot/fare-quote.js) so the app shows the same
// cheapest account and sale price as «نسيم»; tests/parity.test.mjs runs both
// on the same fares. Pure functions, no I/O.

export const CURRENCIES = ["SDG", "SAR", "OMR", "AED", "USD", "EGP"];
export const CURRENCY_NAMES = { SDG: "الجنيه السوداني", SAR: "الريال السعودي", OMR: "الريال العُماني", AED: "الدرهم الإماراتي", USD: "الدولار الأمريكي", EGP: "الجنيه المصري" };
export const AIRLINES = { "3T": "تاركو", J4: "بدر" };
export const PASSENGER_TYPES = { ADULT: "بالغ", CHILD: "طفل", INFANT: "رضيع" };
// Owner rates 2026-12-08 (SDG per unit). Used only until the first sync.
export const DEFAULT_RATES = { SDG: 1, SAR: 3150, OMR: 31500, AED: 3390, USD: 12200, EGP: 219 };

const round2 = (n) => Math.round(n * 100) / 100;
const BLOCKED_REVIEW = new Set(["QUARANTINED", "REJECTED"]);

export function fareCost(fare) {
  const net = fare.netAmount === null || fare.netAmount === undefined || fare.netAmount === "" ? null : Number(fare.netAmount);
  if (Number.isFinite(net) && net > 0) return { amount: net, basis: "NET" };
  const total = Number(fare.totalAmount);
  return Number.isFinite(total) && total > 0 ? { amount: total, basis: "TOTAL" } : null;
}

export function costInSdg(fare, rates) {
  const cost = fareCost(fare);
  if (!cost) return { skip: "NO_AMOUNT" };
  const currency = String(fare.currency || "").toUpperCase();
  const rate = currency === "SDG" ? 1 : Number(rates?.[currency]);
  if (!Number.isFinite(rate) || rate <= 0) return { skip: "NO_RATE", currency };
  return { costSdg: round2(cost.amount * rate), rate, basis: cost.basis, currency, amount: cost.amount };
}

export function isFresh(fare, now, maxAgeHours) {
  const observed = new Date(fare.observedAt).getTime();
  return Number.isFinite(observed) && now.getTime() - observed <= maxAgeHours * 3600 * 1000 && observed <= now.getTime() + 5 * 60 * 1000;
}

export function pickCheapest(fares, rates, { now = new Date(), maxAgeHours = 24 } = {}) {
  const considered = [];
  const skipped = [];
  for (const fare of fares) {
    if (fare.available === false) { skipped.push({ id: fare.id, reason: "UNAVAILABLE" }); continue; }
    if (BLOCKED_REVIEW.has(fare.reviewStatus)) { skipped.push({ id: fare.id, reason: fare.reviewStatus }); continue; }
    if (!isFresh(fare, now, maxAgeHours)) { skipped.push({ id: fare.id, reason: "STALE" }); continue; }
    const converted = costInSdg(fare, rates);
    if (converted.skip) { skipped.push({ id: fare.id, reason: converted.skip, currency: converted.currency }); continue; }
    considered.push({ fare, ...converted });
  }
  considered.sort((a, b) => a.costSdg - b.costSdg || new Date(b.fare.observedAt) - new Date(a.fare.observedAt));
  return { best: considered[0] || null, considered, skipped };
}

export function resolveMarginRule(rules, { service = "FLIGHT", airlineCode = null, origin = null, destination = null, passengerType = "ADULT" } = {}) {
  const fits = (rule, field, value) => !rule[field] || (value && String(rule[field]).toUpperCase() === String(value).toUpperCase());
  const candidates = (rules || []).filter((rule) => rule.active !== false && (rule.service || "FLIGHT") === service
    && fits(rule, "airlineCode", airlineCode) && fits(rule, "origin", origin) && fits(rule, "destination", destination)
    && fits(rule, "passengerType", passengerType));
  const specificity = (rule) => (rule.origin ? 4 : 0) + (rule.destination ? 4 : 0) + (rule.airlineCode ? 2 : 0) + (rule.passengerType ? 1 : 0);
  candidates.sort((a, b) => specificity(b) - specificity(a) || new Date(b.updatedAt || 0) - new Date(a.updatedAt || 0));
  return candidates[0] || null;
}

export function applyMargin(costSdg, rule) {
  const percent = Number(rule.marginPercent);
  if (!Number.isFinite(percent) || percent < 0) throw new Error("invalid margin");
  const minMargin = Math.max(0, Number(rule.minMarginSdg || 0));
  const roundTo = Math.max(1, Math.floor(Number(rule.roundToSdg || 1)));
  const marginSdg = Math.max(costSdg * (percent / 100), minMargin);
  const saleSdg = Math.ceil((costSdg + marginSdg) / roundTo) * roundTo;
  return { saleSdg, marginSdg: round2(saleSdg - costSdg), marginPercent: percent, roundToSdg: roundTo };
}

export const dayOf = (d) => String(d instanceof Date ? d.toISOString() : d).slice(0, 10);

export function comparisonKey(fare) {
  return [fare.airlineCode, fare.origin, fare.destination, dayOf(fare.departDate), fare.flightNumber || "-", fare.cabin || "-", fare.passengerType || "ADULT"].join("|").toUpperCase();
}

export function detectOutliers(fares, rates, { now = new Date(), maxAgeHours = 24, factor = 1.6 } = {}) {
  const groups = new Map();
  for (const fare of fares) {
    if (fare.available === false || fare.reviewStatus === "REJECTED" || !isFresh(fare, now, maxAgeHours)) continue;
    const c = costInSdg(fare, rates);
    if (c.skip) continue;
    const key = comparisonKey(fare);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({ fare, costSdg: c.costSdg });
  }
  const out = new Map();
  for (const items of groups.values()) {
    if (items.length < 3) continue;
    const sorted = items.map((i) => i.costSdg).sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    const median = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
    for (const { fare, costSdg } of items) {
      const ratio = costSdg / median;
      if (ratio > factor || ratio < 1 / factor) out.set(fare.id, { ratio: round2(ratio), medianSdg: round2(median), costSdg });
    }
  }
  return out;
}

// Classification shown on each fare: the server's review status wins; a fare
// the server has not judged is checked locally (e.g. after an Excel import).
export function classify(fare, localOutliers) {
  if (fare.reviewStatus === "QUARANTINED") return { level: "held", label: "معزول للمراجعة" };
  if (fare.reviewStatus === "REJECTED") return { level: "rejected", label: "مرفوض" };
  if (fare.reviewStatus === "APPROVED") return { level: "ok", label: "معتمد" };
  const hit = localOutliers?.get(fare.id);
  if (hit) return { level: "suspect", label: `شاذ (${hit.ratio}× المتوسط)` };
  return { level: "ok", label: "" };
}

// One entry per flight: accounts sorted by SDG cost, cheapest usable marked,
// and the sale price from the margin rules (or a manual margin override).
export function compareFlights(fares, rates, rules, { now = new Date(), maxAgeHours = 24, marginOverride = null } = {}) {
  const outliers = detectOutliers(fares, rates, { now, maxAgeHours });
  const groups = new Map();
  for (const fare of fares) {
    const key = comparisonKey(fare);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(fare);
  }
  const flights = [];
  for (const [key, items] of groups) {
    const usableItems = items.filter((f) => !outliers.has(f.id) || f.reviewStatus === "APPROVED");
    const { best, considered, skipped } = pickCheapest(usableItems, rates, { now, maxAgeHours });
    const why = new Map(skipped.map((s) => [s.id, s.reason]));
    for (const f of items) if (!usableItems.includes(f)) why.set(f.id, "SUSPECT");
    const cost = new Map(considered.map((c) => [c.fare.id, c]));
    const f0 = items[0];
    let sale = null;
    if (best) {
      const rule = marginOverride !== null && marginOverride !== ""
        ? { id: "LOCAL", marginPercent: Number(marginOverride), minMarginSdg: 0, roundToSdg: 1000 }
        : resolveMarginRule(rules, { airlineCode: f0.airlineCode, origin: f0.origin, destination: f0.destination, passengerType: f0.passengerType || "ADULT" });
      if (rule) sale = { ...applyMargin(best.costSdg, rule), ruleId: rule.id || null };
    }
    flights.push({
      key, airlineCode: f0.airlineCode, origin: f0.origin, destination: f0.destination, departDate: dayOf(f0.departDate),
      flightNumber: f0.flightNumber || null, cabin: f0.cabin || null, passengerType: f0.passengerType || "ADULT",
      cheapest: best ? { fareId: best.fare.id, source: best.fare.source, account: best.fare.account, currency: best.currency, amount: best.amount, costSdg: best.costSdg } : null,
      sale,
      accounts: items.map((f) => ({
        ...f, costSdg: cost.get(f.id)?.costSdg ?? costInSdg(f, rates).costSdg ?? null,
        usable: cost.has(f.id), reason: why.get(f.id) || null, classification: classify(f, outliers),
      })).sort((a, b) => (b.usable - a.usable) || (a.costSdg ?? Infinity) - (b.costSdg ?? Infinity)),
    });
  }
  return flights.sort((a, b) => a.departDate.localeCompare(b.departDate) || (a.cheapest?.costSdg ?? Infinity) - (b.cheapest?.costSdg ?? Infinity));
}
