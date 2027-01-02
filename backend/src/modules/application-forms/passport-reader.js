// «قراءة الجواز» for the application forms: reads the passport's machine
// readable zone (passport-ocr, on this server only) and returns the values for
// the customer to review. The picture is not stored and nothing is decided
// from it; a reading whose check digits do not verify is not returned at all.
import rateLimit from "express-rate-limit";
import { uploadPassportImage } from "../../middleware/upload.middleware.js";
import { resolveTestOnlyLimit } from "../../utils/test-only-limit.js";
import { isFeatureEnabled } from "../feature-flags/feature-flags.service.js";
import { OcrRejectedError, extractPassportData } from "../passport-ocr/passport-ocr.service.js";
import { todayInKhartoum } from "../egypt-clearance/egypt-approval-rules.js";
import { publicFormItem } from "./application-forms.service.js";

// How the forms write a nationality. Any other country is left for the customer.
const NATIONALITY = { SDN: "سوداني", SSD: "جنوب سوداني", EGY: "مصري", SAU: "سعودي", ETH: "إثيوبي", ERI: "إريتري", UGA: "أوغندي", TCD: "تشادي", LBY: "ليبي", YEM: "يمني", SYR: "سوري", JOR: "أردني" };
const MANUAL = "لم نتمكن من قراءة الجواز. اكتب البيانات يدويًا، أو صوّر صفحة البيانات كاملة بإضاءة واضحة وبلا ميلان.";

export const passportLimiter = rateLimit({ windowMs: 15 * 60_000, limit: resolveTestOnlyLimit("PUBLIC_CONTACT_RATE_LIMIT", 20), standardHeaders: true, legacyHeaders: false, message: { success: false, code: "OCR_LIMIT", message: "محاولات قراءة كثيرة. اكتب البيانات يدويًا أو أعد المحاولة بعد ربع ساعة." } });

export async function readPassport(req, res, next) {
  try {
    if (!(await publicFormItem(req.params.itemId))) return res.status(404).json({ success: false, message: "هذه الخدمة غير متاحة الآن." });
    if (!(await isFeatureEnabled("PASSPORT_OCR"))) return res.status(409).json({ success: false, code: "OCR_OFF", message: "قراءة الجواز متوقفة حاليًا. اكتب البيانات يدويًا." });
    await new Promise((resolve, reject) => uploadPassportImage(req, res, (error) => (error ? reject(new OcrRejectedError("OCR_IMAGE_UNREADABLE", "اختر صورة JPG أو PNG للجواز بحجم لا يتجاوز 8 ميجابايت.", 400)) : resolve())));
    if (!req.file) return res.status(400).json({ success: false, code: "OCR_IMAGE_UNREADABLE", message: "اختر صورة الجواز." });
    // A damaged picture is an unreadable one; a refused one says why.
    const data = await extractPassportData(req.file.buffer).catch((error) => { if (error instanceof OcrRejectedError) throw error; return null; });
    if (!data) return res.status(422).json({ success: false, code: "OCR_NOT_READ", message: MANUAL });
    const expired = Boolean(data.expirationDate && data.expirationDate < todayInKhartoum());
    return res.json({ success: true, data: {
      // Latin letters, as printed: never used where the Arabic name is asked for.
      latinName: [data.givenNames, data.surname].filter(Boolean).join(" ") || null,
      passportNo: data.documentNumber, birthDate: data.dateOfBirth, nationality: NATIONALITY[data.nationality] || null,
      expiry: data.expirationDate, expired,
    } });
  } catch (error) {
    if (error instanceof OcrRejectedError) return res.status(error.status).json({ success: false, code: error.code, message: error.message });
    next(error);
  }
}
