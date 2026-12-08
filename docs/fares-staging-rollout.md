# Staging rollout: fare review, passenger types, staff app feed

Scope: commits `e30cc02`…(this branch) on `claude/naseem-whatsapp-bot-as5dn5`. **Staging only**
(`spirited-luck` / `adaptable-quietude`, environment staging). Production and `main` are not touched.
Staging data is disposable (owner decision 2026-11-01).

## What changes on the server
- Migration `20261208120000_fare_review_passenger_type`. **Additive only:**
  - `SupplierFare`: `passengerType` (default `ADULT`), `reviewStatus` (default `ACTIVE`),
    `reviewReason`, `reviewedById`, `reviewedAt`, plus an index on `reviewStatus`
  - `BotMarginRule`: `passengerType` (nullable)
- New routes:
  - `GET /api/whatsapp-bot/fares/ingest/ping` (token check)
  - `GET /admin/fares/compare`
  - `POST /admin/fares/:id/review`
  - `GET /admin/fares/feed`

  The last three are managers only.
- Ingest:
  - six currencies only
  - readings older than 7 days are refused
  - implausible prices are held as `QUARANTINED` (never deleted, never quoted)

## Verified before rollout (local, disposable PostgreSQL)
| Check | Result |
|---|---|
| Old schema (`f0a33b7`) + data → apply the new migration | applied; existing fare kept `ADULT`/`ACTIVE`, rule `passengerType` NULL |
| **Rollback**: old code `f0a33b7` tests on the migrated DB | 23/25, identical to the new code on the same fresh DB (the 2 failures are missing Umrah seed data, not the migration) |
| New code: bot + RBAC + app-sync suites (seeded test DB) | 72/72 |
| fares-app tests | 9/9 |
| fare bridge tests | 7/7 |

## Steps (each needs the owner's go-ahead)
1. Pin staging to the release commit (staged source change on the staging environment only).
   Accept the deploy. The container runs `prisma migrate deploy`, then starts.
2. Smoke checks:
   - `/api/health` returns 200
   - the bot self-check in the logs is ok
   - `GET /api/whatsapp-bot/fares/ingest/ping` returns 401 without a token
3. The owner sets `FARE_INGEST_TOKEN` (≥ 24 chars) on staging, then:
   `python scripts/fare-bridge/fare_bridge.py --ping` → `token OK (200)`.
4. Test batch (the CSV from a monitor, or `sample.json` with a fresh `--observed-at`):
   - dry run first, then `--send`
   - expected `stored`, then `unchanged` when re-sent
5. Admin panel (staging), نسيم ← أسعار الصرف: SAR 3150, OMR 31500, AED 3390, USD 12200, EGP 219.
   الأسعار والهوامش: at least one margin rule.
6. Fares app 2.x (QA APK): sign in with a staging manager account → sync → compare.
7. Simulator / test number: a Kassala→Jeddah question returns the sale price only.

## Rollback
- **App code**: redeploy the previous staging deployment (`cc86ccc8`, commit `f0a33b7`) from Railway.
  The old code runs on the migrated schema (tested above); the new columns are ignored.
- **Schema**: no down-migration is needed. If one is ever wanted on staging:
  ```sql
  DROP INDEX "SupplierFare_reviewStatus_idx";
  ALTER TABLE "SupplierFare" DROP COLUMN "passengerType", DROP COLUMN "reviewStatus", DROP COLUMN "reviewReason", DROP COLUMN "reviewedById", DROP COLUMN "reviewedAt";
  ALTER TABLE "BotMarginRule" DROP COLUMN "passengerType";
  DELETE FROM "_prisma_migrations" WHERE migration_name = '20261208120000_fare_review_passenger_type';
  ```
  Run this only after rolling the code back. It loses review decisions and child/infant rows, so
  roll forward instead whenever possible.
- **Production**: out of scope. It needs a verified production backup and restore and the owner's
  approval (CLAUDE.md).
