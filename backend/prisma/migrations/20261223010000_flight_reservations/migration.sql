-- Flight reservations, provider health, durable schedule sync and flight details from the monitors.

-- AlterTable
ALTER TABLE "ContactRequestDeliverable" ADD COLUMN     "ticketNumber" TEXT;

-- AlterTable
ALTER TABLE "SupplierFare" ADD COLUMN     "arriveTime" TEXT,
ADD COLUMN     "baggage" TEXT,
ADD COLUMN     "conditions" TEXT,
ADD COLUMN     "connectionMinutes" INTEGER,
ADD COLUMN     "departTime" TEXT,
ADD COLUMN     "durationMinutes" INTEGER,
ADD COLUMN     "stops" INTEGER;

-- CreateTable
CREATE TABLE "FlightReservation" (
    "id" TEXT NOT NULL,
    "contactRequestId" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'RESERVATION_PENDING',
    "provider" TEXT NOT NULL DEFAULT 'MANUAL',
    "legs" JSONB NOT NULL,
    "indicativeTotal" DECIMAL(14,2),
    "indicativeCurrency" TEXT,
    "pnr" TEXT,
    "deadline" TIMESTAMP(3),
    "previousTotal" DECIMAL(14,2),
    "previousCurrency" TEXT,
    "reviewReason" TEXT,
    "confirmedAt" TIMESTAMP(3),
    "confirmedByUserId" TEXT,
    "expiredAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FlightReservation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FlightReservationAttempt" (
    "id" TEXT NOT NULL,
    "reservationId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "operationKey" TEXT NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'SENT',
    "detail" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "FlightReservationAttempt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FlightProviderState" (
    "code" TEXT NOT NULL,
    "autoTicketing" BOOLEAN NOT NULL DEFAULT false,
    "lastSuccessAt" TIMESTAMP(3),
    "lastErrorAt" TIMESTAMP(3),
    "lastError" TEXT,
    "consecutiveFailures" INTEGER NOT NULL DEFAULT 0,
    "suspendedUntil" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FlightProviderState_pkey" PRIMARY KEY ("code")
);

-- CreateTable
CREATE TABLE "FlightSyncJob" (
    "id" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "origin" TEXT NOT NULL,
    "destination" TEXT NOT NULL,
    "windowStart" DATE NOT NULL,
    "windowDays" INTEGER NOT NULL DEFAULT 7,
    "highDemand" BOOLEAN NOT NULL DEFAULT false,
    "status" TEXT NOT NULL DEFAULT 'QUEUED',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextRunAt" TIMESTAMP(3) NOT NULL,
    "startedAt" TIMESTAMP(3),
    "lastSuccessAt" TIMESTAMP(3),
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FlightSyncJob_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "FlightReservation_contactRequestId_key" ON "FlightReservation"("contactRequestId");

-- CreateIndex
CREATE INDEX "FlightReservation_status_deadline_idx" ON "FlightReservation"("status", "deadline");

-- CreateIndex
CREATE UNIQUE INDEX "FlightReservationAttempt_operationKey_key" ON "FlightReservationAttempt"("operationKey");

-- CreateIndex
CREATE INDEX "FlightReservationAttempt_reservationId_idx" ON "FlightReservationAttempt"("reservationId");

-- CreateIndex
CREATE INDEX "FlightSyncJob_status_nextRunAt_idx" ON "FlightSyncJob"("status", "nextRunAt");

-- CreateIndex
CREATE UNIQUE INDEX "FlightSyncJob_provider_origin_destination_windowStart_key" ON "FlightSyncJob"("provider", "origin", "destination", "windowStart");

-- AddForeignKey
ALTER TABLE "FlightReservation" ADD CONSTRAINT "FlightReservation_contactRequestId_fkey" FOREIGN KEY ("contactRequestId") REFERENCES "ContactRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FlightReservationAttempt" ADD CONSTRAINT "FlightReservationAttempt_reservationId_fkey" FOREIGN KEY ("reservationId") REFERENCES "FlightReservation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- One live reservation reference per source.
CREATE UNIQUE INDEX "FlightReservation_provider_pnr_live_key" ON "FlightReservation"("provider", "pnr") WHERE "pnr" IS NOT NULL AND "status" IN ('RESERVED', 'MANUAL_REVIEW');

-- Flight requests whose payment was already open or done before this rule keep it.
INSERT INTO "FlightReservation" ("id", "contactRequestId", "organizationId", "status", "legs", "updatedAt")
SELECT 'legacy_' || r."id", r."id", r."organizationId", 'LEGACY', '[]'::jsonb, CURRENT_TIMESTAMP
FROM "ContactRequest" r JOIN "Service" s ON s."id" = r."serviceId"
WHERE r."visaTypeId" IS NULL AND LOWER(s."category") IN ('flight', 'flights') AND r."paymentStatus" IN ('AWAITING_TRANSFER', 'UNDER_REVIEW', 'CONFIRMED');
