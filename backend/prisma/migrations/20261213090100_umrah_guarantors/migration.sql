-- Umrah guarantors: several per request, at most seven pilgrims each (enforced
-- by the application under the request's row lock), the iqama number unique
-- within the request. Additive only: new table, nullable columns, backfill.

CREATE TABLE "UmrahGuarantor" (
    "id" TEXT NOT NULL,
    "contactRequestId" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "fullName" TEXT,
    "phone" TEXT,
    "iqamaNumber" TEXT,
    "iqamaExpiry" TIMESTAMP(3),
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "extraction" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "UmrahGuarantor_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "UmrahGuarantor_contactRequestId_idx" ON "UmrahGuarantor"("contactRequestId");
CREATE UNIQUE INDEX "UmrahGuarantor_contactRequestId_iqamaNumber_key" ON "UmrahGuarantor"("contactRequestId", "iqamaNumber");
ALTER TABLE "UmrahGuarantor" ADD CONSTRAINT "UmrahGuarantor_contactRequestId_fkey" FOREIGN KEY ("contactRequestId") REFERENCES "ContactRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "Traveler" ADD COLUMN "guarantorId" TEXT,
ADD COLUMN "passportIssueDate" TIMESTAMP(3),
ADD COLUMN "passportExpiry" TIMESTAMP(3),
ADD COLUMN "visaNumber" TEXT,
ADD COLUMN "visaIssuedAt" TIMESTAMP(3);
CREATE INDEX "Traveler_guarantorId_idx" ON "Traveler"("guarantorId");
ALTER TABLE "Traveler" ADD CONSTRAINT "Traveler_guarantorId_fkey" FOREIGN KEY ("guarantorId") REFERENCES "UmrahGuarantor"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "ContactRequestDocument" ADD COLUMN "guarantorId" TEXT;
ALTER TABLE "ContactRequestDocument" ADD CONSTRAINT "ContactRequestDocument_guarantorId_fkey" FOREIGN KEY ("guarantorId") REFERENCES "UmrahGuarantor"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Backfill: every request that stored a single guarantor phone gets one
-- guarantor (no iqama number yet; staff can add it) with all its pilgrims and
-- its guarantor residence files linked to it. Nothing is deleted or changed
-- in intakeData; older clients keep reading guarantorPhone.
INSERT INTO "UmrahGuarantor" ("id", "contactRequestId", "organizationId", "phone", "sortOrder", "createdAt", "updatedAt")
SELECT 'ug' || md5(cr."id"), cr."id", cr."organizationId", cr."intakeData"->'umrahContacts'->>'guarantorPhone', 0, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "ContactRequest" cr
WHERE cr."intakeData"->'umrahContacts'->>'guarantorPhone' IS NOT NULL;

UPDATE "Traveler" t SET "guarantorId" = g."id"
FROM "UmrahGuarantor" g
WHERE g."contactRequestId" = t."contactRequestId" AND t."guarantorId" IS NULL;

UPDATE "ContactRequestDocument" d SET "guarantorId" = g."id"
FROM "UmrahGuarantor" g, "VisaRequirement" r
WHERE g."contactRequestId" = d."contactRequestId" AND r."id" = d."requirementId"
  AND (r."attachmentType" = 'guarantor_residence' OR r."name" = 'إقامة الضامن') AND d."guarantorId" IS NULL;

-- The catalog requirement becomes per guarantor for NEW requests. A submitted
-- request keeps the scope frozen in its own requirementsSnapshot.
-- (Seeded rows may carry only the name.)
UPDATE "VisaRequirement" SET "scope" = 'GUARANTOR'
WHERE "serviceId" IS NOT NULL AND ("attachmentType" = 'guarantor_residence' OR ("name" = 'إقامة الضامن' AND "scope" = 'CASE'));
