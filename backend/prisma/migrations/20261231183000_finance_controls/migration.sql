-- CreateTable
CREATE TABLE "FinanceControl" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "day" TEXT NOT NULL,
    "scope" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FinanceControl_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "FinanceControl_organizationId_day_idx" ON "FinanceControl"("organizationId", "day");

-- CreateIndex
CREATE UNIQUE INDEX "FinanceControl_organizationId_kind_scope_key" ON "FinanceControl"("organizationId", "kind", "scope");

-- AddForeignKey
ALTER TABLE "FinanceControl" ADD CONSTRAINT "FinanceControl_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinanceControl" ADD CONSTRAINT "FinanceControl_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

