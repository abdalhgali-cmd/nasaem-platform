import { test } from "node:test";
import assert from "node:assert/strict";
import { flightFollowups } from "../src/modules/whatsapp-bot/inbox-offers.js";
import { alertFor, inboxAlerts, pendingAlerts } from "../src/modules/whatsapp-bot/inbox-priority.js";

const now = new Date("2027-01-01T22:40:00Z");
const ago = minutes => new Date(+now - minutes * 60000);
const config = { fareMaxAgeHours: 1, defaultMarginPercent: 10 };
const sale = { origin: "AAA", destination: "BBB", airlineCode: "XX", flightNumber: "XX1",
  departDate: "2027-01-03", travelers: 2, totalSdg: 30000, perTravelerSdg: 15000, observedAt: ago(35) };
const quote = { sale, kind: "SUPPLIER", internal: { fareId: "fake", costAmount: 111, account: "private" },
  parts: [{ type: "ADULT", count: 2, total: 30000 }], missing: [], back: null };
const fare = { ...sale, id: "fake", departDate: new Date(sale.departDate), passengerType: "ADULT",
  observedAt: ago(5), seatsAvailable: 2, totalAmount: 10000, currency: "SDG", available: true };

test("sale only, same fresh flight and passenger total, no cost or booking inference", async () => {
  async function project(changes = {}, stored = quote, sentAt = ago(30)) {
    const db = {
      $queryRaw: async () => [{ id: "chat", sentAt, quote: stored }],
      supplierFare: { findMany: async () => [{ ...fare, ...changes }] },
      botMarginRule: { findMany: async () => [] },
    };
    return (await flightFollowups(db, now, config, async () => ({}))).rows[0];
  }
  const row = await project();
  assert.deepEqual(row.drop, { totalSdg: 22000, observedAt: ago(5) });
  assert.doesNotMatch(JSON.stringify(row), /internal|cost|margin|account|private|booking|fareId/i);
  for (const changes of [{ id: "other" }, { passengerType: "CHILD" }, { seatsAvailable: 1 },
    { flightNumber: "XX2" }, { airlineCode: "XY" }, { destination: "CCC" }, { origin: "CCC" },
    { departDate: ago(1) }, { reviewStatus: "QUARANTINED" }, { available: false },
    { observedAt: ago(31) }, { observedAt: ago(-5) }, { totalAmount: 14000 }]) {
    assert.equal((await project(changes)).drop, null, JSON.stringify(changes));
  }
  assert.equal((await project({ observedAt: ago(61) }, { ...quote, sale: { ...sale, observedAt: ago(90) } }, ago(70))).drop, null);
  for (const changes of [{ missing: ["INFANT"] }, { back: quote }, { kind: "PUBLISHED" },
    { parts: [...quote.parts, { type: "CHILD", total: 3000 }] }]) {
    assert.equal((await project({}, { ...quote, ...changes })).drop, null);
  }
});

test("failed delivery and non-urgent inbound preserve the initial deadline", () => {
  const first = { conversationId: "x", author: "CUSTOMER", body: "سفري بكرة", createdAt: ago(10) };
  const failed = { ...first, author: "STAFF", status: "SENT", createdAt: ago(3) };
  for (const changes of [{ meta: { deliveryStatus: "failed" } }, { error: "DELIVERY_FAILED" }, { status: "PENDING" }]) {
    const alert = pendingAlerts([{ ...first, body: "سلام", createdAt: ago(1) }, { ...failed, ...changes }, first], +now).get("x");
    assert.equal(alertFor(alert, true, false).escalated, true);
    assert.equal(alertFor(alert, false, true).escalated, false);
  }
});

test("Postgres inbox projections: Khartoum midnight, latest sent, reply and staff delivery", {
  skip: process.env.NODE_ENV !== "test" || !process.env.DATABASE_URL?.includes("_test"),
}, async () => {
  const { default: prisma } = await import("../src/config/database.js");
  const rollback = new Error("rollback fixtures");
  await assert.rejects(prisma.$transaction(async db => {
    const { id } = await db.waConversation.create({ data: { waId: "fake-inbox-" + Date.now() } });
    const add = (author, age, data = {}) => db.waMessage.create({ data: {
      conversationId: id, author, createdAt: ago(age), direction: author === "CUSTOMER" ? "INBOUND" : "OUTBOUND",
      status: author === "CUSTOMER" ? "RECEIVED" : "SENT", ...data,
    } });
    const read = () => flightFollowups(db, now, config, async () => ({}));
    const before = await read();
    await add("CUSTOMER", 50, { body: "سفري اليوم" });
    for (const age of [45, 30]) await add("BOT", age, { sentAt: ago(age), intent: "FLIGHT", meta: { quote } });
    await add("BOT", 20, { sentAt: ago(20), intent: "FLIGHT", meta: { quote, deliveryStatus: "failed" } });
    await add("STAFF", 15, { meta: { deliveryStatus: "failed" } });
    const result = await read();
    assert.equal(result.day, "2027-01-02");
    assert.equal(result.sentToday, before.sentToday + 1);
    assert.equal(result.pendingToday, before.pendingToday + 1);
    assert.deepEqual(result.rows.filter(r => r.id === id).map(r => r.sentAt), [ago(30)]);
    await add("CUSTOMER", 10, { body: "في انتظاركم" });
    assert.equal((await read()).pending, before.pending);
    assert.equal((await inboxAlerts(db, +now)).get(id).minutes, 50);
    await add("STAFF", 2, { sentAt: ago(1) });
    assert.equal((await inboxAlerts(db, +now)).has(id), false);
    throw rollback;
  }), error => error === rollback);
});
