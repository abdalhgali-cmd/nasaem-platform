import "./env.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { newApplicationRefusal } from "../src/modules/service-scope/intake-scope.js";

const db = (service, visa = null) => ({ service: { findUnique: async () => service }, visaType: { findUnique: async () => visa } });
test("ALL intake still refuses disabled catalog selections; unknown ids and Egypt variants keep their own validation", async () => {
  for (const env of [{}, { PUBLIC_INTAKE_SCOPE: "ALL" }]) {
    assert.equal((await newApplicationRefusal({ serviceId: "off" }, { db: db({ code: "SVC-FLIGHT", category: "flight", active: false }), env })).error, "SERVICE_NOT_OFFERED");
    assert.equal((await newApplicationRefusal({ serviceId: "off" }, { db: db({ code: "SVC-HOTEL", category: "hotel", active: false }), env })).error, "SERVICE_NOT_OFFERED");
    assert.equal((await newApplicationRefusal({ visaTypeId: "off" }, { db: db(null, { code: "VISA-WORK", category: "OTHER", active: false }), env })).error, "SERVICE_NOT_OFFERED");
    // A nonexistent id is answered by the existing validation (clean 409 / 404, nothing created).
    assert.equal(await newApplicationRefusal({ serviceId: "missing" }, { db: db(null), env }), null);
    // A disabled Egypt approval variant is refused by the submission service as EGYPT_VARIANT_UNAVAILABLE.
    assert.equal(await newApplicationRefusal({ visaTypeId: "eg" }, { db: db(null, { code: "VISA-EGYPT-CLEARANCE-AIR", category: "OTHER", active: false }), env }), null);
  }
});
test("active published services use the approved default while explicit rollout restrictions remain effective", async () => {
  const options = { db: db({ code: "SVC-FLIGHT", category: "flight", active: true }), env: {} };
  assert.equal(await newApplicationRefusal({ serviceId: "flight" }, options), null);
  assert.equal((await newApplicationRefusal({ serviceId: "flight" }, { ...options, env: { PUBLIC_INTAKE_SCOPE: "UMRAH,EGYPT_CLEARANCE" } })).error, "SERVICE_NOT_OFFERED");
  assert.equal(await newApplicationRefusal({}, { db: db(null), env: {} }), null, "general inquiries remain available");
  // All published services now include hotels, while an explicit restricted
  // rollout can still exclude them without changing their catalog records.
  const hotel = { db: db({ code: "SVC-HOTEL", category: "hotel", active: true }), env: {} };
  assert.equal(await newApplicationRefusal({ serviceId: "hotel" }, hotel), null);
  assert.equal((await newApplicationRefusal({ serviceId: "hotel" }, { ...hotel, env: { PUBLIC_INTAKE_SCOPE: "UMRAH,EGYPT_CLEARANCE" } })).error, "SERVICE_NOT_OFFERED");
  assert.equal(await newApplicationRefusal({ serviceId: "hotel" }, { ...hotel, env: { PUBLIC_INTAKE_SCOPE: "UMRAH,HOTEL" } }), null, "enabled by an explicit scope");
});

test("all nine seeded service categories and the three travel packages accept applications by default", async () => {
  const published = [
    ["SVC-FLIGHT", "flight"], ["SVC-HOTEL", "hotel"], ["SVC-UMRAH", "umrah"],
    ["SVC-FAMILY-VISIT", "family_visit"], ["SVC-WORK-VISA", "work_visa"],
    ["SVC-EGYPT-CLEARANCE", "egypt_clearance"], ["SVC-FERRY", "ferry"],
    ["SVC-INTL-VISA", "intl_visa"], ["SVC-TASHEEL", "tasheel"],
    ["SVC-PKG-FAMILY", "package"], ["SVC-PKG-HONEYMOON", "package"], ["SVC-PKG-BUSINESS", "package"],
  ];
  for (const [code, category] of published) {
    assert.equal(await newApplicationRefusal({ serviceId: code }, { db: db({ code, category, active: true }), env: {} }), null, code);
  }
});
