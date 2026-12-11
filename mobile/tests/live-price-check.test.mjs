import { test } from "node:test";
import assert from "node:assert/strict";
import { findFreshPricedItem, assessLiveFixedPrice } from "../www/js/live-price-check.js";
import { fixedPricing, fixedTotalSummary } from "../www/js/pricing-view.js";

const packageItem = { id: "pkg1", code: "SVC-UMRAH-AIR", category: "UMRAH_PACKAGE", pricingMode: "FIXED", basePrice: "796", currency: "SAR", priceUnit: "PER_TRAVELER", isVisaType: false };
const visaItem = { id: "visa1", code: "VISA-EGYPT-CLEARANCE-AIR", isVisaType: true, pricingMode: "FIXED", basePrice: "120", currency: "USD", priceUnit: "PER_TRAVELER" };

test("match exact published package, never another service or a missing item", () => {
  assert.equal(findFreshPricedItem(packageItem, { packages: [{ ...packageItem, id: "other" }, packageItem] }).id, "pkg1");
  assert.equal(findFreshPricedItem(packageItem, { packages: [] }), null);
  assert.equal(findFreshPricedItem(visaItem, { catalog: { services: [{ ...visaItem, isVisaType: false }], visaTypes: [visaItem] } }).id, "visa1");
});
test("fixed amount, currency, unit and payment timing require re-confirmation", () => {
  assert.equal(assessLiveFixedPrice(packageItem, { ...packageItem }).status, "CURRENT");
  for (const change of [{ basePrice: "850" }, { currency: "USD" }, { priceUnit: "PER_REQUEST" }, { paymentAfterDocumentReview: true }]) {
    assert.equal(assessLiveFixedPrice(packageItem, { ...packageItem, ...change }).status, "CHANGED");
  }
});
test("a changed, added or removed SDG conversion requires reviewing the fresh equivalent", () => {
  for (const [oldRate, newRate] of [[9200, 10000], [null, 9200], [9200, null], [undefined, 9200], [9200, 0], [9200, undefined]]) {
    const previous = { ...visaItem, fxRateToSdg: oldRate };
    const latest = { ...visaItem, fxRateToSdg: newRate };
    const verdict = assessLiveFixedPrice(previous, latest);
    assert.equal(verdict.status, "CHANGED", `SDG rate ${oldRate} → ${newRate}`);
    assert.equal(verdict.item, latest, "the review receives the freshly fetched exchange rate");
    const before = fixedTotalSummary(fixedPricing(previous), 2);
    const after = fixedTotalSummary(fixedPricing(verdict.item), 2);
    assert.equal(after.total, before.total, "the charge in the original currency is unchanged");
    assert.notEqual(after.sdgText, before.sdgText, "the customer sees the changed equivalent or its unavailability");
  }
});
test("equivalent exchange-rate representations do not require a new confirmation", () => {
  for (const [oldRate, newRate] of [["9200", 9200], [null, undefined], [0, null]]) {
    assert.equal(assessLiveFixedPrice({ ...visaItem, fxRateToSdg: oldRate }, { ...visaItem, fxRateToSdg: newRate }).status, "CURRENT");
  }
});
test("an SDG-priced service has no converted equivalent to reconfirm", () => {
  const previous = { ...visaItem, currency: "SDG", fxRateToSdg: 1 };
  for (const fxRateToSdg of [10000, null, undefined, 0]) {
    const latest = { ...previous, fxRateToSdg };
    assert.equal(assessLiveFixedPrice(previous, latest).status, "CURRENT");
    const summary = fixedTotalSummary(fixedPricing(latest), 2);
    assert.equal(summary.sdgText, "");
    assert.equal(summary.sdgAmountText, "");
  }
});
test("missing, inactive or non-fixed item never grants booking confirmation", () => {
  for (const changed of [null, { ...packageItem, active: false }, { ...packageItem, pricingMode: "QUOTE" }, { ...packageItem, basePrice: "0" }]) {
    assert.equal(assessLiveFixedPrice(packageItem, changed).status, "UNAVAILABLE");
  }
});
