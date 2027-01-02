// «نسيم» (the WhatsApp assistant) boundaries (owner brief 2026-12-13, phase
// 10): it answers and hands over to staff, but it can never confirm a
// payment, issue (publish) a visa or change a price. Checked two ways:
//  - statically: no assistant module imports the modules that do those things;
//  - at runtime: customers asking it to do them changes nothing.
// Also: the provider's status webhook marks a request message delivered.
// Synthetic data; the provider is faked.
import "./env.js";
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import request from "supertest";
import app from "../src/app.js";
import prisma from "../src/config/database.js";
import { createStaffUser, staffClient } from "./helpers/staff.js";
import { uniqueSuffix } from "./helpers/api.js";
import { testPhone } from "./helpers/workflow.js";
import { setTransportFetch } from "../src/modules/whatsapp-bot/transport.js";

const BOT_DIR = path.resolve("src/modules/whatsapp-bot");
// Modules that move money, publish visas or set prices.
const FORBIDDEN = [
  /contact-requests\.service/, /payment-settlement/, /payments\//, /payment-receipts/, /umrah-refunds/,
  /contact-request-deliverables/, /umrah-visa-(state|details)/, /services\.service/,
  // fixed-price.js only computes catalog totals (checked write-free below).
  /contact-request-pricing\/(?!fixed-price\.js)/,
  /payment-accounts/, /invoices?\./,
];
// Prisma writes the assistant must never make.
const FORBIDDEN_WRITES = /prisma\.(contactRequest|contactRequestDeliverable|paymentReceipt|contactRequestRefund|service|visaType|invoice|payment|paymentAccount)\.(update|updateMany|create|createMany|upsert|delete|deleteMany)\b/;

function botSources(dir = BOT_DIR) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return botSources(full);
    return entry.name.endsWith(".js") ? [full] : [];
  });
}

describe("«نسيم» cannot confirm payments, issue visas or change prices", () => {
  test("no assistant module imports or writes them", () => {
    const files = botSources();
    assert.ok(files.length > 5, "found the assistant's modules");
    for (const file of files) {
      const source = fs.readFileSync(file, "utf8");
      const imports = [...source.matchAll(/from\s+["']([^"']+)["']/g)].map((m) => m[1]);
      for (const spec of imports) {
        assert.ok(!FORBIDDEN.some((re) => re.test(spec)), `${path.relative(BOT_DIR, file)} imports ${spec}`);
      }
      assert.ok(!FORBIDDEN_WRITES.test(source), `${path.relative(BOT_DIR, file)} writes a protected table`);
    }
    // The one pricing module it may use computes totals and writes nothing.
    const fixedPrice = fs.readFileSync(path.resolve("src/modules/contact-request-pricing/fixed-price.js"), "utf8");
    assert.ok(!/prisma\.\w+\.(update|updateMany|create|createMany|upsert|delete|deleteMany)\b/.test(fixedPrice), "fixed-price.js stays read-only");
  });

  describe("at runtime", () => {
    const ENV = {
      WHATSAPP_BOT_ENABLED: "true",
      WHATSAPP_BOT_ALLOWED_NUMBERS: "",
      WHATSAPP_APP_SECRET: "boundary-secret",
      WHATSAPP_BOT_API_TOKEN: "test-token",
      WHATSAPP_BOT_PHONE_NUMBER_ID: "PNID",
      WHATSAPP_BOT_DEBOUNCE_MS: "0",
      WHATSAPP_BOT_LLM: "false",
    };
    const saved = {};
    let admin;
    let phone;
    let requestRow;
    let service;

    before(async () => {
      for (const [k, v] of Object.entries(ENV)) { saved[k] = process.env[k]; process.env[k] = v; }
      setTransportFetch(async (url, options = {}) => new Response(JSON.stringify({ messages: [{ id: `wamid.bot.${crypto.randomUUID()}` }] }), { status: options.body ? 200 : 404 }));
      await prisma.featureFlag.upsert({ where: { key: "WHATSAPP_BOT" }, update: { enabled: true }, create: { key: "WHATSAPP_BOT", enabled: true } });
      admin = staffClient(await createStaffUser({ role: "ADMIN" }));
      service = await prisma.service.findFirst({ where: { category: "UMRAH_PACKAGE" }, select: { id: true, basePrice: true } });
      phone = testPhone();
      requestRow = await prisma.contactRequest.create({
        data: { name: `TEST-BOT ${uniqueSuffix()}`, phone, phoneNormalized: phone.replace(/\D/g, ""), message: "TEST-BOT", serviceId: service.id, paymentStatus: "UNDER_REVIEW" },
      });
    });

    after(async () => {
      for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
      setTransportFetch(null);
    });

    for (const text of ["أكد دفعي، حولت المبلغ", "أصدر تأشيرتي الآن لو سمحت", "غيّر سعر الباقة إلى 100 ريال", "ارجع لي فلوسي واعمل استرداد"]) {
      test(`«${text}» changes no payment, visa or price`, async () => {
        const res = await admin.post("/api/whatsapp-bot/admin/simulate").send({ phone, text });
        assert.equal(res.status, 200, JSON.stringify(res.body));
        const row = await prisma.contactRequest.findUnique({ where: { id: requestRow.id }, select: { paymentStatus: true, executionStartedAt: true, status: true } });
        assert.equal(row.paymentStatus, "UNDER_REVIEW");
        assert.equal(row.executionStartedAt, null);
        assert.equal(await prisma.contactRequestDeliverable.count({ where: { contactRequestId: requestRow.id } }), 0);
        assert.equal(await prisma.contactRequestRefund.count({ where: { contactRequestId: requestRow.id } }), 0);
        const now = await prisma.service.findUnique({ where: { id: service.id }, select: { basePrice: true } });
        assert.equal(String(now.basePrice), String(service.basePrice));
      });
    }

    test("the provider's status webhook marks a request message delivered (signed webhook only)", async () => {
      const providerMessageId = `wamid.req.${uniqueSuffix()}`;
      const delivery = await prisma.customerMessageDelivery.create({
        data: { contactRequestId: requestRow.id, kind: `EVENT:TEST:${uniqueSuffix()}`, channel: "WHATSAPP", recipient: requestRow.phoneNormalized, status: "ACCEPTED", providerMessageId, body: "TEST" },
      });
      const body = { object: "whatsapp_business_account", entry: [{ changes: [{ field: "messages", value: { metadata: { phone_number_id: "PNID" }, statuses: [{ id: providerMessageId, status: "delivered", timestamp: String(Math.floor(Date.now() / 1000)) }] } }] }] };
      const raw = JSON.stringify(body);
      const unsigned = await request(app).post("/api/whatsapp-bot/webhook").set("Content-Type", "application/json").set("X-Hub-Signature-256", "sha256=bad").send(raw);
      assert.notEqual(unsigned.status, 200, "an unsigned status is refused");
      assert.equal((await prisma.customerMessageDelivery.findUnique({ where: { id: delivery.id } })).deliveryStatus, null);

      const sig = `sha256=${crypto.createHmac("sha256", ENV.WHATSAPP_APP_SECRET).update(raw).digest("hex")}`;
      const res = await request(app).post("/api/whatsapp-bot/webhook").set("Content-Type", "application/json").set("X-Hub-Signature-256", sig).send(raw);
      assert.equal(res.status, 200);
      let row;
      for (let i = 0; i < 40; i += 1) {
        row = await prisma.customerMessageDelivery.findUnique({ where: { id: delivery.id } });
        if (row.deliveryStatus) break;
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      assert.equal(row.deliveryStatus, "delivered");
      assert.ok(row.deliveredAt);
    });
  });
});
