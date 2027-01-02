-- CreateTable
CREATE TABLE "FinanceEntry" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "day" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "currency" TEXT NOT NULL,
    "amount" DECIMAL(16,2) NOT NULL,
    "channel" TEXT NOT NULL,
    "party" TEXT,
    "account" TEXT,
    "transactionKey" TEXT,
    "component" TEXT,
    "rate" DECIMAL(20,8),
    "targetCurrency" TEXT,
    "category" TEXT,
    "memo" TEXT NOT NULL,
    "reverses" TEXT,
    "clientKey" TEXT NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FinanceEntry_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "FinanceEntry_organizationId_day_currency_idx" ON "FinanceEntry"("organizationId", "day", "currency");

-- CreateIndex
CREATE INDEX "FinanceEntry_organizationId_transactionKey_idx" ON "FinanceEntry"("organizationId", "transactionKey");

-- CreateIndex
CREATE UNIQUE INDEX "FinanceEntry_organizationId_clientKey_key" ON "FinanceEntry"("organizationId", "clientKey");

-- CreateIndex
CREATE UNIQUE INDEX "FinanceEntry_organizationId_reverses_key" ON "FinanceEntry"("organizationId", "reverses");

-- AddForeignKey
ALTER TABLE "FinanceEntry" ADD CONSTRAINT "FinanceEntry_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinanceEntry" ADD CONSTRAINT "FinanceEntry_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


ALTER TABLE "FinanceEntry" ADD CONSTRAINT "FinanceEntry_amount_check"
  CHECK ("amount" >= 0 AND ("rate" IS NULL OR "rate" > 0) AND "channel" IN ('BOOK','BANK','CASH'));
CREATE UNIQUE INDEX "finance_register_boundaries" ON "FinanceEntry" ("organizationId","day","currency","kind")
  WHERE kind IN ('OPEN','CLOSE');
