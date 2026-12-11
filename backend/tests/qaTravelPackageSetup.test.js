import "./env.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import prisma from "../src/config/database.js";
import { parseSetupArgs, setupQaTravelPackages } from "../src/scripts/setup-qa-travel-packages.js";

const CODES = ["SVC-PKG-FAMILY", "SVC-PKG-HONEYMOON", "SVC-PKG-BUSINESS"];
const SCRIPT = fileURLToPath(new URL("../src/scripts/setup-qa-travel-packages.js", import.meta.url));
const qaEnvironment = () => ({ ...process.env, NODE_ENV: "production", DEPLOYMENT_ENVIRONMENT: "staging", ENVIRONMENT_ATTESTATION_KEY: "a".repeat(64) });
const plain = value => JSON.parse(JSON.stringify(value));

// The real SQL runs on the test database inside a transaction that always
// rolls back. Seeded rows are held under temporary codes, never deleted, so
// this test cannot affect the later suites or their request foreign keys.
async function withIsolatedCatalog(run) {
  const database = new URL(process.env.DATABASE_URL);
  assert.equal(process.env.NODE_ENV, "test");
  assert.ok(["localhost", "127.0.0.1", "postgres"].includes(database.hostname));
  assert.ok(["nasaem_platform_test", "nasaem_egypt_ux"].includes(database.pathname.slice(1)));
  const rollback = new Error("rollback synthetic package fixture");
  try {
    await prisma.$transaction(async tx => {
      for (const code of CODES) {
        const existing = await tx.service.findUnique({ where: { code } });
        if (existing) await tx.service.update({ where: { id: existing.id }, data: { code: `TEST-HELD-${existing.id}` } });
      }
      const db = { service: tx.service, visaRequirement: tx.visaRequirement, $transaction: callback => callback(tx) };
      await run(db, tx);
      throw rollback;
    }, { timeout: 30_000 });
  } catch (error) {
    if (error !== rollback) throw error;
  }
}

test("QA setup defaults to dry-run and refuses production or unproved environments before database access", async () => {
  assert.deepEqual(parseSetupArgs([]), { apply: false, help: false });
  assert.deepEqual(parseSetupArgs(["--apply"]), { apply: true, help: false });
  assert.throws(() => parseSetupArgs(["--aply"]), { code: "INVALID_ARGUMENT" });
  const untouched = new Proxy({}, { get() { assert.fail("a refused environment must not access the database"); } });
  for (const overrides of [
    { DEPLOYMENT_ENVIRONMENT: "production" }, { DEPLOYMENT_ENVIRONMENT: undefined },
    { DEPLOYMENT_ENVIRONMENT: "qa" }, { ENVIRONMENT_ATTESTATION_KEY: "" }, { ENVIRONMENT_ATTESTATION_KEY: "short" },
  ]) {
    for (const apply of [false, true]) {
      await assert.rejects(setupQaTravelPackages(untouched, { apply, env: { ...qaEnvironment(), ...overrides } }), { code: "QA_ONLY" });
    }
  }
  await assert.rejects(setupQaTravelPackages(untouched, { env: { ...qaEnvironment(), EXPECTED_DATABASE_HOST: "different-qa-host.invalid" } }), { code: "INVALID_DATABASE_TARGET" });
});

test("dry-run writes nothing; apply creates the three quote packages with CASE itinerary and TRAVELER upload requirements, then is idempotent", async () => {
  await withIsolatedCatalog(async (db, tx) => {
    const beforeRequirements = await tx.visaRequirement.count();
    const plan = await setupQaTravelPackages(db, { env: qaEnvironment() });
    assert.equal(plan.mode, "dry-run");
    assert.deepEqual(plan.packages.map(item => item.code), CODES);
    assert.ok(plan.packages.every(item => item.action === "create" && item.requirementsToAdd.length === 5));
    assert.equal(await tx.service.count({ where: { code: { in: CODES } } }), 0);
    assert.equal(await tx.visaRequirement.count(), beforeRequirements);

    const applied = await setupQaTravelPackages(db, { apply: true, env: qaEnvironment() });
    assert.equal(applied.createdServices, 3);
    assert.equal(applied.createdRequirements, 15);
    const services = await tx.service.findMany({ where: { code: { in: CODES } }, orderBy: { code: "asc" } });
    for (const service of services) {
      assert.equal(service.category, "package");
      assert.equal(service.pricingMode, "QUOTE");
      assert.equal(Number(service.basePrice), 0);
      assert.equal(service.active, true);
      const requirements = await tx.visaRequirement.findMany({ where: { serviceId: service.id, active: true }, orderBy: { attachmentType: "asc" } });
      assert.equal(requirements.length, 5);
      assert.ok(requirements.every(item => item.required));
      const itinerary = requirements.filter(item => item.scope === "CASE");
      assert.deepEqual(itinerary.map(item => [item.attachmentType, item.type]), [
        ["package_destination", "TEXT"], ["package_return_date", "DATE"], ["package_start_date", "DATE"],
      ]);
      const documents = requirements.filter(item => item.scope === "TRAVELER");
      assert.deepEqual(documents.map(item => item.name), ["صورة الجواز ساري المفعول", "الصورة الشخصية الحديثة"]);
      assert.ok(documents.every(item => item.type === "DOCUMENT" && item.maxFiles === 1 && item.allowedMimeTypes.includes("application/pdf") && item.maxSizeBytes === 10 * 1024 * 1024));
    }
    const ids = services.map(item => item.id);
    const firstRequirements = plain(await tx.visaRequirement.findMany({ where: { serviceId: { in: ids } }, orderBy: { id: "asc" } }));
    const again = await setupQaTravelPackages(db, { apply: true, env: qaEnvironment() });
    assert.equal(again.createdServices, 0);
    assert.equal(again.createdRequirements, 0);
    assert.ok(again.after.every(item => item.action === "preserve" && item.requirementsToAdd.length === 0));
    assert.deepEqual(plain(await tx.service.findMany({ where: { code: { in: CODES } }, orderBy: { code: "asc" } })), plain(services));
    assert.deepEqual(plain(await tx.visaRequirement.findMany({ where: { serviceId: { in: ids } }, orderBy: { id: "asc" } })), firstRequirements);
  });
});

test("setup preserves every field of an existing unpublished priced service and its disabled or customized questions", async () => {
  await withIsolatedCatalog(async (db, tx) => {
    const existing = await tx.service.create({ data: {
      code: CODES[0], name: "TEST اسم الموظف", category: "staff-category", description: "TEST وصف مخصص",
      pricingMode: "FIXED", basePrice: 777.77, currency: "USD", priceUnit: "PER_TRAVELER", active: false,
      paymentAfterDocumentReview: true, sortOrder: 91, features: ["TEST مخصص"],
    } });
    for (const row of [
      { name: "Destination", type: "TEXT", scope: "CASE" },
      { name: "تاريخ نهاية الرحلة", type: "DATE", scope: "CASE" },
      { name: "صورة جواز السفر", attachmentType: "passport_copy", type: "DOCUMENT", scope: "CASE" },
      { name: "Photo", type: "DOCUMENT", scope: "CASE" },
    ]) {
      await tx.visaRequirement.create({ data: { ...row, serviceId: existing.id, required: false, active: false, description: "TEST احفظ تخصيص الموظف", maxFiles: 3 } });
    }
    const questions = await tx.visaRequirement.findMany({ where: { serviceId: existing.id }, orderBy: { id: "asc" } });
    const unrelated = await tx.service.findUnique({ where: { code: "SVC-FLIGHT" } });
    const plan = await setupQaTravelPackages(db, { env: qaEnvironment() });
    assert.equal(plan.packages[0].action, "preserve");
    assert.deepEqual(plan.packages[0].requirementsToAdd.map(item => item.key), ["package_start_date"]);
    const applied = await setupQaTravelPackages(db, { apply: true, env: qaEnvironment() });
    assert.equal(applied.createdServices, 2);
    assert.equal(applied.createdRequirements, 11);
    assert.deepEqual(plain(await tx.service.findUnique({ where: { id: existing.id } })), plain(existing));
    assert.deepEqual(plain(await tx.visaRequirement.findMany({ where: { id: { in: questions.map(item => item.id) } }, orderBy: { id: "asc" } })), plain(questions));
    assert.equal(await tx.visaRequirement.count({ where: { serviceId: existing.id } }), 5, "matching aliases and disabled questions were not duplicated");
    assert.deepEqual(plain(await tx.service.findUnique({ where: { id: unrelated.id } })), plain(unrelated));
  });
});

test("the actual CLI defaults to a read-only plan in production-mode QA and does not print its attestation key", async () => {
  const before = plain(await prisma.service.findMany({ where: { code: { in: CODES } }, orderBy: { code: "asc" } }));
  const ids = before.map(item => item.id);
  const questions = plain(await prisma.visaRequirement.findMany({ where: { serviceId: { in: ids } }, orderBy: { id: "asc" } }));
  const env = qaEnvironment();
  const result = spawnSync(process.execPath, [SCRIPT], { env, encoding: "utf8", timeout: 20_000 });
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.mode, "dry-run");
  assert.equal(report.packages.length, 3);
  assert.ok(!`${result.stdout}${result.stderr}`.includes(env.ENVIRONMENT_ATTESTATION_KEY));
  assert.deepEqual(plain(await prisma.service.findMany({ where: { code: { in: CODES } }, orderBy: { code: "asc" } })), before);
  assert.deepEqual(plain(await prisma.visaRequirement.findMany({ where: { serviceId: { in: ids } }, orderBy: { id: "asc" } })), questions);
});

test("the actual CLI refuses --apply on production without connecting or printing connection credentials", () => {
  const env = { ...qaEnvironment(), DEPLOYMENT_ENVIRONMENT: "production", DATABASE_URL: "postgresql://qa-secret-user:qa-secret-password@must-not-connect.invalid/production" };
  const result = spawnSync(process.execPath, [SCRIPT, "--apply"], { env, encoding: "utf8", timeout: 10_000 });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /QA_ONLY/);
  for (const privateValue of ["qa-secret-user", "qa-secret-password", env.ENVIRONMENT_ATTESTATION_KEY, "must-not-connect.invalid"]) {
    assert.ok(!`${result.stdout}${result.stderr}`.includes(privateValue));
  }
});
