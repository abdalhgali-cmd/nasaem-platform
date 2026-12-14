import { sendRefusal } from "../contact-request-workflow/workflow-lock.js";
import { createSelfOrderSchema } from "./customer-portal.validators.js";
import { uploadContactRequestDocumentSchema } from "../contact-request-documents/contact-request-documents.validators.js";
import {
  getMyOverview,
  listMyOrders,
  getMyOrderById,
  listMyDocuments,
  listMyCoupons,
  createSelfOrder,
  listMyRequests,
  getMyRequestById,
  getMyRequestDeliverableFile,
  uploadMyRequestDocument,
  listMyNotifications,
  markMyNotificationRead,
} from "./customer-portal.service.js";
import { parsePagination } from "../../utils/pagination.js";
import { logActivity } from "../../utils/activityLog.js";
import { newApplicationRefusal, SERVICE_NOT_OFFERED_MESSAGE } from "../service-scope/intake-scope.js";

export async function getOverview(req, res, next) {
  try {
    const data = await getMyOverview(req.customer.id);
    return res.status(200).json({ success: true, data });
  } catch (error) {
    next(error);
  }
}

export async function getOrders(req, res, next) {
  try {
    const { data, meta } = await listMyOrders(req.customer.id, parsePagination(req.query));
    return res.status(200).json({ success: true, data, meta });
  } catch (error) {
    next(error);
  }
}

export async function getOrder(req, res, next) {
  try {
    const order = await getMyOrderById(req.customer.id, req.params.id);
    if (!order) return res.status(404).json({ success: false, message: "الطلب غير موجود" });
    return res.status(200).json({ success: true, data: order });
  } catch (error) {
    next(error);
  }
}

export async function getRequests(req, res, next) {
  try {
    const result = await listMyRequests(req.customer.id, parsePagination(req.query));
    return res.status(200).json({ success: true, ...result });
  } catch (error) { next(error); }
}

export async function getRequest(req, res, next) {
  try {
    const request = await getMyRequestById(req.customer.id, req.params.id);
    if (!request) return res.status(404).json({ success: false, message: "الطلب غير موجود" });
    return res.status(200).json({ success: true, data: request });
  } catch (error) { next(error); }
}

const UPLOAD_ERROR_MESSAGES_AR = {
  REQUIREMENT_NOT_FOUND: "هذا المطلوب لا يتبع الخدمة المقدَّم لها الطلب",
  INVALID_MIME: "نوع الملف غير مسموح لهذا المستند",
  FILE_TOO_LARGE: "حجم الملف أكبر من الحد المسموح لهذا المستند",
  MAX_FILES_REACHED: "تم رفع الحد الأقصى من الملفات لهذا المستند",
  TRAVELER_NOT_FOUND: "هذا المسافر لا يتبع هذا الطلب",
  TRAVELER_REQUIRED: "حدّد المسافر صاحب هذا المستند قبل الرفع",
};

export async function uploadRequestDocument(req, res, next) {
  try {
    const parsed = uploadContactRequestDocumentSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ success: false, message: "بيانات المستند غير صحيحة", errors: parsed.error.flatten() });
    if (!req.file) return res.status(400).json({ success: false, message: "الملف مطلوب" });
    const result = await uploadMyRequestDocument(req.customer.id, req.params.id, { label: parsed.data.label, file: req.file, requirementId: parsed.data.requirementId, travelerId: parsed.data.travelerId, quality: parsed.data.quality });
    if (result.refusal) return sendRefusal(res, result.refusal);
    if (result.error === "NOT_FOUND") return res.status(404).json({ success: false, message: "الطلب غير موجود" });
    if (result.error) return res.status(400).json({ success: false, code: result.error, message: UPLOAD_ERROR_MESSAGES_AR[result.error] || "تعذر رفع المستند", details: result.details });
    return res.status(201).json({ success: true, data: result.document });
  } catch (error) { next(error); }
}

export async function downloadRequestDeliverable(req, res, next) {
  try {
    const file = await getMyRequestDeliverableFile(req.customer.id, req.params.id, req.params.deliverableId);
    if (!file) return res.status(404).json({ success: false, message: "الملف غير موجود" });
    return res.sendFile(file.absolutePath, { headers: { "Content-Type": file.mimeType } });
  } catch (error) { next(error); }
}

export async function getNotifications(req, res, next) {
  try {
    const result = await listMyNotifications(req.customer.id, parsePagination(req.query));
    return res.status(200).json({ success: true, ...result });
  } catch (error) { next(error); }
}

export async function readNotification(req, res, next) {
  try {
    const notification = await markMyNotificationRead(req.customer.id, req.params.id);
    if (!notification) return res.status(404).json({ success: false, message: "الإشعار غير موجود" });
    return res.status(200).json({ success: true, data: notification });
  } catch (error) { next(error); }
}

export async function getDocuments(req, res, next) {
  try {
    const documents = await listMyDocuments(req.customer.id);
    return res.status(200).json({ success: true, data: documents });
  } catch (error) {
    next(error);
  }
}

export async function getCoupons(req, res, next) {
  try {
    const data = await listMyCoupons(req.customer.id);
    return res.status(200).json({ success: true, data });
  } catch (error) {
    next(error);
  }
}

export async function storeSelfOrder(req, res, next) {
  try {
    const parsed = createSelfOrderSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ success: false, message: "بيانات غير صحيحة", errors: parsed.error.flatten() });

    // Only the approved services accept new applications (service-scope/intake-scope.js).
    if (await newApplicationRefusal(parsed.data)) {
      return res.status(403).json({ success: false, code: "SERVICE_NOT_OFFERED", message: SERVICE_NOT_OFFERED_MESSAGE });
    }
    const result = await createSelfOrder(req.customer.id, parsed.data);
    if (result.error === "FEATURE_DISABLED") return res.status(403).json({ success: false, code: "FEATURE_DISABLED", message: "هذه الخدمة غير متاحة للطلب حاليًا." });
    if (result.error === "CATALOG_CHANGED") return res.status(409).json({
      success: false, code: result.error, errors: { code: result.error },
      message: "تغيرت بيانات الخدمة. حدّث الصفحة وراجع السعر قبل المحاولة مجددًا.",
    });
    if (result.error === "SERVICE_REQUIRES_INTAKE") return res.status(409).json({
      success: false, code: result.error, errors: { code: result.error }, details: result.details,
      message: "هذه الخدمة تتطلب التقديم عبر نموذجها ومراجعة السعر من الوكالة قبل تأكيد الطلب.",
    });
    if (result.error === "SERVICE_NOT_FOUND") return res.status(404).json({ success: false, message: "الخدمة غير متاحة" });
    if (result.error === "VISA_TYPE_NOT_FOUND") return res.status(404).json({ success: false, message: "نوع التأشيرة غير متاح لهذه الخدمة" });
    if (result.error === "COUPON_ERROR") return res.status(400).json({ success: false, message: result.message });

    logActivity({ action: "CUSTOMER_ORDER_CREATED", entity: "Order", entityId: result.order.id, req });
    return res.status(201).json({ success: true, message: "تم إنشاء الطلب بنجاح", data: result.order });
  } catch (error) {
    next(error);
  }
}
