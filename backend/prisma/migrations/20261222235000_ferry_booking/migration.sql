-- Ferry booking: vessels, fares, timetable review, sailing messages; ticket change and cancellation cases.

-- AlterTable
ALTER TABLE "ContactRequest" ADD COLUMN     "ferryScheduleId" TEXT;

-- AlterTable
ALTER TABLE "FerrySchedule" ADD COLUMN     "arriveBy" TEXT,
ADD COLUMN     "closedClasses" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "notes" TEXT,
ADD COLUMN     "status" TEXT NOT NULL DEFAULT 'SCHEDULED',
ADD COLUMN     "vesselId" TEXT;

-- CreateTable
CREATE TABLE "FerryVessel" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "nameEn" TEXT,
    "classes" TEXT[],
    "groupTicket" BOOLEAN NOT NULL DEFAULT false,
    "infantBelow" INTEGER NOT NULL DEFAULT 2,
    "adultFrom" INTEGER NOT NULL DEFAULT 12,
    "changeTerms" TEXT,
    "cancelTerms" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FerryVessel_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FerryFare" (
    "id" TEXT NOT NULL,
    "vesselId" TEXT NOT NULL,
    "operatorId" TEXT,
    "scheduleId" TEXT,
    "origin" TEXT NOT NULL,
    "destination" TEXT NOT NULL,
    "classKey" TEXT NOT NULL,
    "adult" DECIMAL(12,2) NOT NULL,
    "child" DECIMAL(12,2),
    "infant" DECIMAL(12,2),
    "currency" TEXT NOT NULL,
    "validFrom" DATE NOT NULL,
    "validTo" DATE,
    "endedAt" TIMESTAMP(3),
    "createdByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FerryFare_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FerryScheduleImport" (
    "id" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "storagePath" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'REVIEW',
    "rows" JSONB NOT NULL,
    "result" JSONB,
    "createdByUserId" TEXT,
    "publishedByUserId" TEXT,
    "publishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FerryScheduleImport_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FerrySailingMessage" (
    "id" TEXT NOT NULL,
    "scheduleId" TEXT NOT NULL,
    "event" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "recipients" INTEGER NOT NULL DEFAULT 0,
    "idempotencyKey" TEXT,
    "createdByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FerrySailingMessage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TicketCase" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "contactRequestId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'REQUESTED',
    "source" TEXT NOT NULL DEFAULT 'CUSTOMER',
    "travelerIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "requested" JSONB NOT NULL,
    "reason" TEXT,
    "quote" JSONB,
    "quotedAt" TIMESTAMP(3),
    "quotedByUserId" TEXT,
    "acceptedAt" TIMESTAMP(3),
    "bank" JSONB,
    "supplierReference" TEXT,
    "completedAt" TIMESTAMP(3),
    "completedByUserId" TEXT,
    "refundId" TEXT,
    "refundFile" JSONB,
    "note" TEXT,
    "idempotencyKey" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TicketCase_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "FerryVessel_key_key" ON "FerryVessel"("key");

-- CreateIndex
CREATE INDEX "FerryFare_vesselId_classKey_idx" ON "FerryFare"("vesselId", "classKey");

-- CreateIndex
CREATE UNIQUE INDEX "FerrySailingMessage_idempotencyKey_key" ON "FerrySailingMessage"("idempotencyKey");

-- CreateIndex
CREATE INDEX "FerrySailingMessage_scheduleId_idx" ON "FerrySailingMessage"("scheduleId");

-- CreateIndex
CREATE UNIQUE INDEX "TicketCase_refundId_key" ON "TicketCase"("refundId");

-- CreateIndex
CREATE UNIQUE INDEX "TicketCase_idempotencyKey_key" ON "TicketCase"("idempotencyKey");

-- CreateIndex
CREATE INDEX "TicketCase_contactRequestId_idx" ON "TicketCase"("contactRequestId");

-- CreateIndex
CREATE INDEX "TicketCase_organizationId_status_createdAt_idx" ON "TicketCase"("organizationId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "ContactRequest_ferryScheduleId_idx" ON "ContactRequest"("ferryScheduleId");

-- CreateIndex
CREATE UNIQUE INDEX "FerrySchedule_vesselId_origin_destination_travelDate_key" ON "FerrySchedule"("vesselId", "origin", "destination", "travelDate");

-- AddForeignKey
ALTER TABLE "FerrySchedule" ADD CONSTRAINT "FerrySchedule_vesselId_fkey" FOREIGN KEY ("vesselId") REFERENCES "FerryVessel"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FerryFare" ADD CONSTRAINT "FerryFare_vesselId_fkey" FOREIGN KEY ("vesselId") REFERENCES "FerryVessel"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FerryFare" ADD CONSTRAINT "FerryFare_operatorId_fkey" FOREIGN KEY ("operatorId") REFERENCES "FerryOperator"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FerryFare" ADD CONSTRAINT "FerryFare_scheduleId_fkey" FOREIGN KEY ("scheduleId") REFERENCES "FerrySchedule"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FerrySailingMessage" ADD CONSTRAINT "FerrySailingMessage_scheduleId_fkey" FOREIGN KEY ("scheduleId") REFERENCES "FerrySchedule"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TicketCase" ADD CONSTRAINT "TicketCase_contactRequestId_fkey" FOREIGN KEY ("contactRequestId") REFERENCES "ContactRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContactRequest" ADD CONSTRAINT "ContactRequest_ferryScheduleId_fkey" FOREIGN KEY ("ferryScheduleId") REFERENCES "FerrySchedule"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- One open change or cancellation per request.
CREATE UNIQUE INDEX "TicketCase_one_open_key" ON "TicketCase"("contactRequestId") WHERE "status" IN ('REQUESTED', 'QUOTED', 'ACCEPTED', 'READY', 'REFUND_DUE');
