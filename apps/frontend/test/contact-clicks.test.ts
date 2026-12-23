import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { albumSlugFromPath, contactChannel } from '../src/lib/contact-clicks'

test('studio contact links are recognised by channel', () => {
  for (const [href, channel] of [
    ['tel:+84983885473', 'phone'],
    ['https://zalo.me/0983885473', 'zalo'],
    ['https://facebook.com/nguyendinhthinhstudio', 'facebook'],
    ['https://www.facebook.com/nguyendinhthinhstudio', 'facebook'],
    ['https://m.facebook.com/nguyendinhthinhstudio', 'facebook'],
    ['https://www.tiktok.com/@nguyendinhthinhstudio', 'tiktok'],
    ['https://tiktok.com/@nguyendinhthinhstudio/?lang=vi', 'tiktok']
  ]) {
    assert.equal(contactChannel(href), channel, href)
  }
})

test('other links, shares, videos and look-alike hosts are not contacts', () => {
  for (const href of [
    'https://zalo.me.evil.com/0983885473',
    'https://evilzalo.me/0983885473',
    'https://evil.com/?to=https://zalo.me/1',
    'https://zalo.me@evil.com/',
    'https://facebook.com.evil.com/studio',
    'https://www.facebook.com/sharer/sharer.php?u=https://ndtstudio.com.vn',
    'https://www.facebook.com/sharer.php?u=x',
    'https://www.facebook.com/share.php?u=x',
    'https://www.facebook.com/dialog/share?href=x',
    'https://www.tiktok.com/@nguyendinhthinhstudio/video/7300000000000000000',
    'https://www.tiktok.com/@nguyendinhthinhstudio/photo/7300000000000000000',
    'https://www.tiktok.com/',
    'https://www.instagram.com/nguyendinhthinhstudio',
    'mailto:studio@example.com',
    'https://maps.google.com/?q=studio',
    'https://ndtstudio.com.vn/lien-he',
    'javascript:void(0)',
    'not a url'
  ]) {
    assert.equal(contactChannel(href), null, href)
  }
})

test('only an album page names an album', () => {
  assert.equal(albumSlugFromPath('/thu-vien/hong-cute'), 'hong-cute')
  assert.equal(albumSlugFromPath('/thu-vien/hong-cute/'), 'hong-cute')
  assert.equal(albumSlugFromPath('/thu-vien/n%C3%A0ng-sen'), 'nàng-sen')
  for (const path of [
    '/',
    '/thu-vien',
    '/thu-vien/',
    '/thu-vien/danh-muc',
    '/thu-vien/tag',
    '/thu-vien/danh-muc/beauty',
    '/thu-vien/tag/sen',
    '/thu-vien/%E0%A4%A',
    '/thu-vien/a%2Fb',
    '/lien-he',
    '/en/thu-vien/hong-cute'
  ]) {
    assert.equal(albumSlugFromPath(path), undefined, path)
  }
})

test('the public layout counts clicks on every public page', () => {
  const layout = readFileSync(new URL('../src/app/(public)/layout.tsx', import.meta.url), 'utf8')
  assert.match(layout, /<ContactClicks \/>/)
})
