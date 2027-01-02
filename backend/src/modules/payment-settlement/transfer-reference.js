import prismaPackage from "@prisma/client";

const { Prisma } = prismaPackage;
const prismaSql = Prisma.sql;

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

// The bank operation's identity is its normalized reference on the account
// it was paid into (owner review 2026-12-14). Every presentation of the same
// reference elsewhere in the organization — any service, any account — is
// found, and split in two:
//   exact      another request's receipt, same reference, same account: the
//              same transfer counted twice. Only an administrator may confirm
//              anyway, with a reason.
//              The very same file for another request counts as exact too.
//   ambiguous  the same reference on another (or no) account, or on an order
//              payment (flights, hotels …): it may be a different bank
//              operation, so a person must check the bank statement and write
//              what they found before confirming (accountant or administrator).
// Rejected receipts and payments and refunds are ignored. Never across
// organizations.
export async function classifyTransferReference(db, { contactRequestId, organizationId, settlementAccountId, transferReference, contentSha256 = null }) {
  if (!transferReference && !contentSha256) return { exact: [], ambiguous: [] };
  const receipts = await db.contactRequestDocument.findMany({
    where: {
      OR: [...(transferReference ? [{ transferReference }] : []), ...(contentSha256 ? [{ contentSha256 }] : [])],
      classification: "FINANCIAL_DOCUMENT",
      contactRequestId: { not: contactRequestId },
      status: { not: "REJECTED" },
      ...(organizationId ? { contactRequest: { organizationId } } : {}),
    },
    select: { id: true, contactRequestId: true, status: true, settlementAccountId: true, contentSha256: true, contactRequest: { select: { paymentStatus: true, organizationId: true } } },
    orderBy: { createdAt: "asc" },
  });
  const exact = [];
  const ambiguous = [];
  for (const row of receipts) {
    const match = {
      source: "CONTACT_REQUEST",
      documentId: row.id,
      contactRequestId: row.contactRequestId,
      reference: String(row.contactRequestId).slice(-8).toUpperCase(),
      receiptStatus: row.status,
      paymentStatus: row.contactRequest?.paymentStatus ?? null,
      sameAccount: Boolean(settlementAccountId) && row.settlementAccountId === settlementAccountId,
    };
    match.sameFile = Boolean(contentSha256) && row.contentSha256 === contentSha256;
    (match.sameAccount || match.sameFile ? exact : ambiguous).push(match);
  }
  if (!transferReference) return { exact, ambiguous };
  // Order payments keep the reference as typed: compared after the same
  // normalization (letters and digits, upper-case).
  const payments = await db.$queryRaw`
    SELECT p.id, p."orderId", p.status::text AS status, p."reviewStatus"::text AS "reviewStatus"
    FROM "Payment" p JOIN "Order" o ON o.id = p."orderId"
    WHERE p."referenceNumber" IS NOT NULL
      AND upper(regexp_replace(p."referenceNumber", '[^A-Za-z0-9]', '', 'g')) = ${transferReference}
      AND p.kind = 'PAYMENT'
      AND (p."reviewStatus" IS NULL OR p."reviewStatus" <> 'REJECTED')
      ${organizationId ? prismaSql`AND o."organizationId" = ${organizationId}` : prismaSql``}
    ORDER BY p."createdAt" ASC`;
  for (const row of payments) {
    ambiguous.push({ source: "ORDER_PAYMENT", paymentId: row.id, orderId: row.orderId, reference: String(row.orderId).slice(-8).toUpperCase(), paymentStatus: row.status, receiptStatus: row.reviewStatus || null, sameAccount: false });
  }
  return { exact, ambiguous };
}

/** Exact duplicates only (kept for callers that need the original rule). */
export async function findDuplicateReferences(db, args) {
  return (await classifyTransferReference(db, args)).exact;
}
