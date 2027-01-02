-- One-time, audited permission for a manager to accept one more active
-- request for the same passport, service and travel date (owner decision
-- 2027-01-02: exact duplicates are refused, exceptions need a reason).
CREATE TABLE "DuplicateRequestException" (
  "id" TEXT PRIMARY KEY,
  "organizationId" TEXT NOT NULL REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "key" TEXT NOT NULL,
  "reason" TEXT NOT NULL,
  "createdById" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "usedAt" TIMESTAMP(3),
  "usedByRequestId" TEXT
);
CREATE INDEX "DuplicateRequestException_organizationId_key_idx" ON "DuplicateRequestException"("organizationId","key");
