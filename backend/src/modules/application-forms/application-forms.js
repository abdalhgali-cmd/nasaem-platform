// Application forms described by the server: the fields a service asks for
// (once, or for each traveler), the documents that follow from the answers,
// the price, the processing target and the warnings. The website and the app
// draw what this describes, so a service's rules exist once, here.
//
// A service registers the code of its visa type or service:
//   registerApplicationForm(code, {
//     kind, notices(ctx) → [text],
//     fields(ctx) → [{ key, label, scope: "CASE"|"TRAVELER", type, required, options, hint, shared, showWhen }],
//     check({ details, travelers, ctx }) → { errors: [{ key, travelerIndex, message }], warnings: [text], summary?: [{ label, value }], data?: stored with the application },
//     documents?({ details, travelers, requirements }) → [{ requirementId, travelerIndex }]   the applicable ones (default: all),
//     documentsRequired: must the required files come with the submission (default true),
//     target?(details, ctx) → { hours, speed },
//     basics: { passportNo?, birthDate?, nationality?, arabicFourNames?: bool },
//     available?(organizationId): is there anything to apply for now,
//     visa: false for a ticket (no visa states), output: { issued, waiting } its words,
//     hideRows: the view describes the answers itself; a HIDDEN field is filled by the screen before the form,
//     optional: older clients may still send the plain request (default false),
//     requirements?(visaTypeId, select): the form's own checklist,
//     onCreate?({ tx, request, application, travelers, organizationId }): rows written with the request,
//     view?/travelerView?: more for the submitted request's view.
//   })
// `shared` traveler fields are asked for the first traveler and used for the
// others unless they give their own.
import { requirementApplies } from "../requirements/requirement-conditions.js";
import { parseDateOnly } from "../egypt-clearance/egypt-approval-rules.js";

const forms = new Map();
export function registerApplicationForm(codes, form) {
  for (const code of [].concat(codes)) forms.set(code, Object.freeze({ basics: {}, documentsRequired: true, ...form }));
}
export const applicationForm = (code) => forms.get(String(code || "").toUpperCase()) || null;
/** The code a request's form is registered under: its visa type's, else its service's. */
export const formCodeOf = (request) => request?.visaType?.code || request?.serviceRef?.code || null;
export const hasApplicationForm = (request) => Boolean(applicationForm(formCodeOf(request)) && request?.intakeData?.application);
export const hasVisaApplication = (request) => hasApplicationForm(request) && applicationForm(formCodeOf(request)).visa !== false;

const MAX = { TEXT: 200, HIDDEN: 3000, SELECT: 60, DATE: 10, NUMBER: 12, YES_NO: 5 };

export function fieldShown(field, values) {
  if (!field.showWhen) return true;
  return Object.entries(field.showWhen).every(([key, allowed]) => [].concat(allowed).includes(values[key]));
}

function readField(field, raw) {
  const value = raw === undefined || raw === null ? "" : String(raw).trim().replace(/\s+/g, " ");
  if (!value) return { value: null, error: field.required ? `${field.label}: مطلوب.` : null };
  if (value.length > (field.maxLength || MAX[field.type] || 200)) return { value: null, error: `${field.label}: النص طويل جدًا.` };
  if (field.type === "SELECT" && !(field.options || []).some((option) => option.value === value)) return { value: null, error: `${field.label}: اختيار غير صالح.` };
  if (field.type === "DATE" && !parseDateOnly(value)) return { value: null, error: `${field.label}: تاريخ غير صحيح.` };
  if (field.type === "YES_NO" && !["true", "false"].includes(value)) return { value: null, error: `${field.label}: اختر نعم أو لا.` };
  return { value, error: null };
}

/**
 * The submitted details against the form's fields. Unknown keys are dropped;
 * a hidden field is never stored. → { details: { case, travelers }, errors }
 */
export function readDetails(fields, input, travelerCount) {
  const errors = [];
  const source = input && typeof input === "object" ? input : {};
  const givenCase = source.case && typeof source.case === "object" ? source.case : {};
  const read = (list, given, context, travelerIndex) => {
    const out = {};
    for (const field of list) {
      if (!fieldShown(field, { ...context, ...out })) continue;
      const { value, error } = readField(field, given[field.key]);
      if (error) errors.push({ key: field.key, travelerIndex, message: travelerIndex === null ? error : `المسافر ${travelerIndex + 1} — ${error}` });
      if (value !== null) out[field.key] = value;
    }
    return out;
  };
  const caseValues = read(fields.filter((f) => f.scope !== "TRAVELER"), givenCase, {}, null);
  const own = fields.filter((f) => f.scope === "TRAVELER");
  const rows = Array.isArray(source.travelers) ? source.travelers : [];
  const first = rows[0] && typeof rows[0] === "object" ? rows[0] : {};
  const travelers = Array.from({ length: Math.max(1, travelerCount) }, (_, index) => {
    const row = rows[index] && typeof rows[index] === "object" ? rows[index] : {};
    const given = { ...row };
    for (const field of own) if (field.shared && index > 0 && !String(given[field.key] ?? "").trim()) given[field.key] = first[field.key];
    return read(own, given, caseValues, index);
  });
  return { details: { case: caseValues, travelers }, errors };
}

/** The document slots these answers call for. */
export function documentSlots(form, { details, travelers, requirements }) {
  const documents = (requirements || []).filter((r) => (r.type || "DOCUMENT") === "DOCUMENT" && r.active !== false && requirementApplies(r, {}));
  const all = documents.flatMap((r) => (r.scope === "TRAVELER" ? travelers.map((_, travelerIndex) => ({ requirementId: r.id, travelerIndex, required: r.required })) : [{ requirementId: r.id, travelerIndex: null, required: r.required }]));
  return form.documents ? form.documents({ details, travelers, requirements: documents, all }) : all;
}
