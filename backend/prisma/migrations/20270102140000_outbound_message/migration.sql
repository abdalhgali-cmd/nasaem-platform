-- Durable outbox for WhatsApp messages that are not about a ContactRequest
-- (order status, order payments, the staff alert for a new request). They
-- used to be sent fire-and-forget with no record (audit 2027-01-02, S-05).
CREATE TABLE "OutboundMessage" (
  "id" TEXT PRIMARY KEY,
  "organizationId" TEXT,
  "dedupeKey" TEXT NOT NULL,
  "topic" TEXT NOT NULL,
  "channel" TEXT NOT NULL DEFAULT 'WHATSAPP',
  "recipient" TEXT NOT NULL,
  "body" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'PENDING',
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "providerMessageId" TEXT,
  "lastError" TEXT,
  "lastAttemptAt" TIMESTAMP(3),
  "nextAttemptAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "OutboundMessage_dedupeKey_key" ON "OutboundMessage"("dedupeKey");
CREATE INDEX "OutboundMessage_status_nextAttemptAt_idx" ON "OutboundMessage"("status","nextAttemptAt");
CREATE INDEX "OutboundMessage_organizationId_status_idx" ON "OutboundMessage"("organizationId","status");
