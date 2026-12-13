-- Transfer receipts: the bank reference the customer typed and the account it
-- was paid into, to detect one transfer presented for two requests. Additive.
ALTER TABLE "ContactRequestDocument" ADD COLUMN "transferReference" TEXT,
ADD COLUMN "settlementAccountId" TEXT;
CREATE INDEX "ContactRequestDocument_settlementAccountId_transferReference_idx" ON "ContactRequestDocument"("settlementAccountId", "transferReference");
