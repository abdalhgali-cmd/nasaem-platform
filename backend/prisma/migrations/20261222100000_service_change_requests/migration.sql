-- Additive: change requests on a request in progress. No existing row changes.
CREATE TABLE "ServiceChangeRequest" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "contactRequestId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'CHANGE_REQUESTED',
    "source" TEXT NOT NULL DEFAULT 'CUSTOMER',
    "requested" JSONB NOT NULL,
    "original" JSONB NOT NULL,
    "travelerIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "reason" TEXT,
    "reviewNote" TEXT,
    "feeAmount" DECIMAL(12,2),
    "feeCurrency" TEXT,
    "requestedByUserId" TEXT,
    "reviewedByUserId" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "idempotencyKey" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ServiceChangeRequest_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ServiceChangeRequest_fee_check" CHECK ("feeAmount" IS NULL OR ("feeAmount" >= 0 AND "feeCurrency" IS NOT NULL))
);
CREATE UNIQUE INDEX "ServiceChangeRequest_idempotencyKey_key" ON "ServiceChangeRequest"("idempotencyKey");
CREATE INDEX "ServiceChangeRequest_contactRequestId_idx" ON "ServiceChangeRequest"("contactRequestId");
CREATE INDEX "ServiceChangeRequest_organizationId_status_createdAt_idx" ON "ServiceChangeRequest"("organizationId", "status", "createdAt");
-- One open change of a kind per request, whatever the number of workers.
CREATE UNIQUE INDEX "ServiceChangeRequest_one_open_per_kind" ON "ServiceChangeRequest"("contactRequestId", "kind")
  WHERE "status" IN ('CHANGE_REQUESTED', 'UNDER_REVIEW', 'NEEDS_MANUAL_REVIEW', 'AGENCY_APPROVED', 'RESUBMITTED');
ALTER TABLE "ServiceChangeRequest" ADD CONSTRAINT "ServiceChangeRequest_contactRequestId_fkey" FOREIGN KEY ("contactRequestId") REFERENCES "ContactRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;
