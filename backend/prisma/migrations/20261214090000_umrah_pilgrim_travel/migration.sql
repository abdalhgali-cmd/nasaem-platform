-- Umrah, per pilgrim (phase 8): the travel staff confirmed for one pilgrim of
-- a package with flight or sea services (carrier, trip number, booking
-- reference, departure and return). Additive only: nullable columns, no
-- backfill; older code ignores them, so a rollback to it stays safe.

ALTER TABLE "Traveler" ADD COLUMN "tripCarrier" TEXT,
ADD COLUMN "tripNumber" TEXT,
ADD COLUMN "tripBookingRef" TEXT,
ADD COLUMN "tripFrom" TEXT,
ADD COLUMN "tripTo" TEXT,
ADD COLUMN "tripDepartureAt" TIMESTAMP(3),
ADD COLUMN "tripReturnAt" TIMESTAMP(3),
ADD COLUMN "tripUpdatedAt" TIMESTAMP(3),
ADD COLUMN "tripUpdatedBy" TEXT;
