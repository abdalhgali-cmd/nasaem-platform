// The bank reference of a transfer receipt (owner brief 2026-12-13, phase 5).
// Normalized so «ab-12 34» and «AB1234» are the same transfer. A receipt is a
// claim to verify, never proof the money arrived: the accountant still
// reviews it, and the same reference on another request's receipt into the
// same account blocks confirmation until an administrator overrides it.

const ARABIC_DIGITS = /[٠-٩۰-۹]/g;

/** Normalized reference (A–Z, 0–9, 4–40 characters), or null. */
export function normalizeTransferReference(value) {
  if (value === undefined || value === null) return null;
  const text = String(value)
    .replace(ARABIC_DIGITS, (d) => String((d.charCodeAt(0) & 0xf) % 10))
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
  return text.length >= 4 && text.length <= 40 ? text : null;
}

/** Other requests' receipts presenting the same transfer (excluding rejected ones). */
export async function findDuplicateReferences(db, { contactRequestId, settlementAccountId, transferReference }) {
  if (!transferReference) return [];
  const rows = await db.contactRequestDocument.findMany({
    where: {
      transferReference,
      settlementAccountId: settlementAccountId ?? null,
      classification: "FINANCIAL_DOCUMENT",
      contactRequestId: { not: contactRequestId },
      status: { not: "REJECTED" },
    },
    select: { id: true, contactRequestId: true, status: true, createdAt: true, contactRequest: { select: { paymentStatus: true, organizationId: true } } },
    orderBy: { createdAt: "asc" },
  });
  return rows.map((row) => ({
    documentId: row.id,
    contactRequestId: row.contactRequestId,
    reference: String(row.contactRequestId).slice(-8).toUpperCase(),
    receiptStatus: row.status,
    paymentStatus: row.contactRequest?.paymentStatus ?? null,
    organizationId: row.contactRequest?.organizationId ?? null,
  }));
}
