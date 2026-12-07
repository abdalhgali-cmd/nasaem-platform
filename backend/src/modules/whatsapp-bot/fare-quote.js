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

// Cheapest usable fare. Returns { best, considered, skipped } where skipped
// lists why each other fare was left out (for the staff view).
export function pickCheapest(fares, rates, { now = new Date(), maxAgeHours = 24 } = {}) {
  const considered = [];
  const skipped = [];
  for (const fare of fares) {
    if (fare.available === false) { skipped.push({ id: fare.id, reason: "UNAVAILABLE" }); continue; }
    if (!isFresh(fare, now, maxAgeHours)) { skipped.push({ id: fare.id, reason: "STALE" }); continue; }
    const converted = costInSdg(fare, rates);
    if (converted.skip) { skipped.push({ id: fare.id, reason: converted.skip, currency: converted.currency }); continue; }
    considered.push({ fare, ...converted });
  }
  considered.sort((a, b) => a.costSdg - b.costSdg || new Date(b.fare.observedAt) - new Date(a.fare.observedAt));
  return { best: considered[0] || null, considered, skipped };
}

// The most specific active rule for this service/airline/route.
export function resolveMarginRule(rules, { service = "FLIGHT", airlineCode = null, origin = null, destination = null } = {}) {
  const fits = (rule, field, value) => !rule[field] || (value && String(rule[field]).toUpperCase() === String(value).toUpperCase());
  const candidates = rules.filter((rule) => rule.active !== false && rule.service === service
    && fits(rule, "airlineCode", airlineCode) && fits(rule, "origin", origin) && fits(rule, "destination", destination));
  const specificity = (rule) => (rule.origin ? 2 : 0) + (rule.destination ? 2 : 0) + (rule.airlineCode ? 1 : 0);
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
export function quoteFare(fares, rates, rules, { now = new Date(), maxAgeHours = 24, travelers = 1, defaultMarginPercent = null } = {}) {
  const { best, considered, skipped } = pickCheapest(fares, rates, { now, maxAgeHours });
  if (!best) {
    const reason = fares.length === 0 ? "NO_FARES" : skipped.every((s) => s.reason === "STALE") ? "STALE_FARES" : skipped.some((s) => s.reason === "NO_RATE") ? "NO_RATE" : "NO_USABLE_FARE";
    return { ok: false, reason, internal: { skipped } };
  }
  const fare = best.fare;
  const rule = resolveMarginRule(rules, { service: "FLIGHT", airlineCode: fare.airlineCode, origin: fare.origin, destination: fare.destination })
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
