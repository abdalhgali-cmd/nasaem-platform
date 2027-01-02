-- «نسيم» learning centre: new tables only (additive, no existing data touched).

-- CreateTable
CREATE TABLE "BotLearningImport" (
    "id" TEXT NOT NULL,
    "fileNames" JSONB NOT NULL,
    "stats" JSONB,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

CONSTRAINT "BotLearningImport_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BotLearningConversation" (
    "id" TEXT NOT NULL,
    "importId" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "service" TEXT,
    "split" TEXT NOT NULL DEFAULT 'TRAIN',
    "messages" JSONB NOT NULL,
    "redactions" INTEGER NOT NULL DEFAULT 0,
    "startedAt" TIMESTAMP(3),
    "hash" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

CONSTRAINT "BotLearningConversation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BotLearningItem" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "service" TEXT,
    "question" TEXT,
    "answer" TEXT,
    "keywords" JSONB,
    "details" JSONB,
    "flags" JSONB,
    "historicalPrices" JSONB,
    "frequency" INTEGER NOT NULL DEFAULT 1,
    "source" TEXT NOT NULL DEFAULT 'IMPORT',
    "importId" TEXT,
    "appliedRef" TEXT,
    "createdById" TEXT,
    "reviewedById" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "reviewNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

CONSTRAINT "BotLearningItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BotReplyFeedback" (
    "id" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "rating" INTEGER NOT NULL,
    "correction" TEXT,
    "itemId" TEXT,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

CONSTRAINT "BotReplyFeedback_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BotKnowledgeRevision" (
    "id" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "value" TEXT NOT NULL,
    "userId" TEXT,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

CONSTRAINT "BotKnowledgeRevision_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BotEvalRun" (
    "id" TEXT NOT NULL,
    "mode" TEXT NOT NULL,
    "importId" TEXT,
    "total" INTEGER NOT NULL,
    "metrics" JSONB NOT NULL,
    "samples" JSONB,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

CONSTRAINT "BotEvalRun_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "BotLearningConversation_hash_key" ON "BotLearningConversation"("hash");

-- CreateIndex
CREATE INDEX "BotLearningConversation_importId_split_idx" ON "BotLearningConversation"("importId", "split");

-- CreateIndex
CREATE INDEX "BotLearningItem_status_kind_idx" ON "BotLearningItem"("status", "kind");

-- CreateIndex
CREATE INDEX "BotLearningItem_importId_idx" ON "BotLearningItem"("importId");

-- CreateIndex
CREATE INDEX "BotReplyFeedback_createdAt_idx" ON "BotReplyFeedback"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "BotReplyFeedback_messageId_userId_key" ON "BotReplyFeedback"("messageId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "BotKnowledgeRevision_version_key" ON "BotKnowledgeRevision"("version");

-- CreateIndex
CREATE INDEX "BotEvalRun_createdAt_idx" ON "BotEvalRun"("createdAt");

-- AddForeignKey
ALTER TABLE "BotLearningConversation" ADD CONSTRAINT "BotLearningConversation_importId_fkey" FOREIGN KEY ("importId") REFERENCES "BotLearningImport"("id") ON DELETE CASCADE ON UPDATE CASCADE;
