-- Service operations: working hours, department scope, financial authorization, free expediting, support conversations.

-- AlterTable
ALTER TABLE "ContactRequest" ADD COLUMN     "assignmentQueuedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "StaffDepartment" ADD COLUMN     "restrictToMembers" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "StaffDepartmentMember" ADD COLUMN     "maxOpenCases" INTEGER;

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "financeAccess" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "workSchedule" JSONB;

-- CreateTable
CREATE TABLE "RequestExpedite" (
    "id" TEXT NOT NULL,
    "contactRequestId" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "stage" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "note" TEXT,
    "previousPriority" TEXT NOT NULL,
    "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "handledAt" TIMESTAMP(3),
    "handledByUserId" TEXT,
    "handledNote" TEXT,

    CONSTRAINT "RequestExpedite_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SupportConversation" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "customerId" TEXT,
    "phoneNormalized" TEXT,
    "customerName" TEXT,
    "contactRequestId" TEXT,
    "departmentKey" TEXT NOT NULL DEFAULT 'SUPPORT',
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "mode" TEXT NOT NULL DEFAULT 'BOT',
    "assignedUserId" TEXT,
    "handoffReason" TEXT,
    "needsAttention" BOOLEAN NOT NULL DEFAULT false,
    "slots" JSONB,
    "customerReadAt" TIMESTAMP(3),
    "staffReadAt" TIMESTAMP(3),
    "lastMessageAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "rating" INTEGER,
    "ratingComment" TEXT,
    "ratedUserId" TEXT,
    "ratedAt" TIMESTAMP(3),
    "closedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SupportConversation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SupportMessage" (
    "id" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "author" TEXT NOT NULL,
    "staffUserId" TEXT,
    "kind" TEXT NOT NULL DEFAULT 'TEXT',
    "body" TEXT,
    "transcript" TEXT,
    "filePath" TEXT,
    "fileName" TEXT,
    "mimeType" TEXT,
    "sizeBytes" INTEGER,
    "clientKey" TEXT,
    "meta" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SupportMessage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "RequestExpedite_organizationId_status_requestedAt_idx" ON "RequestExpedite"("organizationId", "status", "requestedAt");

-- CreateIndex
CREATE UNIQUE INDEX "RequestExpedite_contactRequestId_stage_key" ON "RequestExpedite"("contactRequestId", "stage");

-- CreateIndex
CREATE INDEX "SupportConversation_customerId_lastMessageAt_idx" ON "SupportConversation"("customerId", "lastMessageAt");

-- CreateIndex
CREATE INDEX "SupportConversation_phoneNormalized_lastMessageAt_idx" ON "SupportConversation"("phoneNormalized", "lastMessageAt");

-- CreateIndex
CREATE INDEX "SupportConversation_organizationId_status_departmentKey_las_idx" ON "SupportConversation"("organizationId", "status", "departmentKey", "lastMessageAt");

-- CreateIndex
CREATE INDEX "SupportConversation_assignedUserId_status_idx" ON "SupportConversation"("assignedUserId", "status");

-- CreateIndex
CREATE INDEX "SupportConversation_contactRequestId_idx" ON "SupportConversation"("contactRequestId");

-- CreateIndex
CREATE INDEX "SupportMessage_conversationId_createdAt_idx" ON "SupportMessage"("conversationId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "SupportMessage_conversationId_clientKey_key" ON "SupportMessage"("conversationId", "clientKey");

-- AddForeignKey
ALTER TABLE "RequestExpedite" ADD CONSTRAINT "RequestExpedite_contactRequestId_fkey" FOREIGN KEY ("contactRequestId") REFERENCES "ContactRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupportConversation" ADD CONSTRAINT "SupportConversation_contactRequestId_fkey" FOREIGN KEY ("contactRequestId") REFERENCES "ContactRequest"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupportMessage" ADD CONSTRAINT "SupportMessage_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "SupportConversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
