import "./env.js";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

// This test file runs in its own Node process. A checkout transaction must
// work with one connection; accidentally querying global Prisma from inside
// that transaction would wait for a second connection and fail.
const databaseUrl = new URL(process.env.DATABASE_URL);
databaseUrl.searchParams.set("connection_limit", "1");
databaseUrl.searchParams.set("pool_timeout", "2");
process.env.DATABASE_URL = databaseUrl.toString();
const { default: prisma } = await import("../src/config/database.js");
const { getSystemActorId } = await import("../src/utils/systemActor.js");
const systemEmail = "system.customer-portal@nasaem-platform.local";

after(async () => { await prisma.$disconnect(); });

test("self-order actor lookup uses the checkout transaction with a single-connection pool", async () => {
  const actor = await prisma.$transaction(async (tx) => {
    const id = await getSystemActorId(tx);
    return tx.user.findUnique({ where: { id } });
  });
  assert.equal(actor.email, systemEmail);
  assert.equal(actor.status, "INACTIVE");
  assert.equal(actor.role, "EMPLOYEE");
});

test("an actor created in a failed checkout is rolled back and never reused from memory", async () => {
  const original = await prisma.user.findUnique({ where: { email: systemEmail } });
  assert.ok(original);
  let rolledBackId;
  const rollback = new Error("synthetic checkout failure");
  await assert.rejects(prisma.$transaction(async (tx) => {
    // Temporarily move the existing synthetic marker out of the way. Both
    // this rename and the cold-created actor are rolled back together; no
    // historical Order/Document references are deleted or rewritten.
    const suffix = randomUUID();
    await tx.user.update({ where: { id: original.id }, data: {
      email: `be01-actor-${suffix}@example.test`, employeeNo: `BE01-ACTOR-${suffix}`,
    } });
    rolledBackId = await getSystemActorId(tx);
    assert.notEqual(rolledBackId, original.id);
    throw rollback;
  }), (error) => error === rollback);

  assert.equal(await prisma.user.findUnique({ where: { id: rolledBackId } }), null);
  const retriedId = await prisma.$transaction((tx) => getSystemActorId(tx));
  assert.equal(retriedId, original.id);
  const restored = await prisma.user.findUnique({ where: { id: retriedId } });
  assert.equal(restored.email, systemEmail);
  assert.equal(restored.employeeNo, original.employeeNo);
});
