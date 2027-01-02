-- Customer-side receipt of a published final file (audit OPS-04). Kept apart
-- from publishing (sent), from the provider's delivery status and from what
-- an employee reports: only the customer's own action sets customerConfirmedAt.
ALTER TABLE "ContactRequestDeliverable" ADD COLUMN "firstDownloadedAt" TIMESTAMP(3);
ALTER TABLE "ContactRequestDeliverable" ADD COLUMN "customerConfirmedAt" TIMESTAMP(3);
ALTER TABLE "ContactRequestDeliverable" ADD COLUMN "customerConfirmedVia" TEXT;
