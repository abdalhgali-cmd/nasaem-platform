-- Additive only: historical/staff orders keep NULL identities.
ALTER TABLE "Order" ADD COLUMN "selfSubmissionKey" TEXT,
                    ADD COLUMN "selfSubmissionFingerprint" TEXT;
CREATE UNIQUE INDEX "Order_customerId_selfSubmissionKey_key"
ON "Order"("customerId", "selfSubmissionKey");
