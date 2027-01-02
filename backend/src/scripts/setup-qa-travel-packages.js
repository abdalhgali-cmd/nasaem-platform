// Prepare the three existing travel-package definitions on QA only.
// Run inside the intended QA service, using its own DATABASE_URL and staging
// environment attestation settings (never change those to bypass this guard):
//   node src/scripts/setup-qa-travel-packages.js          # read-only plan
//   node src/scripts/setup-qa-travel-packages.js --apply  # one transaction
// New services use QUOTE / 0: no sample package price becomes a quoted price.
// Existing services, even unpublished ones, and existing questions are kept.
import { pathToFileURL } from "node:url";
import { databaseTarget } from "./check-database-url.js";
import { ensureIntakeProfile, intakeRequirementId, SERVICE_INTAKE_PROFILES } from "../../prisma/setup-service-intake.js";

// Names/category/currency and document metadata come from prisma/seed.js.
// Its demonstration prices and broad seed side effects are not used here.
const PACKAGES = Object.freeze([
  { code: "SVC-PKG-FAMILY", name: "باقة العائلة" },
  { code: "SVC-PKG-HONEYMOON", name: "باقة شهر العسل" },
  { code: "SVC-PKG-BUSINESS", name: "باقة رحلات العمل" },
].map(item => Object.freeze({ ...item, category: "package", currency: "SAR", pricingMode: "QUOTE", priceUnit: "PER_REQUEST", basePrice: 0, active: true })));

const DOCUMENTS = [
  { key: "package_passport", name: "صورة الجواز ساري المفعول", aliases: ["صورة الجواز", "صورة جواز السفر", "Passport", "Passport copy"], attachmentTypes: ["passport", "passport_copy"] },
  { key: "package_personal_photo", name: "الصورة الشخصية الحديثة", aliases: ["الصورة الشخصية", "صورة شخصية", "Personal photo", "Photo"], attachmentTypes: ["photo", "personal_photo"] },
];

function refuse(code, message) {
  throw Object.assign(new Error(message), { code });
}

export function requireQaEnvironment(env) {
  // Same staging-only configuration as modules/staging-ops/staging-guard.js.
  // QA uses DEPLOYMENT_ENVIRONMENT=staging; NODE_ENV=production is normal.
  if (env.DEPLOYMENT_ENVIRONMENT !== "staging" || !/^(?:[0-9a-fA-F]{2}){32,}$/.test(env.ENVIRONMENT_ATTESTATION_KEY || "")) {
    refuse("QA_ONLY", "Requires the QA service's existing staging environment and valid ENVIRONMENT_ATTESTATION_KEY; production is refused.");
  }
  const checked = databaseTarget(env);
  if (!checked.ok) refuse("INVALID_DATABASE_TARGET", "DATABASE_URL must identify the intended QA database and match any EXPECTED_DATABASE_* pins.");
  return checked.target;
}

export function parseSetupArgs(argv = []) {
  if (argv.some(arg => !["--apply", "--help"].includes(arg)) || new Set(argv).size !== argv.length) {
    refuse("INVALID_ARGUMENT", "Only --apply or --help is accepted; omit --apply for a read-only plan.");
  }
  return { apply: argv.includes("--apply"), help: argv.includes("--help") };
}

function requirementWhere(serviceId, field) {
  return { serviceId, OR: [
    { attachmentType: { in: [field.key, ...(field.attachmentTypes || [])] } },
    { name: { in: [field.name, ...field.aliases], mode: "insensitive" } },
  ] };
}

const serviceView = row => ({
  id: row.id, code: row.code, name: row.name, category: row.category, active: row.active,
  pricingMode: row.pricingMode, basePrice: String(row.basePrice), currency: row.currency, priceUnit: row.priceUnit,
});

async function collectPlan(db) {
  const plan = [];
  for (const definition of PACKAGES) {
    const service = await db.service.findUnique({ where: { code: definition.code } });
    const profile = SERVICE_INTAKE_PROFILES.find(item => item.code === definition.code && item.model === "service");
    const requirementsToAdd = [];
    for (const field of [...profile.fields.map(item => ({ ...item, scope: "CASE" })), ...DOCUMENTS.map(item => ({ ...item, type: "DOCUMENT", scope: "TRAVELER" }))]) {
      const existing = service && await db.visaRequirement.findFirst({ where: requirementWhere(service.id, field) });
      if (!existing) requirementsToAdd.push({ key: field.key, name: field.name, type: field.type, scope: field.scope });
    }
    plan.push({ code: definition.code, action: service ? "preserve" : "create", service: service ? serviceView(service) : definition, requirementsToAdd });
  }
  return plan;
}

export async function setupQaTravelPackages(db, { apply = false, env = process.env } = {}) {
  const target = requireQaEnvironment(env); // before any database access
  if (!apply) return { mode: "dry-run", target, packages: await collectPlan(db) };

  return db.$transaction(async tx => {
    // Serialize repeat invocations. An independent administrator creation is
    // also safe: createMany(skipDuplicates) never overwrites an existing row.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('nasaem:qa:travel-package-setup'))`;
    const before = await collectPlan(tx);
    let createdServices = 0;
    let createdRequirements = 0;
    for (const definition of PACKAGES) {
      const inserted = await tx.service.createMany({ data: [definition], skipDuplicates: true });
      createdServices += inserted.count;
      const service = await tx.service.findUnique({ where: { code: definition.code } });
      const profile = SERVICE_INTAKE_PROFILES.find(item => item.code === definition.code && item.model === "service");
      // Adds only missing CASE fields and preserves aliases/inactive questions.
      createdRequirements += await ensureIntakeProfile(tx, profile);
      for (const [index, field] of DOCUMENTS.entries()) {
        if (await tx.visaRequirement.findFirst({ where: requirementWhere(service.id, field) })) continue;
        const document = await tx.visaRequirement.createMany({ data: [{
          id: intakeRequirementId(service.id, field.key), serviceId: service.id,
          name: field.name, attachmentType: field.key, type: "DOCUMENT", scope: "TRAVELER",
          required: true, active: true, maxFiles: 1, sortOrder: index,
          allowedMimeTypes: ["image/jpeg", "image/png", "image/webp", "application/pdf"],
          maxSizeBytes: 10 * 1024 * 1024, reviewRequired: true, ocrEnabled: false,
        }], skipDuplicates: true });
        createdRequirements += document.count;
      }
    }
    return { mode: "applied", target, createdServices, createdRequirements, before, after: await collectPlan(tx) };
  }, { timeout: 20_000 });
}

async function main() {
  const options = parseSetupArgs(process.argv.slice(2));
  if (options.help) {
    console.log("node src/scripts/setup-qa-travel-packages.js [--apply]\nDefault: read-only QA plan. Requires the QA service's staging environment and database settings.");
    return;
  }
  requireQaEnvironment(process.env);
  const { default: db } = await import("../config/database.js");
  try {
    console.log(JSON.stringify(await setupQaTravelPackages(db, options), null, 2));
  } finally {
    await db.$disconnect();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {
    // Do not print database URLs, keys, or Prisma messages containing data.
    const known = ["QA_ONLY", "INVALID_DATABASE_TARGET", "INVALID_ARGUMENT"].includes(error.code);
    console.error(known ? `${error.code}: ${error.message}` : "QA_SETUP_FAILED: no partial setup was committed; inspect the QA database connection and schema.");
    process.exitCode = 1;
  });
}
