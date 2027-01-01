CREATE TABLE "ShiftHandoff" (
 "id" TEXT PRIMARY KEY, "organizationId" TEXT NOT NULL,
 "requestId" TEXT NOT NULL REFERENCES "ContactRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE,
 "fromId" TEXT NOT NULL, "toId" TEXT NOT NULL, "fromName" TEXT NOT NULL, "toName" TEXT NOT NULL,
 "lastAction" TEXT NOT NULL, "nextAction" TEXT NOT NULL, "dueAt" TIMESTAMP(3) NOT NULL,
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 "outcome" TEXT NOT NULL DEFAULT 'PENDING', "resolvedAt" TIMESTAMP(3), "resolvedBy" TEXT
);
CREATE INDEX "ShiftHandoff_organizationId_outcome_dueAt_idx" ON "ShiftHandoff"("organizationId","outcome","dueAt");
CREATE INDEX "ShiftHandoff_requestId_createdAt_idx" ON "ShiftHandoff"("requestId","createdAt");
CREATE UNIQUE INDEX "ShiftHandoff_one_pending" ON "ShiftHandoff"("requestId") WHERE "outcome"='PENDING';

-- Direct reassignment or closure supersedes an outstanding invitation, even if later reopened.
CREATE FUNCTION supersede_shift_handoff() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 UPDATE "ShiftHandoff" SET "outcome"='SUPERSEDED', "resolvedAt"=CURRENT_TIMESTAMP
 WHERE "requestId"=NEW.id AND "outcome"='PENDING';
 RETURN NEW;
END;
$$;
CREATE TRIGGER supersede_shift_handoff AFTER UPDATE OF "assignedUserId","status","organizationId" ON "ContactRequest"
 FOR EACH ROW WHEN (OLD."assignedUserId" IS DISTINCT FROM NEW."assignedUserId" OR NEW.status='CLOSED' OR OLD."organizationId" IS DISTINCT FROM NEW."organizationId")
 EXECUTE FUNCTION supersede_shift_handoff();
