import { fileURLToPath } from "node:url";
import path from "node:path";
import prisma from "../src/config/database.js";

// The three country visas as visa types under «التأشيرات الدولية», with their
// checklist. Idempotent and additive: what exists (and what an administrator
// changed on it) is never touched. No amount is set: until finance enters a
// price each works «السعر بعد المراجعة» with payment closed. Whether the
// public may apply at all stays with PUBLIC_INTAKE_SCOPE.
const COUNTRIES = [
  { code: "VISA-ETHIOPIA", name: "تأشيرة إثيوبيا", country: "إثيوبيا" },
  { code: "VISA-UGANDA", name: "تأشيرة أوغندا", country: "أوغندا" },
  { code: "VISA-SOUTH-SUDAN", name: "تأشيرة جنوب السودان", country: "جنوب السودان" },
];
const file = { type: "DOCUMENT", maxFiles: 1, maxSizeBytes: 10 * 1024 * 1024, allowedMimeTypes: ["image/jpeg", "image/png", "image/webp", "application/pdf"] };
const CHECKLIST = [
  { attachmentType: "passport_copy", name: "صورة الجواز", description: "صفحة البيانات كاملة وواضحة.", scope: "TRAVELER", required: true, ocrEnabled: true },
  { attachmentType: "personal_photo", name: "الصورة الشخصية", description: "صورة حديثة بخلفية بيضاء والوجه واضح.", scope: "TRAVELER", required: true },
  { attachmentType: "airline_ticket", name: "تذكرة الطيران", description: "إن وُجدت.", scope: "CASE", required: false },
  { attachmentType: "hotel_booking", name: "حجز الفندق", description: "إن وُجد.", scope: "CASE", required: false },
];

export async function ensureCountryVisas(db = prisma) {
  const service = await db.service.findUnique({ where: { code: "SVC-INTL-VISA" }, select: { id: true } });
  const created = [];
  for (const [index, country] of COUNTRIES.entries()) {
    if (await db.visaType.findUnique({ where: { code: country.code }, select: { id: true } })) continue;
    await db.visaType.create({ data: {
      ...country, category: "INTERNATIONAL", serviceId: service?.id ?? null, basePrice: 0, currency: "USD", pricingMode: "QUOTE", priceUnit: "PER_TRAVELER", active: true, sortOrder: index + 1,
      processingTime: "خلال 72 ساعة عمل (مستهدف)",
      requirements: { create: CHECKLIST.map((row, sortOrder) => ({ ...file, ...row, sortOrder: sortOrder + 1 })) },
    } });
    created.push(country.code);
  }
  console.log(created.length ? `Created country visas: ${created.join(", ")}` : "Country visas already exist; nothing changed.");
  return created;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    await ensureCountryVisas();
  } finally {
    await prisma.$disconnect();
  }
}
