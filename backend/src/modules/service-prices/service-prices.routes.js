import { Router } from "express";
import { z } from "zod";
import { requireAuth, requireRole, staffRoles } from "../../middleware/auth.middleware.js";
import { SUPPORTED_CURRENCIES } from "../../utils/enums.js";
import { endPrice, listPrices, setPrice } from "./service-prices.service.js";

const amount = z.union([z.number(), z.string().trim().min(1)]).refine((value) => /^\d{1,10}(\.\d{1,2})?$/.test(String(value)), "المبلغ رقم موجب بخانتين عشريتين على الأكثر").transform(String);
const day = z.union([z.string().datetime({ offset: true }), z.string().regex(/^\d{4}-\d{2}-\d{2}$/)]).nullable().optional()
  .transform((value) => (value ? new Date(value.length === 10 ? `${value}T00:00:00+02:00` : value) : null));
const age = z.number().int().min(0).max(120).nullable().optional();
const priceBody = z.object({
  code: z.string().trim().min(1).max(60), variant: z.string().trim().max(60).optional(), kind: z.enum(["PRICE", "PROMO"]).default("PRICE"),
  label: z.string().trim().max(120).optional(), amount, currency: z.enum(SUPPORTED_CURRENCIES), minAge: age, maxAge: age,
  supplierCost: amount.optional(), supplierCurrency: z.enum(SUPPORTED_CURRENCIES).optional(), terms: z.record(z.string(), z.unknown()).optional(), validFrom: day, validTo: day,
}).strict();

const FINANCE = ["SUPER_ADMIN", "ADMIN", "ACCOUNTANT"];
const router = Router();
router.use(requireAuth);

// Employees see customer prices; supplier costs are for finance only.
router.get("/", requireRole(...FINANCE, "EMPLOYEE"), async (req, res, next) => {
  try {
    res.json({ success: true, data: await listPrices(req.user.organizationId, { showCost: staffRoles(req.user).some((role) => FINANCE.includes(role)) }) });
  } catch (error) {
    next(error);
  }
});
router.post("/", requireRole(...FINANCE), async (req, res, next) => {
  try {
    const parsed = priceBody.safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ success: false, code: "VALIDATION_ERROR", message: "راجع بيانات السعر.", errors: parsed.error.flatten() });
    const result = await setPrice(req.user.organizationId, parsed.data, { userId: req.user.id });
    if (result.error) return res.status(result.error === "AGE_BANDS_OVERLAP" ? 409 : 400).json({ success: false, code: result.error, message: result.message, details: result.details });
    return res.status(201).json({ success: true, data: result.price });
  } catch (error) {
    next(error);
  }
});
router.post("/:id/end", requireRole(...FINANCE), async (req, res, next) => {
  try {
    const result = await endPrice(req.user.organizationId, req.params.id, { userId: req.user.id });
    if (result.error) return res.status(404).json({ success: false, message: "السعر غير موجود." });
    return res.json({ success: true, data: result.price });
  } catch (error) {
    next(error);
  }
});
export default router;
