import "./env.js";
import "./helpers/journeyLimits.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import prisma from "../src/config/database.js";
import { app, request, uniqueSuffix } from "./helpers/api.js";
import { ensureIntakeProfile, SERVICE_INTAKE_PROFILES } from "../prisma/setup-service-intake.js";

const codes = ["SVC-PKG-FAMILY", "SVC-PKG-HONEYMOON", "SVC-PKG-BUSINESS"];
const future = (days) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);

async function fixture(code) {
  const service = await prisma.service.findUnique({ where: { code } });
  assert.ok(service, `${code} is seeded`);
  const response = await request(app).get(`/api/services/${service.id}/requirements/public`);
  assert.equal(response.status, 200, JSON.stringify(response.body));
  const requirements = response.body.data;
  const fields = Object.fromEntries(requirements.filter(item => item.attachmentType?.startsWith("package_")).map(item => [item.attachmentType, item]));
  assert.deepEqual(Object.keys(fields).sort(), ["package_destination", "package_return_date", "package_start_date"]);
  for (const field of Object.values(fields)) {
    assert.equal(field.scope, "CASE");
    assert.equal(field.required, true);
  }
  const answers = {
    [fields.package_destination.id]: "بالي، إندونيسيا",
    [fields.package_start_date.id]: future(7),
    [fields.package_return_date.id]: future(14),
  };
  return { service, fields, answers, input: {
    serviceId: service.id, name: "TEST مسافر باقة", phone: `091${uniqueSuffix().slice(-7)}`, message: "TEST travel package request",
    travelerCount: 2, travelers: [{ fullName: "TEST المسافر الأول" }, { fullName: "TEST المسافر الثاني" }],
  } };
}

test("published travel packages reject missing or reversed trip context before creation, then store the answers with their travelers", async () => {
  const catalog = await request(app).get("/api/services/public");
  assert.equal(catalog.status, 200);
  const published = catalog.body.data.services.filter(item => item.category === "package").map(item => item.code);
  for (const code of codes) {
    assert.ok(published.includes(code), `${code} is available through the general catalog`);
    const f = await fixture(code);
    for (const answers of [{}, { ...f.answers, [f.fields.package_return_date.id]: future(6) }]) {
      const before = await prisma.contactRequest.count();
      const rejected = await request(app).post("/api/contact-requests").send({ ...f.input, answers });
      assert.equal(rejected.status, 400, JSON.stringify(rejected.body));
      assert.equal(rejected.body.code, "SERVICE_INTAKE_INCOMPLETE");
      assert.equal(await prisma.contactRequest.count(), before);
    }
    const accepted = await request(app).post("/api/contact-requests").send({ ...f.input, answers: f.answers });
    assert.equal(accepted.status, 201, JSON.stringify(accepted.body));
    const stored = await prisma.contactRequest.findUnique({ where: { id: accepted.body.data.id }, include: { travelers: true, invoice: true } });
    assert.deepEqual(stored.intakeData.answers, f.answers);
    assert.equal(stored.travelers.length, 2);
    assert.equal(stored.pricingMode, "QUOTE", "an inquiry does not claim a confirmed package booking");
    assert.equal(stored.invoice, null);
    const unchanged = await prisma.service.findUnique({ where: { id: f.service.id } });
    assert.equal(String(unchanged.basePrice), String(f.service.basePrice));
    assert.equal(unchanged.pricingMode, f.service.pricingMode);
    assert.equal(unchanged.active, f.service.active);
  }
});

test("a travel-package draft keeps its data after an invalid return date and submits after correction", async () => {
  const f = await fixture("SVC-PKG-HONEYMOON");
  const created = await request(app).post("/api/intake-drafts").send({ serviceId: f.service.id, serviceKind: "package" });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const token = created.body.data.token;
  const invalid = { ...f.answers, [f.fields.package_return_date.id]: f.answers[f.fields.package_start_date.id] };
  assert.equal((await request(app).patch(`/api/intake-drafts/${token}`).send({ ...f.input, answers: invalid })).status, 200);
  const before = await prisma.contactRequest.count();
  const rejected = await request(app).post(`/api/intake-drafts/${token}/submit`).send({});
  assert.equal(rejected.status, 400, JSON.stringify(rejected.body));
  assert.equal(rejected.body.code, "SERVICE_INTAKE_INCOMPLETE");
  assert.equal(await prisma.contactRequest.count(), before);
  const restored = await request(app).get(`/api/intake-drafts/${token}`);
  assert.equal(restored.body.data.name, f.input.name);
  assert.deepEqual(restored.body.data.answers, invalid);
  assert.equal(restored.body.data.travelers.length, 2);
  assert.equal((await request(app).patch(`/api/intake-drafts/${token}`).send({ answers: f.answers })).status, 200);
  const accepted = await request(app).post(`/api/intake-drafts/${token}/submit`).send({});
  assert.equal(accepted.status, 201, JSON.stringify(accepted.body));
  const stored = await prisma.contactRequest.findUnique({ where: { id: accepted.body.data.id } });
  assert.deepEqual(stored.intakeData.answers, f.answers);
});

test("travel-package setup preserves an administrator's disabled return-date question and is repeatable", async () => {
  const service = await prisma.service.create({ data: { code: `TEST-PACKAGE-PROFILE-${uniqueSuffix()}`, name: "TEST باقة", category: "package", basePrice: 777, active: false } });
  const alias = await prisma.visaRequirement.create({ data: { serviceId: service.id, name: "تاريخ نهاية الرحلة", description: "TEST admin preserved", type: "DATE", scope: "CASE", required: false, active: false } });
  const profile = { ...SERVICE_INTAKE_PROFILES.find(item => item.code === codes[0]), code: service.code };
  assert.equal(await ensureIntakeProfile(prisma, profile), 2);
  assert.equal(await ensureIntakeProfile(prisma, profile), 0);
  const rows = await prisma.visaRequirement.findMany({ where: { serviceId: service.id } });
  assert.equal(rows.length, 3);
  const saved = rows.find(item => item.id === alias.id);
  assert.equal(saved.description, "TEST admin preserved");
  assert.equal(saved.active, false);
  assert.equal(saved.required, false);
  const unchanged = await prisma.service.findUnique({ where: { id: service.id } });
  assert.equal(Number(unchanged.basePrice), 777);
  assert.equal(unchanged.active, false);
});

test("travel-package migration is repeatable and leaves custom fields, prices and old snapshots unchanged", () => {
  const db = new URL(process.env.DATABASE_URL);
  assert.equal(process.env.NODE_ENV, "test");
  assert.ok(["localhost", "127.0.0.1", "postgres"].includes(db.hostname));
  assert.ok(["nasaem_platform_test", "nasaem_egypt_ux"].includes(db.pathname.slice(1)), "isolated synthetic database required");
  const migration = readFileSync(new URL("../prisma/migrations/20261211120000_travel_package_intake_profiles/migration.sql", import.meta.url), "utf8");
  const setup = `
CREATE TEMP TABLE "Service" (id text PRIMARY KEY, code text UNIQUE, "basePrice" numeric, active boolean);
CREATE TEMP TABLE "VisaRequirement" (
 id text PRIMARY KEY, "serviceId" text, name text, description text, "attachmentType" text,
 type public."RequirementType", scope public."RequirementScope", required boolean, "sortOrder" integer,
 active boolean, "maxFiles" integer, "allowedMimeTypes" text[], "reviewRequired" boolean, "ocrEnabled" boolean,
 "createdAt" timestamp, "updatedAt" timestamp
);
CREATE TEMP TABLE old_snapshot (snapshot jsonb);
INSERT INTO "Service" VALUES ('family','SVC-PKG-FAMILY',777,false),('honeymoon','SVC-PKG-HONEYMOON',888,true),('business','SVC-PKG-BUSINESS',999,true),('custom','SVC-PKG-CUSTOM',11,true);
INSERT INTO "VisaRequirement" (id,"serviceId",name,description,type,scope,required,active)
 VALUES ('admin-destination','family','الوجهة المطلوبة','admin-preserved','TEXT','CASE',false,false),
 ('existing-passport','family','صورة الجواز','existing','DOCUMENT','TRAVELER',true,true);
INSERT INTO old_snapshot VALUES ('[{"id":"existing-passport","scope":"TRAVELER"}]');
`;
  const assertions = `
DO $$ BEGIN
 IF (SELECT count(*) FROM "VisaRequirement") <> 10 OR (SELECT count(*) FROM "VisaRequirement") <> (SELECT n FROM first_run_count) THEN RAISE EXCEPTION 'unexpected or duplicate requirements'; END IF;
 IF (SELECT count(*) FROM "VisaRequirement" WHERE "attachmentType" LIKE 'package_%') <> 8 THEN RAISE EXCEPTION 'expected eight missing questions'; END IF;
 IF NOT EXISTS (SELECT 1 FROM "VisaRequirement" WHERE id='admin-destination' AND active=false AND required=false AND description='admin-preserved') THEN RAISE EXCEPTION 'admin settings changed'; END IF;
 IF NOT EXISTS (SELECT 1 FROM "VisaRequirement" WHERE id='existing-passport' AND scope='TRAVELER' AND type='DOCUMENT') THEN RAISE EXCEPTION 'document changed'; END IF;
 IF EXISTS (SELECT 1 FROM "VisaRequirement" WHERE "serviceId"='custom') THEN RAISE EXCEPTION 'unrelated package changed'; END IF;
 IF NOT EXISTS (SELECT 1 FROM "VisaRequirement" WHERE id='service_intake_' || md5('family:package_start_date') AND type='DATE' AND scope='CASE' AND required=true) THEN RAISE EXCEPTION 'setup/migration IDs differ'; END IF;
 IF (SELECT sum("basePrice") FROM "Service") <> 2675 OR (SELECT active FROM "Service" WHERE id='family') <> false THEN RAISE EXCEPTION 'catalog changed'; END IF;
 IF (SELECT snapshot FROM old_snapshot) <> '[{"id":"existing-passport","scope":"TRAVELER"}]'::jsonb THEN RAISE EXCEPTION 'old snapshot changed'; END IF;
END $$;
`;
  const psql = process.env.PSQL_PATH || (process.platform === "win32" ? "C:/Program Files/PostgreSQL/16/bin/psql.exe" : "psql");
  const result = spawnSync(psql, ["-w", "-X", "-q", "-v", "ON_ERROR_STOP=1"], { encoding: "utf8", timeout: 60000,
    input: setup + migration + '\nCREATE TEMP TABLE first_run_count AS SELECT count(*) n FROM "VisaRequirement";\n' + migration + assertions,
    env: { ...process.env, PGHOST: db.hostname, PGPORT: db.port || "5432", PGDATABASE: db.pathname.slice(1), PGUSER: decodeURIComponent(db.username), PGPASSWORD: decodeURIComponent(db.password) },
  });
  assert.equal(result.status, 0, result.stderr || String(result.error || "migration failed"));
});
