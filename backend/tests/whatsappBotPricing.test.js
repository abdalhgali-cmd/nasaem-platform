import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { applyMargin, pickCheapest, quoteFare, resolveMarginRule } from "../src/modules/whatsapp-bot/fare-quote.js";

const NOW = new Date("2026-12-07T09:00:00Z");
const hoursAgo = (h) => new Date(NOW.getTime() - h * 3600_000);
const fare = (over) => ({ id: over.id, source: "TARCO", account: "SD", airlineCode: "3T", origin: "KSL", destination: "JED", departDate: "2026-12-10", totalAmount: 100, netAmount: null, currency: "USD", observedAt: hoursAgo(1), available: true, ...over });
const RATES = { USD: 2600, SAR: 690, EGP: 52, OMR: 6700, AED: null };
const RULE = { id: "r1", service: "FLIGHT", marginPercent: 10, minMarginSdg: 0, roundToSdg: 1000, active: true };

describe("«نسيم» pricing: cheapest real purchase cost, then margin", () => {
  test("compares agent accounts across currencies in SDG and picks the cheapest", () => {
    const fares = [
      fare({ id: "sd-usd", totalAmount: 150, currency: "USD" }), // 390,000
      fare({ id: "om-omr", account: "OM", totalAmount: 55, currency: "OMR" }), // 368,500
      fare({ id: "eg-egp", account: "EG", totalAmount: 7400, currency: "EGP" }), // 384,800
    ];
    const { best } = pickCheapest(fares, RATES, { now: NOW });
    assert.equal(best.fare.id, "om-omr");
    assert.equal(best.costSdg, 368500);
  });

  test("a currency without an active rate is skipped, never converted with a guess", () => {
    const { best, skipped } = pickCheapest([fare({ id: "aed", totalAmount: 1, currency: "AED" }), fare({ id: "usd", totalAmount: 150 })], RATES, { now: NOW });
    assert.equal(best.fare.id, "usd");
    assert.deepEqual(skipped, [{ id: "aed", reason: "NO_RATE", currency: "AED" }]);
  });

  test("stale and unavailable fares are skipped; with nothing usable there is no price", () => {
    const result = quoteFare([fare({ id: "old", observedAt: hoursAgo(30) }), fare({ id: "full", available: false })], RATES, [RULE], { now: NOW, maxAgeHours: 24 });
    assert.equal(result.ok, false);
    assert.equal(result.reason, "NO_USABLE_FARE");
    assert.equal(quoteFare([fare({ id: "old", observedAt: hoursAgo(30) })], RATES, [RULE], { now: NOW }).reason, "STALE_FARES");
    assert.equal(quoteFare([], RATES, [RULE], { now: NOW }).reason, "NO_FARES");
  });

  test("the net amount after commission is the cost when the monitor read it", () => {
    const { best } = pickCheapest([fare({ id: "n", totalAmount: 150, netAmount: 120 })], RATES, { now: NOW });
    assert.equal(best.costSdg, 312000);
    assert.equal(best.basis, "NET");
  });

  test("margin is added and the price rounded UP; minimum margin applies", () => {
    assert.deepEqual(applyMargin(368500, RULE), { saleSdg: 406000, marginSdg: 37500, marginPercent: 10, roundToSdg: 1000 });
    assert.equal(applyMargin(100000, { marginPercent: 1, minMarginSdg: 20000, roundToSdg: 5000 }).saleSdg, 120000);
  });

  test("no margin rule → no quote (never sold at cost by accident)", () => {
    assert.equal(quoteFare([fare({ id: "a" })], RATES, [], { now: NOW }).reason, "NO_MARGIN_RULE");
  });

  test("the most specific active rule wins", () => {
    const rules = [RULE, { ...RULE, id: "airline", airlineCode: "3T", marginPercent: 8 }, { ...RULE, id: "route", origin: "KSL", destination: "JED", marginPercent: 6 }, { ...RULE, id: "off", origin: "KSL", destination: "JED", airlineCode: "3T", active: false }];
    assert.equal(resolveMarginRule(rules, { airlineCode: "3T", origin: "KSL", destination: "JED" }).id, "route");
    assert.equal(resolveMarginRule(rules, { airlineCode: "3T", origin: "PZU", destination: "JED" }).id, "airline");
    assert.equal(resolveMarginRule(rules, { airlineCode: "J4", origin: "PZU", destination: "JED" }).id, "r1");
  });

  test("the customer-facing part carries only the sale price; cost stays internal", () => {
    const result = quoteFare([fare({ id: "a", totalAmount: 150 })], RATES, [RULE], { now: NOW, travelers: 2 });
    assert.equal(result.ok, true);
    assert.deepEqual(Object.keys(result.sale).sort(), ["airlineCode", "departDate", "destination", "flightNumber", "observedAt", "origin", "perTravelerSdg", "totalSdg", "travelers"].sort());
    assert.equal(result.sale.perTravelerSdg, 429000);
    assert.equal(result.sale.totalSdg, 858000);
    assert.equal(result.internal.costSdg, 390000);
  });
});

import { compareFares, detectOutliers } from "../src/modules/whatsapp-bot/fare-quote.js";

describe("fare review and comparison", () => {
  test("outliers need 3+ fresh readings of the same flight; held fares are never picked", () => {
    const three = [fare({ id: "a", totalAmount: 150 }), fare({ id: "b", totalAmount: 152 }), fare({ id: "c", totalAmount: 40 })];
    const out = detectOutliers(three, RATES, { now: NOW });
    assert.deepEqual([...out.keys()], ["c"]);
    assert.equal(detectOutliers(three.slice(1), RATES, { now: NOW }).size, 0, "two readings: cannot tell which is wrong");
    const { best, skipped } = pickCheapest([...three.slice(0, 2), { ...three[2], reviewStatus: "QUARANTINED" }], RATES, { now: NOW });
    assert.equal(best.fare.id, "a");
    assert.deepEqual(skipped, [{ id: "c", reason: "QUARANTINED" }]);
  });

  test("different flight numbers / cabins / passenger types are compared separately", () => {
    const groups = compareFares([fare({ id: "a" }), fare({ id: "b", flightNumber: "3T9" }), fare({ id: "c", cabin: "Y" }), fare({ id: "d", passengerType: "CHILD" })], RATES, { now: NOW });
    assert.equal(groups.length, 4);
  });

  test("passenger-type margin rule wins over the general one; a child quote uses child fares only", () => {
    const rules = [RULE, { id: "child", service: "FLIGHT", passengerType: "CHILD", marginPercent: 5, minMarginSdg: 0, roundToSdg: 1000, active: true }];
    assert.equal(resolveMarginRule(rules, { passengerType: "CHILD" }).id, "child");
    assert.equal(resolveMarginRule(rules, { passengerType: "ADULT" }).id, "r1");
    const q = quoteFare([fare({ id: "adult" }), fare({ id: "kid", totalAmount: 50, passengerType: "CHILD" })], RATES, rules, { now: NOW, passengerType: "CHILD" });
    assert.equal(q.internal.fareId, "kid");
    assert.equal(q.internal.marginRuleId, "child");
  });
});
