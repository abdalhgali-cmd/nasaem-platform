// Which evidence a Saudi family visit needs, from the relationship, the
// visitor's age and the names (owner brief 2026-12-22, 13.2–13.4). These are
// the agency's working rules: an administrator changes them here without a
// release, and a submitted request keeps the rules it was sent under. When
// something is uncertain an employee reviews it; nothing is refused here.
import { z } from "zod";
import { defineJsonSetting } from "../../utils/json-setting.js";
import { parseDateOnly, todayInKhartoum } from "../egypt-clearance/egypt-approval-rules.js";

export const FAMILY_VISIT = "FAMILY_VISIT";
export const FAMILY_VISIT_CODE = "VISA-FAMILY-VISIT";
const key = z.string().trim().regex(/^[A-Z][A-Z0-9_]{1,39}$/);

const evidence = z.object({
  label: z.string().trim().min(2).max(120),
  hint: z.string().trim().max(300).default(""),
  originalRequired: z.boolean(),
  attestations: z.array(z.string().trim().min(2).max(80)).max(4),
  // The agency can obtain or attest it for a separate price.
  assistance: z.array(z.enum(["OBTAIN", "ATTEST"])).max(2).default([]),
}).strict();
const relation = z.object({ value: key, label: z.string().trim().min(2).max(80), evidence: z.array(key).max(6), review: z.boolean().default(false), active: z.boolean().default(true) }).strict();

const CIVIL = "السجل المدني";
const MOFA = "وزارة الخارجية السودانية";
const COURT = "الجهة القضائية";

export const familyVisitSetting = defineJsonSetting({
  name: "family-visit.rules",
  auditAction: "FAMILY_VISIT_RULES_UPDATED",
  defaults: {
    evidence: {
      NATIONAL_NUMBER: { label: "وثيقة الرقم الوطني لصاحب الدعوة", hint: "يظهر فيها اسم الأم.", originalRequired: true, attestations: [CIVIL, MOFA], assistance: ["OBTAIN", "ATTEST"] },
      MARRIAGE_CERTIFICATE: { label: "قسيمة الزواج", hint: "", originalRequired: true, attestations: [COURT, MOFA], assistance: ["OBTAIN", "ATTEST"] },
      MATERNAL_CHAIN: { label: "وثائق الرقم الوطني التي تثبت الصلة عبر الأم", hint: "لكل من تمر به صلة القرابة، مع ظهور اسم الأم.", originalRequired: true, attestations: [CIVIL, MOFA], assistance: ["OBTAIN", "ATTEST"] },
      WIFE_NATIONAL_NUMBER: { label: "وثيقة الرقم الوطني للزوجة", hint: "مع ما يثبت صلة الزائر بها.", originalRequired: true, attestations: [CIVIL, MOFA], assistance: ["OBTAIN", "ATTEST"] },
      NAME_DECLARATION: { label: "إشهاد شرعي أو قضائي باختلاف الاسم", hint: "يستخرجه صاحب الشأن من الجهة القضائية المختصة.", originalRequired: true, attestations: [COURT, MOFA], assistance: ["ATTEST"] },
      FATHER_CONSENT: { label: "موافقة الأب على سفر القاصر", hint: "", originalRequired: true, attestations: [COURT, MOFA], assistance: ["ATTEST"] },
    },
    relations: [
      { value: "SON_DAUGHTER", label: "ابن أو ابنة", evidence: [], review: false, active: true },
      { value: "MOTHER", label: "الأم", evidence: ["NATIONAL_NUMBER"], review: false, active: true },
      { value: "WIFE", label: "الزوجة", evidence: ["MARRIAGE_CERTIFICATE"], review: false, active: true },
      { value: "PATERNAL", label: "الأب أو قريب من جهة الأب", evidence: [], review: true, active: true },
      { value: "MATERNAL", label: "قريب من جهة الأم", evidence: ["MATERNAL_CHAIN"], review: true, active: true },
      { value: "WIFE_PATERNAL", label: "قريب الزوجة من جهة أبيها", evidence: ["MARRIAGE_CERTIFICATE"], review: true, active: true },
      { value: "WIFE_MATERNAL", label: "قريب الزوجة من جهة أمها", evidence: ["MARRIAGE_CERTIFICATE", "WIFE_NATIONAL_NUMBER"], review: true, active: true },
      { value: "OTHER", label: "صلة أخرى", evidence: [], review: true, active: true },
    ],
    minorAge: 18,
    minorEvidence: ["FATHER_CONSENT"],
    nameDifferenceEvidence: ["NAME_DECLARATION"],
  },
  schema: z.object({
    evidence: z.record(key, evidence),
    relations: z.array(relation).min(1).max(30),
    minorAge: z.number().int().min(1).max(25),
    minorEvidence: z.array(key).max(6),
    nameDifferenceEvidence: z.array(key).max(6),
  }).strict(),
  check(value) {
    const known = new Set(Object.keys(value.evidence));
    const used = [...value.relations.flatMap((r) => r.evidence), ...value.minorEvidence, ...value.nameDifferenceEvidence];
    const unknown = used.find((k) => !known.has(k));
    if (unknown) return { code: "EVIDENCE_UNKNOWN", message: `المستند ${unknown} مستعمل في قاعدة وغير معرّف في القائمة.` };
    if (new Set(value.relations.map((r) => r.value)).size !== value.relations.length) return { code: "RELATION_DUPLICATE", message: "صلة قرابة مكررة." };
    return null;
  },
});

/** Full years on a day (Khartoum calendar). */
export function ageOn(birthDate, day = todayInKhartoum()) {
  const born = parseDateOnly(birthDate);
  const at = parseDateOnly(day);
  if (!born || !at) return null;
  return at.year - born.year - (at.month < born.month || (at.month === born.month && at.day < born.day) ? 1 : 0);
}

/**
 * What one visitor needs beyond the basic documents.
 * → { evidence: [{ key, label, hint, reason, … }], review: bool }
 */
export function evidenceFor(rules, { relation: value, inviterIsFather, namesDiffer, birthDate }, day = todayInKhartoum()) {
  const rule = rules.relations.find((r) => r.value === value);
  const needed = new Map();
  const add = (keys, reason) => keys.forEach((k) => { if (!needed.has(k) && rules.evidence[k]) needed.set(k, { key: k, reason, ...rules.evidence[k] }); });
  if (rule) add(rule.evidence, `إثبات صلة القرابة (${rule.label})`);
  if (namesDiffer) add(rules.nameDifferenceEvidence, "اختلاف في كتابة الاسم بين الوثائق");
  const age = ageOn(birthDate, day);
  // The father inviting his own child is the only case without his consent.
  const father = value === "SON_DAUGHTER" && inviterIsFather === true;
  if (age !== null && age < rules.minorAge && !father) add(rules.minorEvidence, `الزائر دون ${rules.minorAge} سنة وصاحب الدعوة ليس والده`);
  return { evidence: [...needed.values()], review: Boolean(rule?.review || namesDiffer || !rule), age };
}
