BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL search_path = pg_catalog;

-- These models predate the migration baseline. Start with the primary keys
-- so fresh and partially provisioned installations share one column definition.
CREATE TABLE IF NOT EXISTS public."SiteSettings" (key text PRIMARY KEY);
CREATE TABLE IF NOT EXISTS public."Staff" (id text PRIMARY KEY);

-- A missing required value or name on a populated table needs human review.
-- Do not invent settings or identities to make the migration succeed.
ALTER TABLE public."SiteSettings"
    ADD COLUMN IF NOT EXISTS value text NOT NULL;

ALTER TABLE public."Staff"
    ADD COLUMN IF NOT EXISTS "fullName" text NOT NULL,
    ADD COLUMN IF NOT EXISTS phone text,
    ADD COLUMN IF NOT EXISTS email text,
    ADD COLUMN IF NOT EXISTS "avatarUrl" text,
    ADD COLUMN IF NOT EXISTS role text NOT NULL DEFAULT 'photographer',
    ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'active',
    ADD COLUMN IF NOT EXISTS note text,
    ADD COLUMN IF NOT EXISTS "createdAt" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- Only backfill missing timestamps. Prisma supplies @updatedAt for new writes.
DO $timestamps$
DECLARE
    model text;
BEGIN
    FOREACH model IN ARRAY ARRAY['SiteSettings', 'Staff'] LOOP
        IF NOT EXISTS (
            SELECT FROM pg_attribute
            WHERE attrelid = format('public.%I', model)::regclass
                AND attname = 'updatedAt' AND NOT attisdropped
        ) THEN
            EXECUTE format(
                'ALTER TABLE public.%I ADD COLUMN "updatedAt" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP',
                model
            );
            EXECUTE format('ALTER TABLE public.%I ALTER COLUMN "updatedAt" DROP DEFAULT', model);
        END IF;
    END LOOP;
END
$timestamps$;

CREATE UNIQUE INDEX IF NOT EXISTS "Staff_email_key" ON public."Staff" (email);
CREATE INDEX IF NOT EXISTS "Staff_role_status_idx" ON public."Staff" (role, status);

-- IF NOT EXISTS only checks names. Reject incompatible legacy fields and keys
-- without attempting a lossy type cast, deleting duplicates or inventing IDs.
-- Legacy timestamps may carry a time zone; Prisma reads both and they stay as is.
DO $contract$
DECLARE
    incompatible text;
BEGIN
    SELECT format('%I.%I', expected.model, expected.field) INTO incompatible
    FROM (VALUES
        ('SiteSettings', 'key',       'text',      true,  'primary'),
        ('SiteSettings', 'value',     'text',      true,  NULL),
        ('SiteSettings', 'updatedAt', 'timestamp', true,  NULL),
        ('Staff', 'id',               'text',      true,  'primary'),
        ('Staff', 'fullName',         'text',      true,  NULL),
        ('Staff', 'phone',            'text',      false, NULL),
        ('Staff', 'email',            'text',      false, 'unique'),
        ('Staff', 'avatarUrl',        'text',      false, NULL),
        ('Staff', 'role',             'text',      true,  NULL),
        ('Staff', 'status',           'text',      true,  NULL),
        ('Staff', 'note',             'text',      false, NULL),
        ('Staff', 'createdAt',        'timestamp', true,  NULL),
        ('Staff', 'updatedAt',        'timestamp', true,  NULL)
    ) AS expected(model, field, data_type, required, key_kind)
    LEFT JOIN pg_attribute a
        ON a.attrelid = format('public.%I', expected.model)::regclass
        AND a.attname = expected.field AND NOT a.attisdropped
    WHERE CASE a.atttypid WHEN 'timestamptz'::regtype THEN 'timestamp'::regtype ELSE a.atttypid END
            IS DISTINCT FROM expected.data_type::regtype
        OR a.attnotnull IS DISTINCT FROM expected.required
        OR (expected.key_kind IS NOT NULL AND NOT EXISTS (
            SELECT FROM pg_index i
            WHERE i.indrelid = a.attrelid AND i.indnkeyatts = 1 AND i.indkey[0] = a.attnum
                AND i.indisvalid AND i.indisunique AND i.indimmediate AND i.indpred IS NULL
                AND (expected.key_kind = 'unique' OR i.indisprimary)
        ))
    LIMIT 1;
    IF incompatible IS NOT NULL THEN
        RAISE EXCEPTION 'Check the type, nullability and key of % before migration', incompatible;
    END IF;
END
$contract$;

ALTER TABLE public."Staff" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."SiteSettings" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public."Staff", public."SiteSettings"
    FROM PUBLIC, anon, authenticated, service_role;

COMMIT;
