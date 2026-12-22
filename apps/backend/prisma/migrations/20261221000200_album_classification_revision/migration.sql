BEGIN;
SET LOCAL lock_timeout = '5s';

-- Existing journals keep their original content hash until the first edit.
-- New albums have an identity even when they have no labels yet.
ALTER TABLE public."Album" ADD COLUMN "classificationRevision" uuid;
ALTER TABLE public."Album" ALTER COLUMN "classificationRevision" SET DEFAULT gen_random_uuid();

-- All writers, including bulk SQL, inherited links and cascading deletions,
-- invalidate the old confirmation in the same transaction as the link change.
CREATE FUNCTION public.bump_album_classification_revision()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD IS NOT DISTINCT FROM NEW THEN
    RETURN NULL;
  END IF;
  UPDATE public."Album" SET "classificationRevision" = gen_random_uuid()
  WHERE id IN (OLD."albumId", NEW."albumId");
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.bump_album_classification_revision() FROM PUBLIC;

CREATE TRIGGER album_tag_revision
AFTER INSERT OR UPDATE OR DELETE ON public."AlbumTag"
FOR EACH ROW EXECUTE FUNCTION public.bump_album_classification_revision();

CREATE TRIGGER album_category_revision
AFTER INSERT OR UPDATE OR DELETE ON public."AlbumCategory"
FOR EACH ROW EXECUTE FUNCTION public.bump_album_classification_revision();

COMMIT;
