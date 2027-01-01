const { test } = require('node:test')
const assert = require('node:assert/strict')
const { build } = require('esbuild')
const { chromium } = require('@playwright/test')
const { createServer } = require('node:http')
const path = require('node:path')

const key = 'ndt_saved_albums'

const stubs = {
  'next/link': "import React from 'react'; export default function Link(props) { return <a {...props}/> }",
  'next/image': "import React from 'react'; export default function Image({ priority, ...props }) { return <img {...props}/> }",
  '@/lib/api/client': 'export async function apiClient() { return [] }',
  // What the API knows: published albums only, in an order of its own.
  '@/lib/api/albums': `
    export async function getAlbums(params) {
      (window.asked = window.asked || []).push(params)
      if (localStorage.getItem('fixture-offline')) throw new Error('offline')
      const wanted = params.ids.split(',')
      const data = ['c', 'b', 'a'].filter(id => wanted.includes(id))
        .map(id => ({ id, slug: id, title: 'Bộ ' + id, imageCount: 1 }))
      return { data, pagination: { hasMore: false, nextCursor: null, limit: 50 } }
    }`,
  '@/lib/public-gallery-swr': `
    export const publicGallerySWRConfig = {}
    export const getTagPageKey = () => () => null
    export const fetchTagPage = async () => ({})
    export const mergeTagPages = pages => pages.flatMap(page => page.data)`
}

async function bundle(root) {
  const result = await build({
    absWorkingDir: root,
    bundle: true,
    write: false,
    platform: 'browser',
    jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"development"' },
    stdin: {
      contents: `
        import React from 'react';
        import { createRoot } from 'react-dom/client';
        import Header from './src/app/components/layout/Header';
        import Card from './src/app/(public)/thu-vien/AlbumPreviewCard';
        import Saved from './src/app/(public)/da-luu/SavedAlbumsClient';
        import TagGallery from './src/app/(public)/thu-vien/tag/[slug]/TagGalleryClient';
        const album = id => ({ id, slug: id, title: 'Bộ ' + id, imageCount: 1, tags: [{ id: 't' }] });
        const view = location.search;
        createRoot(document.getElementById('root')).render(<>
          <Header logoText="NDT" />
          {view === '?saved' ? <Saved />
            : view === '?tag' ? <TagGallery slug="t" initialTag={{ id: 't', name: 'T', slug: 't' }}
                initialAlbums={[album('a')]} initialPagination={{ hasMore: false, nextOffset: null, limit: 20 }} />
            : <>{['a', 'b'].map(id => <div key={id} style={{ width: 300 }}><Card album={album(id)} animationDelay={0} /></div>)}</>}
        </>);
      `,
      resolveDir: root,
      loader: 'tsx'
    },
    plugins: [
      {
        name: 'fixture',
        setup(build) {
          build.onResolve({ filter: /^(next\/(link|image)|@\/lib\/(api\/(client|albums)|public-gallery-swr))$/ }, args => ({
            path: args.path,
            namespace: 'fixture'
          }))
          build.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({
            contents: stubs[args.path],
            loader: 'jsx',
            resolveDir: root
          }))
        }
      }
    ]
  })
  return result.outputFiles[0].text
}

test('a visitor saves albums on this device and finds them again', async t => {
  const root = path.resolve(__dirname, '..')
  const script = await bundle(root)
  const server = createServer((req, res) => {
    if (req.url === '/bundle.js') {
      res.setHeader('content-type', 'text/javascript')
      res.end(script)
      return
    }
    res.setHeader('content-type', 'text/html; charset=utf-8')
    res.end('<html><meta charset="utf-8"><div id="root"></div><script src="/bundle.js"></script></html>')
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const origin = 'http://127.0.0.1:' + server.address().port
  const browser = await chromium.launch({ headless: true })
  t.after(async () => {
    await browser.close()
    server.close()
  })

  // Each visitor starts with their own empty storage.
  async function visitor(stored) {
    const context = await browser.newContext()
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    if (stored !== undefined) {
      await page.goto(origin + '/?blank')
      await page.evaluate(([key, value]) => localStorage.setItem(key, value), [key, stored])
    }
    return { context, page, errors }
  }
  const heart = (page, title) => page.getByRole('button', { name: 'Lưu bộ ảnh ' + title })
  const headerHeart = page => page.locator('header a[href="/da-luu"]')
  const stored = page => page.evaluate(key => JSON.parse(localStorage.getItem(key) || '[]'), key)
  const titles = page => page.locator('h2').allTextContents()

  await t.test('save, reload, see newest first, remove', async () => {
    const { context, page, errors } = await visitor()
    await page.goto(origin)
    await heart(page, 'Bộ a').waitFor()
    assert.equal(await headerHeart(page).count(), 0)
    assert.equal(await heart(page, 'Bộ a').getAttribute('aria-pressed'), 'false')

    await heart(page, 'Bộ a').click()
    await heart(page, 'Bộ b').click()
    assert.equal(await heart(page, 'Bộ a').getAttribute('aria-pressed'), 'true')
    assert.equal(new URL(page.url()).pathname, '/', 'saving must not open the album')
    assert.deepEqual(await stored(page), ['b', 'a'])
    await headerHeart(page).waitFor()
    await page.reload()
    await page.locator('button[aria-pressed="true"]').nth(1).waitFor()

    await page.goto(origin + '/?saved')
    await page.getByRole('heading', { name: 'Bộ a' }).waitFor()
    assert.deepEqual(await titles(page), ['Bộ b', 'Bộ a'])
    await heart(page, 'Bộ b').click()
    await page.getByRole('heading', { name: 'Bộ b' }).waitFor({ state: 'detached' })
    assert.deepEqual(await titles(page), ['Bộ a'])
    await heart(page, 'Bộ a').click()
    await page.getByText('Chưa lưu bộ ảnh nào').waitFor()
    assert.equal(await headerHeart(page).count(), 0)
    assert.deepEqual(errors, [])
    await context.close()
  })

  await t.test('a tag page saves without opening the album', async () => {
    const { context, page } = await visitor()
    await page.goto(origin + '/?tag')
    await heart(page, 'Bộ a').click()
    assert.equal(new URL(page.url()).search, '?tag')
    assert.deepEqual(await stored(page), ['a'])
    assert.equal(await page.locator('a button').count(), 0, 'a button must not sit inside a link')
    await context.close()
  })

  await t.test('two tabs stay in step', async () => {
    const { context, page } = await visitor()
    await page.goto(origin)
    const other = await context.newPage()
    await other.goto(origin)
    await heart(other, 'Bộ a').waitFor()
    await heart(page, 'Bộ a').click()
    await other.locator('button[aria-pressed="true"]').waitFor()
    await context.close()
  })

  await t.test('an album no longer public is reported and can be dropped', async () => {
    const { context, page } = await visitor(JSON.stringify(['gone', 'a']))
    await page.goto(origin + '/?saved')
    await page.getByText('1 bộ đã lưu không còn hiển thị.').waitFor()
    assert.deepEqual(await titles(page), ['Bộ a'])
    await page.getByRole('button', { name: 'Xoá khỏi danh sách' }).click()
    await page.getByText('không còn hiển thị').waitFor({ state: 'detached' })
    assert.deepEqual(await stored(page), ['a'])
    await context.close()
  })

  await t.test('a failed load is not an empty list', async () => {
    const { context, page } = await visitor(JSON.stringify(['a']))
    await page.evaluate(() => localStorage.setItem('fixture-offline', '1'))
    await page.goto(origin + '/?saved')
    await page.getByText('Không tải được bộ ảnh đã lưu.').waitFor()
    assert.equal(await page.getByText('Chưa lưu bộ ảnh nào').count(), 0)
    await page.evaluate(() => localStorage.removeItem('fixture-offline'))
    await page.getByRole('button', { name: 'Thử lại' }).click()
    await page.getByRole('heading', { name: 'Bộ a' }).waitFor()
    await context.close()
  })

  await t.test('the list is full at 50', async () => {
    const full = Array.from({ length: 50 }, (_, i) => 'x' + i)
    const { context, page } = await visitor(JSON.stringify(full))
    await page.goto(origin)
    await heart(page, 'Bộ a').click()
    await page.getByText('Đã lưu đủ 50 bộ').waitFor()
    assert.deepEqual(await stored(page), full)
    await context.close()
  })

  await t.test('a browser that refuses to store says so', async () => {
    const { context, page, errors } = await visitor()
    await page.goto(origin)
    await heart(page, 'Bộ a').waitFor()
    await page.evaluate(() => {
      Storage.prototype.setItem = () => {
        throw new DOMException('blocked', 'QuotaExceededError')
      }
    })
    await heart(page, 'Bộ a').click()
    await page.getByText('Trình duyệt này không cho lưu.').waitFor()
    assert.equal(await heart(page, 'Bộ a').getAttribute('aria-pressed'), 'false')
    assert.deepEqual(errors, [])
    await context.close()
  })

  await t.test('damaged stored data starts over', async () => {
    for (const damaged of ['{oops', '{"a":1}', '[1,null,"a,b",""]']) {
      const { context, page, errors } = await visitor(damaged)
      await page.goto(origin)
      await heart(page, 'Bộ a').waitFor()
      assert.equal(await headerHeart(page).count(), 0, damaged)
      await heart(page, 'Bộ a').click()
      assert.deepEqual(await stored(page), ['a'])
      assert.deepEqual(errors, [])
      await context.close()
    }
  })
})
