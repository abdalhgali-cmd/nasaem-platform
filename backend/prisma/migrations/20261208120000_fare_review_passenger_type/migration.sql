-- Additive only (safe for rollback to older app code: new columns have defaults).
ALTER TABLE "SupplierFare" ADD COLUMN "passengerType" TEXT NOT NULL DEFAULT 'ADULT';
ALTER TABLE "SupplierFare" ADD COLUMN "reviewStatus" TEXT NOT NULL DEFAULT 'ACTIVE';
ALTER TABLE "SupplierFare" ADD COLUMN "reviewReason" TEXT;
ALTER TABLE "SupplierFare" ADD COLUMN "reviewedById" TEXT;
ALTER TABLE "SupplierFare" ADD COLUMN "reviewedAt" TIMESTAMP(3);
CREATE INDEX "SupplierFare_reviewStatus_idx" ON "SupplierFare"("reviewStatus");

ALTER TABLE "BotMarginRule" ADD COLUMN "passengerType" TEXT;
