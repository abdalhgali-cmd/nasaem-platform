import "./env.js";
import { after, afterEach, before, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import prisma from "../src/config/database.js";
import { app, request, uniqueSuffix } from "./helpers/api.js";
import { createStaffUser, staffClient } from "./helpers/staff.js";
import { assertQaOtpAllowed } from "../src/modules/qa-otp/qa-otp.js";
import { requestLoginCode, verifyLoginCode } from "../src/modules/contact-request-tracking/contact-request-tracking.service.js";
import { startServer } from "../src/startup.js";

// The QA code inbox (modules/qa-otp). Run with NODE_ENV=production, the way
// QA and production both run, so no debug shortcut can hide a leak.
const original = { ...process.env };
const QA = { NODE_ENV: "production", DEPLOYMENT_ENVIRONMENT: "staging", ENVIRONMENT_ATTESTATION_KEY: "b".repeat(64), QA_OTP_INBOX: "true" };
const testPhone = () => `090000${uniqueSuffix().slice(-4).padStart(4, "0")}`;
const intl = (phone) => `249${phone.slice(1)}`;
const live = (phone) => prisma.contactRequestLoginCode.findFirst({ where: { phone: intl(phone), consumedAt: null }, orderBy: { createdAt: "desc" } });
let admin; let employee; let accountant; let content;
before(async () => { [admin, employee, accountant, content] = await Promise.all(["ADMIN", "EMPLOYEE", "ACCOUNTANT", "CONTENT_MANAGER"].map(async (role) => staffClient(await createStaffUser({ role })))); });
beforeEach(() => { Object.assign(process.env, QA); delete process.env.WHATSAPP_API_TOKEN; delete process.env.WHATSAPP_PHONE_NUMBER_ID; });
afterEach(() => { process.env = { ...original }; });
after(async () => {
  await prisma.activityLog.deleteMany({ where: { entity: "ContactRequestLoginCode" } });
  await prisma.contactRequestLoginCode.deleteMany({ where: { phone: { startsWith: "24990000" } } });
});

describe("never in production", () => {
  test("a server that is not attested as staging refuses to start with the variable, before listening", async () => {
    const wrong = [{ DEPLOYMENT_ENVIRONMENT: "production" }, { DEPLOYMENT_ENVIRONMENT: undefined }, { ENVIRONMENT_ATTESTATION_KEY: "" }, { ENVIRONMENT_ATTESTATION_KEY: "short" }];
    for (const over of wrong) for (const value of ["true", "false", "1"]) assert.throws(() => assertQaOtpAllowed({ ...QA, ...over, QA_OTP_INBOX: value }), /refusing to start/);
    assert.doesNotThrow(() => assertQaOtpAllowed({ ...QA, DEPLOYMENT_ENVIRONMENT: "production", QA_OTP_INBOX: undefined }));
    process.env.DEPLOYMENT_ENVIRONMENT = "production";
    const untouched = { listen: () => assert.fail("must not listen") };
    await assert.rejects(startServer({ app: untouched, db: new Proxy({}, { get: () => assert.fail("must not reach the database") }), port: 0 }), /refusing to start/);
  });
  test("without the switch or the attestation: no code for a test number, and the inbox does not exist even for an administrator", async () => {
    for (const over of [{ QA_OTP_INBOX: "" }, { QA_OTP_INBOX: "false" }, { DEPLOYMENT_ENVIRONMENT: "production" }, { ENVIRONMENT_ATTESTATION_KEY: "" }]) {
      Object.assign(process.env, QA, over);
      const phone = testPhone();
      assert.equal((await requestLoginCode(phone)).error, "OTP_CHANNEL_UNAVAILABLE");
      assert.equal(await live(phone), null);
      assert.equal((await admin.get("/api/qa/otp-inbox")).status, 404);
    }
  });
});

describe("on QA", () => {
  test("the customer's answer and the audit carry no code; only an administrator reads it", async () => {
    const phone = testPhone();
    const asked = await request(app).post("/api/tracking/request-code").send({ phone });
    assert.deepEqual([asked.status, asked.body.delivery, asked.body.debugCode], [200, "QA_INBOX", undefined], JSON.stringify(asked.body));
    const { id, code } = await live(phone);
    assert.match(code, /^\d{6}$/);
    assert.ok(!JSON.stringify([asked.body, asked.headers]).includes(code));
    assert.equal((await request(app).get("/api/qa/otp-inbox")).status, 401);
    for (const who of [employee, accountant, content]) assert.equal((await who.get("/api/qa/otp-inbox")).status, 403);
    const inbox = await admin.get("/api/qa/otp-inbox");
    assert.equal(inbox.body.data.find((row) => row.id === id).code, code);
    assert.equal(inbox.headers["cache-control"], "no-store");
    const signed = await request(app).post("/api/tracking/verify-code").send({ phone, code });
    assert.equal(signed.status, 200);
    const log = await prisma.activityLog.findMany({ where: { entityId: id }, orderBy: { createdAt: "asc" } });
    assert.deepEqual(log.map((row) => row.action), ["QA_OTP_ISSUED", "QA_OTP_VIEWED", "QA_OTP_VERIFIED"]);
    assert.ok(log[1].userId, "who read it");
    assert.ok(!JSON.stringify(log).includes(code) && !JSON.stringify(log).includes(intl(phone)));
  });
  test("any other number keeps the current answer and gets no code", async () => {
    for (const phone of ["0912345678", "0900012345", "+966500001234"]) {
      assert.equal((await requestLoginCode(phone)).error, "OTP_CHANNEL_UNAVAILABLE", phone);
    }
    const real = await prisma.contactRequestLoginCode.create({ data: { phone: "249912345678", code: "424242", expiresAt: new Date(Date.now() + 60_000) } });
    assert.ok(!JSON.stringify((await admin.get("/api/qa/otp-inbox")).body).includes(real.id), "never lists another number");
    await prisma.contactRequestLoginCode.delete({ where: { id: real.id } });
  });
  test("random per request; the previous one dies; expired codes are refused and leave the inbox", async () => {
    const phone = testPhone();
    const codes = [];
    for (let i = 0; i < 4; i += 1) { await requestLoginCode(phone); codes.push((await live(phone)).code); }
    assert.ok(new Set(codes).size > 1);
    if (codes[0] !== codes[3]) assert.equal((await verifyLoginCode(phone, codes[0])).success, false);
    const row = await live(phone);
    await prisma.contactRequestLoginCode.update({ where: { id: row.id }, data: { expiresAt: new Date(Date.now() - 1) } });
    assert.equal((await verifyLoginCode(phone, row.code)).success, false);
    assert.ok(!(await admin.get("/api/qa/otp-inbox")).body.data.some((r) => r.id === row.id));
  });
  test("used once, even at the same moment; five wrong guesses at once end it", async () => {
    const phone = testPhone();
    await requestLoginCode(phone);
    const { code } = await live(phone);
    const both = await Promise.all([1, 2, 3].map(() => verifyLoginCode(phone, code)));
    assert.equal(both.filter((r) => r.success).length, 1);
    assert.equal((await verifyLoginCode(phone, code)).success, false);

    await requestLoginCode(phone);
    const next = (await live(phone)).code;
    const wrong = next === "000000" ? "111111" : "000000";
    await Promise.all([1, 2, 3, 4, 5].map(() => verifyLoginCode(phone, wrong)));
    assert.equal((await verifyLoginCode(phone, next)).success, false, "no attempt is left");
  });
});
