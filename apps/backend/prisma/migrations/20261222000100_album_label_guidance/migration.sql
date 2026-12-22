BEGIN;

SET LOCAL lock_timeout = '5s';

-- Public endpoints return whole Tag and Category rows. Keep the notes written
-- for the AI in their own table so they cannot appear there.
CREATE TABLE "LabelGuidance" (
    "id" TEXT PRIMARY KEY,
    "tagId" TEXT REFERENCES "Tag"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "categoryId" TEXT REFERENCES "Category"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "meaning" TEXT NOT NULL,
    CONSTRAINT "LabelGuidance_one_target" CHECK (num_nonnulls("tagId", "categoryId") = 1),
    CONSTRAINT "LabelGuidance_meaning" CHECK (char_length("meaning") BETWEEN 1 AND 500)
);

CREATE UNIQUE INDEX "LabelGuidance_tagId_key" ON "LabelGuidance"("tagId");
CREATE UNIQUE INDEX "LabelGuidance_categoryId_key" ON "LabelGuidance"("categoryId");

-- Stored in both directions, so either tag finds the other with one lookup.
CREATE TABLE "TagExclusion" (
    "tagId" TEXT NOT NULL REFERENCES "Tag"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "otherTagId" TEXT NOT NULL REFERENCES "Tag"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    PRIMARY KEY ("tagId", "otherTagId"),
    CONSTRAINT "TagExclusion_distinct" CHECK ("tagId" <> "otherTagId")
);

CREATE INDEX "TagExclusion_otherTagId_idx" ON "TagExclusion"("otherTagId");

-- The meaning is part of the question a scan asked, like its label.
ALTER TABLE "AlbumScan" ADD COLUMN "meaning" TEXT NOT NULL DEFAULT '';

ALTER TABLE "LabelGuidance" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "TagExclusion" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "LabelGuidance", "TagExclusion" FROM PUBLIC, anon, authenticated, service_role;

COMMIT;
