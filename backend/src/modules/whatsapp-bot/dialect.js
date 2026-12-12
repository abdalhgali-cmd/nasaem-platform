// Sudanese-Arabic understanding without a language model: normalization,
// places, dates, traveler counts and intents. It is the fallback when the
// model is not configured or unreachable, and it is also run on every
// message so the model's answer can be cross-checked (a city the model
// names must exist in PLACES; a date must parse).

const DIACRITICS = /[ً-ْٰـ]/g; // harakat, dagger alif, tatweel
const ARABIC_DIGITS = "٠١٢٣٤٥٦٧٨٩";
const PERSIAN_DIGITS = "۰۱۲۳۴۵۶۷۸۹";

export function normalizeArabic(text) {
  return String(text ?? "")
    .replace(DIACRITICS, "")
    .replace(/[٠-٩]/g, (d) => String(ARABIC_DIGITS.indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String(PERSIAN_DIGITS.indexOf(d)))
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/ؤ/g, "و")
    .replace(/ئ/g, "ي")
    .replace(/[،؛؟]/g, (c) => ({ "،": ",", "؛": ";", "؟": "?" })[c])
    .replace(/(.)\1{2,}/g, "$1$1") // «سلاااام» → «سلاام»
    .replace(/اا+/g, "ا") // «السلاام» → «السلام» (no Arabic word doubles alif)
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

// IATA code → names customers write (normalized form, see normalizeArabic).
// Sudanese spellings and common misspellings included. Only these codes are
// ever quoted: a city outside this list (or the Airport directory) is
// treated as unknown and the customer is asked again.
export const PLACES = Object.freeze({
  PZU: { ar: "بورتسودان", names: ["بورتسودان", "بورت سودان", "بورسودان", "بورسعيد السودان", "البورت", "بورت", "port sudan", "portsudan", "pzu"] },
  KRT: { ar: "الخرطوم", names: ["الخرطوم", "خرطوم", "الخرتوم", "khartoum", "krt"] },
  KSL: { ar: "كسلا", names: ["كسلا", "كسلي", "kassala", "ksl"] },
  DOG: { ar: "دنقلا", names: ["دنقلا", "دنقله", "دنقلي", "dongola", "dog"] },
  EBD: { ar: "الأبيض", names: ["الابيض", "ابيض", "el obeid", "obeid", "ebd"] },
  ATB: { ar: "عطبرة", names: ["عطبره", "عطبرا", "atbara", "atb"] },
  MWE: { ar: "مروي", names: ["مروي", "merowe", "mwe"] },
  ELF: { ar: "الفاشر", names: ["الفاشر", "فاشر", "el fasher", "elf"] },
  NUD: { ar: "نيالا", names: ["نيالا", "nyala", "nud"] },
  JED: { ar: "جدة", names: ["جده", "جدا", "جيده", "jeddah", "jedda", "jed"] },
  MED: { ar: "المدينة المنورة", names: ["المدينه المنوره", "المدينه", "مدينه المنوره", "medina", "madinah", "med"] },
  RUH: { ar: "الرياض", names: ["الرياض", "رياض", "riyadh", "ruh"] },
  DMM: { ar: "الدمام", names: ["الدمام", "دمام", "dammam", "dmm"] },
  TIF: { ar: "الطائف", names: ["الطايف", "طايف", "taif", "tif"] },
  AHB: { ar: "أبها", names: ["ابها", "abha", "ahb"] },
  GIZ: { ar: "جازان", names: ["جازان", "جيزان", "jazan", "giz"] },
  TUU: { ar: "تبوك", names: ["تبوك", "tabuk", "tuu"] },
  ELQ: { ar: "القصيم", names: ["القصيم", "قصيم", "qassim", "elq"] },
  CAI: { ar: "القاهرة", names: ["القاهره", "قاهره", "مصر", "cairo", "cai"] },
  ASW: { ar: "أسوان", names: ["اسوان", "aswan", "asw"] },
  HBE: { ar: "الإسكندرية", names: ["اسكندريه", "الاسكندريه", "alexandria", "hbe"] },
  DXB: { ar: "دبي", names: ["دبي", "دبى", "dubai", "dxb"] },
  SHJ: { ar: "الشارقة", names: ["الشارقه", "شارقه", "sharjah", "shj"] },
  AUH: { ar: "أبوظبي", names: ["ابوظبي", "ابو ظبي", "abu dhabi", "auh"] },
  DOH: { ar: "الدوحة", names: ["الدوحه", "دوحه", "قطر", "doha", "doh"] },
  MCT: { ar: "مسقط", names: ["مسقط", "عمان مسقط", "muscat", "mct"] },
  KWI: { ar: "الكويت", names: ["الكويت", "كويت", "kuwait", "kwi"] },
  BAH: { ar: "البحرين", names: ["البحرين", "بحرين", "bahrain", "bah"] },
  IST: { ar: "إسطنبول", names: ["اسطنبول", "استنبول", "تركيا", "istanbul", "ist"] },
  ADD: { ar: "أديس أبابا", names: ["اديس ابابا", "اديس", "addis ababa", "addis", "add"] },
  JUB: { ar: "جوبا", names: ["جوبا", "juba", "jub"] },
  NBO: { ar: "نيروبي", names: ["نيروبي", "nairobi", "nbo"] },
  AMM: { ar: "عمّان", names: ["عمان الاردن", "الاردن", "amman", "amm"] },
});

const PLACE_INDEX = Object.entries(PLACES)
  .flatMap(([code, place]) => place.names.map((name) => ({ code, name: normalizeArabic(name) })))
  // Longest names first: «المدينه المنوره» before «المدينه», «بورت سودان» before «بورت».
  .sort((a, b) => b.name.length - a.name.length);

export function placeName(code) {
  return PLACES[code]?.ar || code;
}

export function isKnownPlace(code) {
  return Boolean(PLACES[String(code || "").toUpperCase()]);
}

// Every place mentioned, in reading order, with the word before it (من / الى).
export function findPlaces(normalized) {
  const hits = [];
  const taken = new Array(normalized.length).fill(false);
  for (const { code, name } of PLACE_INDEX) {
    const pattern = new RegExp(`(^|[^\\p{L}])((?:لل|بال|وال|ب|ل|و|ف)?(?:ال)?)(${escapeRegExp(name)})(?=$|[^\\p{L}])`, "gu");
    let match;
    while ((match = pattern.exec(normalized))) {
      const start = match.index + match[1].length;
      const end = start + match[2].length + match[3].length;
      if (taken.slice(start, end).some(Boolean)) continue;
      for (let i = start; i < end; i += 1) taken[i] = true;
      const before = normalized.slice(Math.max(0, start - 8), start);
      hits.push({ code, start, prefix: match[2], before });
    }
  }
  // Spelling mistakes: a word one letter away from a place name (two for long
  // names) — «الخرطون», «القاهرا», «اسطمبول». Short words are never guessed.
  const word = /\p{L}+/gu;
  let w;
  while ((w = word.exec(normalized))) {
    const start = w.index;
    const end = start + w[0].length;
    if (taken.slice(start, end).some(Boolean) || NOT_PLACES.has(w[0])) continue;
    const hit = fuzzyPlace(w[0]);
    if (!hit) continue;
    for (let i = start; i < end; i += 1) taken[i] = true;
    hits.push({ code: hit.code, start, prefix: hit.prefix, before: normalized.slice(Math.max(0, start - 8), start), fuzzy: true });
  }
  return hits.sort((a, b) => a.start - b.start);
}

// Common words that are one letter from a place name.
const NOT_PLACES = new Set(["السلام", "الكلام", "الدوام", "القادم", "الماضي", "الحرمين", "البحرين", "بحريه", "البحريه", "بحري", "البحري", "بحرا", "بالبحر", "بحريا", "عرسان", "العرسان"]);
const FUZZY_INDEX = PLACE_INDEX.filter(({ name }) => name.length >= 5 && !name.includes(" ") && !/^[a-z]/.test(name));

function editDistance(a, b, limit) {
  if (Math.abs(a.length - b.length) > limit) return limit + 1;
  const prev2 = [];
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i += 1) {
    const cur = [i];
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) cur[j] = Math.min(cur[j], prev2[j - 2] + 1);
    }
    prev2.splice(0, prev2.length, ...prev);
    prev = cur;
  }
  return prev[b.length];
}

function fuzzyPlace(token) {
  const forms = [["", token]];
  const m = token.match(/^(لل|بال|وال|ب|ل|و|ف)(.{5,})$/);
  if (m) forms.push([m[1], m[1].endsWith("ال") ? `ال${m[2]}` : m[2]]);
  let best = null;
  for (const [prefix, form] of forms) {
    if (form.length < 5) continue;
    const limit = form.length >= 9 ? 2 : 1;
    for (const { code, name } of FUZZY_INDEX) {
      const d = editDistance(form, name, limit);
      if (d <= limit && (!best || d < best.d)) best = { code, prefix, d };
    }
  }
  return best;
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Origin and destination from «من كسلا لجدة», «كسلا جدة», «عايز جده من بورتسودان».
export function extractRoute(normalized) {
  const places = findPlaces(normalized);
  if (!places.length) return {};
  const isFrom = (p) => /(^|\s)من\s*$/.test(p.before) || /(^|\s)(من)$/.test(p.before.trim());
  const isTo = (p) => /(^|\s)(الي|لي|ل|علي|ناحيه|لحدي|لغايه)\s*$/.test(p.before) || p.prefix.startsWith("ل");
  const from = places.find(isFrom);
  const to = places.find((p) => p !== from && isTo(p));
  if (from && to) return { origin: from.code, destination: to.code };
  if (from) {
    const other = places.find((p) => p.code !== from.code);
    return other ? { origin: from.code, destination: other.code } : { origin: from.code };
  }
  if (to) {
    const other = places.find((p) => p.code !== to.code);
    return other ? { origin: other.code, destination: to.code } : { destination: to.code };
  }
  if (places.length >= 2 && places[0].code !== places[1].code) return { origin: places[0].code, destination: places[1].code };
  return { mentioned: places[0].code };
}

const WEEKDAYS = [
  ["الاحد", 0], ["احد", 0], ["الاتنين", 1], ["الاثنين", 1], ["اتنين", 1], ["التلات", 2], ["الثلاثاء", 2], ["التلاتا", 2],
  ["الاربعاء", 3], ["الاربعا", 3], ["الخميس", 4], ["خميس", 4], ["الجمعه", 5], ["جمعه", 5], ["السبت", 6], ["سبت", 6],
];
const MONTHS = [
  ["يناير", 1], ["فبراير", 2], ["مارس", 3], ["ابريل", 4], ["مايو", 5], ["يونيو", 6], ["يوليو", 7], ["اغسطس", 8],
  ["سبتمبر", 9], ["اكتوبر", 10], ["نوفمبر", 11], ["ديسمبر", 12],
  ["jan", 1], ["feb", 2], ["mar", 3], ["apr", 4], ["may", 5], ["jun", 6], ["jul", 7], ["aug", 8], ["sep", 9], ["oct", 10], ["nov", 11], ["dec", 12],
];

const pad = (n) => String(n).padStart(2, "0");
export function isoDate(date) {
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}
function utcDay(now) {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}
function addDays(date, days) {
  const next = new Date(date);
  next.setUTCDate(next.getUTCDate() + days);
  return next;
}
function validDay(year, month, day) {
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? date : null;
}
// A day/month without a year: this year, or next year when it already passed.
function upcoming(today, month, day) {
  const thisYear = validDay(today.getUTCFullYear(), month, day);
  if (!thisYear) return null;
  return thisYear < today ? validDay(today.getUTCFullYear() + 1, month, day) : thisYear;
}

// Travel date as YYYY-MM-DD (Sudan time is UTC+2; `now` is passed in so
// tests are deterministic). Returns null when nothing date-like is found.
export function extractDate(normalized, now = new Date()) {
  const local = new Date(now.getTime() + 2 * 3600 * 1000);
  const today = utcDay(local);
  if (/بعد\s*بكره|بعد\s*بكرا|بعد بكرة/.test(normalized)) return isoDate(addDays(today, 2));
  if (/\b(بكره|بكرا|باكر|غدا|بكرة)\b|(^|\s)(بكره|بكرا|باكر|غدا)(\s|$)/.test(normalized)) return isoDate(addDays(today, 1));
  if (/(^|\s)(الليله|اليوم|الليلة)(\s|$)/.test(normalized)) return isoDate(today);

  let m = normalized.match(/(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (m) {
    const date = validDay(Number(m[1]), Number(m[2]), Number(m[3]));
    if (date) return isoDate(date);
  }
  m = normalized.match(/(?:^|[^\d])(\d{1,2})[-/.](\d{1,2})(?:[-/.](\d{2,4}))?(?!\d)/);
  if (m) {
    const day = Number(m[1]);
    const month = Number(m[2]);
    const year = m[3] ? (m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3])) : null;
    const date = year ? validDay(year, month, day) : upcoming(today, month, day);
    if (date) return isoDate(date);
  }
  for (const [name, month] of MONTHS) {
    const re = new RegExp(`(\\d{1,2})\\s*(?:من\\s*)?(?:شهر\\s*)?${name}`);
    m = normalized.match(re);
    if (m) {
      const date = upcoming(today, month, Number(m[1]));
      if (date) return isoDate(date);
    }
  }
  m = normalized.match(/(\d{1,2})\s*(?:من\s*)?(?:شهر|الشهر)\s*(\d{1,2})/);
  if (m) {
    const date = upcoming(today, Number(m[2]), Number(m[1]));
    if (date) return isoDate(date);
  }
  // «يوم 15» / «15 الشهر الجاي»: the next 15th.
  m = normalized.match(/(?:يوم|تاريخ|بتاريخ)\s*(\d{1,2})(?!\s*(?:نفر|شخص|زول|تذكره|تذاكر|[-/.]\d))/);
  if (m) {
    const day = Number(m[1]);
    let date = validDay(today.getUTCFullYear(), today.getUTCMonth() + 1, day);
    if (!date || date < today || /(الشهر|شهر)\s*(الجاي|القادم|الجاييه)/.test(normalized)) {
      const next = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + 1, 1));
      date = validDay(next.getUTCFullYear(), next.getUTCMonth() + 1, day);
    }
    if (date) return isoDate(date);
  }
  for (const [name, weekday] of WEEKDAYS) {
    if (new RegExp(`(^|\\s)(يوم\\s*)?${name}(\\s|$)`).test(normalized)) {
      let diff = (weekday - today.getUTCDay() + 7) % 7;
      // The next such day; «الجمعة» said on a Friday means next week's.
      if (diff === 0) diff = 7;
      return isoDate(addDays(today, diff));
    }
  }
  return null;
}

const NUMBER_WORDS = [
  ["واحد", 1], ["نفر واحد", 1], ["نفرين", 2], ["اتنين", 2], ["اثنين", 2], ["تنين", 2], ["تلاته", 3], ["ثلاثه", 3], ["تلاتة", 3],
  ["اربعه", 4], ["اربعة", 4], ["خمسه", 5], ["سته", 6], ["سبعه", 7], ["تمنيه", 8], ["ثمانيه", 8], ["تسعه", 9],
];

// Number of travelers: «تذكرتين», «نفرين», «3 اشخاص», «انا ومرتي» (2), «انا وولدي وامي» (3).
export function extractTravelers(normalized) {
  if (/(تذكرتين|نفرين|شخصين|زولين|اتنين نفر)/.test(normalized)) return 2;
  let m = normalized.match(/(\d{1,2})\s*(?:نفر|انفار|اشخاص|شخص|زول|ناس|تذاكر|تذكره|ركاب|راكب|افراد|معتمر|معتمرين)/);
  if (m) return clampTravelers(Number(m[1]));
  for (const [word, count] of NUMBER_WORDS) {
    if (new RegExp(`(^|\\s)${word}\\s*(?:نفر|انفار|اشخاص|زول|تذاكر|ركاب|افراد|معتمرين)`).test(normalized)) return count;
  }
  m = normalized.match(/(^|\s)انا\s+و(\S+)(?:\s+و(\S+))?(?:\s+و(\S+))?/);
  if (m) return 1 + [m[2], m[3], m[4]].filter(Boolean).length;
  if (/(^|\s)(ل|لي\s*)?(شخص|نفر|زول|راكب)\s*(واحد|بالغ|كبير)?(\s|$)/.test(normalized) || /(^|\s)(انا\s*براي|براي|لوحدي|تذكره\s*واحده)(\s|$)/.test(normalized)) return 1;
  return null;
}

const COUNT = { "واحد": 1, "واحده": 1, "اتنين": 2, "اثنين": 2, "تنين": 2, "تلاته": 3, "ثلاثه": 3, "اربعه": 4 };
function countBefore(normalized, words) {
  const re = new RegExp(`(?:(\\d)|(واحد|واحده|اتنين|اثنين|تنين|تلاته|ثلاثه|اربعه))?\\s*(?:${words})`);
  const m = normalized.match(re);
  if (!m) return 0;
  if (m[1]) return Number(m[1]);
  if (m[2]) return COUNT[m[2]];
  return 1;
}

// Passenger mix: «2 كبار وطفل ورضيع», «انا ومرتي وشافع». Children 2–11,
// infants under 2 (airline rules). Returns null when none is mentioned.
export function extractPassengers(normalized) {
  // Arabic dual («شافعين», «طفلين», «رضيعين») means two when no number is said.
  const dual = (text, words) => (new RegExp(`(^|\\s)(${words})(\\s|$)`).test(text) ? 2 : 1);
  const infants = /(رضيع|رضع|رضيعه|بيبي|طفل\s*رضيع|عمره\s*(شهور|سنه))/.test(normalized) ? Math.max(dual(normalized, "رضيعين|ورضيعين|بيبيين"), countBefore(normalized, "رضيع|رضع|رضيعه|بيبي")) : 0;
  const childText = normalized.replace(/طفل\s*رضيع/g, "رضيع");
  const children = /(طفل|اطفال|شافع|شفع|ولد\s*صغير|بت\s*صغيره|صغار)/.test(childText) ? Math.max(dual(childText, "طفلين|وطفلين|شافعين|وشافعين|شفعين"), countBefore(childText, "طفل|اطفال|شافع|شفع|صغار")) : 0;
  const adultsSaid = /(كبار|بالغ|بالغين|كبير)/.test(normalized) ? countBefore(normalized, "كبار|بالغين|بالغ|كبير") : 0;
  if (!children && !infants && !adultsSaid) return null;
  return { adults: adultsSaid || null, children, infants };
}

// The part of a message about the return leg: «والرجوع يوم 5/1».
const RETURN_WORD = /(الرجوع|الرجعه|العوده|والعوده|والرجوع|راجع|راجعين|الاياب|اياب|return)/;
export function splitReturn(normalized) {
  const m = normalized.match(RETURN_WORD);
  if (!m) return { outbound: normalized, back: "" };
  return { outbound: normalized.slice(0, m.index), back: normalized.slice(m.index) };
}
function clampTravelers(n) {
  return Number.isInteger(n) && n >= 1 && n <= 9 ? n : null;
}

// Intent keywords. Order matters: the first matching group wins, so the
// specific asks (staff, booking confirmation) come before the general ones.
export const UMRAH_WORDS = /(عمره|العمره|عمرتين|عتمر|umrah)/;
// The agency's own name, removed before intents are read.
const AGE = /عمر(ه|ها|و)\s*(\d+|سنه|سنتين|شهر|شهرين)\s*(شهر|شهور|اشهر|سنه|سنين|سنوات)?/g;
const AGENCY_NAME = /نسايم\s*(ال)?حرمين(\s*للسفر\s*والسياحه)?/g;

// Which greeting opens the message, to answer it in kind.
export function detectGreeting(normalized) {
  if (/^(ال)?سلام\s*(عليكم|عليكو|عليك)?/.test(normalized)) return "SALAM";
  if (/^صباح/.test(normalized)) return "MORNING";
  if (/^مساء/.test(normalized)) return "EVENING";
  if (/^(كيفنك|كيفك|ازيك|ازيكم|عامل\s*كيف|كيف\s*الحال|اخبارك)/.test(normalized)) return "HOW_ARE_YOU";
  if (/^(مرحبا|مرحب|هلا|اهلا|يا\s*نسيم|hi|hello)/.test(normalized)) return "HELLO";
  return null;
}

// A complaint: something went wrong with the agency. «ما مشكلة» (no problem)
// is not one.
const COMPLAINT = /((التذكره|التذاكر|الفيزا|الفيزه|التاشيره|القروش|المبلغ|الجواز|الرد)\s*(لسه\s*|لحدي\s*هسي\s*|لحدي\s*هسه\s*)?ما\s*(وصلت|وصل|جات|جا|اتعمل|اتعملت)|شكوي|شكوه|اشتكي|بشتكي|مشكله|زعلان|زعلانين|مستاء|ما\s*اتحل|اتاخرت(و|وا|م)|تاخير|تاخرتو|ما\s*وصلت?(ني)?\s*(التذكره|الفيزا|التاشيره|القروش|المبلغ|الرد)|ما\s*(رديت(و|وا|م)|بتردو|في\s*رد)|مافي\s*رد|نصب|احتيال|استرداد|استرجاع|رجع(و|وا)?\s*(لي)?\s*(قروشي|فلوسي|المبلغ)|ارجاع\s*(القروش|الفلوس|المبلغ)|خدمه\s*(سيئه|زفت|بطاله)|غلطتو|غلطتوا)/;
const NOT_A_COMPLAINT = /(ما|مافي|ما\s*في|بدون|مش)\s*مشكله|لا\s*مشكله|(سياسه|شروط|نظام)\s*(ال)?(استرداد|استرجاع)/g;

// Questions about the agency itself, answered from what staff wrote in
// «معرفة نسيم» (knowledge.js). First match wins.
const INFO_RULES = [
  // Tabby, Tamara and paying in instalments.
  ["installments", /(تابي|تمارا|تماره|tabby|tamara|تقسيط|بالتقسيط|اقساط|الاقساط|قسط|اقسط|نقسط|دفع\s*(ال)?اجل|بالاجل)/],
  ["cancellationPolicy", /((سياسه|شروط|نظام)\s*(ال)?(الغاء|استرداد|استرجاع|تعديل|تغيير)|(الغاء|تعديل|تغيير)\s*(ال)?(حجز|تذكره)\s*(كيف|ممكن|بكم|برسوم|رسوم|عليه)|(ممكن|لو)\s*(الغي|الغيت|اعدل|عدلت|اغير|غيرت|ابدل|بدلت)\s*(ال)?(حجز|تذكره|موعد|سفريه))/],
  ["paymentMethods", /(طرق\s*(ال)?(دفع|سداد)|طريقه\s*(ال)?(دفع|سداد)|كيف\s*(ادفع|الدفع|بدفع|ندفع|اسدد)|(ادفع|بدفع|ندفع)\s*(كيف|بشنو|بي\s*شنو)|(بتقبلو|تقبلو|بتقبلوا|بقبلو|بتاخدو|بتاخدوا)\s*(بنكك|كاش|تحويل|فوري|فيزا\s*كارد|بطاقه|ماستر|دولار|ريال)|الدفع\s*(بي|ب)?\s*(بنكك|كاش|البطاقه|فوري))/],
  ["bookingPolicy", /(كيف\s*(احجز|الحجز|اقدم|نحجز)|(احجز|اقدم)\s*كيف|طريقه\s*(ال)?(حجز|تقديم)|خطوات\s*(ال)?(حجز|تقديم))/],
  ["documents", /((ال)?مستندات|(ال)?اوراق\s*(ال)?مطلوبه|(ال)?ورق\s*(ال)?مطلوب|(ال)?مطلوبات|(محتاج|محتاجين|اجيب|نجيب)\s*(شنو|شن|ياتو)\s*(اوراق|مستندات|ورق)?)/],
  ["workingHours", /(مواعيد\s*(ال)?(عمل|دوام|شغل|مكتب)|ساعات\s*(ال)?(عمل|دوام)|(بتفتحو|بتقفلو|فاتحين|قافلين|بتفتحوا|بتقفلوا)|(ال)?دوام\s*(متين|من|لحدي|كم)|(شغالين|فاتحين)\s*(متين|لحدي|الجمعه|السبت|يوم))/],
  ["location", /(وين\s*(مكتبكم|مكانكم|محلكم|انتو|انتم|المكتب|الوكاله|موقعكم|فرعكم|فروعكم)|(مكتبكم|مكانكم|محلكم|فرعكم|فروعكم)\s*(وين|في\s*ياتو)|عنوانكم|عنوان\s*(ال)?(مكتب|وكاله)|موقعكم|لوكيشن|location|(عندكم|في)\s*فروع|(ال)?فروع)/],
  ["contact", /(رقمكم|ارقامكم|رقم\s*(ال)?(تلفون|تليفون|هاتف|مكتب|وكاله|واتساب)|ايميلكم|(ال)?ايميل|email|كيف\s*(اتواصل|نتواصل)|صفحتكم|فيسبوك|انستقرام)/],
  ["offers", /((ال)?عروض|تخفيض|تخفيضات|(ال)?خصم|خصومات|اوفر|offers?|(في|عندكم)\s*عرض)/],
  ["about", /(خدماتكم|(ال)?خدمات\s*(ال)?(بتقدموها|البتقدموها|التقدموها|العندكم|الموجوده|المتاحه|بتاعتكم)|(ال)?بتقدموها|بتقدمو(ا)?\s*(شنو|شن|في\s*شنو)?\s*\??$|(شنو|شن)\s*(ال)?خدمات|(بتعملو|بتعملوا|بتشتغلو|بتشتغلوا)\s*(في\s*)?(شنو|شن)|عندكم\s*(شنو|شن)\s*(من\s*)?(خدمات)?\s*\??$|منو\s*(انتو|انتم)|عن\s*(ال)?وكاله)/],
];
export function infoTopic(normalized) {
  for (const [topic, pattern] of INFO_RULES) if (pattern.test(normalized)) return topic;
  return null;
}
// The services «نسيم» answers from the catalog (the rest of the intents are
// conversation moves).
export const SERVICE_WORDS = ["FLIGHT", "FERRY", "UMRAH", "HAJJ", "VISA", "SECURITY_APPROVAL", "HOTEL", "HONEYMOON", "TOUR"];
// By sea, not by air: «بالباخرة», «العبارة», «بحري».
export const SEA_WORDS = /(باخره|بواخر|الباخره|البواخر|بالباخره|بابور|البابور|بالبابور|سفينه|السفينه|بالسفينه|عباره|العباره|عبارات|بالعباره|(^|\s)(ال|بال)?بحر(ي)?(\s|$)|ferry|ship)/;
const AIR_WORDS = /(طياره|بالطياره|الطياره|طيران|(^|\s)(ال|بال)?جو(ي)?(\s|$)|flight)/;
const FLIGHT_WORDS = /(تذكر|تذاكر|تزكر|تكت|تكيت|تيكت|طياره|طيران|flight|ticket)/;
const TOURIST_VISA = /(فيزا|فيزه|تاشيره|visa)\s*(ال)?سياحيه/g;

const INTENT_RULES = [
  ["COMPLAINT", { test: (t) => COMPLAINT.test(t.replace(NOT_A_COMPLAINT, " ")) }],
  ["INFO", { test: (t) => Boolean(infoTopic(t)) }],
  ["HUMAN", /(موظف|زول\s*(حقيقي|بشر)|انسان|بشري|عايز\s*(اتكلم|اكلم)|داير\s*(اتكلم|اكلم)|كلمني|اتصل|اتصلوا|ادوني\s*زول|المدير)/],
  ["BOOK", /(احجز(لي)?|احجزوا|اكد(وا)?\s*(الحجز|لي)|تاكيد\s*الحجز|اصدر|اصدار|اقطع(لي)?|اقطعوا|عايز\s*اقطع|داير\s*اقطع|ادفع|طريقه\s*الدفع|حسابكم|رقم\s*الحساب)/],
  ["SECURITY_APPROVAL", /(موافقه\s*(امنيه|حربي|الحربي|مصر)|الموافقه\s*الامنيه|موافقه\s*امنيه|حربي|تصريح\s*(امني|دخول)|كلير(نس)?|clearance)/],
  // Only an explicit Umrah word: «الحرمين» alone is usually the agency's own
  // name («نسائم الحرمين»), not a request for packages (staging 2026-12-09).
  ["UMRAH", UMRAH_WORDS],
  // «حج», not «حجز».
  ["HAJJ", /((^|\s)(ال|بال|لل|و)?(حج|حجه|حجاج|حاج)(\s|$)|(^|\s)(ا|ن|ي|ت)حج(\s|$)|فريضه\s*(ال)?حج|hajj)/],
  ["VISA", /(تاشيره|التاشيره|فيزا|الفيزا|فيزه|الفيزه|visa|زياره\s*عائليه|زياره)/],
  // A honeymoon is its own package; the sea before the air: «بالباخرة لجدة».
  ["HONEYMOON", /(شهر\s*(ال)?عسل|honeymoon|(ال)?عرسان|للعرسان)/],
  ["FERRY", { test: (t) => SEA_WORDS.test(t) && !AIR_WORDS.test(t) }],
  // A tourist visa is a visa, not a tour programme.
  ["TOUR", { test: (t) => /(رحل(ه|ات)\s*سياحيه|برامج?\s*سياحي(ه)?|سياحه|سياحيه|جوله|جولات|tour)/.test(t.replace(TOURIST_VISA, " ")) }],
  ["HOTEL", /(فندق|فنادق|اوتيل|اوتيلات|(^|\s)و?(ال)?سكن(\s|$)|hotel)/],
  ["FLIGHT", /(تذكر|تذاكر|تزكر|تكت|تكيت|تيكت|تكتات|طياره|طيران|رحله|حجز|سفر|مسافر|مسافرين|اسافر|ماشي|طالع|نازل|تاركو|بدر|tarco|badr|flight|ticket)/],
  ["GREETING", /^(السلام عليكم|سلام|السلام|مرحبا|مرحب|هلا|اهلا|صباح|مساء|كيفنك|كيفك|ازيك|ازيكم|عامل\s*كيف|كيف\s*الحال|اخبارك|يا\s*نسيم|hi|hello)/],
  ["THANKS", /(شكرا|مشكور|تسلم|الله\s*يجزيك|جزاك\s*الله|مشكورين|ثانكس|thanks)/],
];

export function detectIntent(normalized) {
  for (const [intent, pattern] of INTENT_RULES) {
    if (pattern.test(normalized)) return intent;
  }
  return null;
}

// Every intent the message matches, in rule order: «سعر التذكرة والفيزا».
export function detectIntents(normalized) {
  return INTENT_RULES.filter(([, pattern]) => pattern.test(normalized)).map(([intent]) => intent);
}

// «لا، خليها الرياض», «غيّر التاريخ لـ 25»: the customer corrects a detail.
const CORRECTION = /(^|\s)(لا|لاء|لالا|خليها|خليه|خلي|غير|غيرها|غيره|بدل|بدلها|عدل|عدلها|اقصد|قصدي|الصاح|بالحري|معليش\s*غلطت|غلطت)(\s|$)/;
export function isCorrection(normalized) {
  return CORRECTION.test(normalized);
}

export function detectAirline(normalized) {
  if (/(تاركو|tarco|3t)/.test(normalized)) return "3T";
  if (/(بدر|badr|j4)/.test(normalized)) return "J4";
  return null;
}

export function asksPrice(normalized) {
  return /(سعر|اسعار|ارخص|الارخص|اغلي|(^|\s)(بكم|بكام|كم|بي\s*كم)(\s|\?|$)|تكلفه|تكلف|قروش|فلوس|رسوم|التمن|الثمن)/.test(normalized);
}

export function wantsReturn(normalized) {
  return /(ذهاب\s*و\s*(عوده|اياب|رجوع)|ذهاب\s*واياب|رايح\s*جاي|وراجع|و\s*الرجوع|round)/.test(normalized);
}

const TRAVEL_TO = /(^|\s)(اسافر|حسافر|بسافر|مسافر|مسافرين|ماشي|ماشين|رايح|رايحين|طالع|طالعين|نازل|وجهتي|عايز\s*امشي|داير\s*امشي)(\s|$)/;

// Rule-based understanding of one message.
export function understandWithRules(text, now = new Date()) {
  const normalized = normalizeArabic(text);
  const greeting = detectGreeting(normalized);
  // «عمره 6 شهور» is a child's age («his age»), not Umrah.
  const forIntent = normalized.replace(AGENCY_NAME, " ").replace(AGE, " ").replace(/\s+/g, " ").trim();
  const route = extractRoute(forIntent);
  const slots = {};
  if (route.origin) slots.origin = route.origin;
  if (route.destination) slots.destination = route.destination;
  // «عايز اسافر البحرين», «ماشي جده»: one place after a travel verb is where
  // the customer is going.
  if (route.mentioned && TRAVEL_TO.test(forIntent)) slots.destination = route.mentioned;
  else if (route.mentioned) slots.mentioned = route.mentioned;
  const { outbound, back } = splitReturn(normalized);
  const date = extractDate(outbound, now) || (back ? null : extractDate(normalized, now));
  if (date) slots.date = date;
  const returnDate = back ? extractDate(back, now) : null;
  if (returnDate && (!date || returnDate >= date)) slots.returnDate = returnDate;
  const passengers = extractPassengers(normalized);
  const travelers = extractTravelers(normalized);
  if (passengers) {
    // Adults only when said or implied by a total («3 اشخاص منهم طفل»);
    // otherwise the conversation's earlier count stands (see mergeSlots).
    const adults = passengers.adults || (travelers && travelers > passengers.children + passengers.infants ? travelers - passengers.children - passengers.infants : null);
    if (adults) slots.adults = adults;
    if (passengers.children) slots.children = passengers.children;
    if (passengers.infants) slots.infants = passengers.infants;
  } else if (travelers) slots.travelers = travelers;
  const airline = detectAirline(normalized);
  if (airline) slots.airline = airline;
  if (/(مصر|القاهره|حربي)/.test(normalized) && /(بري|البر|المعبر|ارقين|قسطل|اشكيت|بص|البص)/.test(normalized)) slots.entryMode = "BORDER";
  else if (/(مصر|القاهره|حربي|موافقه)/.test(normalized) && /(جوي|طياره|بالطياره|مطار)/.test(normalized)) slots.entryMode = "AIR";
  const intents = detectIntents(forIntent);
  let intent = intents[0] || null;
  // «كيف احجز لجده بكرة» is a trip, not a question about the agency.
  if (intent === "INFO" && (slots.origin || slots.destination || slots.date)) intent = intents[1] || null;
  // «كسلا جده يوم 10» with no keyword is a flight question.
  if ((!intent || intent === "GREETING") && (slots.origin || slots.destination) && (slots.date || asksPrice(normalized) || (slots.origin && slots.destination))) intent = "FLIGHT";
  // Several services in one message: a route makes the flight the main
  // question; the other services are answered after it.
  const services = intents.filter((i) => SERVICE_WORDS.includes(i));
  if (services.length > 1 && services.includes("FLIGHT") && (slots.origin || slots.destination) && ["UMRAH", "VISA", "SECURITY_APPROVAL"].includes(intent)) intent = "FLIGHT";
  // «بالطيارة ولا بالباخرة؟»: both; the flight first, the ferry after it.
  if (SEA_WORDS.test(forIntent) && AIR_WORDS.test(forIntent)) {
    if (!intent || intent === "GREETING") intent = "FLIGHT";
    if (!services.includes("FLIGHT")) services.unshift("FLIGHT");
    if (!services.includes("FERRY")) services.push("FERRY");
  }
  // «تذاكر وفنادق»: a ticket word (or a full route) makes the flight the main
  // question; «حجز فندق» alone stays a hotel.
  if (["HOTEL", "TOUR"].includes(intent) && !SEA_WORDS.test(forIntent) && (FLIGHT_WORDS.test(forIntent) || (slots.origin && slots.destination))) intent = "FLIGHT";
  // A hotel named inside an Umrah or Hajj question is part of the package.
  const alsoAsked = SERVICE_WORDS.includes(intent)
    ? services.filter((i) => i !== intent && i !== "FLIGHT" && !(i === "HOTEL" && ["UMRAH", "HAJJ", "HONEYMOON"].includes(intent)) && !(i === "TOUR" && intent === "HONEYMOON"))
    : [];
  const topic = intent === "INFO" ? infoTopic(forIntent) : null;
  return {
    intent: intent || "UNKNOWN", slots, asksPrice: asksPrice(normalized), roundTrip: wantsReturn(normalized) || Boolean(slots.returnDate),
    greeting, explicitUmrah: UMRAH_WORDS.test(forIntent), alsoAsked, ...(topic ? { infoTopic: topic } : {}), correction: isCorrection(normalized), source: "rules", normalized,
  };
}
