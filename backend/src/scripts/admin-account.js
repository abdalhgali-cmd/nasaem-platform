// Checks, creates or resets the seeded super admin (admin@nasaem-platform.local)
// on STAGING, run inside the staging service (e.g. `railway ssh`), where
// DATABASE_URL and SEED_ADMIN_PASSWORD are already set. Never prints a
// password, a hash or a token.
//
//   node src/scripts/admin-account.js
//       read-only check: target database, whether the account exists, its
//       role, status and organization, and whether SEED_ADMIN_PASSWORD is set
//       and matches the stored hash (yes/no only)
//   node src/scripts/admin-account.js --apply --confirm-database=<host>/<db>
//       if the account is missing: creates it from SEED_ADMIN_PASSWORD
//       if it exists: sets its password to SEED_ADMIN_PASSWORD, makes it
//       ACTIVE and SUPER_ADMIN, and ends its other sessions (sessionVersion+1)
//       The confirmation must name the exact target printed by the check.
//
// Refused on a production deployment (src/config/deployment.js): production
// accounts are changed by the owner through the admin dashboard only.
import { pathToFileURL } from "node:url";

import prisma from "../config/database.js";
import { isProductionDeployment } from "../config/deployment.js";
import { comparePassword, hashPassword } from "../utils/password.js";
import { nextSequence } from "../utils/sequence.js";

export const ADMIN_EMAIL = "admin@nasaem-platform.local";
export const DEFAULT_ORGANIZATION_ID = "org_nasaem_default";
export const MIN_PASSWORD_LENGTH = 12;

export function databaseLabel(env = process.env) {
  try {
    const url = new URL(String(env.DATABASE_URL || ""));
    return `${url.hostname}/${decodeURIComponent(url.pathname.replace(/^\//, ""))}`;
  } catch {
    return null;
  }
}

export function parseArgs(argv) {
  const apply = argv.includes("--apply");
  const confirm = argv.find((a) => a.startsWith("--confirm-database="))?.split("=").slice(1).join("=") || null;
  const unknown = argv.filter((a) => a !== "--apply" && !a.startsWith("--confirm-database="));
  return { apply, confirm, unknown };
}

export async function inspectAdmin(db = prisma, env = process.env) {
  const user = await db.user.findUnique({
    where: { email: ADMIN_EMAIL },
    select: { id: true, role: true, status: true, organizationId: true, passwordHash: true, sessionVersion: true },
  });
  const seed = String(env.SEED_ADMIN_PASSWORD || "");
  const report = {
    database: databaseLabel(env),
    exists: Boolean(user),
    seedPasswordSet: seed.length > 0,
    seedPasswordLongEnough: seed.length >= MIN_PASSWORD_LENGTH,
  };
  if (user) {
    Object.assign(report, {
      role: user.role,
      status: user.status,
      defaultOrganization: user.organizationId === DEFAULT_ORGANIZATION_ID,
      seedPasswordMatches: seed ? await comparePassword(seed, user.passwordHash) : false,
    });
  }
  return { user, report };
}

// Read-only, logged once when a non-production server starts, so the
// account's state can be read from the deploy logs without a shell on the
// service. Yes/no and role/status only: no password, hash or token.
export async function logAdminCheck({ db = prisma, env = process.env, log = console.log } = {}) {
  if (isProductionDeployment(env)) return null;
  try {
    const { report } = await inspectAdmin(db, env);
    log(`[admin-account] check ${JSON.stringify(report)}`);
    return report;
  } catch (error) {
    log(`[admin-account] check failed: ${error?.constructor?.name || "Error"}`);
    return null;
  }
}

export async function applyAdmin(db = prisma, env = process.env) {
  const seed = String(env.SEED_ADMIN_PASSWORD || "");
  if (seed.length < MIN_PASSWORD_LENGTH) return { error: "SEED_PASSWORD_MISSING_OR_SHORT" };
  const passwordHash = await hashPassword(seed);
  const existing = await db.user.findUnique({ where: { email: ADMIN_EMAIL }, select: { id: true } });
  if (existing) {
    await db.user.update({
      where: { id: existing.id },
      data: { passwordHash, status: "ACTIVE", role: "SUPER_ADMIN", organizationId: DEFAULT_ORGANIZATION_ID, sessionVersion: { increment: 1 } },
    });
    await db.activityLog.create({
      data: { userId: existing.id, action: "ADMIN_PASSWORD_RESET_BY_OPERATOR", entity: "User", entityId: existing.id, organizationId: DEFAULT_ORGANIZATION_ID },
    });
    return { action: "RESET" };
  }
  const org = await db.organization.findUnique({ where: { id: DEFAULT_ORGANIZATION_ID }, select: { id: true } });
  if (!org) return { error: "DEFAULT_ORGANIZATION_MISSING" };
  const employeeNo = `EMP-${String(await nextSequence("employee")).padStart(4, "0")}`;
  const created = await db.user.create({
    data: { employeeNo, fullName: "Super Admin", email: ADMIN_EMAIL, passwordHash, role: "SUPER_ADMIN", status: "ACTIVE", organizationId: DEFAULT_ORGANIZATION_ID },
    select: { id: true },
  });
  await db.activityLog.create({
    data: { userId: created.id, action: "ADMIN_ACCOUNT_CREATED_BY_OPERATOR", entity: "User", entityId: created.id, organizationId: DEFAULT_ORGANIZATION_ID },
  });
  return { action: "CREATED" };
}

export async function main(argv, env = process.env, db = prisma) {
  const { apply, confirm, unknown } = parseArgs(argv);
  if (unknown.length) { console.error(`Unknown option(s): ${unknown.join(" ")}`); return 2; }
  if (isProductionDeployment(env)) { console.error("Refused: this is a production deployment."); return 2; }
  const label = databaseLabel(env);
  if (!label) { console.error("DATABASE_URL is not set or invalid."); return 2; }

  const { report } = await inspectAdmin(db, env);
  console.log(JSON.stringify(report, null, 2));
  if (!apply) {
    console.log(`Dry run. To apply: --apply --confirm-database=${label}`);
    return 0;
  }
  if (confirm !== label) { console.error("Refused: --confirm-database must equal the database printed above."); return 2; }
  const result = await applyAdmin(db, env);
  if (result.error) { console.error(`Refused: ${result.error}`); return 2; }
  console.log(`Done: ${result.action}. Sign in with ${ADMIN_EMAIL} and the SEED_ADMIN_PASSWORD value, then change the password.`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2))
    .then((code) => { process.exitCode = code; })
    .catch((error) => { console.error(error.message); process.exitCode = 1; })
    .finally(() => prisma.$disconnect());
}
