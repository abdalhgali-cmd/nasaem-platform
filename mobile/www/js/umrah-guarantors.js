// Umrah guarantors in the app: the same rules the server enforces
// (backend/src/modules/umrah/umrah-guarantors.js) and the website shows
// (web/src/lib/umrah-guarantors.ts). The server stays the authority; this only
// lets the form say what is wrong before sending. Pure: no DOM, no network.

export const MAX_PILGRIMS_PER_GUARANTOR = 7;

export const emptyGuarantor = () => ({ fullName: "", phone: "", iqamaNumber: "", iqamaExpiry: "" });

const ARABIC_DIGITS = /[٠-٩۰-۹]/g;

/** "٢١٢٣ ٤٥٦ ٧٨٩" → "2123456789", or null when it is not an iqama number. */
export function normalizeIqama(value) {
  const digits = String(value || "")
    .replace(ARABIC_DIGITS, (d) => String((d.charCodeAt(0) & 0xf) % 10))
    .replace(/[\s-]/g, "");
  return /^2\d{9}$/.test(digits) ? digits : null;
}

/** A traveler's guarantor index (with one guarantor, an unset choice means that one). */
export function guarantorOf(traveler, guarantorCount) {
  const choice = Number.isInteger(traveler?.guarantorIndex) ? traveler.guarantorIndex : undefined;
  if (choice === undefined && guarantorCount === 1) return 0;
  return choice !== undefined && choice >= 0 && choice < guarantorCount ? choice : undefined;
}

/** Pilgrims per guarantor. */
export function pilgrimCounts(guarantorCount, travelers = []) {
  const counts = new Array(Math.max(guarantorCount, 0)).fill(0);
  for (const traveler of travelers) {
    const index = guarantorOf(traveler, guarantorCount);
    if (index !== undefined) counts[index] += 1;
  }
  return counts;
}

/** Every problem, in Arabic (empty when the guarantors and the assignment are valid). */
export function validateGuarantors(guarantors = [], travelers = [], { firstPhoneValid = true, today = new Date().toISOString().slice(0, 10) } = {}) {
  const problems = [];
  if (!guarantors.length) return ["أضف ضامنًا واحدًا على الأقل."];
  const seen = new Set();
  guarantors.forEach((guarantor, index) => {
    const label = guarantors.length > 1 ? ` (الضامن ${index + 1})` : "";
    if (!String(guarantor.fullName || "").trim()) problems.push(`أدخل اسم الضامن${label}.`);
    const iqama = normalizeIqama(guarantor.iqamaNumber);
    if (!iqama) problems.push(`رقم الإقامة${label} يجب أن يكون 10 أرقام ويبدأ بالرقم 2.`);
    else if (seen.has(iqama)) problems.push("رقم الإقامة مكرر لضامنين في نفس الطلب.");
    else seen.add(iqama);
    if (!guarantor.iqamaExpiry) problems.push(`أدخل تاريخ انتهاء الإقامة${label}.`);
    else if (guarantor.iqamaExpiry < today) problems.push(`إقامة الضامن${label} منتهية. أدخل إقامة سارية أو ضامنًا آخر.`);
  });
  if (!firstPhoneValid) problems.push("أدخل رقم هاتف الضامن.");
  if (guarantors.length > 1 && travelers.some((traveler) => guarantorOf(traveler, guarantors.length) === undefined)) {
    problems.push("اختر الضامن لكل معتمر.");
  }
  pilgrimCounts(guarantors.length, travelers).forEach((count, index) => {
    if (count > MAX_PILGRIMS_PER_GUARANTOR) {
      problems.push(`لا يمكن ربط أكثر من ${MAX_PILGRIMS_PER_GUARANTOR} معتمرين بضامن واحد${guarantors.length > 1 ? ` (الضامن ${index + 1})` : ""}. أضف ضامنًا آخر أو انقل بعض المعتمرين إليه.`);
    }
  });
  return problems;
}

/** The `guarantors` field the server reads (the first one's phone is the request's guarantor phone). */
export function guarantorsPayload(guarantors, firstPhone) {
  return guarantors.map((guarantor, index) => ({
    fullName: String(guarantor.fullName || "").trim(),
    phone: String(index === 0 ? firstPhone || "" : guarantor.phone || "").trim(),
    iqamaNumber: normalizeIqama(guarantor.iqamaNumber) ?? String(guarantor.iqamaNumber || "").trim(),
    iqamaExpiry: guarantor.iqamaExpiry || "",
  }));
}

/** Removing guarantor `index`: its pilgrims become unassigned, later ones move down. */
export function travelersAfterGuarantorRemoval(travelers, index) {
  return travelers.map((traveler) => {
    const choice = traveler.guarantorIndex;
    if (!Number.isInteger(choice)) return traveler;
    if (choice === index) return { ...traveler, guarantorIndex: undefined };
    return choice > index ? { ...traveler, guarantorIndex: choice - 1 } : traveler;
  });
}

/** Files keyed "<requirementId>::g<i>": guarantor `index`'s go, later ones move down. */
export function removeGuarantorFiles(files, index) {
  const next = new Map();
  for (const [key, file] of files) {
    const match = /^(.*)::g(\d+)$/.exec(String(key));
    if (!match) { next.set(key, file); continue; }
    const at = Number(match[2]);
    if (at === index) continue;
    next.set(at > index ? `${match[1]}::g${at - 1}` : key, file);
  }
  return next;
}
