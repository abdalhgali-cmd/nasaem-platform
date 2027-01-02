// Monthly timetables. A sheet (Excel/CSV) is read into rows; a PDF or a photo
// is kept beside the rows a person types. Either way nothing is sold before
// staff review the rows and publish them, and the same timetable uploaded
// twice adds no sailing.
import fs from "node:fs";
import path from "node:path";
import multer from "multer";
import XLSX from "xlsx";
import { z } from "zod";
import prisma from "../../config/database.js";
import { resolveUploadPath } from "../../config/uploadRoot.js";
import { ALLOWED_MIME_TYPES, detectMimeTypeFromSignature, generateUniqueFilename, saveBufferToDirectory } from "../../middleware/upload.middleware.js";
import { parseDateOnly } from "../egypt-clearance/egypt-approval-rules.js";
import { DIRECTIONS, PORTS, TIME, dateValue, day } from "./ferry-catalog.js";
import { SAILING_INCLUDE, createSailing, sailingBody, sailingView } from "./ferry-sailings.js";

const DIR = "ferry-schedules";
const MAX_ROWS = 300;
export const uploadSchedule = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } }).single("file");

const simple = (value) => String(value ?? "").trim().toLowerCase().replace(/[أإآ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي").replace(/[ً-ْـ]/g, "").replace(/[\s_\-/().]+/g, " ").trim();
const COLUMNS = {
  vessel: ["السفينه", "الباخره", "العباره", "vessel", "ship", "ferry"], operator: ["الشركه", "المشغل", "الناقل", "operator", "company", "carrier"],
  origin: ["من", "ميناء المغادره", "from", "departure port", "origin"], destination: ["الي", "ميناء الوصول", "to", "arrival port", "destination"], direction: ["الاتجاه", "خط السير", "direction", "route"],
  date: ["التاريخ", "تاريخ السفر", "date", "sailing date", "travel date"], arriveBy: ["الحضور", "موعد الحضور", "وقت الحضور", "check in", "arrive by", "reporting time"],
  departureTime: ["المغادره", "وقت المغادره", "الابحار", "وقت الابحار", "departure", "departure time", "etd"], arrivalTime: ["الوصول", "وقت الوصول", "arrival", "arrival time", "eta"], notes: ["ملاحظات", "notes", "remarks"],
};

export function readDate(value) {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return new Date(value.getTime() + 12 * 3600_000).toISOString().slice(0, 10);
  const text = String(value ?? "").trim().replace(/[٠-٩]/g, (d) => "٠١٢٣٤٥٦٧٨٩".indexOf(d));
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(text);
  if (!m) { const d = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(text); if (d) m = [null, d[3], d[2], d[1]]; } // day first
  if (!m) return null;
  const iso = `${m[1]}-${String(m[2]).padStart(2, "0")}-${String(m[3]).padStart(2, "0")}`;
  return parseDateOnly(iso) ? iso : null;
}
export function readTime(value) {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "number" && value >= 0 && value < 1) { const minutes = Math.round(value * 1440); return `${String(Math.floor(minutes / 60) % 24).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`; }
  if (value instanceof Date) return `${String(value.getUTCHours()).padStart(2, "0")}:${String(value.getUTCMinutes()).padStart(2, "0")}`;
  const m = /^(\d{1,2}):(\d{2})(?::\d{2})?\s*(am|pm|ص|م)?$/i.exec(String(value).trim());
  if (!m) return undefined;
  let hour = Number(m[1]);
  if (m[3] && hour > 12) return undefined;
  if (/pm|م/i.test(m[3] || "") && hour < 12) hour += 12;
  if (/am|ص/i.test(m[3] || "") && hour === 12) hour = 0;
  const text = `${String(hour).padStart(2, "0")}:${m[2]}`;
  return TIME.test(text) ? text : undefined;
}

const portOf = (value) => { const v = simple(value); return !v ? null : /سواكن|suakin|sawakin/.test(v) ? PORTS.SUAKIN : /جده|jeddah|jedda/.test(v) ? PORTS.JEDDAH : null; };
function readDirection(cells) {
  const between = [cells.origin, cells.destination].map(portOf);
  let [origin, destination] = between;
  if (!origin && !destination && cells.direction) {
    const text = simple(cells.direction);
    const at = [[text.search(/سواكن|suakin/), PORTS.SUAKIN], [text.search(/جده|jeddah/), PORTS.JEDDAH]].filter(([i]) => i >= 0).sort((a, b) => a[0] - b[0]);
    if (at.length === 2) [origin, destination] = at.map(([, port]) => port);
  }
  return Object.keys(DIRECTIONS).find((key) => DIRECTIONS[key].origin === origin && DIRECTIONS[key].destination === destination) || null;
}
const named = (list, value) => { const v = simple(value); return v ? list.find((item) => [item.name, item.nameEn].filter(Boolean).some((n) => simple(n) === v || simple(n).replace(/^ال/, "") === v.replace(/^ال/, ""))) || null : null; };

// UTF-8, or the Arabic Windows code page older Excel versions save CSV in.
function csvText(buffer) {
  const text = new TextDecoder("utf-8").decode(buffer);
  return text.includes("\uFFFD") ? new TextDecoder("windows-1256").decode(buffer) : text;
}

/** Sheet cells → draft rows; what could not be read stays empty for the reviewer. */
export function readSheet(buffer, { vessels, operators }) {
  // A workbook starts with a ZIP or OLE signature; anything else is CSV text.
  const workbook = [0x50, 0xd0].includes(buffer[0]) && [0x4b, 0xcf].includes(buffer[1]);
  const book = workbook ? XLSX.read(buffer, { type: "buffer" }) : XLSX.read(csvText(buffer), { type: "string", raw: true });
  const sheet = book.Sheets[book.SheetNames[0]];
  const table = sheet ? XLSX.utils.sheet_to_json(sheet, { header: 1, blankrows: false, defval: "", raw: true }) : [];
  const headerAt = table.slice(0, 10).findIndex((row) => row.filter((cell) => Object.values(COLUMNS).some((names) => names.includes(simple(cell)))).length >= 3);
  if (headerAt < 0) return { error: "COLUMNS_NOT_FOUND", message: "لم نتعرّف على أعمدة الجدول. يلزم على الأقل: السفينة، التاريخ، من، إلى." };
  const at = Object.fromEntries(Object.entries(COLUMNS).map(([key, names]) => [key, table[headerAt].findIndex((cell) => names.includes(simple(cell)))]));
  const body = table.slice(headerAt + 1).filter((row) => row.some((cell) => String(cell).trim()));
  if (body.length > MAX_ROWS) return { error: "TOO_MANY_ROWS", message: `الجدول أكبر من ${MAX_ROWS} رحلة؛ قسّمه.` };
  return { rows: body.map((row) => {
    const cells = Object.fromEntries(Object.entries(at).map(([key, index]) => [key, index < 0 ? "" : row[index]]));
    const serial = typeof cells.date === "number" && cells.date > 20000 ? XLSX.SSF.parse_date_code(cells.date) : null;
    const vessel = named(vessels, cells.vessel);
    const operator = named(operators, cells.operator);
    const times = Object.fromEntries(["arriveBy", "departureTime", "arrivalTime"].map((key) => [key, readTime(cells[key])]));
    return {
      vesselId: vessel?.id || "", operatorId: operator?.id || "", direction: readDirection(cells) || "",
      date: (serial ? `${serial.y}-${String(serial.m).padStart(2, "0")}-${String(serial.d).padStart(2, "0")}` : readDate(cells.date)) || "",
      ...Object.fromEntries(Object.entries(times).map(([key, value]) => [key, value || ""])), notes: String(cells.notes || "").trim().slice(0, 500),
      // What the file said, where it was not understood.
      unread: [!vessel && cells.vessel && `السفينة: ${cells.vessel}`, !operator && cells.operator && `الشركة: ${cells.operator}`, ...Object.entries(times).filter(([, v]) => v === undefined).map(([key]) => `الوقت: ${cells[key]}`)].filter(Boolean).map((t) => String(t).slice(0, 120)),
    };
  }) };
}

const draftRow = z.object({
  vesselId: z.string().max(60), operatorId: z.string().max(60), direction: z.string().max(30), date: z.string().max(10),
  arriveBy: z.string().max(5).default(""), departureTime: z.string().max(5).default(""), arrivalTime: z.string().max(5).default(""), notes: z.string().max(500).default(""), unread: z.array(z.string().max(120)).max(6).default([]),
}).strict();
export const rowsBody = z.object({ rows: z.array(draftRow).max(MAX_ROWS) }).strict();

const TIMES = ["arriveBy", "departureTime", "arrivalTime"];
/** Every row with what is wrong with it and what publishing it would do. */
async function reviewRows(rows, db = prisma) {
  const seen = new Set();
  const dates = rows.map((r) => r.date).filter((d) => parseDateOnly(d)).sort();
  const existing = dates.length ? await db.ferrySchedule.findMany({ where: { vesselId: { not: null }, travelDate: { gte: dateValue(dates[0]), lte: dateValue(dates.at(-1)) } }, include: SAILING_INCLUDE }) : [];
  return rows.map((row) => {
    const { unread, ...input } = row;
    const parsed = sailingBody.safeParse(input);
    const problems = [];
    if (!row.vesselId) problems.push("اختر السفينة.");
    if (!row.operatorId) problems.push("اختر الشركة.");
    if (!row.direction) problems.push("حدّد الاتجاه.");
    if (!parseDateOnly(row.date)) problems.push("أدخل التاريخ.");
    if (!parsed.success && !problems.length) problems.push(parsed.error.issues[0].message);
    const key = [row.vesselId, row.direction, row.date].join("|");
    if (!problems.length && seen.has(key)) problems.push("الرحلة مكررة في الجدول نفسه.");
    seen.add(key);
    if (problems.length) return { ...row, state: "INVALID", problems };
    const found = existing.find((s) => s.vesselId === row.vesselId && s.origin === DIRECTIONS[row.direction].origin && s.destination === DIRECTIONS[row.direction].destination && day(s.travelDate) === row.date);
    if (!found) return { ...row, state: "NEW", problems: [] };
    const same = found.operatorId === row.operatorId && TIMES.every((key2) => (found[key2] || "") === row[key2]);
    return { ...row, state: same ? "UNCHANGED" : "CHANGED", problems: [], current: sailingView(found) };
  });
}

const view = async (row) => ({
  id: row.id, fileName: row.fileName, source: row.source, status: row.status, isImage: row.mimeType.startsWith("image/"), result: row.result, createdAt: row.createdAt, publishedAt: row.publishedAt,
  rows: row.status === "REVIEW" ? await reviewRows(row.rows) : row.rows.map((r) => ({ ...r, state: "DONE", problems: [] })),
});

export async function startImport(file, { userId }) {
  if (!file?.buffer?.length) return { error: "FILE_REQUIRED", message: "اختر ملف الجدول." };
  const extension = path.extname(file.originalname || "").toLowerCase();
  const detected = detectMimeTypeFromSignature(file.buffer);
  let rows = [];
  let source = "DOCUMENT";
  let mimeType = detected;
  if ([".xlsx", ".xls", ".csv"].includes(extension)) {
    source = "SHEET";
    mimeType = extension === ".csv" ? "text/csv" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    const [vessels, operators] = await Promise.all([prisma.ferryVessel.findMany(), prisma.ferryOperator.findMany()]);
    let read;
    try { read = readSheet(file.buffer, { vessels, operators }); } catch { read = { error: "FILE_UNREADABLE", message: "تعذّرت قراءة الملف. احفظه بصيغة Excel أو CSV ثم أعد رفعه." }; }
    if (read.error) return read;
    rows = read.rows;
  } else if (!detected || !ALLOWED_MIME_TYPES.has(detected)) return { error: "FILE_TYPE", message: "الملف غير مدعوم. ارفع Excel أو CSV أو PDF أو صورة." };
  const filename = generateUniqueFilename(`schedule${extension}`);
  saveBufferToDirectory(file.buffer, resolveUploadPath(DIR), filename);
  const row = await prisma.ferryScheduleImport.create({ data: { fileName: String(file.originalname).slice(0, 200), storagePath: path.join(DIR, filename), mimeType, source, rows, createdByUserId: userId } });
  return { import: await view(row) };
}

export async function getImport(id) {
  const row = await prisma.ferryScheduleImport.findUnique({ where: { id } });
  return row ? { import: await view(row) } : { error: "NOT_FOUND" };
}
export const importFile = async (id) => {
  const row = await prisma.ferryScheduleImport.findUnique({ where: { id } });
  const absolute = row && resolveUploadPath(row.storagePath);
  return absolute && fs.existsSync(absolute) ? { absolute, fileName: row.fileName, mimeType: row.mimeType } : null;
};
export const listImports = () => prisma.ferryScheduleImport.findMany({ orderBy: { createdAt: "desc" }, take: 20, select: { id: true, fileName: true, source: true, status: true, result: true, createdAt: true, publishedAt: true } });

const DONE = { error: "IMPORT_CLOSED", message: "نُشر هذا الجدول أو أُلغي من قبل." };
export async function saveRows(id, rows) {
  const saved = await prisma.ferryScheduleImport.updateMany({ where: { id, status: "REVIEW" }, data: { rows } });
  return saved.count ? getImport(id) : (await getImport(id)).error ? { error: "NOT_FOUND" } : DONE;
}

/** Publishes the reviewed rows, all or nothing. Changed sailings move only when asked. */
export async function publishImport(id, { applyChanges = false }, actor, now = new Date()) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "FerryScheduleImport" WHERE id = ${id} FOR UPDATE`;
    const row = await tx.ferryScheduleImport.findUnique({ where: { id } });
    if (!row) return { error: "NOT_FOUND" };
    if (row.status !== "REVIEW") return DONE;
    // One publication at a time, so two timetables cannot add the same sailing.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('ferry-schedule-publish'))`;
    const reviewed = await reviewRows(row.rows, tx);
    if (!reviewed.length) return { error: "NO_ROWS", message: "أضف رحلات الجدول قبل النشر." };
    if (reviewed.some((r) => r.state === "INVALID")) return { error: "ROWS_INVALID", message: "أكمل الصفوف الناقصة أو احذفها قبل النشر." };
    const result = { created: 0, changed: 0, unchanged: 0, skipped: 0 };
    for (const { state, problems, unread, current, ...input } of reviewed) {
      if (state === "UNCHANGED") result.unchanged += 1;
      else if (state === "NEW") {
        const made = await createSailing(sailingBody.parse(input), actor, tx);
        if (made.error) throw new Error(made.error);
        result.created += 1;
      } else if (!applyChanges) result.skipped += 1;
      else {
        const sailing = await tx.ferrySchedule.update({ where: { id: current.id }, data: { operatorId: input.operatorId, ...Object.fromEntries(TIMES.map((key) => [key, input[key] || null])) }, include: SAILING_INCLUDE });
        await tx.activityLog.create({ data: { userId: actor.userId, organizationId: actor.organizationId, action: "FERRY_SAILING_UPDATED", entity: "FerrySchedule", entityId: current.id, oldValue: current, newValue: sailingView(sailing) } });
        result.changed += 1;
      }
    }
    await tx.ferryScheduleImport.update({ where: { id }, data: { status: "PUBLISHED", result, publishedAt: now, publishedByUserId: actor.userId } });
    await tx.activityLog.create({ data: { userId: actor.userId, organizationId: actor.organizationId, action: "FERRY_SCHEDULE_PUBLISHED", entity: "FerryScheduleImport", entityId: id, newValue: result } });
    return { result };
  }, { timeout: 30_000 });
}
export async function discardImport(id) {
  const done = await prisma.ferryScheduleImport.updateMany({ where: { id, status: "REVIEW" }, data: { status: "DISCARDED" } });
  return done.count ? { ok: true } : DONE;
}
