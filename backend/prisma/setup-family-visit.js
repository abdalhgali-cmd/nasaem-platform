import { fileURLToPath } from "node:url";
import path from "node:path";
import prisma from "../src/config/database.js";

// The family visit form's own checklist. The rows are inactive on purpose:
// apps installed before the form list only the active ones and stay as they
// are; the form reads these by their key. Idempotent: a row an administrator
// renamed or described is never touched.
const file = { type: "DOCUMENT", maxFiles: 1, maxSizeBytes: 10 * 1024 * 1024, allowedMimeTypes: ["image/jpeg", "image/png", "image/webp", "application/pdf"], required: true, active: false };
const CHECKLIST = [
  { attachmentType: "fv_passport", name: "صورة جواز الزائر", description: "صفحة البيانات كاملة وواضحة.", scope: "TRAVELER", ocrEnabled: true },
  { attachmentType: "fv_photo", name: "الصورة الشخصية للزائر", description: "صورة حديثة بخلفية بيضاء.", scope: "TRAVELER" },
  { attachmentType: "fv_invitation", name: "مستند الدعوة (الزيارة)", description: "", scope: "CASE" },
  { attachmentType: "fv_inviter_passport", name: "جواز صاحب الدعوة", description: "", scope: "CASE" },
  { attachmentType: "fv_inviter_iqama", name: "إقامة صاحب الدعوة", description: "", scope: "CASE" },
];

export async function ensureFamilyVisitChecklist(db = prisma) {
  const visa = await db.visaType.findUnique({ where: { code: "VISA-FAMILY-VISIT" }, select: { id: true } });
  if (!visa) return 0;
  let created = 0;
  for (const [index, row] of CHECKLIST.entries()) {
    if (await db.visaRequirement.findFirst({ where: { visaTypeId: visa.id, attachmentType: row.attachmentType }, select: { id: true } })) continue;
    await db.visaRequirement.create({ data: { ...file, ...row, visaTypeId: visa.id, sortOrder: 100 + index } });
    created += 1;
  }
  console.log(`Family visit checklist: ${created} added.`);
  return created;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    await ensureFamilyVisitChecklist();
  } finally {
    await prisma.$disconnect();
  }
}
