import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const imagesApi = readFileSync(new URL('../src/lib/api/images.ts', import.meta.url), 'utf8')
const detailClient = readFileSync(
  new URL('../src/app/(public)/thu-vien/[slug]/AlbumDetailClient.tsx', import.meta.url),
  'utf8'
)
const detailPage = readFileSync(new URL('../src/app/(public)/thu-vien/[slug]/page.tsx', import.meta.url), 'utf8')

test('album detail maps only the primary album 404 to notFound and keeps image errors observable', () => {
  assert.match(detailPage, /getCachedPublicAlbum/)
  assert.match(detailPage, /error instanceof ApiError && error\.status === 404\) return redirectOldSlugOrNotFound\('album'/)
  assert.match(detailPage, /throw error/)
  assert.match(detailPage, /const albumPromise = getPublicAlbumOrNotFound\(slug\)/)
  assert.match(detailPage, /getPublicAlbumPage\(slug, \{[\s\S]*getAlbum: \(\) => albumPromise[\s\S]*getAlbumImageBatch[\s\S]*\}\)/)
  assert.match(detailPage, /initialImagePage=\{initialImagePage\}/)
  assert.doesNotMatch(detailPage, /Album không tìm thấy \| NDTStudio/)
})

test('public album image API requests four-image cursor batches', () => {
  assert.match(imagesApi, /\/images\/album\/\$\{encodeURIComponent\(albumId\)\}\/batch/)
  assert.match(imagesApi, /PUBLIC_ALBUM_IMAGE_BATCH_SIZE\s*=\s*4/)
  assert.match(imagesApi, /cursor/)
})

test('public album detail reveals ready images independently and prefetches without a footer status', () => {
  assert.match(detailClient, /getAlbumImagePageKey/)
  assert.match(detailClient, /fetchAlbumImagePage/)
  assert.match(detailClient, /mergeAlbumImagePages/)
  assert.match(detailClient, /loadMoreRef/)
  assert.match(detailClient, /onLoad=\{event => checkImage\(event.currentTarget\)\}/)
  assert.match(detailClient, /if \(!node\?\.complete\) return/)
  assert.match(detailClient, /onError=\{\(\) => setRetry\(true\)\}/)
  assert.doesNotMatch(detailClient, /new window.Image|loadImageWithRetry|readyImages/)
  assert.match(detailClient, /album-image-reveal/)
  assert.match(detailClient, /fetchPriority/)
  assert.doesNotMatch(detailClient, /imagesLoaded/)
  assert.doesNotMatch(detailClient, /display:\s*imagesLoaded/)
  assert.doesNotMatch(detailClient, /animate-pulse/)
  assert.doesNotMatch(detailClient, /Đang tải thêm/)
  assert.doesNotMatch(detailClient, /Đã hiển thị tất cả/)
})

test('public album detail zoom-out reveal stays inside the fixed masonry image frame', () => {
  assert.match(detailClient, /loaded \? 'album-image-reveal' : 'opacity-0'/)
  assert.match(detailClient, /overflow-hidden rounded-md/)
  assert.match(detailClient, /animation: albumImageReveal 700ms ease-out both/)
  assert.match(detailClient, /transform: scale\(1\.1\)/)
  assert.match(detailClient, /transform: scale\(1\)/)
  assert.match(detailClient, /prefers-reduced-motion: reduce[\s\S]*?animation: none/)
})

test('album grid reserves responsive slots and lets the browser choose a single preview', () => {
  assert.match(detailClient, /\{images\.map\(\(image, index\) =>/)
  assert.match(detailClient, /aspectRatio: image\.width && image\.height/)
  assert.match(detailClient, /getResponsiveImageProps\(image, '\(max-width: 768px\) calc\(50vw - 20px\), 25vw'/)
  assert.match(detailClient, /breakpointCols=\{\{ default: 4, 768: 2 \}\}/)
  assert.match(detailClient, /loading="lazy"/)
  assert.match(detailClient, /getResponsiveImageProps\(album\.coverImage,[\s\S]*?fetchPriority="high"/)
  assert.doesNotMatch(detailClient, /src=\{image\.largeUrl\}/)
})

test('only fetches the next batch near the viewport and defers related images', () => {
  assert.doesNotMatch(detailClient, /prefetchPolicy\.immediate/)
  assert.match(detailClient, /isIntersecting\) loadMore\(\)/)
  assert.match(detailClient, /if \(!target \|\| !hasMore \|\| loadingMore \|\| error\) return/)
  assert.match(detailClient, /\(!hasMore \|\| error\) && relatedAlbums\.length > 0/)
  assert.match(detailClient, /related\.coverImage,[\s\S]*?fetchPriority="low"/)
})

test('lightbox loads remaining album metadata on demand and limits adjacent preloading', () => {
  assert.match(detailClient, /lightbox\.options\.openPromise = async \(\) => \{[\s\S]*?getAlbumImages\(album\.id, locale\)/)
  assert.match(detailClient, /lightbox\.loadAndOpen\(index, slides\)/)
  assert.match(detailClient, /preload: \[0, 1\]/)
  assert.match(detailClient, /image\.xlargeUrl \|\| image\.largeUrl/)
})

test('album detail lets the gallery and related content use the available width', () => {
  assert.match(detailClient, /min-h-screen bg-neutral-50 px-4 py-12 md:px-8 lg:px-16/)
  assert.match(detailClient, /<div className="w-full">/)
  assert.doesNotMatch(detailClient, /<div className="mx-auto max-w-7xl">/)
  assert.match(detailClient, /<div className="mx-auto mb-12 max-w-5xl md:mb-16">/)
})
