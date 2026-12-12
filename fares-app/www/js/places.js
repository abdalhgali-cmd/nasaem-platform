// Arabic names → IATA codes for the airports the agency sells, and Arabic
// currency / airline names → codes. Used by the Excel importer so files typed
// by staff («بورتسودان», «ريال سعودي», «بدر للطيران») import correctly.
// Note: the lookup sheet in the agency's «اسعار التذاكر» file has wrong codes
// (e.g. الخرطوم=AHB, كسلا=AUH); this table is the reference, not that sheet.

export const AIRPORTS = {
  KRT: ["الخرطوم"], PZU: ["بورتسودان", "بور تسودان"], KSL: ["كسلا"], DOG: ["دنقلا"], ATB: ["عطبرة"],
  EGN: ["الجنينة"], ELF: ["الفاشر"], UYL: ["نيالا"], EBD: ["الأبيض", "الابيض"], ELQ: ["القصيم", "بريدة"],
  JED: ["جدة", "جده"], RUH: ["الرياض"], MED: ["المدينة", "المدينة المنورة"], DMM: ["الدمام"], AHB: ["أبها", "ابها"],
  GIZ: ["جازان", "جيزان"], TUU: ["تبوك"], TIF: ["الطائف"], CAI: ["القاهرة"], HRG: ["الغردقة"], ASW: ["أسوان", "اسوان"],
  DXB: ["دبي"], AUH: ["أبوظبي", "ابوظبي", "أبو ظبي"], SHJ: ["الشارقة"], DOH: ["الدوحة"], MCT: ["مسقط"], KWI: ["الكويت"],
  BAH: ["البحرين", "المنامة"], IST: ["إسطنبول", "اسطنبول"], ADD: ["أديس أبابا", "اديس ابابا"], ASM: ["أسمرا", "أسمرة", "اسمرا"],
  JUB: ["جوبا"], WUU: ["واو"], EBB: ["عنتيبي", "كمبالا", "عنتيبي / كمبالا"], KGL: ["كيغالي", "كيجالي"], NBO: ["نيروبي"],
  NDJ: ["انجمينا", "إنجامينا"], AMM: ["عمان (الأردن)", "عمّان"], BEY: ["بيروت"],
};

export const CURRENCY_ALIASES = {
  SDG: ["جنيه سوداني", "سوداني", "الجنيه السوداني", "ج.س", "sdg"],
  SAR: ["ريال سعودي", "سعودي", "الريال السعودي", "sar"],
  OMR: ["ريال عماني", "ريال عُماني", "عماني", "عُماني", "omr"],
  AED: ["درهم", "درهم اماراتي", "درهم إماراتي", "اماراتي", "إماراتي", "aed"],
  USD: ["دولار", "دولار امريكي", "دولار أمريكي", "usd", "$"],
  EGP: ["جنيه مصري", "جنيه مصر", "مصري", "الجنيه المصري", "egp"],
};

export const AIRLINE_ALIASES = {
  "3T": { source: "TARCO", names: ["تاركو", "تاركو للطيران", "tarco"] },
  J4: { source: "BADR", names: ["بدر", "بدر للطيران", "badr"] },
  SD: { source: "OTHER", names: ["سودانير", "الخطوط السودانية", "sudan airways"] },
};

// Arabic spelling variants: hamza forms, taa marbuta, alef maqsura, tatweel,
// diacritics, extra spaces.
export function normAr(s) {
  return String(s ?? "").trim().toLowerCase()
    .replace(/[ً-ْـ]/g, "")
    .replace(/[أإآ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي")
    .replace(/\s+/g, " ");
}

const index = (table, pick) => {
  const m = new Map();
  for (const [code, v] of Object.entries(table)) for (const name of pick(v)) m.set(normAr(name), code);
  return m;
};
const AIRPORT_INDEX = index(AIRPORTS, (v) => v);
const CURRENCY_INDEX = index(CURRENCY_ALIASES, (v) => v);
const AIRLINE_INDEX = index(AIRLINE_ALIASES, (v) => v.names);

export function airportCode(value) {
  const raw = String(value ?? "").trim();
  const m = raw.toUpperCase().match(/\(([A-Z]{3})\)\s*$/) || raw.toUpperCase().match(/^([A-Z]{3})$/);
  if (m) return m[1];
  const byName = AIRPORT_INDEX.get(normAr(raw.replace(/\s*\([^)]*\)\s*$/, "")));
  return byName || null;
}

export function currencyCode(value) {
  const raw = String(value ?? "").trim();
  if (/^[A-Za-z]{3}$/.test(raw)) return raw.toUpperCase();
  return CURRENCY_INDEX.get(normAr(raw)) || null;
}

export function airline(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return null;
  const up = raw.toUpperCase();
  if (AIRLINE_ALIASES[up]) return { code: up, source: AIRLINE_ALIASES[up].source };
  if (up === "TARCO") return { code: "3T", source: "TARCO" };
  if (up === "BADR") return { code: "J4", source: "BADR" };
  const code = AIRLINE_INDEX.get(normAr(raw));
  return code ? { code, source: AIRLINE_ALIASES[code].source } : null;
}
