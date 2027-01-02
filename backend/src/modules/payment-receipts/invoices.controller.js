// Issued invoices for finance (list, file, corrected copy), the authorised
// signature, and the invoice of an order's payment for staff and its customer.
import multer from "multer";
import { z } from "zod";
import prisma from "../../config/database.js";
import { parsePagination } from "../../utils/pagination.js";
import { correctReceipt, generatePaymentReceiptPdf, generateReceiptPdf, getPaymentReceiptFile, getReceiptFileById, listReceipts } from "./payment-receipts.service.js";
import { readSignature, removeSignature, saveSignature } from "./invoice-signature.js";

const correctionBody = z.object({ customerName: z.string().trim().min(2).max(200).optional(), serviceName: z.string().trim().min(2).max(200).optional(), reason: z.string().trim().min(5, "اكتب سبب التصحيح (5 أحرف على الأقل).").max(300) }).strict();
const NOT_READY = { success: false, code: "RECEIPT_NOT_READY", message: "الفاتورة غير جاهزة بعد. أعد المحاولة بعد قليل." };
const NOT_FOUND = { success: false, message: "الفاتورة غير موجودة." };

function send(res, file) {
  if (!file) return res.status(404).json(NOT_READY);
  return res.download(file.absolutePath, file.fileName, { headers: { "Content-Type": "application/pdf" } });
}

export async function getInvoices(req, res, next) {
  try {
    const result = await listReceipts({ organizationId: req.user.organizationId, search: String(req.query.search || "").trim().slice(0, 80) || undefined, ...parsePagination(req.query) });
    return res.json({ success: true, ...result });
  } catch (error) {
    next(error);
  }
}

export async function downloadInvoice(req, res, next) {
  try {
    const receipt = await prisma.paymentReceipt.findFirst({ where: { id: req.params.id, organizationId: req.user.organizationId } });
    if (!receipt) return res.status(404).json(NOT_FOUND);
    if (receipt.pdfStatus !== "READY") await (receipt.contactRequestId ? generateReceiptPdf(receipt.contactRequestId) : generatePaymentReceiptPdf(receipt.paymentId));
    return send(res, await getReceiptFileById(receipt.id, { original: req.query.original === "true" }));
  } catch (error) {
    next(error);
  }
}

export async function postCorrection(req, res, next) {
  try {
    const parsed = correctionBody.safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ success: false, code: "VALIDATION_ERROR", message: parsed.error.issues[0]?.message || "راجع بيانات التصحيح. المبلغ لا يُصحَّح هنا.", errors: parsed.error.flatten() });
    const result = await correctReceipt(req.params.id, req.user.organizationId, parsed.data, req.user.id);
    if (result.error === "NOT_FOUND") return res.status(404).json(NOT_FOUND);
    if (result.error) return res.status(409).json(result.error === "RECEIPT_NOT_READY" ? NOT_READY : { success: false, code: result.error, message: "لا يوجد تغيير لتصحيحه." });
    const { storagePath, ...correction } = result.correction;
    return res.status(201).json({ success: true, data: correction });
  } catch (error) {
    next(error);
  }
}

const signatureUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 1024 * 1024, files: 1 } }).single("file");
export function uploadSignature(req, res, next) {
  signatureUpload(req, res, (error) => (error ? res.status(400).json({ success: false, code: "SIGNATURE_INVALID", message: "تعذّر رفع صورة التوقيع. الحد الأقصى 1 ميغابايت." }) : next()));
}
const signatureView = ({ image, signerName }) => ({ uploaded: Boolean(image), signerName });

export async function getSignature(req, res, next) {
  try {
    return res.json({ success: true, data: signatureView(await readSignature(req.user.organizationId)) });
  } catch (error) {
    next(error);
  }
}
export async function putSignature(req, res, next) {
  try {
    const result = await saveSignature(req.user.organizationId, { file: req.file, signerName: req.body?.signerName }, req.user.id);
    if (result.error) return res.status(400).json({ success: false, code: result.error, message: result.message || "تعذّر حفظ التوقيع." });
    return res.json({ success: true, data: signatureView(await readSignature(req.user.organizationId)) });
  } catch (error) {
    next(error);
  }
}
export async function deleteSignature(req, res, next) {
  try {
    await removeSignature(req.user.organizationId, req.user.id);
    return res.json({ success: true, data: { uploaded: false, signerName: null } });
  } catch (error) {
    next(error);
  }
}

async function sendPaymentInvoice(res, paymentId) {
  await generatePaymentReceiptPdf(paymentId);
  return send(res, await getPaymentReceiptFile(paymentId));
}
export async function downloadPaymentInvoice(req, res, next) {
  try {
    const payment = await prisma.payment.findFirst({ where: { id: req.params.id, order: { organizationId: req.user.organizationId } }, select: { id: true } });
    if (!payment) return res.status(404).json(NOT_FOUND);
    return sendPaymentInvoice(res, payment.id);
  } catch (error) {
    next(error);
  }
}
/** The customer's own order: its latest invoiced payment. */
export async function downloadMyOrderInvoice(req, res, next) {
  try {
    const receipt = await prisma.paymentReceipt.findFirst({ where: { payment: { orderId: req.params.id, order: { customerId: req.customer.id } } }, orderBy: { createdAt: "desc" }, select: { paymentId: true } });
    if (!receipt) return res.status(404).json({ success: false, code: "RECEIPT_NOT_READY", message: "لا توجد فاتورة لهذا الطلب بعد." });
    return sendPaymentInvoice(res, receipt.paymentId);
  } catch (error) {
    next(error);
  }
}
