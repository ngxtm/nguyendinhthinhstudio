BEGIN;
SET LOCAL lock_timeout = '5s';

-- The same composite key can be removed and approved again between two
-- requests. Give existing links and every subsequent insert a fresh identity.
ALTER TABLE public."AlbumTag"
  ADD COLUMN "assignmentId" uuid NOT NULL DEFAULT gen_random_uuid();
ALTER TABLE public."AlbumCategory"
  ADD COLUMN "assignmentId" uuid NOT NULL DEFAULT gen_random_uuid();

COMMIT;
