// Changing or cancelling a ticket after payment (ferry, flight), and the
// other services after booking (after-booking.js), which follow the same path.
//
//   REQUESTED → QUOTED → ACCEPTED (a charge to pay) → READY → DONE
//                      ↘ READY (nothing to pay)      ↘ REFUND_DUE → DONE
//   and out of it: REJECTED (agency), DECLINED / WITHDRAWN (customer)
//
// The customer always sees the exact amounts and agrees before anything is
// done. A change that costs money is carried out only after its payment is
// confirmed. A refund is executed by finance, once, with its evidence.
import { z } from "zod";
import prisma from "../../config/database.js";
import { dec, money, sameMoney, sum } from "../../utils/money.js";
import { notifyRequestCustomer } from "../../utils/notifications.js";
import { auditInTransaction, refuseWith, withLockedRequest } from "../contact-request-workflow/workflow-lock.js";
import { notifyAdmins } from "../contact-requests/contact-requests.service.js";
import { queueRequestWhatsApp } from "../customer-messages/request-events.js";
import { discardUpload, verifyStoredUpload } from "../egypt-clearance/egypt-approval.service.js";
import { registerAddon } from "../service-addons/addon-kinds.js";
import { addonOf, cancelUnpaidAddons, openAddon } from "../service-addons/service-addons.service.js";
import { refundState } from "../umrah/umrah-lifecycle.js";
import { recordRefund } from "../umrah/umrah-refunds.js";
import { EXTRAS, describeExtra, extrasSettings, extrasView, readExtra } from "./after-booking.js";
import { ticketService } from "./ticket-case-kinds.js";

export const TICKET_CHANGE_ADDON = "TICKET_CHANGE";
export const OPEN_CASE_STATUSES = Object.freeze(["REQUESTED", "QUOTED", "ACCEPTED", "READY", "REFUND_DUE"]);
const KIND = Object.freeze({ MODIFY: "تعديل التذكرة", CANCEL: "إلغاء التذكرة", ...Object.fromEntries(Object.entries(EXTRAS).map(([kind, extra]) => [kind, extra.label])) });
const feesLabel = (kind) => (EXTRAS[kind] ? `رسوم: ${KIND[kind]}` : "رسوم تعديل التذكرة");
const STATUS = Object.freeze({
  REQUESTED: "بانتظار مراجعة الوكالة", QUOTED: "بانتظار موافقتك على المبالغ", ACCEPTED: "بانتظار تأكيد سداد الرسوم", READY: "قيد التنفيذ لدى شركة النقل",
  REFUND_DUE: "تم التنفيذ، والاسترداد لدى المالية", DONE: "اكتمل", REJECTED: "لم تتم الموافقة", DECLINED: "لم توافق على المبالغ", WITHDRAWN: "أُلغي الطلب",
});
const refusal = (status, code, message, details) => ({ status, code, message, ...(details ? { details } : {}) });
const NOT_FOUND = { error: "NOT_FOUND" };

registerAddon(TICKET_CHANGE_ADDON, {
  label: "رسوم تعديل التذكرة", paidMessage: "تأكد سداد الرسوم، وتكمل الوكالة طلبك مع شركة النقل.",
  async onPaid({ tx, addon, parent }) {
    const id = String(addon.linkKind).split(":")[1];
    await tx.ticketCase.updateMany({ where: { id, contactRequestId: parent.id, status: "ACCEPTED" }, data: { status: "READY" } });
  },
});

const amount = z.union([z.string().trim(), z.number()]).refine((v) => /^\d{1,9}(\.\d{1,2})?$/.test(String(v)), "مبلغ غير صحيح");
export const askBody = z.object({ kind: z.enum(Object.keys(KIND)), travelerIds: z.array(z.string().max(60)).max(20).default([]), data: z.record(z.string(), z.unknown()).default({}), reason: z.string().trim().max(500).optional(), idempotencyKey: z.string().regex(/^[A-Za-z0-9-]{16,64}$/).optional() }).strict();
export const quoteBody = z.object({
  lines: z.array(z.object({ label: z.string().trim().min(2).max(120), amount: amount.refine((v) => Number(v) > 0, "المبلغ أكبر من صفر") }).strict()).max(8).default([]),
  // What was paid for these tickets (cancellation), or what comes back when the new ticket is cheaper.
  base: amount.optional(), refundable: amount.optional(),
  conditions: z.string().trim().min(5, "اكتب شروط التذكرة كما أكدتها الشركة.").max(1000),
}).strict();
const bankBody = z.object({ beneficiary: z.string().trim().min(3).max(120), bankName: z.string().trim().min(2).max(120), accountNumber: z.string().trim().regex(/^[A-Za-z0-9 -]{6,40}$/, "رقم الحساب غير صحيح") }).strict();
export const answerBody = z.object({ accept: z.boolean(), acceptedTotal: amount.optional(), acceptedRefund: amount.optional(), acceptedCurrency: z.string().trim().length(3).optional(), bank: bankBody.optional() }).strict();
export const completeBody = z.object({ supplierReference: z.string().trim().min(2, "أدخل مرجع شركة النقل.").max(80), coversAll: z.enum(["true", "false"]).default("false"), label: z.string().trim().max(120).optional(), outcome: z.string().trim().max(300).optional() }).strict();

const paid = (request) => request.paymentStatus === "CONFIRMED" && (request.status !== "CLOSED" || request.outcome === "COMPLETED");
export const cancelledTravelers = (request) => request.intakeData?.cancelledTravelerIds || [];
const active = (request) => (request.travelers || []).filter((t) => !cancelledTravelers(request).includes(t.id));

async function openCase(tx, request, id = null) {
  return tx.ticketCase.findFirst({ where: { contactRequestId: request.id, ...(id ? { id } : { status: { in: [...OPEN_CASE_STATUSES] } }) } });
}

/** The customer asks (or staff open one for them, e.g. a cancelled sailing). */
export async function askTicketCase(requestId, scope, input, { userId = null, now = new Date() } = {}) {
  const result = await withLockedRequest(requestId, scope, async (tx, request) => {
    if (input.idempotencyKey) {
      const previous = await tx.ticketCase.findUnique({ where: { idempotencyKey: input.idempotencyKey } });
      if (previous) { if (previous.contactRequestId !== requestId) refuseWith(refusal(409, "IDEMPOTENCY_KEY_REUSED", "حدّث الصفحة ثم أعد الإرسال.")); return { ticketCase: previous, request, replayed: true }; }
    }
    const service = ticketService(request);
    if (!service) refuseWith(refusal(409, "WRONG_SERVICE", "هذا الإجراء خاص بطلبات التذاكر."));
    if (!paid(request)) refuseWith(refusal(409, "NOT_PAID", "يُطلب تعديل التذكرة أو إلغاؤها بعد تأكيد السداد."));
    if (!userId && service.open && !service.open(request, now)) refuseWith(refusal(409, "TRIP_STARTED", "مضى موعد الرحلة. تواصل مع الوكالة."));
    const extra = EXTRAS[input.kind];
    if (extra && !(service.extras?.includes(input.kind) && (await extrasSettings(tx))[input.kind].enabled)) refuseWith(refusal(409, "SERVICE_OFF", "هذه الخدمة غير متاحة الآن."));
    // One change of the ticket at a time, and one request of each service beside it.
    const pending = await tx.ticketCase.findMany({ where: { contactRequestId: requestId, status: { in: [...OPEN_CASE_STATUSES] } }, select: { kind: true } });
    if (extra ? pending.some((c) => !EXTRAS[c.kind] || c.kind === input.kind) : pending.length) refuseWith(refusal(409, "CASE_ALREADY_OPEN", extra ? "لديك طلب مفتوح لهذه الخدمة أو تعديل على التذكرة. انتظر اكتماله أولًا." : "لديك طلب تعديل أو إلغاء أو خدمة مفتوحة. انتظر اكتماله أولًا."));
    const people = active(request);
    const ids = [...new Set(input.travelerIds.length && !(input.kind === "MODIFY" && service.wholeRequest) ? input.travelerIds : people.map((t) => t.id))];
    if (!ids.length || ids.some((id) => !people.some((t) => t.id === id))) refuseWith(refusal(400, "TRAVELER_NOT_FOUND", "اختر الركاب من هذا الطلب."));
    let requested = {};
    if (input.kind === "MODIFY") {
      const parsed = service.requestSchema.safeParse(input.data);
      if (!parsed.success) refuseWith(refusal(400, "VALIDATION_ERROR", parsed.error.issues[0]?.message || "راجع بيانات التعديل المطلوب."));
      const prepared = service.prepare ? await service.prepare({ request, input: parsed.data, tx, now }) : { requested: parsed.data };
      if (prepared.refusal) refuseWith(prepared.refusal);
      requested = prepared.requested;
    }
    if (extra) {
      const parsed = readExtra(input.kind, input.data);
      if (!parsed.success) refuseWith(refusal(400, "VALIDATION_ERROR", parsed.error.issues[0]?.message || "راجع بيانات الطلب."));
      requested = parsed.data;
    }
    const ticketCase = await tx.ticketCase.create({ data: { organizationId: request.organizationId, contactRequestId: requestId, kind: input.kind, source: userId ? "STAFF" : "CUSTOMER", travelerIds: ids, requested, reason: input.reason || null, idempotencyKey: input.idempotencyKey || null } });
    await auditInTransaction(tx, { userId, action: "TICKET_CASE_OPENED", entityId: requestId, organizationId: request.organizationId, newValue: { caseId: ticketCase.id, kind: input.kind, travelerIds: ids, requested } });
    return { ticketCase, request };
  });
  if (result.ticketCase && !result.replayed && !userId) await notifyAdmins({ organizationId: result.request.organizationId, contactRequestId: requestId, alsoRoles: ["EMPLOYEE"], type: "TICKET_CASE", title: KIND[input.kind], message: `${result.request.name} طلب ${KIND[input.kind]}. راجع الشروط وحدّد المبالغ.` });
  return result;
}

/** One transition of one case under the request's lock. */
async function step(requestId, caseId, scope, from, userId, action, work) {
  return withLockedRequest(requestId, scope, async (tx, request) => {
    const ticketCase = await openCase(tx, request, caseId);
    if (!ticketCase) return NOT_FOUND;
    if (!from.includes(ticketCase.status)) refuseWith(refusal(409, "CASE_STATE_CONFLICT", `حالة الطلب الآن «${STATUS[ticketCase.status]}»؛ حدّث الصفحة.`));
    const { data, log = {}, ...rest } = await work(tx, request, ticketCase);
    const updated = await tx.ticketCase.update({ where: { id: caseId }, data });
    await auditInTransaction(tx, { userId, action, entityId: requestId, organizationId: request.organizationId, oldValue: { caseId, status: ticketCase.status }, newValue: { caseId, kind: ticketCase.kind, status: updated.status, ...log } });
    return { ticketCase: updated, request, ...rest };
  });
}
async function tell({ request, ticketCase }, text) {
  const title = KIND[ticketCase.kind];
  await notifyRequestCustomer(request, { title, message: text, type: "TICKET_CASE" }).catch(() => {});
  await queueRequestWhatsApp(request.id, "TICKET_CASE", `${title}: ${text}`, { ref: `${ticketCase.id}:${ticketCase.status}:${ticketCase.quotedAt?.getTime() || 0}` });
}

/** Staff: the carrier's conditions and the exact amounts. */
export async function quoteTicketCase(requestId, caseId, scope, input, { userId, now = new Date() }) {
  const result = await step(requestId, caseId, scope, ["REQUESTED", "QUOTED"], userId, "TICKET_CASE_QUOTED", async (_tx, request, ticketCase) => {
    const currency = request.paymentReceipt?.currency || request.invoice?.currency;
    const lines = input.lines.map((line) => ({ label: line.label, amount: String(money(line.amount)) }));
    const charges = sum(lines.map((line) => line.amount));
    const left = dec(refundState(request).remaining);
    let quote;
    if (ticketCase.kind === "CANCEL") {
      if (input.base === undefined) refuseWith(refusal(400, "BASE_REQUIRED", "أدخل المبلغ المدفوع عن هذه التذاكر."));
      const base = money(input.base);
      if (base.gt(left)) refuseWith(refusal(400, "BASE_EXCEEDS_PAID", `المبلغ أكبر من المتبقي من المدفوع (${left} ${currency}).`));
      const refundable = money(base.minus(charges));
      if (refundable.isNegative()) refuseWith(refusal(400, "CHARGES_EXCEED_PAID", "الرسوم أكبر من المبلغ المدفوع عن هذه التذاكر."));
      quote = { base: String(base), lines, total: "0", refundable: String(refundable), currency };
    } else {
      const refundable = money(input.refundable ?? 0);
      if (EXTRAS[ticketCase.kind] && refundable.gt(0)) refuseWith(refusal(400, "AMOUNTS_CONFLICT", "لا مبلغ يُعاد في هذه الخدمة."));
      if (refundable.gt(0) && charges.gt(0)) refuseWith(refusal(400, "AMOUNTS_CONFLICT", "حدّد إما مبلغًا يدفعه العميل أو مبلغًا يُعاد إليه."));
      if (refundable.gt(left)) refuseWith(refusal(400, "BASE_EXCEEDS_PAID", "المبلغ المعاد أكبر من المتبقي من المدفوع."));
      // Charged in the price's currency, returned in the currency that was paid.
      quote = { base: null, lines, total: String(charges), refundable: String(refundable), currency: refundable.gt(0) ? currency : request.invoice?.currency || currency };
    }
    return { data: { status: "QUOTED", quote: { ...quote, conditions: input.conditions }, quotedAt: now, quotedByUserId: userId }, log: { quote } };
  });
  if (result.ticketCase) await tell(result, "حددت الوكالة المبالغ والشروط. راجعها ووافق عليها لنبدأ التنفيذ.");
  return result;
}

export async function answerTicketCase(requestId, caseId, scope, input, { now = new Date() } = {}) {
  const result = await step(requestId, caseId, scope, ["QUOTED"], null, input.accept ? "TICKET_CASE_ACCEPTED" : "TICKET_CASE_DECLINED", async (tx, request, ticketCase) => {
    if (!input.accept) return { data: { status: "DECLINED", completedAt: now } };
    const { quote } = ticketCase;
    // Exactly what is stored now, never an amount shown earlier.
    if (!sameMoney(input.acceptedTotal ?? -1, quote.total) || !sameMoney(input.acceptedRefund ?? -1, quote.refundable) || input.acceptedCurrency !== quote.currency) refuseWith(refusal(409, "PRICE_CHANGED", "تغيّرت المبالغ منذ عرضها. راجعها ثم أكّد.", { total: quote.total, refundable: quote.refundable, currency: quote.currency }));
    const refund = Number(quote.refundable) > 0;
    if (refund && !input.bank) refuseWith(refusal(400, "BANK_REQUIRED", "أدخل بيانات الحساب الذي نحوّل إليه المبلغ."));
    let addonId = null;
    if (Number(quote.total) > 0) {
      const opened = await openAddon(tx, request, { kind: TICKET_CHANGE_ADDON, ref: ticketCase.id, label: feesLabel(ticketCase.kind), currency: quote.currency, lines: quote.lines.map((line) => ({ key: TICKET_CHANGE_ADDON, label: line.label, quantity: 1, unitPrice: line.amount })), accepted: { total: input.acceptedTotal, currency: input.acceptedCurrency } });
      if (opened.refusal) refuseWith(opened.refusal);
      addonId = opened.addon.id;
    }
    return { data: { status: addonId ? "ACCEPTED" : "READY", acceptedAt: now, ...(refund ? { bank: input.bank } : {}) }, log: { total: quote.total, refundable: quote.refundable, currency: quote.currency }, addonId };
  });
  if (result.ticketCase) await notifyAdmins({ organizationId: result.request.organizationId, contactRequestId: requestId, alsoRoles: ["EMPLOYEE"], type: "TICKET_CASE", title: KIND[result.ticketCase.kind], message: `${result.request.name} ${input.accept ? "وافق على المبالغ" : "لم يوافق على المبالغ"}.` });
  return result;
}

export const withdrawTicketCase = (requestId, caseId, scope, now = new Date()) => step(requestId, caseId, scope, ["REQUESTED"], null, "TICKET_CASE_WITHDRAWN", async () => ({ data: { status: "WITHDRAWN", completedAt: now } }));
export async function rejectTicketCase(requestId, caseId, scope, note, { userId, now = new Date() }) {
  const result = await step(requestId, caseId, scope, ["REQUESTED", "QUOTED", "ACCEPTED"], userId, "TICKET_CASE_REJECTED", async (tx, request, ticketCase) => {
    const addon = await tx.contactRequest.findFirst({ where: { parentRequestId: request.id, linkKind: `${TICKET_CHANGE_ADDON}:${ticketCase.id}` }, select: { paymentStatus: true } });
    if (addon && addon.paymentStatus !== "AWAITING_TRANSFER") refuseWith(refusal(409, "PAYMENT_STARTED", "دفع العميل الرسوم أو أرسل إيصالها؛ نفّذ الطلب أو أعد المبلغ أولًا."));
    await cancelUnpaidAddons(tx, request.id, TICKET_CHANGE_ADDON, { onlyRef: ticketCase.id, now });
    return { data: { status: "REJECTED", note, completedAt: now }, log: { note } };
  });
  if (result.ticketCase) await tell(result, `لم تتم الموافقة — ${note}`);
  return result;
}

/** Staff: done with the carrier. A change brings the new ticket in; the old one stays for audit only. */
export async function completeTicketCase(requestId, caseId, scope, input, file, { userId, now = new Date() }) {
  if (file && !verifyStoredUpload(file)) { discardUpload(file); return { refusal: refusal(500, "STORAGE_FAILED", "تعذّر حفظ الملف؛ لم يتغير شيء. أعد رفعه.") }; }
  let result;
  try {
    result = await step(requestId, caseId, scope, ["READY"], userId, "TICKET_CASE_COMPLETED", async (tx, request, ticketCase) => {
      const service = ticketService(request);
      const extra = EXTRAS[ticketCase.kind];
      // The customer is told what the carrier really gave, or gets its file.
      if (extra && !file && !input.outcome) refuseWith(refusal(400, "OUTCOME_REQUIRED", "اكتب ما أكدته الشركة، أو ارفع الملف الذي أصدرته."));
      const issued = (request.deliverables || []).filter((d) => d.publishedAt && !d.supersededAt && (!d.travelerIds.length || d.travelerIds.some((id) => ticketCase.travelerIds.includes(id))));
      const others = active(request).map((t) => t.id).filter((id) => !ticketCase.travelerIds.includes(id));
      const shared = issued.some((d) => !d.travelerIds.length || d.travelerIds.some((id) => others.includes(id)));
      let covered = ticketCase.travelerIds;
      if (ticketCase.kind === "MODIFY") {
        if (issued.length && !file) refuseWith(refusal(400, "TICKET_REQUIRED", "ارفع التذكرة الجديدة لتحل محل السابقة."));
        if (file && shared && input.coversAll !== "true") refuseWith(refusal(400, "SHARED_TICKET", "التذكرة السابقة تخص ركابًا آخرين أيضًا؛ ارفع ملفًا يشملهم وأكّد ذلك."));
        if (shared) covered = [...new Set([...covered, ...others.filter((id) => issued.some((d) => !d.travelerIds.length || d.travelerIds.includes(id)))])];
        await service?.onModified?.({ tx, request, ticketCase });
      }
      if (file) {
        const versions = await tx.contactRequestDeliverable.aggregate({ where: { contactRequestId: requestId }, _max: { version: true } });
        await tx.contactRequestDeliverable.create({ data: {
          contactRequestId: requestId, kind: extra ? "SERVICE" : "GENERAL", // an extra never counts as the ticket itself
          version: (versions._max.version || 0) + 1, label: input.label || (extra ? extra.label : "التذكرة المعدّلة"), fileName: file.originalname, storagePath: `contact-request-deliverables/${file.filename}`, mimeType: file.mimetype, sizeBytes: file.size,
          uploadedByUserId: userId, publishedByUserId: userId, publishedAt: now, travelerIds: covered,
        } });
      }
      // A cancelled ticket shared with others stays theirs until it is replaced.
      const replaced = extra ? [] : issued.filter((d) => ticketCase.kind === "MODIFY" ? Boolean(file) : !shared || Boolean(file) || (d.travelerIds.length && d.travelerIds.every((id) => ticketCase.travelerIds.includes(id))));
      if (replaced.length) await tx.contactRequestDeliverable.updateMany({ where: { id: { in: replaced.map((d) => d.id) } }, data: { supersededAt: now } });
      const refundDue = Number(ticketCase.quote?.refundable || 0) > 0;
      if (ticketCase.kind === "CANCEL") {
        const cancelled = [...new Set([...cancelledTravelers(request), ...ticketCase.travelerIds])];
        const everyone = request.travelers.every((t) => cancelled.includes(t.id));
        await tx.contactRequest.update({ where: { id: requestId }, data: { intakeData: { ...(request.intakeData || {}), cancelledTravelerIds: cancelled }, ...(everyone ? { status: "CLOSED", outcome: "CANCELLED", outcomeNote: "أُلغيت التذاكر بطلب مؤكد من العميل.", closedAt: now } : {}) } });
      }
      return { data: { status: refundDue ? "REFUND_DUE" : "DONE", supplierReference: input.supplierReference, completedByUserId: userId, ...(extra && input.outcome ? { note: input.outcome } : {}), ...(refundDue ? {} : { completedAt: now }) }, log: { supplierReference: input.supplierReference, replaced: replaced.length } };
    });
  } catch (error) {
    discardUpload(file);
    throw error;
  }
  if (!result.ticketCase) { discardUpload(file); return result; }
  const refundDue = result.ticketCase.status === "REFUND_DUE";
  if (EXTRAS[result.ticketCase.kind]) {
    await tell(result, `اكتمل طلبك.${input.outcome ? ` ${input.outcome}` : ""}${file ? " الملف جاهز للتحميل في طلبك." : ""}`);
    return result;
  }
  await tell(result, `${result.ticketCase.kind === "CANCEL" ? "اكتمل الإلغاء لدى شركة النقل." : `اكتمل التعديل.${file ? " التذكرة الجديدة جاهزة للتحميل." : ""}`}${refundDue ? " المبلغ المسترد لدى المالية وسنبلغك عند تحويله." : ""}`);
  if (refundDue) await notifyAdmins({ organizationId: result.request.organizationId, contactRequestId: requestId, alsoRoles: ["ACCOUNTANT"], type: "TICKET_REFUND_DUE", title: "استرداد مستحق", message: `${result.request.name}: ${result.ticketCase.quote.refundable} ${result.ticketCase.quote.currency}.` });
  return result;
}

const masked = (bank) => (bank ? { beneficiary: bank.beneficiary, bankName: bank.bankName, accountNumber: `•••• ${String(bank.accountNumber).replace(/\s/g, "").slice(-4)}` } : null);

/** Finance: the transfer was made. One refund per case, with its evidence. */
export async function refundTicketCase(requestId, caseId, organizationId, file, { userId, now = new Date() }) {
  if (!file) return { refusal: refusal(400, "FILE_REQUIRED", "أرفق إثبات التحويل.") };
  const drop = (answer) => { discardUpload(file); return answer; };
  if (!verifyStoredUpload(file)) return drop({ refusal: refusal(500, "STORAGE_FAILED", "تعذّر حفظ الملف؛ لم يتغير شيء. أعد رفعه.") });
  const ticketCase = await prisma.ticketCase.findFirst({ where: { id: caseId, contactRequestId: requestId, organizationId } });
  if (!ticketCase) return drop(NOT_FOUND);
  if (ticketCase.status !== "REFUND_DUE") return drop({ refusal: refusal(409, "CASE_STATE_CONFLICT", ticketCase.refundId ? "سُجّل هذا الاسترداد من قبل." : `حالة الطلب الآن «${STATUS[ticketCase.status]}».`) });
  // The case is the key: a retry or a second click finds the same refund.
  const { quote } = ticketCase;
  const recorded = await recordRefund(requestId, { amount: Number(quote.refundable), currency: quote.currency, reason: `${KIND[ticketCase.kind]} (${ticketCase.id})`, idempotencyKey: `ticket-case-${ticketCase.id}` }, userId);
  if (recorded.error) return drop({ refusal: refusal(409, recorded.error, recorded.error === "REFUND_EXCEEDS_PAID" ? "المبلغ أكبر من المتبقي من المدفوع؛ راجع الاستردادات المسجلة على الطلب." : "تعذّر تسجيل الاسترداد؛ راجع حالة الدفع.") });
  const result = await step(requestId, caseId, { organizationId }, ["REFUND_DUE"], userId, "TICKET_REFUND_EXECUTED", async () => ({
    data: { status: "DONE", completedAt: now, refundId: recorded.refund.id, refundFile: { fileName: file.originalname, storagePath: `contact-request-documents/${file.filename}`, mimeType: file.mimetype }, bank: masked(ticketCase.bank) ?? undefined },
    log: { refundId: recorded.refund.id, amount: quote.refundable, currency: quote.currency },
  }));
  if (!result.ticketCase) return drop(result);
  await tell(result, `حُوّل المبلغ المسترد ${quote.refundable} ${quote.currency} إلى حسابك.`);
  return result;
}

export function ticketCaseView(row, { request, staff = false, finance = false }) {
  const service = ticketService(request);
  const names = new Map((request.travelers || []).map((t) => [t.id, t.fullName]));
  const addon = addonOf(request, TICKET_CHANGE_ADDON, row.id);
  return {
    id: row.id, kind: row.kind, label: KIND[row.kind], status: row.status, statusText: staff && row.status === "QUOTED" ? "بانتظار موافقة العميل" : STATUS[row.status], open: OPEN_CASE_STATUSES.includes(row.status),
    travelers: row.travelerIds.map((id) => names.get(id)).filter(Boolean), extra: Boolean(EXTRAS[row.kind]), requested: EXTRAS[row.kind] ? describeExtra(row.kind, row.requested) : row.kind === "MODIFY" ? service?.describe?.(row.requested) || "" : "", reason: row.reason, quote: row.quote,
    bank: finance && row.status === "REFUND_DUE" ? row.bank : masked(row.bank), refunded: Boolean(row.refundId), note: row.status === "REJECTED" || (EXTRAS[row.kind] && row.status === "DONE") ? row.note : null,
    payment: addon ? { requestId: addon.id, paymentStatus: addon.paymentStatus } : null, canWithdraw: row.status === "REQUESTED", createdAt: row.createdAt, completedAt: row.completedAt,
    ...(staff ? { source: row.source, supplierReference: row.supplierReference, hasEvidence: Boolean(row.refundFile) } : {}),
  };
}

/** The cases of each ticket request, loaded once for a page of requests. */
export async function withTicketCases(requests, db = prisma) {
  const own = requests.filter((r) => r.paymentStatus === "CONFIRMED" && ticketService(r));
  if (!own.length) return requests;
  const [rows, settings] = await Promise.all([db.ticketCase.findMany({ where: { contactRequestId: { in: own.map((r) => r.id) } }, orderBy: { createdAt: "desc" } }), extrasSettings(db)]);
  return requests.map((r) => (own.includes(r) ? { ...r, afterBooking: settings, ticketCaseRows: rows.filter((c) => c.contactRequestId === r.id) } : r));
}
export function ticketCasesView(request, { staff = false, finance = false, now = new Date() } = {}) {
  if (!request.ticketCaseRows) return null;
  const service = ticketService(request);
  const cases = request.ticketCaseRows.map((row) => ticketCaseView(row, { request, staff, finance }));
  const may = paid(request) && active(request).length > 0 && (staff || !service.open || service.open(request, now));
  const open = cases.filter((c) => c.open);
  const canAsk = may && !open.length;
  const extras = !may || open.some((c) => !c.extra) ? [] : extrasView(request.afterBooking || {}).filter((e) => e.enabled && service.extras?.includes(e.kind) && !open.some((c) => c.kind === e.kind)).map(({ enabled, ...extra }) => extra);
  return { service: service.key, cases, canAsk, extras, wholeRequest: Boolean(service.wholeRequest), terms: service.terms?.(request) || null, travelers: active(request).map((t) => ({ id: t.id, name: t.fullName })) };
}
export async function refundEvidence(requestId, caseId, organizationId) {
  const row = await prisma.ticketCase.findFirst({ where: { id: caseId, contactRequestId: requestId, organizationId }, select: { refundFile: true } });
  return row?.refundFile || null;
}
