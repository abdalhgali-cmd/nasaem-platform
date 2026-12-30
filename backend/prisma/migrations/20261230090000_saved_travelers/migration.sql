-- Travelers a customer keeps for the next request (additive).
CREATE TABLE "SavedTraveler" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "fullName" TEXT NOT NULL,
    "nationality" TEXT,
    "sealed" TEXT NOT NULL,
    "consentAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SavedTraveler_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "SavedTraveler_customerId_idx" ON "SavedTraveler"("customerId");
ALTER TABLE "SavedTraveler" ADD CONSTRAINT "SavedTraveler_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE CASCADE ON UPDATE CASCADE;
