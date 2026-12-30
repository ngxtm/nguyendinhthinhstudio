import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const read = (path: string) => readFileSync(new URL('../src/' + path, import.meta.url), 'utf8')

test('the saved page belongs to one visitor, so search engines must skip it', () => {
  const page = read('app/(public)/da-luu/page.tsx')
  assert.doesNotMatch(page, /['"]use client['"]/)
  assert.match(page, /index:\s*false/)
  assert.doesNotMatch(read('lib/server/public-sitemap.ts'), /da-luu/)
})

test('an album page offers to save the album', () => {
  assert.match(read('app/(public)/thu-vien/[slug]/AlbumDetailClient.tsx'), /<SaveAlbumButton\b/)
})

// The catalog test only compares catalogs with each other, so a text missing
// from all of them would show visitors Vietnamese.
test('every text about saved albums is translated', () => {
  const sources = [
    'app/components/common/SaveAlbumButton.tsx',
    'app/(public)/da-luu/SavedAlbumsClient.tsx',
    'app/(public)/da-luu/page.tsx'
  ].map(read).join('\n')
  const texts = [...sources.matchAll(/(?:\bt\(|title:|description:)\s*'([^']+)'/g)].map(match => match[1])
  assert.ok(texts.length >= 10, 'the texts must be found')
  for (const locale of ['en', 'ru', 'zh-Hans', 'zh-Hant']) {
    const catalog = JSON.parse(read(`lib/i18n/catalogs/public/${locale}.json`))
    for (const text of texts) assert.ok(catalog[text], `${locale}: ${text}`)
  }
})
