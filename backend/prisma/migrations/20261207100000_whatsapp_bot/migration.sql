-- «نسيم» WhatsApp assistant: four new tables, nothing existing changes (additive; older builds ignore them).
-- CreateTable
CREATE TABLE "WaConversation" (
    "id" TEXT NOT NULL,
    "waId" TEXT NOT NULL,
    "displayName" TEXT,
    "customerId" TEXT,
    "mode" TEXT NOT NULL DEFAULT 'BOT',
    "assignedUserId" TEXT,
    "handoffReason" TEXT,
    "handoffAt" TIMESTAMP(3),
    "needsAttention" BOOLEAN NOT NULL DEFAULT false,
    "slots" JSONB,
    "lastInboundAt" TIMESTAMP(3),
    "lastMessageAt" TIMESTAMP(3),
    "lockedUntil" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WaConversation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WaMessage" (
    "id" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "direction" TEXT NOT NULL,
    "author" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'TEXT',
    "waMessageId" TEXT,
    "body" TEXT,
    "transcript" TEXT,
    "mediaId" TEXT,
    "status" TEXT NOT NULL,
    "intent" TEXT,
    "botReplyForId" TEXT,
    "staffUserId" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMP(3),
    "error" TEXT,
    "meta" JSONB,
    "sentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WaMessage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SupplierFare" (
    "id" TEXT NOT NULL,
    "quoteKey" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "account" TEXT NOT NULL,
    "airlineCode" TEXT NOT NULL,
    "origin" TEXT NOT NULL,
    "destination" TEXT NOT NULL,
    "departDate" DATE NOT NULL,
    "flightNumber" TEXT,
    "cabin" TEXT,
    "baseAmount" DECIMAL(14,2),
    "taxAmount" DECIMAL(14,2),
    "totalAmount" DECIMAL(14,2) NOT NULL,
    "netAmount" DECIMAL(14,2),
    "currency" TEXT NOT NULL,
    "seatsAvailable" INTEGER,
    "available" BOOLEAN NOT NULL DEFAULT true,
    "observedAt" TIMESTAMP(3) NOT NULL,
    "raw" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SupplierFare_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BotMarginRule" (
    "id" TEXT NOT NULL,
    "service" TEXT NOT NULL DEFAULT 'FLIGHT',
    "airlineCode" TEXT,
    "origin" TEXT,
    "destination" TEXT,
    "marginPercent" DECIMAL(6,2) NOT NULL,
    "minMarginSdg" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "roundToSdg" INTEGER NOT NULL DEFAULT 1000,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BotMarginRule_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "WaConversation_waId_key" ON "WaConversation"("waId");

-- CreateIndex
CREATE INDEX "WaConversation_mode_idx" ON "WaConversation"("mode");

-- CreateIndex
CREATE INDEX "WaConversation_lastMessageAt_idx" ON "WaConversation"("lastMessageAt");

-- CreateIndex
CREATE UNIQUE INDEX "WaMessage_waMessageId_key" ON "WaMessage"("waMessageId");

-- CreateIndex
CREATE UNIQUE INDEX "WaMessage_botReplyForId_key" ON "WaMessage"("botReplyForId");

-- CreateIndex
CREATE INDEX "WaMessage_conversationId_createdAt_idx" ON "WaMessage"("conversationId", "createdAt");

-- CreateIndex
CREATE INDEX "WaMessage_direction_status_nextAttemptAt_idx" ON "WaMessage"("direction", "status", "nextAttemptAt");

-- CreateIndex
CREATE UNIQUE INDEX "SupplierFare_quoteKey_key" ON "SupplierFare"("quoteKey");

-- CreateIndex
CREATE INDEX "SupplierFare_origin_destination_departDate_idx" ON "SupplierFare"("origin", "destination", "departDate");

-- CreateIndex
CREATE INDEX "SupplierFare_observedAt_idx" ON "SupplierFare"("observedAt");

-- CreateIndex
CREATE INDEX "BotMarginRule_service_active_idx" ON "BotMarginRule"("service", "active");

-- AddForeignKey
ALTER TABLE "WaMessage" ADD CONSTRAINT "WaMessage_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "WaConversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

