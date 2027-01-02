// What a transfer receipt's picture says: its bank reference and its amount.
// A help for the reviewer and for finding a transfer presented twice. It is
// never proof that money arrived: nothing here confirms, rejects or moves a
// payment; finance checks the bank statement (confirmContactRequestPayment).
import fs from "fs/promises";
import prisma from "../../config/database.js";
import { resolveStoredUploadPath } from "../../config/uploadRoot.js";
import { money, sameMoney } from "../../utils/money.js";
import { readImageText } from "../document-recognition/text-reader.js";
import { normalizeTransferReference } from "./transfer-reference.js";

const REFERENCE_LABEL = /(?:رقم\s*(?:ال)?(?:عملية|معاملة|مرجع|مرجعي|اشعار|حوالة|تحويل|تحويلة)|الرقم\s*المرجعي|المرجع|transaction\s*(?:id|no|number|ref(?:erence)?)|trans(?:fer)?\s*(?:id|no|ref(?:erence)?)|trx\s*(?:id|no)?|reference(?:\s*(?:id|no|number))?|ref\.?\s*(?:id|no|number)?|rrn|utr)\b/iu;
const AMOUNT_LABEL = /(?:المبلغ|القيمة|amount|total)/iu;
const AMOUNT = /\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?/;
const CURRENCIES = [["SAR", /\bSAR\b|ريال/i], ["SDG", /\bSDG\b|جنيه\s*سوداني/i], ["USD", /\bUSD\b|دولار/i], ["EGP", /\bEGP\b|جنيه\s*مصري/i], ["AED", /\bAED\b|درهم/i]];

const plain = (text) => String(text || "")
  .replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "")
  .replace(/[٠-٩۰-۹]/g, (d) => String((d.charCodeAt(0) & 0xf) % 10))
  .replace(/٬/g, ",").replace(/٫/g, ".").replace(/[أإآ]/g, "ا").replace(/ـ/g, "");

// \b does not work after an Arabic letter, so labels are matched on a copy
// where every Arabic word is followed by a boundary.
const find = (label, line) => new RegExp(label.source.replace(/\\b$/, "(?![\\p{L}])"), label.flags).exec(line);

// The value beside its label, on either side of it, or alone on the next line.
function valueNear(lines, label, pick) {
  for (let i = 0; i < lines.length; i += 1) {
    const match = find(label, lines[i]);
    if (!match) continue;
    for (const part of [lines[i].slice(match.index + match[0].length), lines[i].slice(0, match.index), lines[i + 1] || ""]) {
      const value = pick(part);
      if (value) return { value, line: `${lines[i]} ${lines[i + 1] || ""}` };
    }
  }
  return null;
}

const pickReference = (part) => {
  for (const token of part.match(/[A-Za-z0-9][A-Za-z0-9/-]{5,39}/g) || []) {
    // A date or an amount is not a reference, nor is a word.
    if (/^\d{1,4}[-/]\d{1,2}[-/]\d{1,4}$/.test(token) || (token.match(/\d/g) || []).length < 4) continue;
    return normalizeTransferReference(token);
  }
  return null;
};
const pickAmount = (part) => {
  const found = AMOUNT.exec(part.replace(/\d{1,4}[-/]\d{1,2}[-/]\d{1,4}/g, " "));
  const value = found?.[0].replace(/,/g, "");
  return value && Number(value) > 0 && value.length <= 15 ? value : null;
};

/** { reference, amount, currency } printed on a receipt; null for what is not clearly labelled. */
export function parseReceiptText(rawText) {
  const text = plain(rawText);
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const amount = valueNear(lines, AMOUNT_LABEL, pickAmount);
  const currency = CURRENCIES.find(([, pattern]) => pattern.test(amount?.line || ""))?.[0] ?? CURRENCIES.find(([, pattern]) => pattern.test(text))?.[0] ?? null;
  return { reference: valueNear(lines, REFERENCE_LABEL, pickReference)?.value ?? null, amount: amount ? String(money(amount.value)) : null, currency };
}

/** The amount on the receipt against the accepted price: MATCH | DIFFERENT | UNREAD. */
export function compareAmount(read, settlement) {
  if (!read.amount || settlement?.payAmount == null) return "UNREAD";
  if (read.currency && settlement.payCurrency && read.currency !== settlement.payCurrency) return "DIFFERENT";
  return sameMoney(read.amount, settlement.payAmount) ? "MATCH" : "DIFFERENT";
}

/** What an upload starts with: pictures wait for their reading, a PDF is read by a person. */
export const initialReading = (mimeType) => ({ status: String(mimeType || "").startsWith("image/") ? "PENDING" : "NOT_READABLE" });

/**
 * Reads one stored receipt and keeps the result with it. A reference the
 * customer did not type is filled from the picture, so the same transfer is
 * found wherever it was presented, even when the payment was confirmed before
 * the reading ended. Never throws.
 */
export async function readReceipt(documentId, { read = readImageText } = {}) {
  const document = await prisma.contactRequestDocument.findUnique({ where: { id: documentId } });
  if (!document || document.receiptReading?.status !== "PENDING") return null;
  const attempts = (document.receiptReading.attempts || 0) + 1;
  let receiptReading;
  try {
    const { text } = await read(await fs.readFile(resolveStoredUploadPath(document.storagePath)));
    const values = parseReceiptText(text);
    receiptReading = { status: values.reference || values.amount ? "READ" : "NOT_READABLE", ...values, amountCheck: compareAmount(values, document.paymentSettlement) };
  } catch (error) {
    console.error("[receipt-reading] not read", error?.code || error?.message);
    receiptReading = { status: attempts >= 3 ? "NOT_READABLE" : "PENDING", attempts };
  }
  await prisma.contactRequestDocument.updateMany({ where: { id: documentId }, data: { receiptReading } });
  if (receiptReading.reference) {
    await prisma.contactRequestDocument.updateMany({ where: { id: documentId, transferReference: null, status: { not: "REJECTED" } }, data: { transferReference: receiptReading.reference } });
  }
  return receiptReading;
}

/** Worker: receipts whose reading was interrupted (a restart, a busy reader). */
export async function readPendingReceipts({ now = new Date(), limit = 5 } = {}) {
  const rows = await prisma.contactRequestDocument.findMany({
    where: { classification: "FINANCIAL_DOCUMENT", status: "PENDING", createdAt: { lt: new Date(now - 60_000) }, receiptReading: { path: ["status"], equals: "PENDING" } },
    select: { id: true }, orderBy: { createdAt: "asc" }, take: limit,
  });
  for (const row of rows) await readReceipt(row.id);
  return rows.length;
}
