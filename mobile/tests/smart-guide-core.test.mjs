import { test } from "node:test";
import assert from "node:assert/strict";
import { GUIDE_CHOICES, guideService, guideOutcome } from "../www/js/smart-guide-core.js";

test("guide covers agency services and tracking without inventing catalog entries", () => {
  assert.deepEqual(GUIDE_CHOICES.map((choice) => choice.key), ["umrah", "egypt", "flights", "hotels", "ferries", "visas", "tasheel", "packages", "tracking"]);
});
test("only actual catalog entries can be selected", () => {
  const catalog = { services: [{ id: "u", code: "SVC-UMRAH" }, { id: "f", code: "SVC-FLIGHT" }, { id: "e", code: "VISA-EGYPT-CLEARANCE-AIR" }], visaTypes: [] };
  assert.equal(guideService(catalog, "umrah").id, "u");
  assert.equal(guideOutcome("egypt", catalog).service.id, "e");
  assert.deepEqual(guideOutcome("tracking", catalog), { action: "track" });
  assert.deepEqual(guideOutcome("other", catalog), { action: "unknown" });
});
test("unknown or empty published catalog never fabricates a price or service", () => {
  assert.deepEqual(guideOutcome("umrah", { services: [], visaTypes: [] }), { action: "unavailable" });
  assert.deepEqual(guideOutcome("egypt", null), { action: "unavailable" });
  assert.equal(guideService({ services: [{ code: "SVC-HOTEL" }] }, "egypt"), null);
});


test("guide routes travel and appointment requests only to active catalog records", () => {
  for (const [key, code] of Object.entries({ flights: "SVC-FLIGHT", hotels: "SVC-HOTEL", ferries: "SVC-FERRY", tasheel: "SVC-TASHEEL" })) {
    const service = { id: key, code };
    assert.deepEqual(guideOutcome(key, { services: [service] }), { action: "service", service });
    assert.deepEqual(guideOutcome(key, { services: [{ ...service, active: false }] }), { action: "unavailable" });
  }
});

test("visa and travel-package choices keep their exact catalog IDs and omit inactive or Umrah entries", () => {
  const visa = { id: "international", code: "VISA-INTERNATIONAL", category: "INTERNATIONAL" };
  const pkg = { id: "honeymoon", code: "SVC-PKG-HONEYMOON", category: "package" };
  const catalog = {
    services: [pkg, { id: "umrah", code: "SVC-UMRAH-SEA", category: "UMRAH_PACKAGE" }, { id: "off-pkg", category: "package", active: false }],
    visaTypes: [visa, { id: "umrah-visa", code: "VISA-UMRAH" }, { id: "off-visa", code: "VISA-WORK", active: false }],
  };
  assert.deepEqual(guideOutcome("visas", catalog), { action: "choose", services: [visa] });
  assert.deepEqual(guideOutcome("packages", catalog), { action: "choose", services: [pkg] });
  assert.deepEqual(guideOutcome("packages", null), { action: "unavailable" });
});
