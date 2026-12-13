-- Refunds recorded against a confirmed contact-request payment (manual: the
-- agency returns the money by hand; nothing here moves money). Additive.
CREATE TABLE "ContactRequestRefund" (
    "id" TEXT NOT NULL,
    "contactRequestId" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "currency" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "method" TEXT NOT NULL DEFAULT 'MANUAL',
    "recordedByUserId" TEXT,
    "idempotencyKey" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ContactRequestRefund_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ContactRequestRefund_idempotencyKey_key" ON "ContactRequestRefund"("idempotencyKey");
CREATE INDEX "ContactRequestRefund_contactRequestId_idx" ON "ContactRequestRefund"("contactRequestId");
ALTER TABLE "ContactRequestRefund" ADD CONSTRAINT "ContactRequestRefund_contactRequestId_fkey" FOREIGN KEY ("contactRequestId") REFERENCES "ContactRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;
