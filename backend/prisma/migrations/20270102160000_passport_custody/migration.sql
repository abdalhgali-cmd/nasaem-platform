-- Physical passport custody (audit OPS-05). The QR printed on the envelope
-- carries only the opaque token; every read of it needs a staff session of
-- the same agency. No passport number or name is stored here.
CREATE TABLE "PassportCustody" (
  "id" TEXT PRIMARY KEY,
  "organizationId" TEXT NOT NULL REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "contactRequestId" TEXT NOT NULL REFERENCES "ContactRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "travelerId" TEXT NOT NULL REFERENCES "Traveler"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "token" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'IN_OFFICE',
  "holderUserId" TEXT REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  "location" TEXT,
  "receivedById" TEXT NOT NULL,
  "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lastMovedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "alertedAt" TIMESTAMP(3),
  "closedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "PassportCustody_token_key" ON "PassportCustody"("token");
-- At most one open custody record per traveler.
CREATE UNIQUE INDEX "PassportCustody_open_traveler_key" ON "PassportCustody"("travelerId") WHERE "closedAt" IS NULL;
CREATE INDEX "PassportCustody_organizationId_status_idx" ON "PassportCustody"("organizationId","status");
CREATE INDEX "PassportCustody_holderUserId_idx" ON "PassportCustody"("holderUserId");
CREATE INDEX "PassportCustody_contactRequestId_idx" ON "PassportCustody"("contactRequestId");

CREATE TABLE "PassportCustodyEvent" (
  "id" TEXT PRIMARY KEY,
  "custodyId" TEXT NOT NULL REFERENCES "PassportCustody"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "action" TEXT NOT NULL,
  "fromStatus" TEXT,
  "toStatus" TEXT NOT NULL,
  "fromHolderId" TEXT,
  "toHolderId" TEXT,
  "location" TEXT,
  "note" TEXT,
  "byUserId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "PassportCustodyEvent_custodyId_createdAt_idx" ON "PassportCustodyEvent"("custodyId","createdAt");
