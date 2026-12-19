import test from 'node:test'
import assert from 'node:assert/strict'

const modulePath = new URL('../src/lib/public-album-detail-swr.ts', import.meta.url)

test('album image prefetch stays within one nearby batch on normal connections', async () => {
  const { getAlbumImagePrefetchPolicy } = await import(modulePath.href)
  for (const connection of [undefined, { effectiveType: '4g', saveData: false }]) {
    assert.deepEqual(getAlbumImagePrefetchPolicy(connection), { rootMargin: '0px 0px 400px 0px' })
  }
})

test('album image prefetch defers on Save-Data and constrained connections', async () => {
  const { getAlbumImagePrefetchPolicy } = await import(modulePath.href)

  for (const connection of [
    { effectiveType: 'slow-2g' },
    { effectiveType: '2g' },
    { effectiveType: '3g' },
    { effectiveType: '4g', saveData: true }
  ]) {
    assert.deepEqual(getAlbumImagePrefetchPolicy(connection), {
      rootMargin: '0px 0px 150px 0px'
    })
  }
})
