BEGIN;

SET LOCAL lock_timeout = '5s';

CREATE TABLE "AlbumScan" (
    "id" TEXT PRIMARY KEY,
    "tagId" TEXT REFERENCES "Tag"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "categoryId" TEXT REFERENCES "Category"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "label" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'queued',
    "cursor" TEXT,
    "total" INTEGER,
    "processed" INTEGER NOT NULL DEFAULT 0,
    "skipped" INTEGER NOT NULL DEFAULT 0,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "retryKey" TEXT,
    "lastError" TEXT,
    "leaseId" TEXT,
    "availableAt" TIMESTAMPTZ(3) NOT NULL DEFAULT clock_timestamp(),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "AlbumScan_one_target" CHECK (num_nonnulls("tagId", "categoryId") = 1),
    CONSTRAINT "AlbumScan_status" CHECK ("status" IN ('queued', 'running', 'paused', 'failed', 'completed'))
);

CREATE UNIQUE INDEX "AlbumScan_tagId_key" ON "AlbumScan"("tagId");
CREATE UNIQUE INDEX "AlbumScan_categoryId_key" ON "AlbumScan"("categoryId");
CREATE INDEX "AlbumScan_status_availableAt_idx" ON "AlbumScan"("status", "availableAt");
CREATE INDEX "AlbumScan_createdAt_id_idx" ON "AlbumScan"("createdAt", "id");

CREATE TABLE "AlbumSuggestion" (
    "id" TEXT PRIMARY KEY,
    "scanId" TEXT NOT NULL REFERENCES "AlbumScan"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "albumId" TEXT NOT NULL REFERENCES "Album"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "coverImageId" TEXT NOT NULL,
    "coverKey" TEXT NOT NULL,
    "score" DOUBLE PRECISION NOT NULL CHECK ("score" BETWEEN 0 AND 1),
    "provider" TEXT NOT NULL CHECK ("provider" IN ('omniroute', 'cloudflare')),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX "AlbumSuggestion_scanId_albumId_key" ON "AlbumSuggestion"("scanId", "albumId");
CREATE INDEX "AlbumSuggestion_albumId_idx" ON "AlbumSuggestion"("albumId");
CREATE INDEX "AlbumSuggestion_createdAt_id_idx" ON "AlbumSuggestion"("createdAt", "id");

ALTER TABLE "AlbumScan" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "AlbumSuggestion" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "AlbumScan", "AlbumSuggestion" FROM PUBLIC, anon, authenticated, service_role;

COMMIT;
