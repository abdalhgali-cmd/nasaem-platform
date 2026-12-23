import "./env.js";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import prisma from "../src/config/database.js";
import { comparePassword } from "../src/utils/password.js";
import { QA_ACCOUNTS, setupQaServices } from "../src/scripts/setup-qa-services.js";

const emails = QA_ACCOUNTS.map((a) => a.email);
const password = "synthetic-qa-password-1";
const env = (over = {}) => ({ ...process.env, NODE_ENV: "production", DEPLOYMENT_ENVIRONMENT: "staging", ENVIRONMENT_ATTESTATION_KEY: "a".repeat(64), QA_TEST_ACCOUNTS_PASSWORD: password, ...over });
after(() => prisma.user.deleteMany({ where: { email: { in: emails } } }));

test("production and unproved environments are refused before any database access", async () => {
  const untouched = new Proxy({}, { get() { assert.fail("must not reach the database"); } });
  for (const over of [{ DEPLOYMENT_ENVIRONMENT: "production" }, { DEPLOYMENT_ENVIRONMENT: undefined }, { ENVIRONMENT_ATTESTATION_KEY: "" }]) {
    for (const apply of [false, true]) await assert.rejects(setupQaServices(untouched, { apply, env: env(over) }), { code: "QA_ONLY" });
  }
});

test("dry-run writes nothing; apply is repeatable, sets no price, touches only its own accounts, and disables them without a password", async () => {
  const others = () => prisma.user.findMany({ where: { email: { notIn: emails } }, select: { id: true, status: true, passwordHash: true, sessionVersion: true }, orderBy: { id: "asc" } });
  const staff = await others();
  const prices = await prisma.visaType.findMany({ select: { code: true, basePrice: true, pricingMode: true, active: true }, orderBy: { code: "asc" } });
  assert.equal((await setupQaServices(prisma, { env: env() })).mode, "dry-run");
  assert.equal(await prisma.user.count({ where: { email: { in: emails } } }), 0);

  await assert.rejects(setupQaServices(prisma, { apply: true, env: env({ QA_TEST_ACCOUNTS_PASSWORD: "short" }) }), { code: "WEAK_PASSWORD" });
  const first = await setupQaServices(prisma, { apply: true, env: env() });
  const second = await setupQaServices(prisma, { apply: true, env: env() });
  assert.deepEqual([second.after, first.after.activeTestAccounts], [first.after, 3]);
  assert.ok(!JSON.stringify(first).includes(password));
  const accounts = await prisma.user.findMany({ where: { email: { in: emails } } });
  assert.deepEqual(accounts.map((a) => a.role).sort(), ["ACCOUNTANT", "ADMIN", "EMPLOYEE"]);
  assert.ok(await comparePassword(password, accounts[0].passwordHash));
  assert.ok((await prisma.visaType.count({ where: { code: { in: ["VISA-ETHIOPIA", "VISA-UGANDA", "VISA-SOUTH-SUDAN"] } } })) === 3);

  assert.equal((await setupQaServices(prisma, { apply: true, env: env({ QA_TEST_ACCOUNTS_PASSWORD: "" }) })).accounts.disabled, 3);
  assert.equal(await prisma.user.count({ where: { email: { in: emails }, status: "ACTIVE" } }), 0);
  assert.deepEqual(await others(), staff);
  assert.deepEqual(await prisma.visaType.findMany({ select: { code: true, basePrice: true, pricingMode: true, active: true }, orderBy: { code: "asc" } }), prices);
});
