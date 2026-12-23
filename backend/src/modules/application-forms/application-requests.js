// A submitted application: what the customer and the staff see of it, its
// processing clock, moving its travel date, and the flight it asks for.
import { z } from "zod";
import prisma from "../../config/database.js";
import { trackingScope } from "../../utils/publicOrganization.js";
import { WORKFLOW_INCLUDE, auditInTransaction, refuseWith, sendRefusal, withLockedRequest } from "../contact-request-workflow/workflow-lock.js";
import { evaluateDelivery } from "../contact-request-workflow/workflow-policy.js";
import { notifyAdmins } from "../contact-requests/contact-requests.service.js";
import { pendingConfirmationCreate } from "../customer-messages/customer-messages.service.js";
import { calendarDaysUntil } from "../egypt-clearance/egypt-approval-rules.js";
import { OPEN_CHANGE_STATUSES, availableChangeKinds, changeView } from "../service-changes/service-changes.service.js";
import { registerChangeKind } from "../service-changes/change-kinds.js";
import { addWorkingHours, targetState } from "../working-calendar/working-calendar.js";
import { workingCalendar } from "../working-calendar/working-calendar.settings.js";
import { applicationForm, fieldShown, formCodeOf, hasApplicationForm } from "./application-forms.js";

export const APPLICATION_FLIGHT = "APPLICATION_FLIGHT";
export const TRAVEL_DATE_CHANGE = "APPLICATION_TRAVEL_DATE";

const VISA_LABEL = { PENDING: "قيد الإجراءات", IN_PROGRESS: "قيد الإجراءات", NEEDS_REVIEW: "قيد الإجراءات", EXTERNAL_AUTHORITY: "لدى الجهة المختصة", DELAYED: "متأخرة", REJECTED: "مرفوضة" };
const OPEN_VISA = "في انتظار صدور التأشيرة";

// Labels as the form had them; settings only change option texts, so the
// defaults are enough to name a stored answer.
function rowsOf(fields, values, context = {}) {
  return fields.filter((f) => values?.[f.key] !== undefined && fieldShown(f, { ...context, ...values })).map((f) => ({
    key: f.key, label: f.label.replace(/[؟?]$/, ""), ltr: f.type === "DATE",
    value: f.type === "SELECT" ? f.options.find((o) => o.value === values[f.key])?.label || values[f.key] : f.type === "YES_NO" ? (values[f.key] === "true" ? "نعم" : "لا") : values[f.key],
  }));
}

// The tickets a service offers after the visa: a flight, and for the family
// visit a ferry too. `linkKind` keeps one inquiry of each.
const TICKETS = Object.freeze({ AIR: { linkKind: APPLICATION_FLIGHT, service: "SVC-FLIGHT", name: "تذاكر الطيران", label: "تذكرة طيران" }, SEA: { linkKind: "APPLICATION_FERRY", service: "SVC-FERRY", name: "حجوزات البواخر", label: "تذكرة عبّارة" } });
const ticketModes = (request) => applicationForm(formCodeOf(request))?.tickets || ["AIR"];

export function applicationTicket(request, mode = "AIR") {
  const inquiry = (request.linkedRequests || []).find((linked) => linked.linkKind === TICKETS[mode].linkKind);
  const base = { mode, label: TICKETS[mode].label };
  if (inquiry) return { ...base, state: inquiry.deliverables?.length ? "READY" : "REQUESTED", inquiryId: inquiry.id };
  if (request.status === "CLOSED" && request.outcome !== "COMPLETED") return { ...base, state: "NONE", inquiryId: null };
  const issued = evaluateDelivery(request).coveredTravelerIds.length > 0;
  // Offered after a visa is out, when no ticket was bought or uploaded.
  const hasTicket = (request.documents || []).some((d) => !d.supersededAt && (request.requirementsSnapshot || []).some((r) => r.id === d.requirementId && r.attachmentType === "airline_ticket"));
  return { ...base, state: issued && !hasTicket ? "OFFERED" : "NONE", inquiryId: null };
}

/** Settings, calendar and changes of each application, loaded once. */
export async function withApplicationContext(requests, db = prisma) {
  const own = requests.filter(hasApplicationForm);
  if (!own.length) return requests;
  const organizationId = own[0].organizationId;
  const settings = new Map();
  for (const code of new Set(own.map(formCodeOf))) settings.set(code, (await applicationForm(code).settings?.(code, organizationId)) ?? null);
  const [calendar, changes] = await Promise.all([
    workingCalendar(organizationId),
    db.serviceChangeRequest.findMany({ where: { contactRequestId: { in: own.map((r) => r.id) } }, orderBy: { createdAt: "desc" } }),
  ]);
  return requests.map((request) => (hasApplicationForm(request)
    ? { ...request, applicationContext: { settings: settings.get(formCodeOf(request)), calendar, changes: changes.filter((c) => c.contactRequestId === request.id) } }
    : request));
}

export function applicationView(request, { staff = false, now = new Date() } = {}) {
  if (!hasApplicationForm(request) || !request.applicationContext) return null;
  const { settings, calendar, changes } = request.applicationContext;
  const code = formCodeOf(request);
  const form = applicationForm(code);
  const words = form.output || { issued: "صدرت التأشيرة", waiting: OPEN_VISA };
  const application = request.intakeData.application;
  const fields = form.hideRows ? [] : form.fields({ code, item: request.visaType || request.serviceRef, settings, organizationId: request.organizationId, now });
  const issued = evaluateDelivery(request).coveredTravelerIds;
  const processing = application.processing || null;
  const open = changes.some((change) => OPEN_CHANGE_STATUSES.includes(change.status));
  const state = processing && request.status !== "CLOSED" ? targetState({ startedAt: processing.startedAt, dueAt: processing.dueAt, now, calendar }) : null;
  return {
    kind: application.kind,
    rows: rowsOf(fields.filter((f) => f.scope !== "TRAVELER"), application.case),
    travelers: (request.travelers || []).map((traveler, index) => {
      const done = issued.includes(traveler.id);
      return {
        id: traveler.id, name: traveler.fullName,
        rows: rowsOf(fields.filter((f) => f.scope === "TRAVELER"), application.travelers[index], application.case),
        visa: {
          issued: done, label: done ? words.issued : (form.visa !== false && request.executionStartedAt && VISA_LABEL[traveler.visaState]) || words.waiting,
          state: traveler.visaState || null, reason: done ? null : traveler.visaStateReason || null, followUpAt: done ? null : traveler.visaFollowUpAt || null,
        },
        ...(form.travelerView ? form.travelerView({ request, traveler, index, staff }) : {}),
      };
    }),
    target: processing ? { startedAt: processing.startedAt, dueAt: processing.dueAt, hours: processing.hours, speed: application.target?.speed || null, state: state?.state || null, hoursLeft: state?.hoursLeft ?? null }
      : application.target ? { startedAt: null, dueAt: null, hours: application.target.hours, speed: application.target.speed, state: null, hoursLeft: null } : null,
    tickets: ticketModes(request).map((mode) => applicationTicket(request, mode)).filter((ticket) => ticket.state !== "NONE"),
    changes: changes.map((change) => changeView(change, { staff })),
    availableChanges: open ? [] : availableChangeKinds(request, { customer: !staff }),
    // Already in the lines of a fixed price.
    extras: request.pricingMode === "FIXED" ? [] : application.extras || [],
    ...(staff ? { warnings: applicationWarnings(request, now).map((w) => w.message) } : {}),
    ...(form.view ? form.view({ request, settings, staff, now }) : {}),
  };
}

/** Staff warnings about dates (advisory). */
export function applicationWarnings(request, now = new Date()) {
  const application = request.intakeData?.application;
  if (!application || request.status === "CLOSED") return [];
  const due = application.processing?.dueAt || null;
  const issued = new Set(evaluateDelivery(request).coveredTravelerIds);
  const warnings = [];
  (request.travelers || []).forEach((traveler, index) => {
    const date = application.travelers[index]?.travelDate;
    if (!date || issued.has(traveler.id)) return;
    const days = calendarDaysUntil(date, now);
    if (days < 0) warnings.push({ code: "TRAVEL_DATE_PASSED", travelerId: traveler.id, message: `مضى تاريخ سفر ${traveler.fullName} ولم تصدر التأشيرة.` });
    else if (due && new Date(due) >= new Date(`${date}T00:00:00+02:00`)) warnings.push({ code: "TRAVEL_BEFORE_TARGET", travelerId: traveler.id, message: `سفر ${traveler.fullName} في ${date} قبل الموعد المستهدف لإنجاز التأشيرة.` });
    else if (days <= 3) warnings.push({ code: "TRAVEL_IMMINENT", travelerId: traveler.id, message: `سفر ${traveler.fullName} بعد ${days} يوم والتأشيرة لم تصدر.` });
  });
  if (due && new Date(due) < now && issued.size < (request.travelers || []).length) warnings.push({ code: "TARGET_OVERDUE", message: "تجاوز الطلب الموعد المستهدف للإنجاز." });
  return warnings;
}

/** Payment confirmed: the clock starts, in the same transaction. */
export async function startApplicationClock(tx, request, now) {
  if (!hasApplicationForm(request)) return null;
  const application = request.intakeData.application;
  if (application.processing || !application.target?.hours) return null;
  const due = addWorkingHours(now, application.target.hours, await workingCalendar(request.organizationId, tx));
  if (!due) return null;
  const processing = { startedAt: now.toISOString(), hours: application.target.hours, dueAt: due.toISOString() };
  await tx.contactRequest.update({ where: { id: request.id }, data: { intakeData: { ...request.intakeData, application: { ...application, processing } }, ...(request.dueAt ? {} : { dueAt: due }), ...(application.target.speed === "EXPRESS" && request.priority === "NORMAL" ? { priority: "HIGH" } : {}) } });
  return processing;
}

registerChangeKind(TRAVEL_DATE_CHANGE, {
  label: "تغيير تاريخ السفر",
  schema: z.object({ travelDate: z.string(), travelerIds: z.array(z.string().max(60)).max(20).default([]) }).strict(),
  applies: (request) => hasApplicationForm(request) && request.intakeData.application.travelers.some((t) => t.travelDate),
  prepare({ request, input, now }) {
    const days = calendarDaysUntil(input.travelDate, now);
    if (days === null || days < 0) return { refusal: { status: 400, code: "INVALID_DATE", message: "اختر تاريخ سفر صحيحًا في المستقبل." } };
    const ids = input.travelerIds.length ? input.travelerIds : request.travelers.map((t) => t.id);
    if (ids.some((id) => !request.travelers.some((t) => t.id === id))) return { refusal: { status: 400, code: "TRAVELER_NOT_FOUND", message: "المسافر لا يتبع هذا الطلب." } };
    const dates = Object.fromEntries(request.travelers.map((t, index) => [t.id, request.intakeData.application.travelers[index]?.travelDate || null]).filter(([id]) => ids.includes(id)));
    if (Object.values(dates).every((date) => date === input.travelDate)) return { refusal: { status: 409, code: "DATE_UNCHANGED", message: "اختر تاريخًا مختلفًا عن الحالي." } };
    // An issued visa may be tied to its date: a person decides.
    const issued = evaluateDelivery(request).coveredTravelerIds;
    return { requested: { entryDate: input.travelDate }, original: { entryDate: Object.values(dates)[0], dates }, travelerIds: ids, manualReview: ids.some((id) => issued.includes(id)) };
  },
  async onApprove({ tx, request, change }) {
    const application = request.intakeData.application;
    const travelers = application.travelers.map((row, index) => (change.travelerIds.includes(request.travelers[index]?.id) ? { ...row, travelDate: change.requested.entryDate } : row));
    await tx.contactRequest.update({ where: { id: request.id }, data: { intakeData: { ...request.intakeData, application: { ...application, travelers } } } });
  },
});

/** One linked, quoted ticket inquiry of each mode; asking twice returns the first. */
export async function requestApplicationTicket(id, scope, { system = false, mode = "AIR" } = {}) {
  const result = await withLockedRequest(id, scope, async (tx, parent) => {
    if (!hasApplicationForm(parent)) refuseWith({ status: 409, code: "WRONG_SERVICE", message: "هذا الإجراء غير متاح لهذا الطلب." });
    if (!ticketModes(parent).includes(mode)) refuseWith({ status: 400, code: "MODE_INVALID", message: "نوع التذكرة غير متاح لهذا الطلب." });
    const kind = TICKETS[mode];
    const ticket = applicationTicket(parent, mode);
    if (ticket.inquiryId) return { inquiryId: ticket.inquiryId, created: false };
    if (!system && ticket.state !== "OFFERED") refuseWith({ status: 409, code: "FLIGHT_NOT_OFFERED", message: "يمكن طلب التذكرة بعد صدور التأشيرة." });
    const service = await tx.service.findFirst({ where: { code: kind.service }, select: { id: true, name: true } });
    const trips = parent.intakeData.application.travelers;
    const inquiry = await tx.contactRequest.create({
      data: {
        organizationId: parent.organizationId, customerId: parent.customerId, name: parent.name, phone: parent.phone, phoneNormalized: parent.phoneNormalized, email: parent.email,
        serviceId: service?.id || null, service: service?.name || kind.name, requestKind: "SERVICE_APPLICATION", pricingMode: "QUOTE",
        message: [`طلب ${kind.label} مرتبط بطلب ${parent.visaType.name} (${parent.id}).`, ...parent.travelers.map((t, i) => `${t.fullName}: ${trips[i]?.departureCity || "غير محدد"} ← ${trips[i]?.arrivalAirport || "غير محدد"}، ${trips[i]?.travelDate || "بلا تاريخ"}.`), "لا يوجد سعر أو حجز بعد."].join("\n").slice(0, 2000),
        parentRequestId: parent.id, linkKind: kind.linkKind, intakeData: { linkedFrom: parent.id, trips }, travelerCount: parent.travelers.length,
        travelers: { create: parent.travelers.map((t, index) => ({ fullName: t.fullName, passportNo: t.passportNo, birthDate: t.birthDate, nationality: t.nationality, isPrimary: index === 0, sortOrder: index })) },
        customerMessages: pendingConfirmationCreate(parent.phoneNormalized, parent.email),
      },
      select: { id: true },
    });
    await auditInTransaction(tx, { action: "APPLICATION_FLIGHT_REQUESTED", entityId: id, organizationId: parent.organizationId, newValue: { inquiryId: inquiry.id, mode } });
    return { inquiryId: inquiry.id, created: true, parent, label: kind.label };
  });
  if (result.created) await notifyAdmins({ organizationId: result.parent.organizationId, contactRequestId: result.inquiryId, alsoRoles: ["EMPLOYEE"], type: "APPLICATION_FLIGHT_REQUESTED", title: "طلب تذكرة مرتبط بتأشيرة", message: `طلب ${result.parent.name} ${result.label} مع ${result.parent.visaType.name}. للتسعير والمتابعة.` });
  return result;
}

const SCOPES = { tracking: (req) => trackingScope(req.trackingPhone), customer: (req) => ({ customerId: req.customer.id }) };
export function applicationTicketHandler(audience) {
  return async (req, res, next) => {
    try {
      const mode = req.body?.mode || "AIR";
      if (!Object.hasOwn(TICKETS, mode)) return res.status(400).json({ success: false, code: "MODE_INVALID", message: "اختر الطيران أو العبّارة." });
      const result = await requestApplicationTicket(req.params.id, SCOPES[audience](req), { mode });
      if (result.refusal) return sendRefusal(res, result.refusal);
      if (result.error) return res.status(404).json({ success: false, message: "الطلب غير موجود" });
      return res.status(result.created ? 201 : 200).json({ success: true, data: { inquiryId: result.inquiryId } });
    } catch (error) {
      next(error);
    }
  };
}

export async function getStaffApplication(req, res, next) {
  try {
    const request = await prisma.contactRequest.findFirst({ where: { id: req.params.id, organizationId: req.user.organizationId }, include: WORKFLOW_INCLUDE });
    if (!request) return res.status(404).json({ success: false, message: "الطلب غير موجود" });
    const [own] = await withApplicationContext([request]);
    return res.json({ success: true, data: applicationView(own, { staff: true }) });
  } catch (error) {
    next(error);
  }
}
