-- Status messages to the customer over WhatsApp go through the outbox
-- (customer-messages/status-outbox.js): the text is stored with its delivery
-- row so a retry sends exactly what was queued. Additive only: one nullable
-- column; older code never reads it, so a rollback stays safe.

ALTER TABLE "CustomerMessageDelivery" ADD COLUMN "body" TEXT;
