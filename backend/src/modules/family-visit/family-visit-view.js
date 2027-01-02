// What a family visit adds to the request's view: the supporting documents,
// the biometric appointment with its fees, and the embassy receipts.
import { money, multiply } from "../../utils/money.js";
import { addonOf } from "../service-addons/service-addons.service.js";
import { APPOINTMENT_LABELS, localTime, openAppointment } from "./biometric-appointments.js";
import { suggestedDates } from "./biometric-centers.js";
import { ASSISTANCE_ADDON, NO_SHOW_ADDON, assistanceVariant } from "./family-visit.js";
import { DOCUMENT_STATES, documentState, isReady } from "./supporting-documents.js";
import { addDays } from "../working-calendar/working-calendar.js";
import { dateOnlyString, todayInKhartoum } from "../egypt-clearance/egypt-approval-rules.js";

const ASSIST = { OBTAIN: "اطلب من الوكالة استخراجه", ATTEST: "اطلب من الوكالة توثيقه" };
const child = (addon) => (addon ? { id: addon.id, paymentStatus: addon.paymentStatus, status: addon.status } : null);

function appointmentView(appointment, { staff }) {
  if (!appointment) return null;
  return {
    id: appointment.id, status: appointment.status, label: staff && appointment.status === "PROPOSED" ? "موعد بديل بانتظار موافقة العميل" : APPOINTMENT_LABELS[appointment.status], center: appointment.centerName, centerId: appointment.centerId, travelerIds: appointment.travelerIds,
    preferredDate: dateOnlyString(appointment.preferredDate), scheduledAt: appointment.scheduledAt, time: appointment.scheduledAt ? localTime(appointment.scheduledAt) : null, accepted: Boolean(appointment.acceptedAt),
    ...(staff ? { reference: appointment.reference, note: appointment.note } : {}),
  };
}

export function familyVisitView({ request, settings, staff, now }) {
  const { rules, biometrics, prices, calendar } = settings;
  const names = new Map((request.travelers || []).map((t) => [t.id, t.fullName]));
  const appointments = request.biometricAppointments || [];
  const open = openAppointment(request);
  const last = appointments[0] || null;
  const missed = !open && last?.status === "NO_SHOW" ? last : null;
  const feeAddon = missed ? addonOf(request, NO_SHOW_ADDON, missed.id) : null;
  const priced = (price, people) => (price ? { perPerson: String(money(price.amount)), people, total: String(multiply(price.amount, people)), currency: price.currency } : null);
  const closed = request.status === "CLOSED";
  const paid = request.paymentStatus === "CONFIRMED";
  const documents = request.supportingDocuments || [];
  return { familyVisit: {
    documents: documents.map((row) => ({
      id: row.id, key: row.key, label: row.label, reason: row.reason, hint: rules.evidence[row.key]?.hint || "", traveler: names.get(row.travelerId) || null, travelerId: row.travelerId,
      state: row.waivedAt ? "WAIVED" : documentState(row), stateLabel: row.waivedAt ? "غير مطلوب" : DOCUMENT_STATES[documentState(row)], ready: isReady(row), originalRequired: row.originalRequired,
      attestations: row.attestations.map((a) => ({ authority: a.authority, done: Boolean(a.doneAt) })), note: row.note, documentId: row.documentId,
      canUpload: !closed && !isReady(row),
      assistance: closed || isReady(row) ? [] : (rules.evidence[row.key]?.assistance || []).map((type) => {
        const price = prices.assistance[assistanceVariant(row.key, type)];
        return { type, label: ASSIST[type], price: price ? { total: String(price.amount), currency: price.currency } : null, request: child(addonOf(request, ASSISTANCE_ADDON, `${row.id}-${type}`)) };
      }),
    })),
    appointment: appointmentView(open || last, { staff }),
    history: staff ? appointments.map((a) => appointmentView(a, { staff })) : undefined,
    canRequest: !closed && paid && !open && last?.status !== "ATTENDED" && (!missed || feeAddon?.paymentStatus === "CONFIRMED"),
    noShowFee: missed ? { ...priced(prices.noShow, Math.max(1, missed.travelerIds.length)), request: child(feeAddon) } : null,
    changeFee: open?.status === "CONFIRMED" ? priced(prices.change, Math.max(1, open.travelerIds.length)) : null,
    preferredCenter: request.intakeData.application.case.center || null,
    centers: biometrics.centers.filter((c) => c.active).map(({ holidays, ...c }) => ({ ...c, suggested: suggestedDates({ ...c, holidays }, biometrics, calendar, addDays(todayInKhartoum(now), 3)) })),
    arriveBeforeHours: biometrics.arriveBeforeHours,
    embassyReceipts: (request.deliverables || []).filter((d) => d.kind === "SERVICE" && d.publishedAt && !d.supersededAt).map((d) => ({ id: d.id, label: d.label, publishedAt: d.publishedAt })),
    yellowCard: request.intakeData.application.yellowCard || null,
    ...(staff ? { evidenceOptions: Object.entries(rules.evidence).map(([key, e]) => ({ key, label: e.label })), notReady: documents.filter((d) => !isReady(d)).length } : {}),
  } };
}
