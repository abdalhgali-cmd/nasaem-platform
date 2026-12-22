-- Additive: shared Umrah group program, schedule history, supplier confirmations, two more visa states and a staff note per traveler. No existing row changes.

-- AlterEnum

-- This migration adds more than one value to an enum.

-- With PostgreSQL versions 11 and earlier, this is not possible

-- in a single migration. This can be worked around by creating

-- multiple migrations, each migration adding only one value to

-- the enum.


ALTER TYPE "UmrahVisaState" ADD VALUE 'EXTERNAL_AUTHORITY';
ALTER TYPE "UmrahVisaState" ADD VALUE 'NEEDS_REVIEW';

-- AlterTable
ALTER TABLE "ContactRequest" ADD COLUMN     "umrahGroupId" TEXT;

-- AlterTable
ALTER TABLE "Traveler" ADD COLUMN     "staffNote" TEXT;

-- AlterTable
ALTER TABLE "UmrahGroup" ADD COLUMN     "departureAt" TIMESTAMP(3),
ADD COLUMN     "mode" TEXT,
ADD COLUMN     "organizationId" TEXT NOT NULL DEFAULT 'org_nasaem_default',
ADD COLUMN     "publishedAt" TIMESTAMP(3),
ADD COLUMN     "returnAt" TIMESTAMP(3),
ADD COLUMN     "status" TEXT NOT NULL DEFAULT 'PLANNED';

-- CreateTable
CREATE TABLE "UmrahGroupEvent" (
    "id" TEXT NOT NULL,
    "groupId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "startsAt" TIMESTAMP(3) NOT NULL,
    "endsAt" TIMESTAMP(3),
    "place" TEXT,
    "mapUrl" TEXT,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "UmrahGroupEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "UmrahGroupScheduleChange" (
    "id" TEXT NOT NULL,
    "groupId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "causedBy" TEXT NOT NULL,
    "postponed" BOOLEAN NOT NULL DEFAULT false,
    "previous" JSONB NOT NULL,
    "updated" JSONB NOT NULL,
    "changedByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "UmrahGroupScheduleChange_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "UmrahGroupSupplier" (
    "id" TEXT NOT NULL,
    "groupId" TEXT NOT NULL,
    "item" TEXT NOT NULL,
    "supplier" TEXT NOT NULL,
    "reference" TEXT,
    "status" TEXT NOT NULL DEFAULT 'REQUESTED',
    "note" TEXT,
    "confirmedAt" TIMESTAMP(3),
    "updatedByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "UmrahGroupSupplier_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "UmrahGroupEvent_groupId_startsAt_idx" ON "UmrahGroupEvent"("groupId", "startsAt");

-- CreateIndex
CREATE UNIQUE INDEX "UmrahGroupScheduleChange_groupId_version_key" ON "UmrahGroupScheduleChange"("groupId", "version");

-- CreateIndex
CREATE INDEX "UmrahGroupSupplier_groupId_idx" ON "UmrahGroupSupplier"("groupId");

-- CreateIndex
CREATE INDEX "ContactRequest_umrahGroupId_idx" ON "ContactRequest"("umrahGroupId");

-- CreateIndex
CREATE INDEX "UmrahGroup_organizationId_status_idx" ON "UmrahGroup"("organizationId", "status");

-- AddForeignKey
ALTER TABLE "ContactRequest" ADD CONSTRAINT "ContactRequest_umrahGroupId_fkey" FOREIGN KEY ("umrahGroupId") REFERENCES "UmrahGroup"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UmrahGroupEvent" ADD CONSTRAINT "UmrahGroupEvent_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "UmrahGroup"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UmrahGroupScheduleChange" ADD CONSTRAINT "UmrahGroupScheduleChange_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "UmrahGroup"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UmrahGroupSupplier" ADD CONSTRAINT "UmrahGroupSupplier_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "UmrahGroup"("id") ON DELETE CASCADE ON UPDATE CASCADE;
