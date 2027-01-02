// src/scripts/admin-account.js: the staging operator check/reset of the
// seeded super admin. Runs on the disposable test database; the seeded admin
// row is restored afterwards. Asserts that no password, hash or token is ever
// printed, that production is refused and that --apply needs the exact
// database confirmation.
import "./env.js";
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";

import app from "../src/app.js";
import prisma from "../src/config/database.js";
import { ADMIN_EMAIL, databaseLabel, logAdminCheck, main } from "../src/scripts/admin-account.js";

const SEED = "Seed-Admin-Test-Password-42";
const env = (extra = {}) => ({ DATABASE_URL: process.env.DATABASE_URL, NODE_ENV: "test", SEED_ADMIN_PASSWORD: SEED, ...extra });

async function run(argv, e = env()) {
  const lines = [];
  const log = console.log; const err = console.error;
  console.log = (...a) => lines.push(a.join(" "));
  console.error = (...a) => lines.push(a.join(" "));
  try { return { code: await main(argv, e), out: lines.join("\n") }; } finally { console.log = log; console.error = err; }
}

let original;
before(async () => {
  original = await prisma.user.findUnique({ where: { email: ADMIN_EMAIL } });
  assert.ok(original, "the test database is seeded with the super admin");
});
after(async () => {
  await prisma.user.deleteMany({ where: { email: ADMIN_EMAIL, NOT: { id: original.id } } });
  await prisma.user.update({ where: { id: original.id }, data: { email: ADMIN_EMAIL, passwordHash: original.passwordHash, status: original.status, role: original.role, sessionVersion: original.sessionVersion } });
});

describe("admin-account script", () => {
  test("dry run reports without secrets and changes nothing", async () => {
    const { code, out } = await run([]);
    assert.equal(code, 0);
    const report = JSON.parse(out.slice(out.indexOf("{"), out.lastIndexOf("}") + 1));
    assert.equal(report.exists, true);
    assert.equal(report.seedPasswordMatches, false);
    assert.ok(!out.includes(SEED) && !out.includes(original.passwordHash) && !out.includes("$2"), "no password or hash printed");
    const now = await prisma.user.findUnique({ where: { id: original.id } });
    assert.equal(now.passwordHash, original.passwordHash);
  });

  test("refuses production, a wrong confirmation and a short seed password", async () => {
    assert.equal((await run(["--apply", `--confirm-database=${databaseLabel(env())}`], env({ NODE_ENV: "production" }))).code, 2);
    assert.equal((await run(["--apply", "--confirm-database=other/db"])).code, 2);
    assert.equal((await run(["--apply", `--confirm-database=${databaseLabel(env())}`], env({ SEED_ADMIN_PASSWORD: "short" }))).code, 2);
    assert.equal((await prisma.user.findUnique({ where: { id: original.id } })).passwordHash, original.passwordHash);
  });

  test("startup check: logged read-only outside production, nothing secret, silent in production", async () => {
    const lines = [];
    const before = await prisma.user.findUnique({ where: { email: ADMIN_EMAIL } });
    const report = await logAdminCheck({ env: env(), log: (l) => lines.push(l) });
    assert.equal(report.exists, true);
    assert.equal(lines.length, 1);
    assert.match(lines[0], /^\[admin-account\] check \{/);
    for (const secret of [SEED, before.passwordHash]) assert.ok(!lines[0].includes(secret));
    assert.deepEqual(await prisma.user.findUnique({ where: { email: ADMIN_EMAIL } }), before, "nothing changed");
    const prod = [];
    assert.equal(await logAdminCheck({ env: env({ NODE_ENV: "production", DEPLOYMENT_ENV: "production", RAILWAY_ENVIRONMENT_NAME: "production" }), log: (l) => prod.push(l) }), null);
    assert.equal(prod.length, 0);
  });

  test("reset: sign-in works with the seed password, old sessions end", async () => {
    await prisma.user.update({ where: { id: original.id }, data: { status: "SUSPENDED" } });
    const { code, out } = await run(["--apply", `--confirm-database=${databaseLabel(env())}`]);
    assert.equal(code, 0, out);
    assert.match(out, /Done: RESET/);
    assert.ok(!out.includes(SEED));
    const now = await prisma.user.findUnique({ where: { id: original.id } });
    assert.equal(now.status, "ACTIVE");
    assert.equal(now.sessionVersion, original.sessionVersion + 1);
    const login = await request(app).post("/api/auth/login").send({ email: ADMIN_EMAIL, password: SEED });
    assert.equal(login.status, 200);
    assert.ok(await prisma.activityLog.findFirst({ where: { entityId: original.id, action: "ADMIN_PASSWORD_RESET_BY_OPERATOR" } }));
  });

  test("create: a missing admin is created as SUPER_ADMIN", async () => {
    await prisma.user.update({ where: { id: original.id }, data: { email: `moved-${Date.now()}@test.local` } });
    assert.equal((await run([])).out.includes('"exists": false'), true);
    const { code, out } = await run(["--apply", `--confirm-database=${databaseLabel(env())}`]);
    assert.equal(code, 0, out);
    assert.match(out, /Done: CREATED/);
    const created = await prisma.user.findUnique({ where: { email: ADMIN_EMAIL } });
    assert.equal(created.role, "SUPER_ADMIN");
    assert.equal(created.status, "ACTIVE");
  });
});
