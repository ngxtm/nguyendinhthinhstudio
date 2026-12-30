BEGIN;

SET LOCAL lock_timeout = '5s';

-- The addresses albums, tags and categories used to have, so old public links
-- keep working. A row points at the record, not at its new address, so several
-- renames still move a visitor in one step.
CREATE TABLE public."SlugRedirect" (
    "type" TEXT NOT NULL,
    "oldSlug" TEXT NOT NULL,
    "targetId" TEXT NOT NULL,
    CONSTRAINT "SlugRedirect_pkey" PRIMARY KEY ("type", "oldSlug"),
    CONSTRAINT "SlugRedirect_type" CHECK ("type" IN ('album', 'tag', 'category'))
);

ALTER TABLE public."SlugRedirect" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."SlugRedirect" FROM PUBLIC, anon, authenticated, service_role;

-- A trigger, so every way of changing an address is remembered.
CREATE FUNCTION public.remember_slug()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.slug = NEW.slug THEN
    RETURN NULL;
  END IF;
  -- The address now belongs to this record, so it no longer points elsewhere.
  DELETE FROM public."SlugRedirect" WHERE "type" = TG_ARGV[0] AND "oldSlug" = NEW.slug;
  IF TG_OP = 'UPDATE' THEN
    INSERT INTO public."SlugRedirect" ("type", "oldSlug", "targetId")
    VALUES (TG_ARGV[0], OLD.slug, NEW.id)
    ON CONFLICT ("type", "oldSlug") DO UPDATE SET "targetId" = EXCLUDED."targetId";
  END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.remember_slug() FROM PUBLIC;

CREATE TRIGGER album_slug_memory
AFTER INSERT OR UPDATE OF slug ON public."Album"
FOR EACH ROW EXECUTE FUNCTION public.remember_slug('album');

CREATE TRIGGER tag_slug_memory
AFTER INSERT OR UPDATE OF slug ON public."Tag"
FOR EACH ROW EXECUTE FUNCTION public.remember_slug('tag');

CREATE TRIGGER category_slug_memory
AFTER INSERT OR UPDATE OF slug ON public."Category"
FOR EACH ROW EXECUTE FUNCTION public.remember_slug('category');

COMMIT;
