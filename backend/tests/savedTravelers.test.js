import "./env.js";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import prisma from "../src/config/database.js";
import { registerCustomer, request, app } from "./helpers/api.js";
import { readKey, seal, unseal } from "../src/utils/seal.js";

// Fixture people and passport numbers only.
process.env.SAVED_TRAVELERS_KEY = randomBytes(32).toString("base64");
const URL = "/api/customer/saved-travelers";
const person = (over = {}) => ({ fullName: "TEST مسافر محفوظ", nationality: "سوداني", passportNo: "SYN1234567", birthDate: "1990-02-03", passportExpiry: "2031-01-01", consent: true, ...over });
const customers = [];
const signedUp = async () => { const made = await registerCustomer(); customers.push(made.customer?.id || made.body?.data?.customer?.id); return made; };
after(async () => { await prisma.customer.deleteMany({ where: { id: { in: customers.filter(Boolean) } } }); await prisma.$disconnect(); });

test("a sealed value opens only with its key and for its owner", () => {
  const key = randomBytes(32);
  const text = seal({ passportNo: "SYN1" }, key, "owner-a");
  assert.ok(!text.includes("SYN1"));
  assert.deepEqual(unseal(text, key, "owner-a"), { passportNo: "SYN1" });
  assert.equal(unseal(text, key, "owner-b"), null);
  assert.equal(unseal(text, randomBytes(32), "owner-a"), null);
  assert.equal(unseal(`${text.slice(0, -3)}AAA`, key, "owner-a"), null);
  assert.equal(readKey("short"), null);
});

test("kept with consent, encrypted in the database, seen and deleted by its owner alone", async () => {
  const [{ agent: owner }, { agent: other }] = [await signedUp(), await signedUp()];
  assert.equal((await owner.post(URL).send(person({ consent: false }))).status, 400);
  const saved = await owner.post(URL).send(person());
  assert.equal(saved.status, 201, JSON.stringify(saved.body));
  const { id } = saved.body.data;
  const row = await prisma.savedTraveler.findUnique({ where: { id } });
  for (const secret of ["SYN1234567", "1990-02-03", "2031-01-01"]) assert.ok(!JSON.stringify(row).includes(secret), secret);
  const [mine] = (await owner.get(URL)).body.data.travelers;
  assert.deepEqual([mine.passportNo, mine.birthDate, mine.expired], ["SYN1234567", "1990-02-03", false]);
  // The same passport again corrects the record instead of adding one.
  assert.equal((await owner.post(URL).send(person({ fullName: "TEST اسم مصحح" }))).status, 200);
  assert.deepEqual((await owner.get(URL)).body.data.travelers.map((t) => t.fullName), ["TEST اسم مصحح"]);
  assert.deepEqual((await other.get(URL)).body.data.travelers, []);
  assert.equal((await other.delete(`${URL}/${id}`)).status, 404);
  assert.equal((await request(app).get(URL)).status, 401);
  assert.equal((await owner.delete(`${URL}/${id}`)).status, 200);
  assert.deepEqual((await owner.get(URL)).body.data.travelers, []);
});

test("without a key the feature is off, and withdrawing still works", async () => {
  const { agent } = await signedUp();
  const { id } = (await agent.post(URL).send(person())).body.data;
  const key = process.env.SAVED_TRAVELERS_KEY;
  delete process.env.SAVED_TRAVELERS_KEY;
  try {
    assert.deepEqual((await agent.get(URL)).body.data, { available: false, travelers: [] });
    assert.equal((await agent.post(URL).send(person())).body.code, "SAVED_TRAVELERS_OFF");
    assert.equal((await agent.delete(`${URL}/${id}`)).status, 200);
  } finally { process.env.SAVED_TRAVELERS_KEY = key; }
});
