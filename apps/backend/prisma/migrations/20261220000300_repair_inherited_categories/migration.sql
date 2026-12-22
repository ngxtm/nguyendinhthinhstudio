BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL search_path = pg_catalog;

-- Keep the tree and its direct assignments stable until the repair commits.
LOCK TABLE public."Category", public."AlbumCategory" IN SHARE ROW EXCLUSIVE MODE;

-- Each node has at most one parent. Nodes unreachable from any root belong
-- to a cycle or depend on one. Never guess which edge an editor meant to keep.
DO $validate$
BEGIN
    IF EXISTS (
        WITH RECURSIVE rooted(id) AS (
            SELECT id FROM public."Category" WHERE "parentId" IS NULL
            UNION ALL
            SELECT c.id FROM public."Category" c JOIN rooted r ON r.id = c."parentId"
        )
        SELECT id FROM public."Category" EXCEPT SELECT id FROM rooted
    ) THEN
        RAISE EXCEPTION 'Repair the category hierarchy before rebuilding inherited links';
    END IF;

    IF EXISTS (SELECT FROM public."AlbumCategory" WHERE source NOT IN ('manual', 'parent')) THEN
        RAISE EXCEPTION 'Unknown album category source. Review direct assignments before migration';
    END IF;
END
$validate$;

-- As in category-assignments.ts, a direct choice wins over any inherited path.
-- Preserve timestamps on existing rows, including direct links.
WITH RECURSIVE paths("albumId", "categoryId", depth) AS (
    SELECT "albumId", "categoryId", 0 FROM public."AlbumCategory" WHERE source = 'manual'
    UNION ALL
    SELECT p."albumId", c."parentId", p.depth + 1
    FROM paths p JOIN public."Category" c ON c.id = p."categoryId"
    WHERE c."parentId" IS NOT NULL
), desired AS (
    SELECT "albumId", "categoryId", min(depth) AS depth
    FROM paths GROUP BY "albumId", "categoryId"
), obsolete AS (
    DELETE FROM public."AlbumCategory" link
    WHERE link.source = 'parent' AND NOT EXISTS (
        SELECT FROM desired d
        WHERE d."albumId" = link."albumId" AND d."categoryId" = link."categoryId"
    )
)
INSERT INTO public."AlbumCategory" AS link ("albumId", "categoryId", source, depth)
SELECT "albumId", "categoryId", CASE WHEN depth = 0 THEN 'manual' ELSE 'parent' END, depth
FROM desired
ON CONFLICT ("albumId", "categoryId") DO UPDATE SET depth = EXCLUDED.depth
WHERE link.depth <> EXCLUDED.depth;

COMMIT;
