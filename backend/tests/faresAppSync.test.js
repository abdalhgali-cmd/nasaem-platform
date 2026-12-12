// The staff prices app («نسائم لأسعار الطيران», fares-app/) against the real
// API: its own api.js signs in, syncs, saves rates centrally and logs out.
// Checks staff permissions and that no server secret reaches the app.
import "./env.js";
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import app from "../src/app.js";
import prisma from "../src/config/database.js";
import { createStaffUser } from "./helpers/staff.js";
import { CONFIG } from "../../fares-app/www/js/config.js";
import { fetchFeed, login, logout, saveRates } from "../../fares-app/www/js/api.js";

const INGEST = "ingest-token-sync-0123456789abcdef";
const day = new Date(Date.now() + 6 * 86400_000).toISOString().slice(0, 10);

describe("fares app ↔ API: sign-in, sync, permissions, no secrets", () => {
  let server; let admin; let employee; let saved; let previousRates;
  before(async () => {
    saved = { FARE_INGEST_TOKEN: process.env.FARE_INGEST_TOKEN };
    process.env.FARE_INGEST_TOKEN = INGEST;
    server = app.listen(0, "127.0.0.1");
    await new Promise((r) => server.once("listening", r));
    CONFIG.servers.unshift({ id: "local-test", label: "test", apiBaseUrl: `http://127.0.0.1:${server.address().port}/api` });
    admin = await createStaffUser({ role: "ADMIN" });
    employee = await createStaffUser({ role: "EMPLOYEE" });
    await prisma.supplierFare.deleteMany({});
    const fare = (o) => ({ source: "TARCO", account: "TARCO-SAR", airlineCode: "3T", origin: "KRT", destination: "JED", departDate: day, flightNumber: "3T501", totalAmount: 700, netAmount: 650, currency: "SAR", observedAt: new Date().toISOString(), ...o });
    const res = await request(app).post("/api/whatsapp-bot/fares/ingest").set("Authorization", `Bearer ${INGEST}`).send({ fares: [
      fare(), fare({ account: "TARCO-OMR", totalAmount: 70, netAmount: null, currency: "OMR" }), fare({ account: "TARCO-USD", totalAmount: 180, netAmount: null, currency: "USD" }),
      fare({ source: "BADR", account: "BADR-AED", airlineCode: "J4", flightNumber: "J4 501", totalAmount: 600, netAmount: null, currency: "AED" }),
      fare({ passengerType: "CHILD", totalAmount: 530, netAmount: null }), fare({ passengerType: "INFANT", totalAmount: 90, netAmount: null }),
    ] });
    assert.equal(res.status, 200);
  });
  after(async () => {
    await prisma.supplierFare.deleteMany({});
    CONFIG.servers.shift();
    await new Promise((r) => server.close(r));
    if (saved.FARE_INGEST_TOKEN === undefined) delete process.env.FARE_INGEST_TOKEN; else process.env.FARE_INGEST_TOKEN = saved.FARE_INGEST_TOKEN;
  });

  test("wrong password and employees are refused; a manager signs in and syncs all fares", async () => {
    await assert.rejects(login("local-test", admin.email, "wrong-password-1"), (e) => e.status === 401);
    await assert.rejects(login("local-test", employee.email, employee.password), (e) => e.status === 403, "the app is for managers");
    const s = await login("local-test", admin.email, admin.password);
    assert.equal(s.user.role, "ADMIN");
    const feed = await fetchFeed(s);
    assert.equal(feed.fares.length, 6);
    assert.deepEqual(new Set(feed.fares.map((f) => f.passengerType)), new Set(["ADULT", "CHILD", "INFANT"]));
    assert.deepEqual(new Set(feed.fares.map((f) => f.airlineCode)), new Set(["3T", "J4"]));
    assert.deepEqual(feed.currencies, ["SDG", "SAR", "OMR", "AED", "USD", "EGP"]);
    const text = JSON.stringify(feed);
    for (const secret of [INGEST, "FARE_INGEST_TOKEN", "WHATSAPP", "passwordHash", "quoteKey"]) assert.ok(!text.includes(secret), `feed must not carry ${secret}`);
  });

  test("an employee token cannot read the feed even if the app check is bypassed", async () => {
    const res = await request(app).post("/api/auth/login").send({ email: employee.email, password: employee.password });
    const s = { serverId: "local-test", token: res.body.data.token };
    await assert.rejects(fetchFeed(s), (e) => e.status === 403);
  });

  test("central rates are saved with the session (Bearer, no CSRF cookie) and come back in the next sync", async () => {
    const s = await login("local-test", admin.email, admin.password);
    previousRates = (await fetchFeed(s)).rates;
    await saveRates(s, { SAR: 3150, OMR: 31500, AED: 3390, USD: 12200, EGP: 219 });
    const feed = await fetchFeed(s);
    assert.equal(Number(feed.rates.SAR), 3150); assert.equal(Number(feed.rates.EGP), 219); assert.equal(Number(feed.rates.AED), 3390);
    await saveRates(s, Object.fromEntries(Object.entries(previousRates).filter(([c]) => ["SAR", "OMR", "AED", "USD", "EGP"].includes(c)).map(([c, v]) => [c, v ?? null])));
  });

  test("logout revokes the session: the old token can no longer sync", async () => {
    const s = await login("local-test", admin.email, admin.password);
    await fetchFeed(s);
    await logout(s);
    await assert.rejects(fetchFeed(s), (e) => e.status === 401);
  });
});
