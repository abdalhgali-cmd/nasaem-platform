-- Umrah package details and seats; per-request seat holds; flight/sea travel
-- plan. Additive: nullable columns / defaults and a new table.
ALTER TABLE "Service" ADD COLUMN "durationDays" INTEGER,
ADD COLUMN "departureDate" TIMESTAMP(3),
ADD COLUMN "returnDate" TIMESTAMP(3),
ADD COLUMN "terms" TEXT,
ADD COLUMN "seatsTotal" INTEGER,
ADD COLUMN "seatsReserved" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Service" ADD CONSTRAINT "Service_seats_check" CHECK ("seatsTotal" IS NULL OR ("seatsReserved" >= 0 AND "seatsReserved" <= "seatsTotal"));
ALTER TABLE "ContactRequest" ADD COLUMN "seatsHeld" INTEGER NOT NULL DEFAULT 0;

CREATE TABLE "UmrahTravelPlan" (
    "id" TEXT NOT NULL,
    "contactRequestId" TEXT NOT NULL,
    "carrier" TEXT,
    "tripNumber" TEXT,
    "departureCity" TEXT,
    "departurePlace" TEXT,
    "departureAt" TIMESTAMP(3),
    "returnAt" TIMESTAMP(3),
    "makkahHotel" TEXT,
    "madinahHotel" TEXT,
    "transport" TEXT,
    "meetingPoint" TEXT,
    "instructions" TEXT,
    "contactNumbers" TEXT,
    "updatedByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "UmrahTravelPlan_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "UmrahTravelPlan_contactRequestId_key" ON "UmrahTravelPlan"("contactRequestId");
ALTER TABLE "UmrahTravelPlan" ADD CONSTRAINT "UmrahTravelPlan_contactRequestId_fkey" FOREIGN KEY ("contactRequestId") REFERENCES "ContactRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;
