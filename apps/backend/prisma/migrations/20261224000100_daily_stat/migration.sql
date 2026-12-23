BEGIN;

SET LOCAL lock_timeout = '5s';

-- One running total per Vietnam day, action and album. Nothing about the
-- visitor is stored.
CREATE TABLE "DailyStat" (
    "id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    "day" DATE NOT NULL,
    "action" TEXT NOT NULL,
    "albumId" TEXT REFERENCES "Album"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "count" INTEGER NOT NULL,
    CONSTRAINT "DailyStat_action" CHECK ("action" IN ('view', 'zalo', 'phone', 'facebook', 'tiktok'))
);

-- Without NULLS NOT DISTINCT every click outside an album would add a new row.
CREATE UNIQUE INDEX "DailyStat_day_action_albumId_key" ON "DailyStat"("day", "action", "albumId") NULLS NOT DISTINCT;

ALTER TABLE "DailyStat" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "DailyStat" FROM PUBLIC, anon, authenticated, service_role;

COMMIT;
