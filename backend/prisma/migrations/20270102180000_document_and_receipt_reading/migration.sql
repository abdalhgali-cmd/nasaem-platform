-- Additive only.
-- documentCheck: what kind of document an uploaded photo looks like (never
-- its text). receiptReading: the reference and amount read from a transfer
-- receipt. contentSha256: the same receipt file presented for two requests.
ALTER TABLE "ContactRequestDocument" ADD COLUMN "documentCheck" JSONB;
ALTER TABLE "ContactRequestDocument" ADD COLUMN "receiptReading" JSONB;
ALTER TABLE "ContactRequestDocument" ADD COLUMN "contentSha256" TEXT;
CREATE INDEX "ContactRequestDocument_contentSha256_idx" ON "ContactRequestDocument"("contentSha256");
