import prisma from "../../config/database.js";
import { publicOrganizationId } from "../../utils/publicOrganization.js";
import { parseDateOnly, todayInKhartoum } from "../egypt-clearance/egypt-approval-rules.js";
import { PUBLIC_REQUIREMENT_SELECT, getPublicChecklist } from "../requirements/requirements.service.js";
import { rulePrice } from "../contact-request-pricing/fixed-price.js";
import { addWorkingHours } from "../working-calendar/working-calendar.js";
import { workingCalendar } from "../working-calendar/working-calendar.settings.js";
import { applicationForm, documentSlots, readDetails } from "./application-forms.js";

async function context(item, organizationId, now) {
  const form = applicationForm(item.code);
  const settings = form.settings ? await form.settings(item.code, organizationId) : null;
  return { form, ctx: { code: item.code, item, organizationId, settings, now } };
}

/** What the clients draw. */
export async function describeForm(item, organizationId = publicOrganizationId(), now = new Date()) {
  const { form, ctx } = await context(item, organizationId, now);
  return {
    kind: form.kind, code: item.code, title: item.name, basics: { passportNo: Boolean(form.basics.passportNo), birthDate: Boolean(form.basics.birthDate), nationality: Boolean(form.basics.nationality), arabicFourNames: Boolean(form.basics.arabicFourNames) },
    maxTravelers: form.maxTravelers || 6, fields: form.fields(ctx), notices: form.notices ? form.notices(ctx) : [], documentsRequired: form.documentsRequired,
  };
}

const FOUR_NAMES = /^[\u0621-\u064A\u064B-\u0652\u0670]+(\s+[\u0621-\u064A\u064B-\u0652\u0670]+){3,}$/;
function basicsErrors(form, travelers) {
  const today = todayInKhartoum();
  return travelers.flatMap((traveler, travelerIndex) => {
    const errors = [];
    const who = `المسافر ${travelerIndex + 1}`;
    if (String(traveler?.fullName || "").trim().length < 2) errors.push({ key: "fullName", travelerIndex, message: `${who} — الاسم كما في الجواز: مطلوب.` });
    else if (form.basics.arabicFourNames && !FOUR_NAMES.test(String(traveler.fullName).trim())) errors.push({ key: "fullName", travelerIndex, message: `${who} — اكتب الاسم رباعيًا بالعربية كما في الجواز.` });
    if (form.basics.nationality && String(traveler?.nationality || "").trim().length < 2) errors.push({ key: "nationality", travelerIndex, message: `${who} — الجنسية: مطلوبة.` });
    if (form.basics.passportNo && !String(traveler?.passportNo || "").trim()) errors.push({ key: "passportNo", travelerIndex, message: `${who} — رقم الجواز: مطلوب.` });
    if (form.basics.birthDate && (!parseDateOnly(traveler?.birthDate || "") || traveler.birthDate > today)) errors.push({ key: "birthDate", travelerIndex, message: `${who} — تاريخ الميلاد: مطلوب كما في الجواز.` });
    return errors;
  });
}

/**
 * One check of an application, for the live form and for the submission.
 * → { form, details, errors, warnings, documents, target, price, extras }
 * price: the exact lines and total, null when the agency prices it after
 * review, or { error: "PRICE_UNAVAILABLE" }.
 */
export async function checkApplication(item, { details: input, travelers = [], requirements = [] }, { organizationId = publicOrganizationId(), now = new Date() } = {}) {
  const { form, ctx } = await context(item, organizationId, now);
  const rows = travelers.length ? travelers : [{}];
  const { details, errors } = readDetails(form.fields(ctx), input, rows.length);
  errors.unshift(...basicsErrors(form, rows));
  const target = form.target ? form.target(details, ctx) : null;
  if (target) target.completesAt = addWorkingHours(now, target.hours, await workingCalendar(organizationId))?.toISOString() || null;
  const checked = form.check ? await form.check({ details, travelers: rows, ctx, target }) : {};
  errors.push(...(checked.errors || []));
  const price = await rulePrice(item, { applicationDetails: details }, { travelers: rows, organizationId, now });
  return {
    form, details, errors, warnings: checked.warnings || [], summary: checked.summary || [], data: checked.data, target,
    documents: documentSlots(form, { details, travelers: rows, requirements }),
    price: price === undefined ? null : price,
    extras: form.extras ? await form.extras(details, rows, ctx) : [],
  };
}

/**
 * The submission's side: nothing is stored unless the whole application is
 * valid. → { application } (null without a form) or { error }.
 */
export async function resolveApplication(item, { details, travelers, requirements, documents }, options = {}) {
  if (!applicationForm(item?.code)) return { application: null };
  if (!details || typeof details !== "object") return applicationForm(item.code).optional ? { application: null } : { error: "APPLICATION_DETAILS_REQUIRED" };
  const checked = await checkApplication(item, { details, travelers, requirements }, options);
  const errors = [...checked.errors];
  if (checked.form.documentsRequired) {
    const names = new Map((requirements || []).map((r) => [r.id, r.name]));
    for (const slot of checked.documents.filter((d) => d.required)) {
      if (!documents.some((d) => d.requirementId === slot.requirementId && (slot.travelerIndex === null || d.travelerIndex === slot.travelerIndex))) {
        errors.push({ key: slot.requirementId, travelerIndex: slot.travelerIndex, message: `${slot.travelerIndex === null ? "" : `المسافر ${slot.travelerIndex + 1} — `}${names.get(slot.requirementId)}: ارفع الملف.` });
      }
    }
  }
  if (errors.length) return { error: "APPLICATION_INCOMPLETE", details: { errors } };
  return {
    application: { kind: checked.form.kind, ...checked.details, target: checked.target ? { hours: checked.target.hours, speed: checked.target.speed || null } : null, warnings: checked.warnings, extras: checked.extras, ...(checked.data ? { data: checked.data } : {}) },
    checked,
  };
}

/** The checklist of the form, or the item's own. */
export async function formChecklist(item, { service = false } = {}) {
  const form = applicationForm(item?.code);
  return form?.requirements ? form.requirements(item.id, PUBLIC_REQUIREMENT_SELECT) : getPublicChecklist(service ? { serviceId: item.id } : { visaTypeId: item.id });
}

/** A visa type or a service applied for through a form. */
export async function publicFormItem(id) {
  const [visaType, service] = await Promise.all([prisma.visaType.findFirst({ where: { id, active: true } }), prisma.service.findFirst({ where: { id, active: true } })]);
  const item = visaType || service;
  const form = applicationForm(item?.code);
  if (!form || (form.available && !(await form.available(publicOrganizationId())))) return null;
  return { item, service: !visaType };
}
