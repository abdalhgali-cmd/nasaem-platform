-- Additive: staff-only price notes, itemised prices, invoices for order payments, invoice corrections, payment reconciliation and dated service prices. No existing row changes.

-- AlterTable
ALTER TABLE "ContactRequestOffer" ADD COLUMN     "internalNote" TEXT;

-- AlterTable
ALTER TABLE "Invoice" ADD COLUMN     "internalNote" TEXT,
ADD COLUMN     "lines" JSONB,
ADD COLUMN     "rateConfirmedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "PaymentReceipt" ADD COLUMN     "lines" JSONB,
ADD COLUMN     "orderReference" TEXT,
ADD COLUMN     "organizationId" TEXT,
ADD COLUMN     "paymentId" TEXT,
ALTER COLUMN "contactRequestId" DROP NOT NULL;

-- CreateTable
CREATE TABLE "PaymentReceiptCorrection" (
    "id" TEXT NOT NULL,
    "receiptId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "customerName" TEXT NOT NULL,
    "serviceName" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "createdByUserId" TEXT,
    "storagePath" TEXT,
    "sizeBytes" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PaymentReceiptCorrection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PaymentReconciliation" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "contactRequestId" TEXT NOT NULL,
    "documentId" TEXT,
    "kind" TEXT NOT NULL,
    "expectedAmount" DECIMAL(14,2) NOT NULL,
    "expectedCurrency" TEXT NOT NULL,
    "receivedAmount" DECIMAL(14,2),
    "receivedCurrency" TEXT,
    "note" TEXT,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "resolution" TEXT,
    "resolutionNote" TEXT,
    "openedByUserId" TEXT,
    "resolvedByUserId" TEXT,
    "resolvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PaymentReconciliation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ServicePrice" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "variant" TEXT NOT NULL DEFAULT '',
    "kind" TEXT NOT NULL DEFAULT 'PRICE',
    "label" TEXT,
    "amount" DECIMAL(12,2) NOT NULL,
    "currency" TEXT NOT NULL,
    "minAge" INTEGER,
    "maxAge" INTEGER,
    "supplierCost" DECIMAL(12,2),
    "supplierCurrency" TEXT,
    "terms" JSONB,
    "validFrom" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "validTo" TIMESTAMP(3),
    "createdByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ServicePrice_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PaymentReceiptCorrection_receiptId_version_key" ON "PaymentReceiptCorrection"("receiptId", "version");

-- CreateIndex
CREATE INDEX "PaymentReconciliation_contactRequestId_idx" ON "PaymentReconciliation"("contactRequestId");

-- CreateIndex
CREATE INDEX "PaymentReconciliation_organizationId_status_createdAt_idx" ON "PaymentReconciliation"("organizationId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "ServicePrice_organizationId_code_variant_validFrom_idx" ON "ServicePrice"("organizationId", "code", "variant", "validFrom");

-- CreateIndex
CREATE UNIQUE INDEX "PaymentReceipt_paymentId_key" ON "PaymentReceipt"("paymentId");

-- CreateIndex
CREATE INDEX "PaymentReceipt_organizationId_paidAt_idx" ON "PaymentReceipt"("organizationId", "paidAt");

-- AddForeignKey
ALTER TABLE "PaymentReceipt" ADD CONSTRAINT "PaymentReceipt_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "Payment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaymentReceiptCorrection" ADD CONSTRAINT "PaymentReceiptCorrection_receiptId_fkey" FOREIGN KEY ("receiptId") REFERENCES "PaymentReceipt"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaymentReconciliation" ADD CONSTRAINT "PaymentReconciliation_contactRequestId_fkey" FOREIGN KEY ("contactRequestId") REFERENCES "ContactRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Rules the schema cannot express.
ALTER TABLE "PaymentReceipt" ADD CONSTRAINT "PaymentReceipt_one_source_check" CHECK (("contactRequestId" IS NULL) <> ("paymentId" IS NULL));
ALTER TABLE "ServicePrice" ADD CONSTRAINT "ServicePrice_values_check" CHECK ("amount" >= 0 AND ("supplierCost" IS NULL OR "supplierCost" >= 0) AND ("minAge" IS NULL OR "minAge" >= 0) AND ("maxAge" IS NULL OR "minAge" IS NULL OR "maxAge" >= "minAge") AND ("validTo" IS NULL OR "validTo" >= "validFrom"));
CREATE UNIQUE INDEX "PaymentReconciliation_one_open_per_request" ON "PaymentReconciliation"("contactRequestId") WHERE "status" = 'OPEN';
