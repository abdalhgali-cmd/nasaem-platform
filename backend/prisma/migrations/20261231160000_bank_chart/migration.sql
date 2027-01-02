-- CreateTable
CREATE TABLE "TreasuryEvent" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "day" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "clientKey" TEXT NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "accountCode" TEXT,
    "accountName" TEXT,
    "parentCode" TEXT,
    "currency" TEXT,
    "reference" TEXT,
    "memo" TEXT NOT NULL,
    "lines" JSONB NOT NULL,
    "rate" DECIMAL(20,8),
    "journalId" TEXT,
    "reverses" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TreasuryEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "TreasuryEvent_organizationId_day_idx" ON "TreasuryEvent"("organizationId", "day");

-- CreateIndex
CREATE INDEX "TreasuryEvent_organizationId_journalId_idx" ON "TreasuryEvent"("organizationId", "journalId");

-- CreateIndex
CREATE UNIQUE INDEX "TreasuryEvent_organizationId_clientKey_key" ON "TreasuryEvent"("organizationId", "clientKey");

-- CreateIndex
CREATE UNIQUE INDEX "TreasuryEvent_organizationId_accountCode_key" ON "TreasuryEvent"("organizationId", "accountCode");

-- CreateIndex
CREATE UNIQUE INDEX "TreasuryEvent_organizationId_reference_key" ON "TreasuryEvent"("organizationId", "reference");

-- CreateIndex
CREATE UNIQUE INDEX "TreasuryEvent_organizationId_reverses_key" ON "TreasuryEvent"("organizationId", "reverses");

-- AddForeignKey
ALTER TABLE "TreasuryEvent" ADD CONSTRAINT "TreasuryEvent_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TreasuryEvent" ADD CONSTRAINT "TreasuryEvent_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

