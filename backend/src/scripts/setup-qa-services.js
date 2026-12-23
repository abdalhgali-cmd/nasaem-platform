// Prepares what a deployment does not create by itself, on QA only: the three
// country visas, the ferry companies and vessels, the family visit checklist
// and the two Egypt variants (created inactive), all through the additive
// helpers prisma/seed.js uses. No price, fare or sailing is set.
// It also keeps three synthetic staff accounts for acceptance testing: active
// while QA_TEST_ACCOUNTS_PASSWORD is set, otherwise disabled. No other account
// is read or changed.
//   node src/scripts/setup-qa-services.js          # read-only plan
//   node src/scripts/setup-qa-services.js --apply
import { pathToFileURL } from "node:url";
import { ensureCountryVisas } from "../../prisma/setup-country-visas.js";
import { ensureEgyptClearanceVariants } from "../../prisma/setup-egypt-clearance-variants.js";
import { ensureFamilyVisitChecklist } from "../../prisma/setup-family-visit.js";
import { ensureFerryFleet } from "../../prisma/setup-ferry-fleet.js";
import { hashPassword } from "../utils/password.js";
import { parseSetupArgs, requireQaEnvironment } from "./setup-qa-travel-packages.js";

export const QA_ACCOUNTS = Object.freeze([
  { email: "qa-test-admin@nasaem.invalid", employeeNo: "QA-TEST-ADMIN", fullName: "TEST مدير QA", role: "ADMIN" },
  { email: "qa-test-employee@nasaem.invalid", employeeNo: "QA-TEST-EMPLOYEE", fullName: "TEST موظف QA", role: "EMPLOYEE" },
  { email: "qa-test-accountant@nasaem.invalid", employeeNo: "QA-TEST-ACCOUNTANT", fullName: "TEST محاسب QA", role: "ACCOUNTANT" },
]);
const EMAILS = QA_ACCOUNTS.map((account) => account.email);
const MIN_PASSWORD = 20;

async function state(db) {
  return {
    visaTypes: await db.visaType.count(), ferryVessels: await db.ferryVessel.count(), ferryOperators: await db.ferryOperator.count(),
    activeTestAccounts: await db.user.count({ where: { email: { in: EMAILS }, status: "ACTIVE" } }),
  };
}

async function testAccounts(db, password) {
  if (!password) {
    const { count } = await db.user.updateMany({ where: { email: { in: EMAILS }, status: "ACTIVE" }, data: { status: "INACTIVE", sessionVersion: { increment: 1 } } });
    return { disabled: count };
  }
  if (password.length < MIN_PASSWORD) throw Object.assign(new Error(`QA_TEST_ACCOUNTS_PASSWORD needs at least ${MIN_PASSWORD} characters.`), { code: "WEAK_PASSWORD" });
  const passwordHash = await hashPassword(password);
  for (const account of QA_ACCOUNTS) {
    await db.user.upsert({
      where: { email: account.email },
      update: { passwordHash, status: "ACTIVE", role: account.role, sessionVersion: { increment: 1 } },
      create: { ...account, passwordHash, status: "ACTIVE", organizationId: "org_nasaem_default" },
    });
  }
  return { active: QA_ACCOUNTS.length };
}

export async function setupQaServices(db, { apply = false, env = process.env } = {}) {
  const target = requireQaEnvironment(env); // before any database access
  const before = await state(db);
  if (!apply) return { mode: "dry-run", target, before };
  await ensureCountryVisas(db);
  await ensureFerryFleet(db);
  await ensureFamilyVisitChecklist(db);
  await ensureEgyptClearanceVariants();
  const accounts = await testAccounts(db, String(env.QA_TEST_ACCOUNTS_PASSWORD || ""));
  return { mode: "applied", target, before, accounts, after: await state(db) };
}

async function main() {
  const options = parseSetupArgs(process.argv.slice(2));
  requireQaEnvironment(process.env);
  const { default: db } = await import("../config/database.js");
  try {
    console.log(JSON.stringify(await setupQaServices(db, options), null, 2));
  } finally {
    await db.$disconnect();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    // Never print database URLs, keys, or Prisma messages containing data.
    const known = ["QA_ONLY", "INVALID_DATABASE_TARGET", "INVALID_ARGUMENT", "WEAK_PASSWORD"].includes(error.code);
    console.error(known ? `${error.code}: ${error.message}` : "QA_SETUP_FAILED: inspect the QA database connection and schema.");
    process.exitCode = 1;
  });
}
