import "./env.js";
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import prisma from "../src/config/database.js";
import { uniqueSuffix } from "./helpers/api.js";
import { createStaffUser, staffClient } from "./helpers/staff.js";

// The agency's branches: one agency never reads or changes another's.
let owner; let admin; let other; let foreign;
const made = [];
before(async () => {
  owner = staffClient(await createStaffUser({ role: "SUPER_ADMIN" }));
  admin = staffClient(await createStaffUser({ role: "ADMIN" }));
  other = await prisma.organization.create({ data: { name: `TEST وكالة ${uniqueSuffix()}`, slug: `test-${uniqueSuffix()}` } });
  foreign = await prisma.branch.create({ data: { code: `F${uniqueSuffix()}`, name: `TEST فرع وكالة أخرى ${uniqueSuffix()}`, organizationId: other.id } });
});
after(async () => {
  await prisma.branch.deleteMany({ where: { id: { in: [...made, foreign?.id].filter(Boolean) } } });
  if (other) await prisma.organization.delete({ where: { id: other.id } });
});

describe("branches", () => {
  test("the general manager adds, edits and stops a branch; an administrator only reads; every change is recorded", async () => {
    const body = { code: `B${uniqueSuffix()}`, name: `TEST فرع ${uniqueSuffix()}`, phone: "", address: "شارع الاختبار" };
    assert.equal((await admin.post("/api/branches").send(body)).status, 403);
    const created = await owner.post("/api/branches").send(body);
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const { id, phone, employees, orders } = created.body.data;
    made.push(id);
    assert.deepEqual([phone, employees, orders], [null, 0, 0]);
    assert.equal((await owner.post("/api/branches").send(body)).body.code, "BRANCH_EXISTS");
    assert.equal((await owner.patch(`/api/branches/${id}`).send({ active: false })).body.data.active, false);
    const row = (await admin.get("/api/branches")).body.data.find((b) => b.id === id);
    assert.deepEqual([row.active, row.address], [false, body.address], "only what was sent changes");
    assert.deepEqual((await prisma.activityLog.findMany({ where: { entityId: id }, orderBy: { createdAt: "asc" } })).map((l) => l.action), ["BRANCH_CREATED", "BRANCH_UPDATED"]);
  });
  test("another agency's branch is not listed, read or changed", async () => {
    assert.ok(!(await owner.get("/api/branches")).body.data.some((b) => b.id === foreign.id));
    assert.equal((await owner.get(`/api/branches/${foreign.id}`)).status, 404);
    assert.equal((await owner.patch(`/api/branches/${foreign.id}`).send({ name: "TEST استيلاء" })).status, 404);
    assert.equal((await prisma.branch.findUnique({ where: { id: foreign.id } })).name, foreign.name);
  });
});
