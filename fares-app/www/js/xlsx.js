// Minimal Excel (.xlsx) read/write for the fares table, on fflate (MIT).
// Workbook layout written by the app and accepted on import:
//   sheet «الرحلات»: one row per fare and account, headers = FARE_COLUMNS
//                    (Arabic or English header names are both accepted);
//   sheet «أسعار الصرف»: currency | SDG per unit.
// Also reads the agency's own sheets (Arabic city / currency / airline names,
// commission → net, no date column) and the wide Tarco-engine layout
// (one price column per account: «سعودي شاشة», «عماني صافي», ...).
// Imported rows are a snapshot: they keep the observation time in the file
// (or the import time if missing) and are labelled as imported, never live.
import { zipSync, unzipSync, strToU8, strFromU8 } from "../vendor/fflate.js";
import { airline, airportCode, currencyCode, normAr } from "./places.js";

export const FARE_COLUMNS = [
  ["source", "الشركة/المصدر"], ["account", "الحساب"], ["airlineCode", "رمز الشركة"], ["origin", "من"], ["destination", "إلى"],
  ["departDate", "التاريخ"], ["flightNumber", "رقم الرحلة"], ["cabin", "الدرجة"], ["passengerType", "فئة المسافر"],
  ["totalAmount", "سعر الشاشة"], ["netAmount", "السعر الصافي"], ["currency", "العملة"], ["seatsAvailable", "المقاعد"],
  ["observedAt", "وقت الرصد"], ["reviewStatus", "حالة المراجعة"],
];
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
  if (v === null || v === undefined || v === "") return null;
  if (typeof v === "number") return new Date(Math.round((v - 25569) * 86400_000)).toISOString().slice(0, 10);
  const s = toLatinDigits(String(v)).trim();
  const m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/) || s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/);
  if (!m) return null;
  const [y, mo, d] = m[1].length === 4 ? [m[1], m[2], m[3]] : [m[3], m[2], m[1]];
  const iso = `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  return Number.isNaN(Date.parse(iso)) ? null : iso;
}
function asTime(v) {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v === "number") return new Date(Math.round((v - 25569) * 86400_000)).toISOString();
  const t = Date.parse(toLatinDigits(String(v)));
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
}
// Arabic-Indic digits and separators («1٬566٬000٫00») → 1566000.00
function toLatinDigits(s) {
  return s.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660)).replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x6f0));
}
function asNumber(v) {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  const s = toLatinDigits(String(v)).replace(/[٬,\s]/g, "").replace(/٫/g, ".");
  const n = Number(s);
  return s && Number.isFinite(n) ? n : null;
}

// Column aliases seen in the agency's files (staff sheets, the Tarco engine
// template, this app's own export), compared after Arabic normalisation.
const ALIASES = {
  source: ["الشركة/المصدر", "المصدر", "source"],
  airline: ["شركه الطيران", "شركة الطيران", "الشركة", "الناقل", "airline", "airlinecode", "رمز الشركة"],
  account: ["الحساب", "حساب الشراء", "account"],
  origin: ["من", "المغادرة", "مدينة المغادرة", "origin", "from"],
  destination: ["إلى", "الى", "الوصول", "مدينة الوصول", "الوجهة", "destination", "to"],
  route: ["المسار", "route"],
  departDate: ["التاريخ", "تاريخ الرحلة", "تاريخ السفر", "date", "departdate"],
  flightNumber: ["رقم الرحلة", "الرحلة", "flight", "flightnumber"],
  cabin: ["الدرجة", "درجة الحجز", "cabin", "class"],
  passengerType: ["فئة المسافر", "الفئة", "passengertype", "pax"],
  totalAmount: ["سعر الشاشة", "السعر الرئسي", "السعر الرئيسي", "السعر", "الإجمالي", "total", "totalamount", "price"],
  netAmount: ["السعر الصافي", "صافي المبلغ", "الصافي", "net", "netamount"],
  commission: ["العموله", "العمولة", "commission"],
  currency: ["العملة", "العمله", "currency"],
  seatsAvailable: ["المقاعد", "المقاعد المتاحة", "seats", "seatsavailable"],
  observedAt: ["وقت الرصد", "آخر تحديث", "اخر تحديث", "observedat", "updated"],
  reviewStatus: ["حالة المراجعة", "reviewstatus"],
};
const HEADER = new Map(Object.entries(ALIASES).flatMap(([k, names]) => names.map((n) => [normAr(n), k])));
// Wide layout (one row per route/date, one column per account price), e.g.
// «سعودي شاشة», «عماني صافي», «سعر الطفل دولار».
const WIDE_CUR = [["SDG", ["سوداني"]], ["SAR", ["سعودي"]], ["OMR", ["عماني"]], ["AED", ["اماراتي", "درهم"]], ["USD", ["دولار"]], ["EGP", ["مصري"]]];
function wideColumn(header) {
  const h = normAr(header);
  const cur = WIDE_CUR.find(([, names]) => names.some((n) => h.includes(n)));
  if (!cur) return null;
  const kind = h.includes("صافي") ? "net" : h.includes("شاشه") || h.includes("شاشة") || h.includes("سعر") ? "screen" : null;
  if (!kind) return null;
  const pax = h.includes("رضيع") ? "INFANT" : h.includes("طفل") ? "CHILD" : "ADULT";
  return { currency: cur[0], kind, pax };
}
const PAX = { "بالغ": "ADULT", "كبير": "ADULT", "طفل": "CHILD", "رضيع": "INFANT", adult: "ADULT", child: "CHILD", infant: "INFANT" };

function pickSheet(book) {
  // The sheet whose header row has the most recognised columns.
  let best = null;
  for (const [name, rows] of Object.entries(book)) {
    const head = rows[0] || [];
    const score = head.filter((h) => HEADER.has(normAr(h)) || wideColumn(h)).length;
    if (!best || score > best.score) best = { name, rows, score };
  }
  return best;
}

// Returns { fares, rates, errors, needsDate, sheet }. `defaultDate` fills rows
// without a date (staff price lists often have none); without it such rows
// are reported and `needsDate` is true.
export function workbookToFares(bytes, { importedAt = new Date().toISOString(), currencies, defaultDate = null } = {}) {
  const book = readWorkbook(bytes);
  const chosen = pickSheet(book);
  const errors = [];
  if (!chosen || chosen.score < 3) return { fares: [], rates: {}, errors: ["لم يُعثر على ورقة أسعار معروفة الأعمدة"], needsDate: false };
  const [head, ...rows] = chosen.rows;
  const cols = head.map((h) => HEADER.get(normAr(h)) || null);
  const wide = head.map((h, i) => (cols[i] ? null : wideColumn(h)));
  const hasLong = cols.includes("totalAmount") || cols.includes("netAmount");
  const hasWide = wide.some(Boolean);
  if (!cols.includes("route") && !(cols.includes("origin") && cols.includes("destination"))) errors.push("عمود مفقود: من / إلى");
  if (!hasLong && !hasWide) errors.push("عمود مفقود: السعر");
  if (errors.length) return { fares: [], rates: {}, errors, needsDate: false, sheet: chosen.name };
  let needsDate = false;
  const fares = [];
  rows.forEach((row, i) => {
    if (!row || row.every((v) => v === null || v === undefined || v === "")) return;
    const line = i + 2;
    const v = {};
    cols.forEach((k, c) => { if (k) v[k] = row[c] ?? null; });
    let origin = airportCode(v.origin);
    let destination = airportCode(v.destination);
    if (v.route && (!origin || !destination)) {
      const parts = String(v.route).split(/\s*(?:→|←|-|–|إلى|الى)\s*/).filter(Boolean);
      if (parts.length === 2) { origin = airportCode(parts[0]); destination = airportCode(parts[1]); }
    }
    if (!origin || !destination) { errors.push(`صف ${line}: مدينة غير معروفة (${v.origin ?? v.route ?? ""} → ${v.destination ?? ""})`); return; }
    if (origin === destination) { errors.push(`صف ${line}: نفس المدينة`); return; }
    const departDate = asDay(v.departDate) || defaultDate;
    if (!departDate) { needsDate = true; errors.push(`صف ${line}: لا يوجد تاريخ`); return; }
    const al = airline(v.airline) || airline(v.source) || { code: "3T", source: "TARCO" };
    const base = {
      source: al.source, airlineCode: al.code, origin, destination, departDate,
      flightNumber: v.flightNumber ? String(v.flightNumber).trim() : null, cabin: v.cabin ? String(v.cabin).trim() : null,
      seatsAvailable: asNumber(v.seatsAvailable), observedAt: asTime(v.observedAt) || importedAt, reviewStatus: "ACTIVE", importedFrom: "EXCEL",
    };
    base.available = base.seatsAvailable === null ? true : base.seatsAvailable > 0;
    // No time in the file: the price is of unknown age, shown as such.
    if (!asTime(v.observedAt)) base.observedUnknown = true;
    const push = (f) => {
      if (currencies && !currencies.includes(f.currency)) { errors.push(`صف ${line}: عملة غير مدعومة ${f.currency || "؟"}`); return; }
      if (!(f.totalAmount > 0) && !(f.netAmount > 0)) return;
      f.account = f.account || `${f.source}-${f.currency}`;
      f.id = `x-${line}-${f.account}-${f.currency}-${f.passengerType}`;
      fares.push(f);
    };
    if (hasLong) {
      const total = asNumber(v.totalAmount);
      let net = asNumber(v.netAmount);
      const commission = asNumber(v.commission);
      if ((net === null || net === 0) && total && commission) net = total - commission;
      const currency = currencyCode(v.currency) || (v.currency ? null : "SDG");
      const before = fares.length;
      push({ ...base, account: v.account ? String(v.account).trim() : null, passengerType: PAX[normAr(v.passengerType)] || String(v.passengerType || "ADULT").toUpperCase(), totalAmount: total, netAmount: net || null, currency });
      if (fares.length === before && !(total > 0) && !(net > 0)) errors.push(`صف ${line}: بلا سعر`);
    }
    if (hasWide) {
      const acc = new Map();
      wide.forEach((w, c) => {
        if (!w) return;
        const n = asNumber(row[c]);
        if (n === null) return;
        const key = `${w.currency}|${w.pax}`;
        if (!acc.has(key)) acc.set(key, { currency: w.currency, pax: w.pax });
        acc.get(key)[w.kind] = n;
      });
      for (const a of acc.values()) push({ ...base, account: null, passengerType: a.pax, totalAmount: a.screen ?? a.net, netAmount: a.net ?? null, currency: a.currency });
    }
  });
  const rates = {};
  const rateSheet = book["أسعار الصرف"] || book.Rates || null;
  for (const [code, value] of (rateSheet || []).slice(1)) {
    const c = currencyCode(code);
    if (c && asNumber(value) > 0) rates[c] = asNumber(value);
  }
  return { fares, rates, errors, needsDate, sheet: chosen.name };
}

export function faresToWorkbook(fares, rates) {
  const header = FARE_COLUMNS.map(([, ar]) => ar);
  const rows = fares.map((f) => FARE_COLUMNS.map(([k]) => (k === "departDate" ? String(f.departDate).slice(0, 10) : f[k] ?? "")));
  const rateRows = [["العملة", "جنيه سوداني لكل وحدة"], ...Object.entries(rates).map(([c, r]) => [c, Number(r)])];
  return writeWorkbook({ "الرحلات": [header, ...rows], "أسعار الصرف": rateRows });
}
