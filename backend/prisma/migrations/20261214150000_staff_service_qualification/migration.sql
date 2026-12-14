-- Phase 9 — automatic assignment: which employee is qualified, per service
-- kind, to receive new requests automatically. Additive only: a new table, no
-- change to existing rows. Older code ignores it, so a rollback stays safe;
-- with no rows, every request stays unassigned exactly as before.

CREATE TABLE "StaffServiceQualification" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "serviceKind" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "lastAssignedAt" TIMESTAMP(3),
    "updatedByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StaffServiceQualification_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "StaffServiceQualification_userId_serviceKind_key" ON "StaffServiceQualification"("userId", "serviceKind");
CREATE INDEX "StaffServiceQualification_organizationId_serviceKind_active_idx" ON "StaffServiceQualification"("organizationId", "serviceKind", "active");

ALTER TABLE "StaffServiceQualification" ADD CONSTRAINT "StaffServiceQualification_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
