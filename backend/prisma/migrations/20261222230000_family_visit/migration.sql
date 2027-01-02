-- Family visit: supporting documents with their original's state, and biometric appointments. Additive.

-- CreateTable
CREATE TABLE "SupportingDocument" (
    "id" TEXT NOT NULL,
    "contactRequestId" TEXT NOT NULL,
    "travelerId" TEXT,
    "key" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "originalRequired" BOOLEAN NOT NULL DEFAULT false,
    "attestations" JSONB NOT NULL DEFAULT '[]',
    "status" TEXT,
    "note" TEXT,
    "documentId" TEXT,
    "waivedAt" TIMESTAMP(3),
    "updatedByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SupportingDocument_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BiometricAppointment" (
    "id" TEXT NOT NULL,
    "contactRequestId" TEXT NOT NULL,
    "centerId" TEXT NOT NULL,
    "centerName" TEXT NOT NULL,
    "travelerIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "preferredDate" DATE NOT NULL,
    "scheduledAt" TIMESTAMP(3),
    "reference" TEXT,
    "status" TEXT NOT NULL DEFAULT 'REQUESTED',
    "note" TEXT,
    "acceptedAt" TIMESTAMP(3),
    "confirmedAt" TIMESTAMP(3),
    "outcomeAt" TIMESTAMP(3),
    "handledByUserId" TEXT,
    "remindedAt" TIMESTAMP(3),
    "checkNotifiedAt" TIMESTAMP(3),
    "platformNotifiedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BiometricAppointment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SupportingDocument_contactRequestId_idx" ON "SupportingDocument"("contactRequestId");

-- CreateIndex
CREATE INDEX "BiometricAppointment_contactRequestId_idx" ON "BiometricAppointment"("contactRequestId");

-- CreateIndex
CREATE INDEX "BiometricAppointment_status_scheduledAt_idx" ON "BiometricAppointment"("status", "scheduledAt");

-- AddForeignKey
ALTER TABLE "SupportingDocument" ADD CONSTRAINT "SupportingDocument_contactRequestId_fkey" FOREIGN KEY ("contactRequestId") REFERENCES "ContactRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BiometricAppointment" ADD CONSTRAINT "BiometricAppointment_contactRequestId_fkey" FOREIGN KEY ("contactRequestId") REFERENCES "ContactRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Rules the schema cannot express.
CREATE UNIQUE INDEX "BiometricAppointment_one_open_per_request" ON "BiometricAppointment"("contactRequestId") WHERE "status" IN ('REQUESTED', 'PROPOSED', 'CONFIRMED');
CREATE UNIQUE INDEX "SupportingDocument_one_per_rule" ON "SupportingDocument"("contactRequestId", "key", COALESCE("travelerId", ''));
