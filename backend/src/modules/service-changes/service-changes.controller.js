import { z } from "zod";
import prisma from "../../config/database.js";
import { sendRefusal, WORKFLOW_INCLUDE } from "../contact-request-workflow/workflow-lock.js";
import { trackingScope } from "../../utils/publicOrganization.js";
import { CHANGE_DECISIONS, availableChangeKinds, cancelChange, changeView, decideChange, listChanges, openChanges, submitChange } from "./service-changes.service.js";

const submitBody = z.object({
  kind: z.string().trim().min(1).max(60),
  data: z.record(z.string(), z.unknown()).default({}),
  reason: z.string().trim().max(500).optional(),
  idempotencyKey: z.string().trim().regex(/^[A-Za-z0-9-]{16,64}$/).optional(),
}).strict();
const decideBody = z.object({
  decision: z.enum(Object.keys(CHANGE_DECISIONS)),
  note: z.string().trim().max(500).optional(),
  data: z.record(z.string(), z.unknown()).default({}),
}).strict();

const invalid = (res, parsed) => res.status(400).json({ success: false, code: "VALIDATION_ERROR", message: "راجع البيانات المدخلة.", errors: parsed.error.flatten() });

function answer(res, result, { staff, status = 200 }) {
  if (result.refusal) return sendRefusal(res, result.refusal);
  if (result.error) return res.status(404).json({ success: false, message: "الطلب غير موجود" });
  return res.status(result.replayed ? 200 : status).json({ success: true, data: changeView(result.change, { staff }), ...(result.replayed ? { replayed: true } : {}) });
}

const SCOPES = {
  staff: (req) => ({ organizationId: req.user.organizationId }),
  tracking: (req) => trackingScope(req.trackingPhone),
  customer: (req) => ({ customerId: req.customer.id }),
};

// The same three handlers for the staff screens, phone tracking and the account.
export function changeHandlers(audience) {
  const staff = audience === "staff";
  const scopeOf = SCOPES[audience];
  return {
    async list(req, res, next) {
      try {
        const result = await listChanges(req.params.id, scopeOf(req));
        if (result.error) return res.status(404).json({ success: false, message: "الطلب غير موجود" });
        const request = await prisma.contactRequest.findUnique({ where: { id: req.params.id }, include: WORKFLOW_INCLUDE });
        return res.json({ success: true, data: { changes: result.changes.map((c) => changeView(c, { staff })), available: availableChangeKinds(request, { customer: !staff }) } });
      } catch (error) {
        next(error);
      }
    },
    async submit(req, res, next) {
      try {
        const parsed = submitBody.safeParse(req.body || {});
        if (!parsed.success) return invalid(res, parsed);
        return answer(res, await submitChange(req.params.id, scopeOf(req), parsed.data, staff ? { userId: req.user.id, source: "STAFF" } : {}), { staff, status: 201 });
      } catch (error) {
        next(error);
      }
    },
    async cancel(req, res, next) {
      try {
        return answer(res, await cancelChange(req.params.id, req.params.changeId, scopeOf(req)), { staff });
      } catch (error) {
        next(error);
      }
    },
  };
}

export async function patchChange(req, res, next) {
  try {
    const parsed = decideBody.safeParse(req.body || {});
    if (!parsed.success) return invalid(res, parsed);
    return answer(res, await decideChange(req.params.id, req.params.changeId, SCOPES.staff(req), parsed.data, { userId: req.user.id }), { staff: true });
  } catch (error) {
    next(error);
  }
}

export async function getOpenChanges(req, res, next) {
  try {
    const rows = await openChanges({ organizationId: req.user.organizationId, kind: req.query.kind ? String(req.query.kind).slice(0, 60) : undefined });
    return res.json({ success: true, data: rows.map((row) => ({ ...changeView(row, { staff: true }), request: row.contactRequest })) });
  } catch (error) {
    next(error);
  }
}
