// Finance: transfers that do not match (reconciliation). Customer: confirming
// the SDG amount at the current exchange rate, on every payment screen.
import { z } from "zod";
import { SUPPORTED_CURRENCIES } from "../../utils/enums.js";
import { trackingScope } from "../../utils/publicOrganization.js";
import { sendRefusal } from "../contact-request-workflow/workflow-lock.js";
import { rejectContactRequestPayment } from "../contact-requests/contact-requests.service.js";
import { paymentAccessScope } from "../contact-request-payment-access/payment-access.service.js";
import { confirmPayableRate } from "./payable-rate.js";
import { RECONCILIATION_KINDS, RESOLUTIONS, listReconciliations, reportMismatch, resolveReconciliation } from "./payment-reconciliation.js";

const amount = z.union([z.number(), z.string().trim()]).refine((value) => /^\d{1,12}(\.\d{1,2})?$/.test(String(value)), "المبلغ غير صحيح").transform(String);
export const receivedSchema = z.object({ amount, currency: z.enum(SUPPORTED_CURRENCIES) });
const mismatchBody = z.object({ kind: z.enum(Object.keys(RECONCILIATION_KINDS)), receivedAmount: amount.optional(), receivedCurrency: z.enum(SUPPORTED_CURRENCIES).optional(), note: z.string().trim().min(5, "اكتب ملاحظة (5 أحرف على الأقل).").max(500) }).strict();
const resolveBody = z.object({ resolution: z.enum(RESOLUTIONS), note: z.string().trim().min(5, "اكتب ما تحققت منه (5 أحرف على الأقل).").max(500), notReceived: z.boolean().optional() }).strict();
const rateBody = z.object({ rate: z.union([z.number(), z.string()]).transform(String), amountSdg: amount }).strict();

const invalid = (res, parsed) => res.status(400).json({ success: false, code: "VALIDATION_ERROR", message: parsed.error.issues[0]?.message || "راجع البيانات.", errors: parsed.error.flatten() });
const missing = (res) => res.status(404).json({ success: false, message: "الطلب غير موجود" });

export async function postReconciliation(req, res, next) {
  try {
    const parsed = mismatchBody.safeParse(req.body || {});
    if (!parsed.success) return invalid(res, parsed);
    const { kind, note, receivedAmount, receivedCurrency } = parsed.data;
    const result = await reportMismatch(req.params.id, req.user.organizationId, { kind, note, received: { amount: receivedAmount, currency: receivedCurrency } }, req.user.id);
    if (result.refusal) return sendRefusal(res, result.refusal);
    if (result.error) return missing(res);
    return res.status(201).json({ success: true, data: result.reconciliation });
  } catch (error) {
    next(error);
  }
}

export async function postResolution(req, res, next) {
  try {
    const parsed = resolveBody.safeParse(req.body || {});
    if (!parsed.success) return invalid(res, parsed);
    const result = await resolveReconciliation(req.params.id, req.params.reconciliationId, req.user.organizationId, parsed.data, req.user.id);
    if (result.refusal) return sendRefusal(res, result.refusal);
    if (result.error) return missing(res);
    if (parsed.data.resolution === "RETURN_TO_CUSTOMER") {
      const rejected = await rejectContactRequestPayment(req.params.id, req.user.id, parsed.data.note, { notReceived: parsed.data.notReceived });
      if (rejected.refusal) return sendRefusal(res, rejected.refusal);
    }
    return res.json({ success: true, data: result.reconciliation });
  } catch (error) {
    next(error);
  }
}

export async function getReconciliations(req, res, next) {
  try {
    return res.json({ success: true, data: await listReconciliations({ organizationId: req.user.organizationId, status: req.query.status === "RESOLVED" ? "RESOLVED" : "OPEN" }) });
  } catch (error) {
    next(error);
  }
}

const SCOPES = {
  tracking: (req) => trackingScope(req.trackingPhone),
  customer: (req) => ({ customerId: req.customer.id }),
  access: (req) => paymentAccessScope(req.get("x-payment-access") || ""),
};
export function confirmRateHandler(audience) {
  return async (req, res, next) => {
    try {
      const parsed = rateBody.safeParse(req.body || {});
      if (!parsed.success) return invalid(res, parsed);
      const scope = SCOPES[audience](req);
      if (!scope) return missing(res);
      const result = await confirmPayableRate(req.params.id, scope, parsed.data);
      if (result.refusal) return sendRefusal(res, result.refusal);
      if (result.error) return missing(res);
      return res.json({ success: true, message: "تم اعتماد المبلغ الجديد. يمكنك التحويل الآن.", data: { rate: result.rate } });
    } catch (error) {
      next(error);
    }
  };
}
