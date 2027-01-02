import "./env.js";
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import prisma from "../src/config/database.js";
import { createOrganization, createStaffUser, staffClient } from "./helpers/staff.js";
import { getKnowledge, KNOWLEDGE_KEY, KnowledgeConflict, saveKnowledge } from "../src/modules/whatsapp-bot/knowledge.js";

let previous;
let tenant;
const users = [];
before(async () => {
  previous = await prisma.setting.findUnique({ where: { key: KNOWLEDGE_KEY } });
  tenant = await createOrganization("naseem-isolation");
});
after(async () => {
  await prisma.setting.deleteMany({ where: { key: KNOWLEDGE_KEY } });
  if (previous) await prisma.setting.create({ data: { key: previous.key, value: previous.value } });
  await prisma.user.deleteMany({ where: { id: { in: users.map(u => u.id) } } });
  if (tenant) await prisma.organization.delete({ where: { id: tenant.id } });
});

for (const role of ["EMPLOYEE", "ADMIN", "SUPER_ADMIN"]) {
  test(`another organization's ${role} cannot read or mutate global Naseem data`, async () => {
    const user = await createStaffUser({ role, organizationId: tenant.id });
    users.push(user);
    const client = staffClient(user);
    for (const path of ["status", "conversations", "knowledge", "knowledge/history"]) {
      const result = await client.get(`/api/whatsapp-bot/admin/${path}`);
      assert.equal(result.status, 403);
      assert.equal(result.body.code, "WHATSAPP_ORGANIZATION_UNSUPPORTED");
      assert.equal(result.body.data, undefined);
    }
    const update = await client.put("/api/whatsapp-bot/admin/knowledge").send({ version: 0, info: { about: "foreign write" } });
    assert.equal(update.status, 403);
    const takeover = await client.post("/api/whatsapp-bot/admin/conversations/nonexistent/mode").send({ mode: "HUMAN" });
    assert.equal(takeover.status, 403, "scope guard runs before any conversation handler");
  });
}

for (const initiallyExists of [false, true]) {
  test(`simultaneous knowledge writers: exactly one wins (${initiallyExists ? "existing" : "first"} setting)`, async () => {
    await prisma.setting.deleteMany({ where: { key: KNOWLEDGE_KEY } });
    if (initiallyExists) await saveKnowledge({ info: { about: "initial" } }, { expectedVersion: 0 });
    const initial = await getKnowledge();
    const results = await Promise.allSettled([
      saveKnowledge({ info: { about: "writer-a" } }, { expectedVersion: initial.version }),
      saveKnowledge({ info: { about: "writer-b" } }, { expectedVersion: initial.version }),
    ]);
    assert.equal(results.filter(r => r.status === "fulfilled").length, 1);
    const rejected = results.find(r => r.status === "rejected");
    assert.ok(rejected.reason instanceof KnowledgeConflict);
    const saved = await getKnowledge();
    assert.equal(saved.version, initial.version + 1);
    assert.equal(saved.info.about, results.find(r => r.status === "fulfilled").value.knowledge.info.about);
  });
}
