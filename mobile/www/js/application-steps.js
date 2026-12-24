// The steps of a server-described application (backend application-forms/),
// and which of the server's own problems belongs to which step. Pure.
import { fieldShown, slotKeyOf } from "./application-view.js";

export const caseFields = (form, values) => form.fields.filter((field) => field.scope !== "TRAVELER" && field.type !== "HIDDEN" && fieldShown(field, values.case));

const CHOICE_TITLES = { COUNTRY_VISA: "نوع الطلب وعدد المسافرين", FAMILY_VISIT: "الدعوة وعدد الزوار", FERRY: "الرحلة وعدد المسافرين" };
/** countGiven: the number of travelers was already said (a flight search). */
export function applicationSteps(form, check, values, { countGiven = false } = {}) {
  const documents = check ? check.documents.length > 0 : form.requirements.length > 0;
  const choice = caseFields(form, values).length > 0;
  return [
    ...(choice || (!countGiven && form.maxTravelers > 1) ? [{ key: "choice", title: (choice && CHOICE_TITLES[form.kind]) || (choice ? "تفاصيل الطلب" : "كم عدد المسافرين؟") }] : []),
    { key: "travelers", title: values.travelers.length > 1 ? "بيانات المسافرين" : "بيانات المسافر" },
    ...(documents ? [{ key: "documents", title: "المستندات" }] : []),
    { key: "contact", title: "كيف نتواصل معك؟" },
    { key: "review", title: "المراجعة والإرسال" },
  ];
}

const BASICS = new Set(["fullName", "nationality", "passportNo", "birthDate"]);
/** The step where a problem is put right. */
export function stepOfError(error, form) {
  if (error.travelerIndex !== null && error.travelerIndex !== undefined) return "travelers";
  if (form.fields.some((field) => field.key === error.key && field.scope !== "TRAVELER" && field.type !== "HIDDEN")) return "choice";
  return BASICS.has(error.key) || error.key === "travelers" ? "travelers" : "review";
}
export function stepErrors(step, check, form, { traveler = null, last = true } = {}) {
  return (check?.errors || []).filter((error) => {
    if (stepOfError(error, form) !== step) return false;
    if (step !== "travelers" || traveler === null) return true;
    // One traveler per page: a problem about the whole group waits for the last.
    return error.travelerIndex === traveler || ((error.travelerIndex === null || error.travelerIndex === undefined) && last);
  }).map((error) => error.message);
}

/** The server could not be asked: only what is plainly empty holds the step back. */
export function emptyInStep(step, form, values, traveler = 0) {
  const blank = (value) => value === undefined || value === null || String(value).trim() === "";
  if (step === "choice") return caseFields(form, values).filter((field) => field.required && blank(values.case[field.key])).map((field) => `${field.label}: مطلوب.`);
  if (step !== "travelers") return [];
  const row = values.travelers[traveler];
  const labels = { fullName: "الاسم", passportNo: "رقم الجواز", birthDate: "تاريخ الميلاد", nationality: "الجنسية" };
  const basics = ["fullName", ...["passportNo", "birthDate", "nationality"].filter((key) => form.basics[key])].filter((key) => blank(row[key])).map((key) => `${labels[key]}: مطلوب.`);
  const context = { ...values.case, ...row.values };
  const fields = form.fields.filter((field) => field.scope === "TRAVELER" && field.required && fieldShown(field, context) && (traveler === 0 || !field.shared || row.own) && blank(row.values[field.key])).map((field) => `${field.label}: مطلوب.`);
  return [...basics, ...fields];
}

export const missingFiles = (check, files) => (check?.documents || []).filter((slot) => slot.required && !files.has(slotKeyOf(slot)));
