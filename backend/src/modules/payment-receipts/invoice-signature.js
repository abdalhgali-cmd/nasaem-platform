// The authorised signature printed on invoices. It is only ever an image an
// administrator uploaded; without one the invoice shows an empty signature
// line. The file is private (never a public site asset) and an invoice that
// was already issued keeps the signature it was issued with.
import fs from "fs";
import path from "path";
import { z } from "zod";
import { resolveStoredUploadPath, resolveUploadPath } from "../../config/uploadRoot.js";
import { detectMimeTypeFromSignature } from "../../middleware/upload.middleware.js";
import { defineJsonSetting } from "../../utils/json-setting.js";

const setting = defineJsonSetting({
  name: "invoice.signature",
  auditAction: "INVOICE_SIGNATURE_UPDATED",
  defaults: { path: null, signerName: null },
  schema: z.object({ path: z.string().max(300).nullable(), signerName: z.string().trim().max(120).nullable() }).strict(),
});
const DIRECTORY = "invoice-signatures";
const MAX_BYTES = 1024 * 1024;

export async function readSignature(organizationId) {
  const value = await setting.read(organizationId);
  const absolute = value.path ? resolveStoredUploadPath(value.path) : null;
  const image = absolute && fs.existsSync(absolute) ? absolute : null;
  return { image, signerName: image ? value.signerName : null };
}

export async function saveSignature(organizationId, { file, signerName }, userId) {
  const buffer = file?.buffer;
  const mime = buffer ? detectMimeTypeFromSignature(buffer) : null;
  if (!["image/png", "image/jpeg"].includes(mime) || buffer.length > MAX_BYTES) return { error: "SIGNATURE_INVALID", message: "ارفع صورة التوقيع بصيغة PNG أو JPG وبحجم لا يتجاوز 1 ميغابايت." };
  if (!String(signerName || "").trim()) return { error: "SIGNER_REQUIRED", message: "اكتب اسم صاحب التوقيع المعتمد." };
  const directory = resolveUploadPath(DIRECTORY);
  fs.mkdirSync(directory, { recursive: true });
  const name = `${organizationId}-${Date.now()}.${mime === "image/png" ? "png" : "jpg"}`;
  fs.writeFileSync(path.join(directory, name), buffer);
  return setting.save({ path: path.posix.join(DIRECTORY, name), signerName: String(signerName).trim() }, { userId, organizationId });
}

export const removeSignature = (organizationId, userId) => setting.save({ path: null, signerName: null }, { userId, organizationId });
