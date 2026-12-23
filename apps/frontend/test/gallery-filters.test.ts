import test from 'node:test'
import assert from 'node:assert/strict'
import { galleryFiltersHref, hasGalleryFilters, parseGalleryFilters, toAlbumFilter } from '../src/lib/gallery-filters'

const none = { category: '', tags: [], search: '' }

test('a shared address gives back the same filters', () => {
  const filters = { category: 'birthday', tags: ['de-thuong', 'studio'], search: 'Hồng & cute' }
  const href = galleryFiltersHref(filters)
  assert.equal(href, '/thu-vien?category=birthday&tag=de-thuong,studio&search=H%E1%BB%93ng+%26+cute')
  assert.deepEqual(parseGalleryFilters(Object.fromEntries(new URL(href, 'https://a.test').searchParams)), filters)
  assert.deepEqual(toAlbumFilter(filters), { category: 'birthday', tag: 'de-thuong,studio', search: 'Hồng & cute' })
})

test('pages keep the filters', () => {
  assert.equal(galleryFiltersHref(none), '/thu-vien')
  assert.equal(galleryFiltersHref(none, 2), '/thu-vien?page=2')
  assert.equal(galleryFiltersHref({ ...none, tags: ['studio'] }, 2), '/thu-vien?tag=studio&page=2')
})

test('the same choice in another order has one address', () => {
  assert.deepEqual(
    parseGalleryFilters({ tag: 'studio,birthday' }),
    parseGalleryFilters({ tag: ['birthday', 'studio'] })
  )
})

test('advertising codes are not filters', () => {
  const filters = parseGalleryFilters({ utm_source: 'facebook', fbclid: 'x', page: '2' })
  assert.deepEqual(filters, none)
  assert.equal(hasGalleryFilters(filters), false)
})

test('a broken address keeps only what the API accepts', () => {
  assert.deepEqual(
    parseGalleryFilters({
      category: ['nu', 'nam'],
      tag: 'a,b,,b,<script>,c,d,e,f',
      search: `  hồng   ${'x'.repeat(200)}`
    }),
    { category: 'nu', tags: ['a', 'b', 'c', 'd', 'e'], search: `hồng ${'x'.repeat(95)}` }
  )
  assert.deepEqual(parseGalleryFilters({ category: '../admin', tag: '', search: '   ' }), none)
})
