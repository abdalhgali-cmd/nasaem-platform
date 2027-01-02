// Umrah guarantor endpoints: staff (case panel) and the signed-in customer
// (account). Both replace the request's guarantors and the pilgrim
// assignment in one locked transaction (umrah-guarantors.js replaceGuarantors);
// the customer only on their own request, staff within their organization
// (requireContactRequestOrganization on the route).
import { z } from "zod";
import prisma from "../../config/database.js";
import { GUARANTOR_ERROR_MESSAGES, replaceGuarantors } from "./umrah-guarantors.js";

const guarantorsBody = z.object({
  guarantors: z.array(z.object({
    id: z.string().trim().min(1).max(60).optional(),
    fullName: z.string().trim().max(200).optional().or(z.literal("")),
    phone: z.string().trim().max(30).optional().or(z.literal("")),
    iqamaNumber: z.string().trim().max(30).optional().or(z.literal("")),
    iqamaExpiry: z.string().trim().max(30).optional().or(z.literal("")),
  })).min(1).max(20),
  // { [travelerId]: index into guarantors }
  assignments: z.record(z.string().min(1).max(60), z.coerce.number().int().min(0).max(19)).optional(),
});

const STATUS = { NOT_FOUND: 404, UMRAH_GUARANTORS_LOCKED: 409, GUARANTOR_HAS_DOCUMENTS: 409, GUARANTOR_PILGRIM_LIMIT_ACROSS: 409 };

function answer(res, result) {
  if (result.error) {
    return res.status(STATUS[result.error] || 400).json({
      success: false, code: result.error, details: result.details,
      message: result.error === "NOT_FOUND" ? "الطلب غير موجود" : GUARANTOR_ERROR_MESSAGES[result.error] || "تعذر حفظ بيانات الضامنين",
    });
  }
  return res.json({ success: true, data: result });
}

async function isUmrahRequest(where) {
  const request = await prisma.contactRequest.findFirst({ where, select: { id: true, intakeData: true, _count: { select: { guarantors: true } } } });
  if (!request) return null;
  return request.intakeData?.umrahContacts || request._count.guarantors > 0 ? request : false;
}

export async function putStaffGuarantors(req, res, next) {
  try {
    const parsed = guarantorsBody.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ success: false, message: "بيانات غير صحيحة", errors: parsed.error.flatten() });
    const request = await isUmrahRequest({ id: req.params.id });
    if (request === null) return answer(res, { error: "NOT_FOUND" });
    if (request === false) return res.status(400).json({ success: false, code: "NOT_UMRAH", message: "هذا الطلب ليس طلب عمرة." });
    return answer(res, await replaceGuarantors(prisma, req.params.id, parsed.data, { actor: { type: "USER", id: req.user.id } }));
  } catch (error) {
    next(error);
  }
}

export async function putCustomerGuarantors(req, res, next) {
  try {
    const parsed = guarantorsBody.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ success: false, message: "بيانات غير صحيحة", errors: parsed.error.flatten() });
    // Only the customer's own request; anything else reads as not found.
    const request = await isUmrahRequest({ id: req.params.id, customerId: req.customer.id });
    if (request === null) return answer(res, { error: "NOT_FOUND" });
    if (request === false) return res.status(400).json({ success: false, code: "NOT_UMRAH", message: "هذا الطلب ليس طلب عمرة." });
    return answer(res, await replaceGuarantors(prisma, req.params.id, parsed.data, { actor: { type: "CUSTOMER", id: req.customer.id } }));
  } catch (error) {
    next(error);
  }
}

// Reading a residence permit (Absher) image: not enabled. No reading engine is
// installed and no external provider is allowed; the guarantor's data is
// entered by hand. A result, when an engine exists, is a suggestion for a
// person to confirm — never an official verification of the permit.
export async function postGuarantorExtraction(req, res) {
  return res.status(501).json({
    success: false,
    code: "IQAMA_OCR_NOT_ENABLED",
    message: "القراءة التلقائية لصورة الإقامة غير مفعّلة حاليًا. أدخل اسم الضامن ورقم الإقامة وتاريخ انتهائها يدويًا.",
  });
}
