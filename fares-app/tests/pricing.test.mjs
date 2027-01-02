import { describe, test } from "node:test";
import assert from "node:assert/strict";
import * as app from "../www/js/pricing.js";
import * as server from "../../backend/src/modules/whatsapp-bot/fare-quote.js";
import { faresToWorkbook, workbookToFares } from "../www/js/xlsx.js";
import { createStore, freshness } from "../www/js/store.js";

const NOW = new Date("2026-12-08T10:00:00Z");
const obs = (h) => new Date(NOW.getTime() - h * 3600_000).toISOString();
const F = (o) => ({ id: o.id, source: "TARCO", account: "A", airlineCode: "3T", origin: "KRT", destination: "JED", departDate: "2026-12-20", flightNumber: "3T501", cabin: null, passengerType: "ADULT", totalAmount: 700, netAmount: null, currency: "SAR", seatsAvailable: 5, available: true, observedAt: obs(1), reviewStatus: "ACTIVE", ...o });
const fares = [
  F({ id: "sar", account: "TARCO-SAR", totalAmount: 700, netAmount: 650 }),
  F({ id: "omr", account: "TARCO-OMR", totalAmount: 70, currency: "OMR" }),
  F({ id: "usd", account: "TARCO-USD", totalAmount: 180, currency: "USD" }),
  F({ id: "egp", account: "TARCO-EGP", totalAmount: 3000, currency: "EGP" }), // outlier: 657k vs ~2.1M
  F({ id: "aed", account: "BADR-AED", source: "BADR", airlineCode: "J4", flightNumber: "J4 501", totalAmount: 600, currency: "AED" }),
  F({ id: "old", account: "TARCO-SDG", totalAmount: 1_000_000, currency: "SDG", observedAt: obs(40) }),
  F({ id: "kid", account: "TARCO-SAR", passengerType: "CHILD", totalAmount: 500 }),
];
const RULES = [
  { id: "all", service: "FLIGHT", marginPercent: 10, minMarginSdg: 0, roundToSdg: 1000, active: true },
  { id: "badr", service: "FLIGHT", airlineCode: "J4", marginPercent: 8, minMarginSdg: 0, roundToSdg: 1000, active: true },
  { id: "kid", service: "FLIGHT", passengerType: "CHILD", marginPercent: 5, minMarginSdg: 0, roundToSdg: 500, active: true },
];

describe("app pricing = server pricing", () => {
  test("cheapest account, outliers and margin rules match the server on the same fares", () => {
    for (const fn of ["pickCheapest"]) {
      const a = app[fn](fares, app.DEFAULT_RATES, { now: NOW }); const s = server[fn](fares, app.DEFAULT_RATES, { now: NOW });
      assert.equal(a.best.fare.id, s.best.fare.id); assert.deepEqual(a.skipped, s.skipped);
    }
    assert.deepEqual([...app.detectOutliers(fares, app.DEFAULT_RATES, { now: NOW })], [...server.detectOutliers(fares, app.DEFAULT_RATES, { now: NOW })]);
    for (const q of [{ airlineCode: "J4" }, { passengerType: "CHILD" }, { airlineCode: "3T", origin: "KRT" }]) assert.equal(app.resolveMarginRule(RULES, q)?.id, server.resolveMarginRule(RULES, q)?.id);
    assert.deepEqual(app.applyMargin(2047500, RULES[0]), server.applyMargin(2047500, RULES[0]));
  });

  test("owner rates: SAR net 650 × 3150 is the cheapest Tarco account; the EGP outlier is set aside, not deleted", () => {
    const flights = app.compareFlights(fares, app.DEFAULT_RATES, RULES, { now: NOW });
    const tarco = flights.find((f) => f.airlineCode === "3T" && f.passengerType === "ADULT");
    assert.equal(tarco.cheapest.account, "TARCO-SAR");
    assert.equal(tarco.cheapest.costSdg, 2047500);
    assert.equal(tarco.sale.saleSdg, 2253000); // +10% → 2,252,250 → rounded up
    const egp = tarco.accounts.find((a) => a.id === "egp");
    assert.equal(egp.reason, "SUSPECT");
    assert.equal(tarco.accounts.find((a) => a.id === "old").reason, "STALE");
    assert.equal(tarco.accounts.length, 5);
    const badr = flights.find((f) => f.airlineCode === "J4");
    assert.equal(badr.sale.ruleId, "badr");
    const kid = flights.find((f) => f.passengerType === "CHILD");
    assert.equal(kid.sale.ruleId, "kid");
  });

  test("a manual margin override replaces the rules for the comparison only", () => {
    const [f] = app.compareFlights([fares[0]], app.DEFAULT_RATES, RULES, { now: NOW, marginOverride: "0" });
    assert.equal(f.sale.saleSdg, 2048000);
  });
});

describe("Excel and offline cache", () => {
  test("export → import keeps accounts, currencies, flight, seats and observation time", () => {
    const bytes = faresToWorkbook(fares, app.DEFAULT_RATES);
    const { fares: back, rates, errors } = workbookToFares(bytes, { currencies: app.CURRENCIES });
    assert.deepEqual(errors, []);
    assert.equal(back.length, fares.length);
    const aed = back.find((f) => f.account === "BADR-AED");
    assert.equal(aed.source, "BADR"); assert.equal(aed.airlineCode, "J4"); assert.equal(aed.flightNumber, "J4 501");
    assert.equal(aed.seatsAvailable, 5); assert.equal(aed.observedAt, fares[4].observedAt);
    assert.equal(rates.OMR, 31500);
  });

  test("bad rows are reported, not imported", () => {
    const bytes = faresToWorkbook([F({ id: "x", origin: "??", currency: "SAR" }), F({ id: "y", currency: "QAR" }), F({ id: "z" })], app.DEFAULT_RATES);
    const { fares: back, errors } = workbookToFares(bytes, { currencies: app.CURRENCIES });
    assert.equal(back.length, 1); assert.equal(errors.length, 2);
  });

  test("offline cache: data is labelled by origin and age; an import can be undone", () => {
    const mem = new Map(); const storage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: (k) => mem.delete(k) };
    const store = createStore(storage);
    assert.equal(freshness(store.get().data).level, "none");
    store.applyFeed({ fares: [F({ id: "s1", departDate: "2099-01-01" })], rates: { SAR: 3150 }, marginRules: [], maxAgeHours: 24, serverTime: NOW.toISOString() });
    assert.equal(freshness(store.get().data).level, "fresh");
    assert.equal(freshness(store.get().data, new Date(Date.now() + 30 * 3600_000)).level, "stale");
    store.applyImport({ fares: [F({ id: "x1" })], rates: {} });
    assert.equal(freshness(store.get().data).level, "snapshot");
    assert.ok(store.undoImport());
    assert.equal(store.get().data.fares[0].id, "s1");
    assert.equal(createStore(storage).get().data.fares[0].id, "s1", "survives an app restart");
  });

  test("no secret or token is shipped in the app", async () => {
    const { readdirSync, readFileSync } = await import("node:fs");
    const dir = new URL("../www/js/", import.meta.url);
    for (const f of readdirSync(dir)) {
      const src = readFileSync(new URL(f, dir), "utf8");
      assert.doesNotMatch(src, /FARE_INGEST_TOKEN|WHATSAPP_APP_SECRET|Bearer [A-Za-z0-9]{20,}|[0-9a-f]{48,}/, f);
    }
  });
});
