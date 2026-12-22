# Production Prisma Migrations

Dokploy deploys the Compose stack with its default command. The one-shot
`backend-migrate` service runs `prisma migrate deploy` before a new backend
revision can start. Do not put migration commands in the backend startup or the
upload-cleanup schedule.

## Normal deployment

1. Create migrations locally with `prisma migrate dev` and review the generated
   SQL.
2. Commit `schema.prisma` and the new `prisma/migrations` directory together.
3. Validate on a PostgreSQL staging clone.
4. Confirm Supabase backup/PITR before destructive or large migrations.
5. Deploy normally from Dokploy; leave **Advanced → Run Command** empty.
6. Confirm `backend-migrate` exited with status `0`, then confirm backend and
   frontend are healthy.

No pending migration is a successful deployment and is expected to log:

```text
No pending migrations to apply.
```

## Album scans, application permissions and legacy data

All seven migrations run even when AI is disabled. Each has its own transaction
and a five-second timeout for acquiring a lock.

| Order | Migration | Effect |
| --- | --- | --- |
| 1 | `20261220000100_album_suggestion_review` | Creates the scan queue and pending reviews. Enables RLS and revokes direct Data API grants. |
| 2 | `20261220000200_restrict_application_tables` | Restricts the listed application tables, migration history, upload rate-limit sequence and the migration owner's default grants in `public`. |
| 3 | `20261220000300_repair_inherited_categories` | Rebuilds inherited categories from direct assignments. Keeps direct choices at depth zero, uses the shortest ancestor path and removes obsolete inherited links. |
| 4 | `20261220000400_restore_staff_and_site_settings` | Creates missing staff and settings tables or supplements compatible legacy tables. Checks required columns and keys, adds indexes, enables RLS and revokes direct access. |
| 5 | `20261221000100_album_label_assignment_ids` | Gives every tag and category link a database-generated UUID, including existing rows. Reattaching a label invalidates earlier bulk removal confirmations. |
| 6 | `20261221000200_album_classification_revision` | Rotates the album revision in the same transaction as tag or category link changes, including removal of the last link. Existing albums retain the original version format until the first change. |
| 7 | `20261221000300_image_import_alt_receipt` | Records which captions the importer has filled. Existing images start with the flag off. |

### Before deploying

- Confirm a recoverable backup and test the upgrade on a staging clone. Preserve
  an inventory of existing grants, default privileges and direct category links.
- Identify every external client using `PUBLIC`, `anon`, `authenticated` or
  `service_role` for these tables. Move it to the backend or arrange reviewed,
  minimal grants before rollout. The auth hook, `user_roles` and append-only
  audit table keep their existing permissions. Check database-wide default
  grants and other owners separately. The tests use the same non-superuser
  owner for migrations and the backend. A separate runtime role needs explicit
  privileges and an RLS access path.
- Check that every category reaches a root, that links use only `manual` or
  `parent` and that the direct assignments are correct. The repair cannot
  recover a manual choice previously recorded as inherited. Schedule a quiet
  period for writes to `Category` and `AlbumCategory` while it holds locks.
- Compare existing `Staff` and `SiteSettings` columns to the Prisma models.
  Check the primary keys, missing names or values, duplicate non-null staff
  emails and index definitions. Resolve discrepancies with the data owner.
  The migration rejects incompatible fields and keys and preserves existing
  settings, including the saved studio prices.
- Allow time and disk space for rewriting both link tables under exclusive
  locks while PostgreSQL fills in the UUIDs. Reopen any bulk removal preview
  after the upgrade or a 409 response and verify the label and albums again.
- The link triggers run with the writer's permissions. A separate runtime
  role that changes links must be able to update the album revision.
  Drain old importers before the upgrade. The new caption flag cannot
  reconstruct which captions a previous release filled and an editor cleared.

### Release order and recovery

1. Pause imports and admin writes. Drain old writers before the category repair
   and keep `ALBUM_AI_ENABLED` and `ALBUM_AI_AUTO_SCAN_ENABLED` off initially.
2. Deploy the migrations and backend, then the matching admin UI and
   [album importer](../runbooks/production-album-import.md). Verify migration
   history, authenticated admin reads, public album visibility, direct and
   inherited category counts, and the saved studio prices before resuming.
3. Refresh open admin tabs. A label replacement must include the
   `classificationVersion` from the admin album detail. The same applies to
   additive backfills with `addTags`. HTTP 409 with
   `album_classification_changed` means the client omitted it
   (`version_required`), used a stale snapshot (`version_mismatch`) or
   supplied a tag ID and slug that no longer match (`tag_identity_changed`).
   Reload labels, review the selection and save again. Metadata-only edits
   can omit the version when they omit both label arrays.
   When deleting a tag or category, fetch its `GET /:id/usage` preview,
   then include its `usageVersion` in the DELETE query string. Bulk
   removal takes the same value in the POST body. Refresh the preview and
   confirm again after any conflict.
4. Enable manual AI previews only after verifying the private OmniRoute
   connection and the Cloudflare fallback. Enable automatic scans separately
   when ready. Suggestions await admin approval.

On a failed migration, check which earlier transactions committed before
retrying. A timeout or invalid legacy data rolls back the failing transaction.
Preserve the journal and keep imports paused if the backend is rolled back.
Reverting an application image leaves grants, defaults and repaired links in
place. Use a reviewed forward migration or restore from the verified backup
for data or permission recovery. Avoid resuming old writers that can recreate
stale links.

Run the isolated PostgreSQL 17 checks from `apps/backend` with Docker available.
They cover fresh installation, upgrade, failed transactions, repeat deployment,
concurrent writes, Data API roles and the Supabase RBAC contract.

```sh
npm run test:integration -- --runTestsByPath test/album-scans.integration-spec.ts test/app-table-permissions.integration-spec.ts
```

## Verify from the VPS

Find the migration container for the Dokploy Compose project:

```sh
docker ps -a --filter 'name=backend-migrate' \
  --format 'table {{.ID}}\t{{.Names}}\t{{.Status}}'
```

Inspect its logs and require exit status `0`:

```sh
MID=$(docker ps -aq --filter 'name=backend-migrate' | head -n 1)
test -n "$MID"
docker logs "$MID"
test "$(docker inspect -f '{{.State.ExitCode}}' "$MID")" = "0"
```

Read the Compose project label and check that project's backend health:

```sh
PROJECT=$(docker inspect -f '{{ index .Config.Labels "com.docker.compose.project" }}' "$MID")
BID=$(docker ps -q \
  --filter "label=com.docker.compose.project=$PROJECT" \
  --filter 'label=com.docker.compose.service=backend' | head -n 1)
test -n "$BID"
docker inspect -f '{{.State.Health.Status}}' "$BID"
```

Expected: `healthy`.

## Migration failure

Do not run `prisma migrate dev`, `prisma db push`, append `|| true`, or edit an
already-applied migration. Read the failed migration log first. Then use the
failed container's Compose labels to run status with the same migration image,
project, configuration, and environment:

```sh
PROJECT=$(docker inspect -f '{{ index .Config.Labels "com.docker.compose.project" }}' "$MID")
WORKDIR=$(docker inspect -f '{{ index .Config.Labels "com.docker.compose.project.working_dir" }}' "$MID")
CONFIG=$(docker inspect -f '{{ index .Config.Labels "com.docker.compose.project.config_files" }}' "$MID")
cd "$WORKDIR"
docker compose -p "$PROJECT" -f "$CONFIG" run --rm backend-migrate \
  /app/node_modules/.bin/prisma migrate status \
  --schema /app/prisma/schema.prisma
```

Use `prisma migrate resolve` only after confirming whether the SQL completed and
how `_prisma_migrations` records it. Fix forward with a new migration whenever
possible.

## Rollback

For additive migrations, leave the new schema in place and redeploy the previous
application revision. Prisma has no automatic down migration. Restore the
database only for confirmed data damage and only from a verified backup/PITR
point.

Breaking schema changes must use expand-migrate-contract across separate
releases so the old and new applications remain compatible during deployment.
