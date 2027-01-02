-- Request-event WhatsApp messages through the existing delivery record, and
-- the provider's delivery status. Additive: nullable columns and an index.
ALTER TABLE "CustomerMessageDelivery" ADD COLUMN "body" TEXT,
ADD COLUMN "deliveryStatus" TEXT,
ADD COLUMN "deliveredAt" TIMESTAMP(3);
CREATE INDEX "CustomerMessageDelivery_providerMessageId_idx" ON "CustomerMessageDelivery"("providerMessageId");
