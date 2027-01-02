// The one list of bank transfers presented to the agency, whatever they pay
// for: receipts of requests and payments of orders, with their reference, the
// amount owed, what the picture says, and every other place the same transfer
// was presented. Derived from the records themselves, so it cannot disagree
// with them; the rule that stops a second use is applied when a payment is
// confirmed (transfer-reference.js). Read only.
import prisma from "../../config/database.js";
import { buildPaginationMeta } from "../../utils/pagination.js";

export const TRANSFER_STATUS = Object.freeze({ UNDER_REVIEW: "قيد المراجعة", CONFIRMED: "مؤكد", REJECTED: "مرفوض" });
const normalized = (column) => `upper(regexp_replace(coalesce(${column}, ''), '[^A-Za-z0-9]', '', 'g'))`;

// $1 organization. One row per receipt or order payment.
const LEDGER = `
  SELECT 'CONTACT_REQUEST' AS source, d.id, d."contactRequestId" AS "parentId", right(d."contactRequestId", 8) AS number, r.name AS customer, r.service,
    d."transferReference" AS reference, d."contentSha256" AS file,
    d."paymentSettlement"->>'payAmount' AS amount, d."paymentSettlement"->>'payCurrency' AS currency, d."settlementAccountId" AS account,
    coalesce(d."paymentSettlement"->'account'->>'bankName', '') AS bank, d."receiptReading" AS reading,
    CASE d.status WHEN 'ACCEPTED' THEN 'CONFIRMED' WHEN 'REJECTED' THEN 'REJECTED' ELSE 'UNDER_REVIEW' END AS status, d."createdAt"
  FROM "ContactRequestDocument" d JOIN "ContactRequest" r ON r.id = d."contactRequestId"
  WHERE r."organizationId" = $1 AND d.classification = 'FINANCIAL_DOCUMENT'
  UNION ALL
  SELECT 'ORDER', p.id, p."orderId", o."orderNumber", c."fullName", NULL,
    nullif(${normalized('p."referenceNumber"')}, ''), NULL, p.amount::text, p.currency::text, NULL, '', NULL,
    CASE WHEN p."reviewStatus" = 'REJECTED' THEN 'REJECTED' WHEN p.status = 'PAID' THEN 'CONFIRMED' ELSE 'UNDER_REVIEW' END, p."createdAt"
  FROM "Payment" p JOIN "Order" o ON o.id = p."orderId" LEFT JOIN "Customer" c ON c.id = o."customerId"
  WHERE o."organizationId" = $1 AND p.kind = 'PAYMENT'`;

// Another live presentation of the same reference or the same file.
const SAME = `b.status <> 'REJECTED' AND a.status <> 'REJECTED' AND (b.source, b."parentId") <> (a.source, a."parentId") AND (b.reference = a.reference OR b.file = a.file)`;

export async function listTransfers({ organizationId, status, search, duplicatesOnly = false, page = 1, limit = 30 }) {
  const term = search ? `%${String(search).replace(/[\\%_]/g, "\\$&")}%` : null;
  const reference = search ? String(search).toUpperCase().replace(/[^A-Z0-9]/g, "") : "";
  const filter = `($2::text IS NULL OR a.status = $2)
    AND ($3::text IS NULL OR a.customer ILIKE $3 OR a.number ILIKE $3 OR ($4 <> '' AND a.reference LIKE '%' || $4 || '%'))
    AND (NOT $5::boolean OR EXISTS (SELECT 1 FROM ledger b WHERE ${SAME}))`;
  const values = [organizationId, status || null, term, reference, duplicatesOnly];
  const [rows, [{ total }]] = await Promise.all([
    prisma.$queryRawUnsafe(`WITH ledger AS MATERIALIZED (${LEDGER}), page AS (SELECT * FROM ledger a WHERE ${filter} ORDER BY a."createdAt" DESC, a.id LIMIT ${Number(limit)} OFFSET ${(Number(page) - 1) * Number(limit)})
      SELECT a.*, coalesce((SELECT jsonb_agg(jsonb_build_object('source', b.source, 'parentId', b."parentId", 'number', b.number, 'status', b.status, 'sameFile', coalesce(b.file = a.file, false))) FROM ledger b WHERE ${SAME}), '[]'::jsonb) AS "usedElsewhere"
      FROM page a ORDER BY a."createdAt" DESC, a.id`, ...values),
    prisma.$queryRawUnsafe(`WITH ledger AS MATERIALIZED (${LEDGER}) SELECT count(*)::int AS total FROM ledger a WHERE ${filter}`, ...values),
  ]);
  return { data: rows.map(({ file, account, ...row }) => ({ ...row, statusLabel: TRANSFER_STATUS[row.status] })), meta: buildPaginationMeta(page, limit, total) };
}
