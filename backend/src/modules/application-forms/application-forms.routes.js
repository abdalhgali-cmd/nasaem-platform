import { Router } from "express";
import rateLimit from "express-rate-limit";
import { z } from "zod";
import { withSdg } from "./application-price-view.js";
import prisma from "../../config/database.js";
import { uploadPassportImage } from "../../middleware/upload.middleware.js";
import { resolveTestOnlyLimit } from "../../utils/test-only-limit.js";
import { checkDocumentType } from "../document-recognition/document-type.js";
import { passportLimiter, readPassport } from "./passport-reader.js";
import { checkApplication, describeForm, formChecklist, publicFormItem } from "./application-forms.service.js";

// Public: what a service asks for, and a check of the answers so far (price,
// documents, dates). Nothing is stored and no personal value is echoed back.
const router = Router();
const limiter = rateLimit({ windowMs: 60_000, limit: 120, standardHeaders: true, legacyHeaders: false, message: { success: false, message: "محاولات كثيرة. انتظر دقيقة ثم أعد المحاولة." } });
const body = z.object({
  details: z.object({ case: z.record(z.string(), z.unknown()).default({}), travelers: z.array(z.record(z.string(), z.unknown())).max(20).default([]) }).default({ case: {}, travelers: [] }),
  travelers: z.array(z.object({ fullName: z.string().max(200).optional(), passportNo: z.string().max(40).optional(), birthDate: z.string().max(10).optional(), nationality: z.string().max(80).optional() })).max(20).default([]),
});
const missing = (res) => res.status(404).json({ success: false, message: "هذه الخدمة غير متاحة الآن." });

// Is the picture just chosen the document this requirement asks for? Asked
// before sending, so a selfie is replaced at once. Nothing is stored; the
// same check runs again on what is actually sent.
const documentLimiter = rateLimit({ windowMs: 15 * 60_000, limit: resolveTestOnlyLimit("PUBLIC_CONTACT_RATE_LIMIT", 40), standardHeaders: true, legacyHeaders: false, message: { success: false, code: "CHECK_LIMIT", message: "محاولات كثيرة. أكمل الطلب وستراجع الوكالة الصورة." } });
router.post("/document-check/:requirementId", documentLimiter, (req, res, next) => uploadPassportImage(req, res, (error) => (error ? res.status(400).json({ success: false, message: "اختر صورة JPG أو PNG بحجم لا يتجاوز 8 ميجابايت." }) : next())), async (req, res, next) => {
  try {
    const requirement = await prisma.visaRequirement.findFirst({ where: { id: req.params.requirementId, active: true } });
    if (!requirement || !req.file) return res.status(404).json({ success: false, message: "المستند المطلوب غير معروف." });
    const { refusal, check } = await checkDocumentType(requirement, req.file);
    if (refusal) return res.status(422).json({ success: false, code: refusal.code, message: refusal.message });
    return res.json({ success: true, data: { result: check?.result ?? "NOT_NEEDED" } });
  } catch (error) {
    next(error);
  }
});

router.get("/:itemId", limiter, async (req, res, next) => {
  try {
    const found = await publicFormItem(req.params.itemId);
    if (!found) return missing(res);
    return res.json({ success: true, data: { ...(await describeForm(found.item)), requirements: await formChecklist(found.item, found) } });
  } catch (error) {
    next(error);
  }
});

router.post("/:itemId/passport", passportLimiter, readPassport);

router.post("/:itemId/check", limiter, async (req, res, next) => {
  try {
    const parsed = body.safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ success: false, code: "VALIDATION_ERROR", message: "راجع البيانات المدخلة." });
    const found = await publicFormItem(req.params.itemId);
    if (!found) return missing(res);
    const requirements = await formChecklist(found.item, found);
    const { errors, warnings, summary, documents, target, price, extras } = await checkApplication(found.item, { ...parsed.data, requirements });
    return res.json({ success: true, data: { errors, warnings, summary, documents, target, ...(price?.error ? { price: null, priceUnavailable: true } : { price: await withSdg(price) }), extras } });
  } catch (error) {
    next(error);
  }
});

export default router;
