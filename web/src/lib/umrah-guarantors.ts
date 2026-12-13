// Umrah guarantors on the website: the same rules the server enforces
// (backend/src/modules/umrah/umrah-guarantors.js). The server stays the
// authority; this only lets the form say what is wrong before sending.

export const MAX_PILGRIMS_PER_GUARANTOR = 7;

export type GuarantorForm = {
  fullName: string;
  phone: string;
  iqamaNumber: string;
  iqamaExpiry: string;
};

export const emptyGuarantor = (): GuarantorForm => ({ fullName: "", phone: "", iqamaNumber: "", iqamaExpiry: "" });

const ARABIC_DIGITS = /[٠-٩۰-۹]/g;

/** "٢١٢٣ ٤٥٦ ٧٨٩" → "2123456789", or null when it is not an iqama number. */
export function normalizeIqama(value: string): string | null {
  const digits = String(value || "")
    .replace(ARABIC_DIGITS, (d) => String((d.charCodeAt(0) & 0xf) % 10))
    .replace(/[\s-]/g, "");
  return /^2\d{9}$/.test(digits) ? digits : null;
}

/** Pilgrims per guarantor (an unset choice counts on the first guarantor when there is only one). */
export function pilgrimCounts(guarantorCount: number, travelerGuarantors: Array<number | undefined>): number[] {
  const counts = new Array(Math.max(guarantorCount, 0)).fill(0);
  for (const choice of travelerGuarantors) {
    const index = choice === undefined && guarantorCount === 1 ? 0 : choice;
    if (index !== undefined && index >= 0 && index < counts.length) counts[index] += 1;
  }
  return counts;
}

/** The first problem, in Arabic, or "" when the guarantors and the assignment are valid. */
export function guarantorProblem(
  guarantors: GuarantorForm[],
  travelerGuarantors: Array<number | undefined>,
  today = new Date().toISOString().slice(0, 10)
): string {
  if (guarantors.length === 0) return "أضف ضامنًا واحدًا على الأقل.";
  const seen = new Set<string>();
  for (const [index, guarantor] of guarantors.entries()) {
    const label = guarantors.length > 1 ? ` (الضامن ${index + 1})` : "";
    if (!guarantor.fullName.trim()) return `أدخل اسم الضامن${label}.`;
    const iqama = normalizeIqama(guarantor.iqamaNumber);
    if (!iqama) return `رقم الإقامة${label} يجب أن يكون 10 أرقام ويبدأ بالرقم 2.`;
    if (seen.has(iqama)) return "رقم الإقامة مكرر لضامنين في نفس الطلب.";
    seen.add(iqama);
    if (!guarantor.iqamaExpiry) return `أدخل تاريخ انتهاء الإقامة${label}.`;
    if (guarantor.iqamaExpiry < today) return `إقامة الضامن${label} منتهية. أدخل إقامة سارية أو ضامنًا آخر.`;
  }
  if (guarantors.length > 1 && travelerGuarantors.some((choice) => choice === undefined)) return "اختر الضامن لكل معتمر.";
  const counts = pilgrimCounts(guarantors.length, travelerGuarantors);
  const over = counts.findIndex((count) => count > MAX_PILGRIMS_PER_GUARANTOR);
  if (over >= 0) {
    return `لا يمكن ربط أكثر من ${MAX_PILGRIMS_PER_GUARANTOR} معتمرين بضامن واحد${guarantors.length > 1 ? ` (الضامن ${over + 1})` : ""}. أضف ضامنًا آخر أو انقل بعض المعتمرين إليه.`;
  }
  return "";
}

/** The `guarantors` field the server reads (the first one's phone is the request's guarantor phone). */
export function guarantorsPayload(guarantors: GuarantorForm[], firstPhone: string) {
  return guarantors.map((guarantor, index) => ({
    fullName: guarantor.fullName.trim(),
    phone: (index === 0 ? firstPhone : guarantor.phone).trim(),
    iqamaNumber: normalizeIqama(guarantor.iqamaNumber) ?? guarantor.iqamaNumber.trim(),
    iqamaExpiry: guarantor.iqamaExpiry,
  }));
}
