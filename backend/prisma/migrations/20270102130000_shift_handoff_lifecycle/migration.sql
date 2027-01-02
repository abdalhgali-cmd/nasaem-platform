-- Handoff lifecycle (2027-01-02): a recipient may decline with a reason, and
-- a passed deadline is escalated once (pending, or accepted but the request
-- is still open with the same owner and deadline).
ALTER TABLE "ShiftHandoff" ADD COLUMN "note" TEXT;
ALTER TABLE "ShiftHandoff" ADD COLUMN "escalatedAt" TIMESTAMP(3);
CREATE INDEX "ShiftHandoff_escalation_idx" ON "ShiftHandoff"("outcome","dueAt") WHERE "escalatedAt" IS NULL;
