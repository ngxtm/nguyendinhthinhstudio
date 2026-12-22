# Production album import runbook

This importer is deliberately two-phase. The scan, enrich, and validate commands do not mutate production. Only execute with --execute-production can create, upload, tag, cover, or publish albums.

## 1. Scan the source archive

Use Node 24 or newer with the repository workspace dependencies installed.

```powershell
npx -p node@24 node scripts/import-ndt-albums.mjs scan `
  --source "C:\Users\Minh\Downloads\Compressed\ndtstudio-concept\CONCEPT NguyenDinhThinh STUDIO - Nhatrang" `
  --manifest ".artifacts\album-import\manifest.json"
```

The scan reads JPEG EXIF, groups 90-minute capture sessions into albums without an image-count split, creates review thumbnails, and records the PSD as skipped. Titles such as "Session 2025-..." are provisional and are replaced during enrichment. Images without EXIF are stored in the top-level unassignedImages pool instead of becoming one-image albums. It never calls the production API.

An album has no image-count limit. The admin upload screen still limits each file-selection batch to 50 images to keep browser processing manageable; repeat batches remain in the same album. Import execution can therefore keep every image in one album while observing the existing per-file WebP limits and API rate limits.

## 2. Enrich metadata

The AI step sends only reduced WebP thumbnails. It does not send source JPEGs. Configure the endpoint only in the process environment:

```powershell
$env:NDT_AI_BASE_URL = "https://your-openai-compatible-endpoint"
$env:NDT_AI_API_KEY = "<not printed or committed>"
$env:NDT_AI_MODEL = "gpt-5.6-terra"
npx -p node@24 node scripts/import-ndt-albums.mjs enrich `
  --manifest ".artifacts\album-import\manifest.json"
```

Set these variables in the same PowerShell window that runs enrich. Do not save the API key in an .env file or the manifest.

Enrichment first groups unassigned images with overlapping thumbnail windows, then generates the final concept title, slug, category, tags, SEO, cover candidates, and per-image alt text for every album. Unknown categories, proposed tags, missing EXIF dates, invalid SEO, and missing alt text remain review issues. Proposed tags create a separate tagBackfill section; do not approve until its old-album list is correct.

Album naming uses prompt version `artistic-collection-v2`. Beauty, Fashion, Editorial, Glamour, Cyber, and modern studio concepts may receive a polished English collection name. Áo dài, Vietnamese wedding, family, heritage, and traditional concepts prefer poetic Vietnamese or Hán–Việt written with the Vietnamese Latin alphabet. The prompt rejects literal descriptions and repetitive templates such as `Nàng Thơ`, `Bộ Ảnh`, `Chàng Trai`, and `Portrait`.

When this naming version is first used, the seven completed visual-grouping windows remain resumable, but older album-analysis checkpoint entries are refreshed once. The importer reads public production album titles and also reserves titles accepted during the current run. A duplicate final title/slug is sent back to AI for another name, up to three naming attempts; an unresolved collision is recorded as a failure instead of receiving an arbitrary numeric suffix. Subsequent runs reuse successful `artistic-collection-v2` album results.

The command prints progress such as `grouping 3/7` and `album 42/115`. Album analysis uses at most two concurrent AI requests. Transient `429` and `5xx` responses are retried up to three times, honoring `Retry-After` when present. A provider error includes only a bounded, sanitized error code/message; credentials and image data are never written to output.

Progress is saved atomically after every successful grouping window and album in:

```text
.artifacts\album-import\manifest.json.enrich-journal.json
```

If PowerShell closes, the network drops, or an AI item fails, run the same command again. Completed grouping windows and albums print `resumed` and are not sent to AI again. Failed items are retried while previously successful manifest changes remain intact. You may override the checkpoint location with `--checkpoint <path>`, but must keep using the same checkpoint for that manifest.

Starting enrichment removes any existing approval digest immediately. After enrichment is fully successful and the manifest has been reviewed, approval must be created again in step 4.

## 3. Repair incomplete AI metadata

If enrichment finishes but validation reports missing alt text, invalid cover/SEO, or unapproved proposed tags, run:

```powershell
npx -p node@24 node scripts/import-ndt-albums.mjs repair `
  --manifest ".artifacts\album-import\manifest.json"
```

Repair generates missing alt text in batches of at most eight images, repairs only invalid SEO/cover fields, and checkpoints progress at `.artifacts\album-import\manifest.json.repair-journal.json`. Re-run the same command after an interruption; completed batches print `resumed` and are not sent to AI again.

Unapproved proposed tags are preserved in `.artifacts\album-import\proposed-tags-review.md` and removed from this import. Existing production tag assignments remain unchanged. Repair never approves the manifest or calls a production write endpoint. Continue only when its final summary has `failed: 0`, `remainingReviewAlbums: 0`, and `valid: true`.

## 4. Review albums without EXIF dates

Generate the review report without calling AI or production and without modifying the manifest:

```powershell
npx -p node@24 node scripts/import-ndt-albums.mjs report-missing-exif `
  --manifest ".artifacts\album-import\manifest.json" `
  --output ".artifacts\album-import\missing-exif-albums.md"
```

The Markdown report lists the current title, slug, image count, cover path, every source image path, and an empty `Chosen shoot date` field. Supply a real `YYYY-MM-DD` date and clear the corresponding `missing_exif_date` review state in the manifest, or explicitly remove that album from this import. Approval remains blocked while an album or any image lacks its required capture date.

## 5. Change a cover in the manifest

Open the manifest and find the album's coverFile:

```json
{
    "title": "Dạ Tiệc Đỏ",
    "slug": "da-tiec-do",
    "coverFile": "folder/photo-0123.jpg",
    "images": [
        { "relativePath": "folder/photo-0123.jpg", "id": "image-..." },
        { "relativePath": "folder/photo-0150.jpg", "id": "image-..." }
    ]
}
```

Set `coverFile` to the exact `relativePath` of an image in the same album.
Paths use Unicode NFC. A root-level `a.jpg` takes precedence over
`nested/a.jpg` in every step. For older manifests a filename alone can
identify a unique match. If several folders contain that name, specify
the full relative path and validate again before approving.

## 6. Validate and approve

```powershell
npx -p node@24 node scripts/import-ndt-albums.mjs validate `
  --manifest ".artifacts\album-import\manifest.json" `
  --approve
```

Approval binds the album metadata, source hashes, covers and tag backfill to
one digest. Each image needs a unique ID in its album and nonblank alt text.
Use a real calendar date in `YYYY-MM-DD` form for `shootDate`. Timestamps,
year zero and impossible dates such as `2026-02-29` are rejected.

Each proposed tag needs a unique name and slug. Only put **older** albums
in its `albumSlugs`. Assign tags for this batch directly in `tagSlugs`.
Review the final file before approving. Once execution starts, retain an
unchanged copy of that approval with the journal.

## 7. Execute production

Use a short-lived admin Supabase access token. Never put it in the manifest, journal, command history, logs, or git:

```powershell
$env:NDT_ADMIN_ACCESS_TOKEN = "<short-lived-admin-access-token>"
npx -p node@24 node scripts/import-ndt-albums.mjs execute `
  --manifest ".artifacts\album-import\manifest.json" `
  --execute-production
```

Deploy the [matching migrations and backend](../deployment/prisma-migrations.md)
before starting this importer. Pause older importer versions during rollout.
The runner works in shoot-date order, oldest first. It limits presign and
confirm requests to 60 each per rolling ten-minute window and honors
`retryAfter`.

Before writing, the runner checks the full batch, including resumed album
snapshots, backfill targets, label conflicts and missing uploads. It verifies
source hashes and stages the WebP files needed for this run in a private
temporary directory. Allow enough free disk space for those files. The
runner checks each staged file again before upload and removes the directory
on exit. Existing, verified uploads need no local JPEG.

Backfill checkpoints the plan and each completed write. Each album receives
one PATCH with its original classification version and an `addTags` list
of approved ID and slug pairs. The server locks and verifies those pairs,
then appends only missing links. The runner checks the returned IDs and
slugs before recording success. A retry reads the current state before
deciding what remains. Removing the last tag also invalidates a saved
version, so a retry cannot restore an editor's removal. Changes already
committed to other albums survive a later error. Run one importer at a time
for each journal.

1. Create a draft with the approved metadata and direct labels. Record the
   album ID and `classificationVersion` before the first upload.
2. Request each upload with `expectedAlbumStatus: "draft"`. Checkpoint each
   consumed image ID. A retry reuses completed uploads and can recover an
   interrupted upload using a request ID bound to the album ID, source ID
   and source digest. Two JPEGs with different EXIF can produce byte-identical
   WebP files. Their upload IDs remain distinct. To reconcile an older request,
   use the same administrator account. Only that administrator's draft upload
   receipts are available to the importer. Keep the JPEG for any image that
   still needs uploading or replay.
3. Send one admin `PATCH /albums/:id/finalize-import` with the approved
   metadata, version, tags, direct categories, cover ID and every image ID
   and alt text. The backend checks the draft, outstanding uploads and exact
   completed image set. It saves alt text, cover, count and publication in
   one transaction. A repeated request for the identical published album
   returns its original receipt.

The journal lives at `<sourceRoot>.album-import-journal.json` unless the
manifest sets `journalPath`. Keep it private and retain it with the approved
manifest. It records progress, IDs, digests, the original version and safe
error codes. A matching journal is required for an existing slug.

## 8. Recover a previously approved batch with missing alt text

Older versions could approve blank alt text. If there is no execution
journal yet, fill the blanks, review the manifest and use steps 6 and 7.
For a partially executed batch, keep both the original approved manifest and
its journal in place. Stop the previous importer. Copy the manifest to a
different file and fill **only** the missing or whitespace-only image alt
text. Keep every source, image ID, album, cover, label, backfill entry and
journal path unchanged. Do not run enrichment or batch repair over that copy.

Review and approve the corrected copy. With the matching backend deployed
and the short-lived admin session from step 7, run the explicit recovery.

```powershell
node scripts/import-ndt-albums.mjs validate --approve `
  --manifest ".artifacts\album-import\corrected.json"
node scripts/import-ndt-albums.mjs execute --execute-production `
  --manifest ".artifacts\album-import\corrected.json" `
  --recover-missing-alt-from ".artifacts\album-import\manifest.json"
```

Recovery checks both approvals and the original journal, then verifies
the remote albums before writing a separate `<journalPath>.alt-recovery.json`.
Keep all four files. Repeat the same recovery command after interruption.
Completed backfills and uploaded images are reused. Drafts finish through
the normal publication transaction. A published album keeps its publication
date and cover. During recovery the importer identifies each blank field,
including a null caption on an unfinished upload. The API checks those
values under lock and records each caption it fills in the same transaction.
An identical retry succeeds while the captions match. Once the importer has
filled a caption, clearing it in admin leaves it blank even if the importer
lost its response and retries. A conflicting retry returns HTTP 409
(`album_import_content_changed`). Use the editor to change that caption.
Unexpected images, labels, versions and album states also stop the affected
operation before any changes commit.

If the original approval is missing, restore it from your trusted backup.
Never edit the digest, delete a checkpoint, or start a fresh import over
an existing slug to bypass a mismatch.

## 9. Failure handling

- **Interrupted request**. Re-run with the same approved manifest and journal.
  If the response was lost after publication, the runner verifies the published
  album and skips it. A failed local attempt can therefore correspond to an
  already published album. Verify the remote state before taking action.
- **Older journal**. The runner pins a missing version only after matching the
  remote album, metadata, SEO, direct categories, tags and known image
  checkpoints. Inherited categories are derived from the tree. A published
  album must also have exactly the approved images, alt text and cover.
- **HTTP 409**. Keep the original version and checkpoints. For
  `album_classification_changed`, review changes to labels or their hierarchy
  with the editor. For `album_image_membership_mismatch`,
  `album_import_content_changed` or `album_import_inactive`, compare the
  images, cover, metadata, alt text and album state with the approval.
  For `album_upload_in_progress`, let the outstanding upload finish and
  recheck membership. Resolve any `upload_request_conflict` against the
  original draft and session. Never replace the version, discard the journal
  or force publication to bypass a conflict.
- **Changed approval**. The old journal is bound to its original digest.
  Step 8 only supports missing alt text. Reconcile any other changes with
  the editor before planning another import.
- **Source or backfill mismatch**. For `source_digest_mismatch`, restore the
  exact approved JPEG. Resolve `image_filename_invalid` before uploading.
  For `tag_backfill_album_changed` or `tag_backfill_label_changed`, check
  the editor's latest assignments and the recorded progress before retrying.
- **HTTP 401**. Execution stops before the next album. Renew the short-lived
  admin session and resume. Other per-album failures are recorded while
  unrelated albums continue.
