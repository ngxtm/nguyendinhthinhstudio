BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL search_path = pg_catalog;

-- These tables are served by the backend. RLS alone does not restrict
-- TRUNCATE, or a Data API role with BYPASSRLS. Leave the auth hook and the
-- audit table's column-level INSERT grants under their own RBAC contract.
DO $permissions$
DECLARE
    table_name text;
BEGIN
    FOREACH table_name IN ARRAY ARRAY[
        'Album', 'AlbumCategory', 'AlbumTag', 'AlbumTranslation',
        'Booking', 'Category', 'CategoryTranslation', 'CloudflareStaticAssetMigration',
        'Coupon', 'Image', 'ImageObjectDeletion', 'ImageStorageMigration',
        'ImageTranslation', 'ImageUpload', 'ImageUploadIdempotency',
        'ImageUploadPromotion', 'ImageUploadPromotionConflict',
        'ImageUploadRateLimitEvent', 'ImageUploadReconcilerHeartbeat',
        'PaymentOrder', 'Profile', 'SiteSettings', 'Staff', 'Tag',
        'TagTranslation', 'UserCoupon', 'UserFavorite', '_prisma_migrations'
    ] LOOP
        -- These two legacy models predate the checked-in baseline.
        IF table_name IN ('SiteSettings', 'Staff')
           AND to_regclass(format('public.%I', table_name)) IS NULL THEN
            CONTINUE;
        END IF;

        EXECUTE format('ALTER TABLE ONLY public.%I ENABLE ROW LEVEL SECURITY', table_name);
        EXECUTE format(
            'REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon, authenticated, service_role',
            table_name
        );
    END LOOP;
END
$permissions$;

REVOKE ALL ON SEQUENCE public."ImageUploadRateLimitEvent_id_seq"
    FROM PUBLIC, anon, authenticated, service_role;

-- Without FOR ROLE this affects only objects subsequently created by the
-- migration role in public. Other owners, schemas and grants are independent.
ALTER DEFAULT PRIVILEGES IN SCHEMA public
    REVOKE ALL ON TABLES FROM PUBLIC, anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
    REVOKE ALL ON SEQUENCES FROM PUBLIC, anon, authenticated, service_role;

COMMIT;
