BEGIN;
SET LOCAL lock_timeout = '5s';

-- Legacy blank captions remain eligible for their first approved repair.
-- Only finalize-import sets this flag, atomically with the caption itself.
ALTER TABLE public."Image" ADD COLUMN "importAltApplied" boolean NOT NULL DEFAULT false;

COMMIT;
