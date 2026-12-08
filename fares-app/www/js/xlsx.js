// Minimal Excel (.xlsx) read/write for the fares table, on fflate (MIT).
// Workbook layout written by the app and accepted on import:
//   sheet «الرحلات»: one row per fare and account, headers = FARE_COLUMNS
//                    (Arabic or English header names are both accepted);
//   sheet «أسعار الصرف»: currency | SDG per unit.
// Imported rows are a snapshot: they keep the observation time in the file
// (or the import time if missing) and are labelled as imported, never live.
import { zipSync, unzipSync, strToU8, strFromU8 } from "../vendor/fflate.js";

export const FARE_COLUMNS = [
  ["source", "الشركة/المصدر"], ["account", "الحساب"], ["airlineCode", "رمز الشركة"], ["origin", "من"], ["destination", "إلى"],
  ["departDate", "التاريخ"], ["flightNumber", "رقم الرحلة"], ["cabin", "الدرجة"], ["passengerType", "فئة المسافر"],
  ["totalAmount", "سعر الشاشة"], ["netAmount", "السعر الصافي"], ["currency", "العملة"], ["seatsAvailable", "المقاعد"],
  ["observedAt", "وقت الرصد"], ["reviewStatus", "حالة المراجعة"],
];
const NUMERIC = new Set(["totalAmount", "netAmount", "seatsAvailable"]);
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function colName(i) {
  let s = "";
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

function sheetXml(rows) {
  const body = rows.map((row, r) => `<row r="${r + 1}">${row.map((v, c) => {
    const ref = `${colName(c)}${r + 1}`;
    if (v === null || v === undefined || v === "") return "";
    if (typeof v === "number" && Number.isFinite(v)) return `<c r="${ref}"><v>${v}</v></c>`;
    return `<c r="${ref}" t="inlineStr"><is><t>${esc(v)}</t></is></c>`;
  }).join("")}</row>`).join("");
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheetViews><sheetView rightToLeft="1" workbookViewId="0"/></sheetViews><sheetData>${body}</sheetData></worksheet>`;
}

export function writeWorkbook(sheets) {
  const names = Object.keys(sheets);
  const files = {
    "[Content_Types].xml": strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${names.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}</Types>`),
    "_rels/.rels": strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`),
    "xl/workbook.xml": strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${names.map((n, i) => `<sheet name="${esc(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`),
    "xl/_rels/workbook.xml.rels": strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${names.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}</Relationships>`),
  };
  names.forEach((n, i) => { files[`xl/worksheets/sheet${i + 1}.xml`] = strToU8(sheetXml(sheets[n])); });
  return zipSync(files, { level: 6 });
}

// --- reading (tolerant: shared strings, inline strings, numbers, sheet order)
const decodeXml = (s) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d))).replace(/&amp;/g, "&");
const textOf = (xml) => [...xml.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((m) => decodeXml(m[1])).join("");
const colIndex = (ref) => [...ref.replace(/\d+/g, "")].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;

export function readWorkbook(bytes) {
  const files = unzipSync(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));
  const get = (p) => (files[p] ? strFromU8(files[p]) : "");
  const shared = [...get("xl/sharedStrings.xml").matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => textOf(m[1]));
  const rels = Object.fromEntries([...get("xl/_rels/workbook.xml.rels").matchAll(/<Relationship\b[^>]*>/g)].map((m) => [
    (m[0].match(/Id="([^"]+)"/) || [])[1], (m[0].match(/Target="([^"]+)"/) || [])[1]]));
  const out = {};
  for (const m of get("xl/workbook.xml").matchAll(/<sheet\b[^>]*>/g)) {
    const name = decodeXml((m[0].match(/name="([^"]*)"/) || [])[1] || "");
    const rid = (m[0].match(/r:id="([^"]+)"/) || [])[1];
    const target = String(rels[rid] || "").replace(/^\/?(xl\/)?/, "");
    const xml = get(`xl/${target}`);
    const rows = [];
    for (const r of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
      const row = [];
      for (const c of r[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const attrs = c[1];
        const ref = (attrs.match(/r="([A-Z]+\d+)"/) || [])[1];
        const type = (attrs.match(/t="([^"]+)"/) || [])[1];
        const inner = c[2] || "";
        const v = (inner.match(/<v>([\s\S]*?)<\/v>/) || [])[1];
        let value = null;
        if (type === "s") value = shared[Number(v)] ?? "";
        else if (type === "inlineStr") value = textOf(inner);
        else if (type === "str" || type === "b") value = v === undefined ? null : decodeXml(v);
        else if (v !== undefined) value = Number(v);
        row[ref ? colIndex(ref) : row.length] = value;
      }
      rows.push(row);
    }
    out[name] = rows;
  }
  return out;
}

// Excel stores dates as serial days since 1899-12-30.
function asDay(v) {
  if (typeof v === "number") return new Date(Math.round((v - 25569) * 86400_000)).toISOString().slice(0, 10);
  const s = String(v || "").trim();
  const m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/) || s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!m) return null;
  const [y, mo, d] = m[1].length === 4 ? [m[1], m[2], m[3]] : [m[3], m[2], m[1]];
  return `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}
function asTime(v) {
  if (typeof v === "number") return new Date(Math.round((v - 25569) * 86400_000)).toISOString();
  const t = Date.parse(String(v || ""));
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
}
const iata = (v) => { const s = String(v || "").trim().toUpperCase(); const m = s.match(/\(([A-Z]{3})\)\s*$/); return m ? m[1] : s; };

export function faresToWorkbook(fares, rates) {
  const header = FARE_COLUMNS.map(([, ar]) => ar);
  const rows = fares.map((f) => FARE_COLUMNS.map(([k]) => (k === "departDate" ? String(f.departDate).slice(0, 10) : f[k] ?? "")));
  const rateRows = [["العملة", "جنيه سوداني لكل وحدة"], ...Object.entries(rates).map(([c, r]) => [c, Number(r)])];
  return writeWorkbook({ "الرحلات": [header, ...rows], "أسعار الصرف": rateRows });
}

// Returns { fares, rates, errors }. Header names may be Arabic or English.
export function workbookToFares(bytes, { importedAt = new Date().toISOString(), currencies } = {}) {
  const book = readWorkbook(bytes);
  const names = Object.keys(book);
  const faresSheet = book["الرحلات"] || book.Fares || book[names[0]] || [];
  const ratesSheet = book["أسعار الصرف"] || book.Rates || (names[1] ? book[names[1]] : []) || [];
  const errors = [];
  const [head = [], ...rows] = faresSheet;
  const lookup = new Map(FARE_COLUMNS.flatMap(([k, ar]) => [[k.toLowerCase(), k], [ar, k]]));
  const cols = head.map((h) => lookup.get(String(h ?? "").trim().toLowerCase()) || lookup.get(String(h ?? "").trim()) || null);
  for (const need of ["origin", "destination", "departDate", "currency", "totalAmount", "account"]) {
    if (!cols.includes(need)) errors.push(`عمود مفقود: ${FARE_COLUMNS.find(([k]) => k === need)[1]}`);
  }
  if (errors.length) return { fares: [], rates: {}, errors };
  const fares = [];
  rows.forEach((row, i) => {
    if (!row || row.every((v) => v === null || v === undefined || v === "")) return;
    const f = {};
    cols.forEach((k, c) => { if (k) f[k] = row[c] ?? null; });
    for (const k of NUMERIC) f[k] = f[k] === null || f[k] === "" || f[k] === undefined ? null : Number(f[k]);
    f.origin = iata(f.origin); f.destination = iata(f.destination);
    f.departDate = asDay(f.departDate);
    f.currency = String(f.currency || "").trim().toUpperCase();
    f.source = String(f.source || "TARCO").trim().toUpperCase().replace("تاركو", "TARCO").replace("بدر", "BADR");
    f.airlineCode = String(f.airlineCode || (f.source === "BADR" ? "J4" : "3T")).trim().toUpperCase();
    f.passengerType = String(f.passengerType || "ADULT").trim().toUpperCase();
    f.observedAt = asTime(f.observedAt) || importedAt;
    f.reviewStatus = "ACTIVE";
    f.available = f.seatsAvailable === null ? true : f.seatsAvailable > 0;
    f.importedFrom = "EXCEL";
    const line = i + 2;
    if (!/^[A-Z]{3}$/.test(f.origin) || !/^[A-Z]{3}$/.test(f.destination)) errors.push(`صف ${line}: رمز مطار غير صحيح`);
    else if (!f.departDate) errors.push(`صف ${line}: تاريخ غير صحيح`);
    else if (currencies && !currencies.includes(f.currency)) errors.push(`صف ${line}: عملة غير مدعومة ${f.currency}`);
    else if (!(f.totalAmount > 0) && !(f.netAmount > 0)) errors.push(`صف ${line}: سعر غير صالح`);
    else { f.id = `x-${line}-${f.account}-${f.currency}`; fares.push(f); }
  });
  const rates = {};
  for (const [code, value] of ratesSheet.slice(1)) {
    const c = String(code || "").trim().toUpperCase();
    if (/^[A-Z]{3}$/.test(c) && Number(value) > 0) rates[c] = Number(value);
  }
  return { fares, rates, errors };
}
