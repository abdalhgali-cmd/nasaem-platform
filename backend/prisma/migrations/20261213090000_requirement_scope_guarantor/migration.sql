-- A requirement asked once per Umrah guarantor (the residence permit). Its own
-- migration: a new enum value cannot be used in the transaction that adds it.
ALTER TYPE "RequirementScope" ADD VALUE IF NOT EXISTS 'GUARANTOR';
