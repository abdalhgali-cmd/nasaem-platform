import { Router } from "express";
import { z } from "zod";
import { requireAuth, requireRole } from "../../middleware/auth.middleware.js";
import { requireContactRequestOrganization } from "../../middleware/organization.middleware.js";
import { jsonSettingHandlers } from "../../utils/json-setting.js";
import { trackingScope } from "../../utils/publicOrganization.js";
import { sendRefusal } from "../contact-request-workflow/workflow-lock.js";
import { expediteSetting, handleExpedite, requestExpedite } from "./request-expedite.service.js";

/** POST /requests/:id/expedite for phone tracking and the account. */
export function expediteHandler(audience) {
  const scopeOf = audience === "tracking" ? (req) => trackingScope(req.trackingPhone) : (req) => ({ customerId: req.customer.id });
  return async (req, res, next) => {
    try {
      const parsed = z.object({ note: z.string().trim().max(300).optional() }).strict().safeParse(req.body || {});
      if (!parsed.success) return res.status(400).json({ success: false, code: "VALIDATION_ERROR", message: "الملاحظة طويلة (300 حرف كحد أقصى)." });
      const result = await requestExpedite(req.params.id, scopeOf(req), { note: parsed.data.note || null });
      if (result.refusal) return sendRefusal(res, result.refusal);
      if (result.error) return res.status(404).json({ success: false, message: "الطلب غير موجود" });
      return res.status(201).json({ success: true, message: "وصل طلب التسريع إلى الموظف المسؤول.", data: { requestedAt: result.expedite.requestedAt } });
    } catch (error) {
      next(error);
    }
  };
}

const router = Router();
const { get, put } = jsonSettingHandlers(expediteSetting);
router.get("/settings", requireAuth, requireRole("SUPER_ADMIN", "ADMIN"), get);
router.put("/settings", requireAuth, requireRole("SUPER_ADMIN", "ADMIN"), put);
export default router;

/** Staff: POST /contact-requests/:id/expedites/:expediteId/handle */
export function mountStaffExpedite(target) {
  target.post("/:id/expedites/:expediteId/handle", requireAuth, requireRole("SUPER_ADMIN", "ADMIN", "EMPLOYEE"), requireContactRequestOrganization, async (req, res, next) => {
    try {
      const parsed = z.object({ note: z.string().trim().min(3, "اكتب ما تم").max(500) }).strict().safeParse(req.body || {});
      if (!parsed.success) return res.status(400).json({ success: false, code: "VALIDATION_ERROR", message: "اكتب ما تم بشأن طلب التسريع." });
      const result = await handleExpedite(req.params.id, req.params.expediteId, { organizationId: req.user.organizationId }, parsed.data, { userId: req.user.id });
      if (result.refusal) return sendRefusal(res, result.refusal);
      if (result.error) return res.status(404).json({ success: false, message: "الطلب غير موجود" });
      return res.json({ success: true, data: result.expedite });
    } catch (error) {
      next(error);
    }
  });
}
