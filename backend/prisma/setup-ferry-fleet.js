// The approved ferry companies and vessels (owner brief 2026-12-22, section
// 14.2–14.3). Creates what is missing and never edits a row staff changed.
// No sailing and no fare is created: those are real data the agency enters.
// Which company runs Al-Joudi was not stated, so no vessel carries one; the
// company is chosen on each sailing.
import path from "node:path";
import { fileURLToPath } from "node:url";
import prisma from "../src/config/database.js";

const OPERATORS = [{ name: "كنزي", nameEn: "Kenzi" }, { name: "بسام شيبينغ", nameEn: "Bassam Shipping" }];
const VESSELS = [
  { key: "AL_JOUDI", name: "الجودي", nameEn: "Al-Joudi", classes: ["BED"], groupTicket: true },
  { key: "OMAN", name: "عُمان", nameEn: "Oman", classes: ["SEAT"] },
  { key: "DALILA", name: "دليلة", nameEn: "Dalila", classes: ["FIRST_BED", "PULLMAN_SEAT"] },
  { key: "MONT_EXPRESS", name: "مونت إكسبرس", nameEn: "Mont Express", classes: ["FIRST_BED", "PULLMAN_SEAT"] },
];

export async function ensureFerryFleet(db = prisma) {
  let created = 0;
  for (const [index, row] of OPERATORS.entries()) {
    if (await db.ferryOperator.findFirst({ where: { OR: [{ name: row.name }, { nameEn: row.nameEn }] }, select: { id: true } })) continue;
    await db.ferryOperator.create({ data: { ...row, sortOrder: index } });
    created += 1;
  }
  for (const [index, row] of VESSELS.entries()) {
    if (await db.ferryVessel.findUnique({ where: { key: row.key }, select: { id: true } })) continue;
    await db.ferryVessel.create({ data: { ...row, sortOrder: index } });
    created += 1;
  }
  console.log(`Ferry fleet: ${created} added.`);
  return created;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    await ensureFerryFleet();
  } finally {
    await prisma.$disconnect();
  }
}
