// Pure pricing for «نسيم»: cheapest purchase cost across agent accounts and
// currencies, then the agency margin, then the customer price. No I/O here so
// every rule is unit-tested; pricing.service.js loads the inputs.
//
// Rules (owner requirements):
// - Only real observed fares are used. A fare without an active exchange rate
//   for its currency is skipped, never converted with a guessed rate.
// - Fares older than the freshness limit, or marked unavailable, are skipped.
// - The cost is netAmount (what the agency owes after commission, read by the
//   monitor from the statement) when known, else totalAmount.
// - The customer sees only the sale price; cost, account, currency and
//   margin stay internal (returned in `internal` for staff).

const round2 = (n) => Math.round(n * 100) / 100;

export function fareCost(fare) {
  const net = fare.netAmount === null || fare.netAmount === undefined || fare.netAmount === "" ? null : Number(fare.netAmount);
  if (Number.isFinite(net) && net > 0) return { amount: net, basis: "NET" };
  const total = Number(fare.totalAmount);
  return Number.isFinite(total) && total > 0 ? { amount: total, basis: "TOTAL" } : null;
}

// rates: { USD: 2600, SAR: 690, EGP: null, ... } SDG per one unit; SDG is 1.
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

const BLOCKED_REVIEW = new Set(["QUARANTINED", "REJECTED"]);
export const PASSENGER_TYPES = ["ADULT", "CHILD", "INFANT"];

// Cheapest usable fare. Returns { best, considered, skipped } where skipped
// lists why each other fare was left out (for the staff view).
export function pickCheapest(fares, rates, { now = new Date(), maxAgeHours = 24 } = {}) {
  const considered = [];
  const skipped = [];
  for (const fare of fares) {
    if (fare.available === false) { skipped.push({ id: fare.id, reason: "UNAVAILABLE" }); continue; }
    // A fare held for review (price far from the other accounts) or rejected
    // by staff is never quoted; it stays stored for the review screen.
    if (BLOCKED_REVIEW.has(fare.reviewStatus)) { skipped.push({ id: fare.id, reason: fare.reviewStatus }); continue; }
    if (!isFresh(fare, now, maxAgeHours)) { skipped.push({ id: fare.id, reason: "STALE" }); continue; }
    const converted = costInSdg(fare, rates);
    if (converted.skip) { skipped.push({ id: fare.id, reason: converted.skip, currency: converted.currency }); continue; }
    considered.push({ fare, ...converted });
  }
  considered.sort((a, b) => a.costSdg - b.costSdg || new Date(b.fare.observedAt) - new Date(a.fare.observedAt));
  return { best: considered[0] || null, considered, skipped };
}

// The most specific active rule for this service/airline/route.
// passengerType: a rule without one applies to every passenger type.
export function resolveMarginRule(rules, { service = "FLIGHT", airlineCode = null, origin = null, destination = null, passengerType = "ADULT" } = {}) {
  const fits = (rule, field, value) => !rule[field] || (value && String(rule[field]).toUpperCase() === String(value).toUpperCase());
  const candidates = rules.filter((rule) => rule.active !== false && rule.service === service
    && fits(rule, "airlineCode", airlineCode) && fits(rule, "origin", origin) && fits(rule, "destination", destination)
    && fits(rule, "passengerType", passengerType));
  const specificity = (rule) => (rule.origin ? 4 : 0) + (rule.destination ? 4 : 0) + (rule.airlineCode ? 2 : 0) + (rule.passengerType ? 1 : 0);
  candidates.sort((a, b) => specificity(b) - specificity(a) || new Date(b.updatedAt || 0) - new Date(a.updatedAt || 0));
  return candidates[0] || null;
}

// Sale price for one traveler, rounded UP (never below cost + margin).
export function applyMargin(costSdg, rule) {
  const percent = Number(rule.marginPercent);
  if (!Number.isFinite(percent) || percent < 0) throw new Error("invalid margin");
  const minMargin = Math.max(0, Number(rule.minMarginSdg || 0));
  const roundTo = Math.max(1, Math.floor(Number(rule.roundToSdg || 1)));
  const marginSdg = Math.max(costSdg * (percent / 100), minMargin);
  const raw = costSdg + marginSdg;
  const saleSdg = Math.ceil(raw / roundTo) * roundTo;
  return { saleSdg, marginSdg: round2(saleSdg - costSdg), marginPercent: percent, roundToSdg: roundTo };
}

// Full quote. Returns { ok: true, sale, internal } or { ok: false, reason }.
export function quoteFare(fares, rates, rules, { now = new Date(), maxAgeHours = 24, travelers = 1, defaultMarginPercent = null, passengerType = "ADULT" } = {}) {
  const ofType = fares.filter((f) => (f.passengerType || "ADULT") === passengerType);
  const { best, considered, skipped } = pickCheapest(ofType, rates, { now, maxAgeHours });
  if (!best) {
    const reason = ofType.length === 0 ? "NO_FARES" : skipped.every((s) => s.reason === "STALE") ? "STALE_FARES" : skipped.some((s) => s.reason === "NO_RATE") ? "NO_RATE" : "NO_USABLE_FARE";
    return { ok: false, reason, internal: { skipped } };
  }
  const fare = best.fare;
  const rule = resolveMarginRule(rules, { service: "FLIGHT", airlineCode: fare.airlineCode, origin: fare.origin, destination: fare.destination, passengerType })
    || (defaultMarginPercent !== null ? { marginPercent: defaultMarginPercent, minMarginSdg: 0, roundToSdg: 1000, id: "ENV_DEFAULT" } : null);
  if (!rule) return { ok: false, reason: "NO_MARGIN_RULE", internal: { skipped, bestFareId: fare.id } };
  const priced = applyMargin(best.costSdg, rule);
  const count = Math.max(1, Math.min(9, Number(travelers) || 1));
  return {
    ok: true,
    sale: {
      perTravelerSdg: priced.saleSdg,
      travelers: count,
      totalSdg: priced.saleSdg * count,
      airlineCode: fare.airlineCode,
      flightNumber: fare.flightNumber || null,
      departDate: fare.departDate,
      origin: fare.origin,
      destination: fare.destination,
      observedAt: fare.observedAt,
    },
    internal: {
      fareId: fare.id,
      source: fare.source,
      account: fare.account,
      currency: best.currency,
      costAmount: best.amount,
      costBasis: best.basis,
      rate: best.rate,
      costSdg: best.costSdg,
      marginRuleId: rule.id || null,
      marginPercent: priced.marginPercent,
      marginSdg: priced.marginSdg,
      roundToSdg: priced.roundToSdg,
      alternatives: considered.slice(1, 5).map((c) => ({ fareId: c.fare.id, account: c.fare.account, currency: c.currency, costSdg: c.costSdg })),
      skipped,
    },
  };
}

// ---------------------------------------------------------------- comparison
// Same flight = airline, route, day, flight number, cabin and passenger type.
// Different accounts (and currencies) for the same flight are compared in SDG.
export function comparisonKey(fare) {
  const day = String(fare.departDate instanceof Date ? fare.departDate.toISOString() : fare.departDate).slice(0, 10);
  return [fare.airlineCode, fare.origin, fare.destination, day, fare.flightNumber || "-", fare.cabin || "-", fare.passengerType || "ADULT"].join("|").toUpperCase();
}

// Fares whose SDG cost is more than `factor` times above or below the median of
// the other fresh fares for the same flight (needs 3+ readings to tell which
// one is off). Returns Map(id -> { ratio, medianSdg, costSdg }). Nothing is
// deleted: the caller marks these QUARANTINED for staff review.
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

// Staff comparison view: per flight, every account's cost in SDG, cheapest
// usable first, with why a fare is not usable.
export function compareFares(fares, rates, { now = new Date(), maxAgeHours = 24 } = {}) {
  const groups = new Map();
  for (const fare of fares) {
    const key = comparisonKey(fare);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(fare);
  }
  return [...groups.entries()].map(([key, items]) => {
    const { best, considered, skipped } = pickCheapest(items, rates, { now, maxAgeHours });
    const why = new Map(skipped.map((s) => [s.id, s.reason]));
    const cost = new Map(considered.map((c) => [c.fare.id, c]));
    const f0 = items[0];
    return {
      key,
      airlineCode: f0.airlineCode, origin: f0.origin, destination: f0.destination,
      departDate: String(f0.departDate instanceof Date ? f0.departDate.toISOString() : f0.departDate).slice(0, 10),
      flightNumber: f0.flightNumber || null, cabin: f0.cabin || null, passengerType: f0.passengerType || "ADULT",
      cheapestFareId: best?.fare.id || null,
      accounts: items.map((f) => ({
        fareId: f.id, source: f.source, account: f.account, currency: f.currency,
        totalAmount: Number(f.totalAmount), netAmount: f.netAmount === null || f.netAmount === undefined ? null : Number(f.netAmount),
        seatsAvailable: f.seatsAvailable ?? null, observedAt: f.observedAt, reviewStatus: f.reviewStatus || "ACTIVE",
        costSdg: cost.get(f.id)?.costSdg ?? null, usable: cost.has(f.id), reason: why.get(f.id) || null,
      })).sort((a, b) => (a.costSdg ?? Infinity) - (b.costSdg ?? Infinity)),
    };
  });
}
