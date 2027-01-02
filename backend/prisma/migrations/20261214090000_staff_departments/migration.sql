-- Staff departments and their members (auto-assignment of new requests).
-- Additive: two new tables; nothing existing changes. autoAssign defaults off.
CREATE TABLE "StaffDepartment" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "autoAssign" BOOLEAN NOT NULL DEFAULT false,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "StaffDepartment_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "StaffDepartment_organizationId_key_key" ON "StaffDepartment"("organizationId", "key");
ALTER TABLE "StaffDepartment" ADD CONSTRAINT "StaffDepartment_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "StaffDepartmentMember" (
    "id" TEXT NOT NULL,
    "departmentId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "available" BOOLEAN NOT NULL DEFAULT true,
    "lastAssignedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "StaffDepartmentMember_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "StaffDepartmentMember_departmentId_userId_key" ON "StaffDepartmentMember"("departmentId", "userId");
CREATE INDEX "StaffDepartmentMember_userId_idx" ON "StaffDepartmentMember"("userId");
ALTER TABLE "StaffDepartmentMember" ADD CONSTRAINT "StaffDepartmentMember_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "StaffDepartment"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "StaffDepartmentMember" ADD CONSTRAINT "StaffDepartmentMember_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
