const { test } = require('node:test')
const assert = require('node:assert/strict')
const { build } = require('esbuild')
const { chromium, expect } = require('@playwright/test')
const { readFile } = require('node:fs/promises')
const path = require('node:path')
const postcss = require('postcss')

const origin = 'https://studio.test'
const apiOrigin = 'https://api.studio.test'
const root = path.resolve(__dirname, '..')
let browser, script, style

test.before(async () => {
  const cssFile = path.join(root, 'src/app/globals.css')
  const css = await postcss([require('@tailwindcss/postcss')({ base: root })]).process(
    await readFile(cssFile, 'utf8'),
    { from: cssFile }
  )
  style = css.css
  const bundle = await build({
    absWorkingDir: root,
    bundle: true,
    write: false,
    platform: 'browser',
    jsx: 'automatic',
    define: {
      'process.env.NODE_ENV': '"production"',
      'process.env.NEXT_PUBLIC_API_URL': JSON.stringify(apiOrigin),
      'process.env.NEXT_PUBLIC_ADMIN_API_ORIGINS': JSON.stringify(apiOrigin)
    },
    stdin: {
      contents: `
        import { createRoot } from 'react-dom/client'
        import { Toaster } from 'sonner'
        import Page from './src/app/admin/albums/page'
        createRoot(document.getElementById('app')).render(<><Page /><Toaster /></>)
      `,
      loader: 'tsx',
      resolveDir: root
    },
    plugins: [
      {
        name: 'signed-in-admin',
        setup(builder) {
          builder.onResolve({ filter: /^(next\/(navigation|link)|.*\/auth\/supabase)$/ }, ({ path }) => ({
            path,
            namespace: 'fixture'
          }))
          builder.onLoad({ filter: /.*/, namespace: 'fixture' }, ({ path }) => ({
            loader: 'jsx',
            resolveDir: root,
            contents:
              path === 'next/link'
                ? 'export default function Link(props) { return <a {...props} /> }'
                : `
              export const useSearchParams = () => new URLSearchParams(location.search)
              export const useRouter = () => ({ replace: href => history.replaceState(null, '', href) })
              export const getBrowserSupabase = () => ({ auth: {
                getSession: async () => ({ data: { session: { access_token: 'test-token' } } })
              } })
            `
          }))
        }
      }
    ]
  })
  script = bundle.outputFiles[0].text
  browser = await chromium.launch()
})
test.after(() => browser?.close())

const tags = [
  { id: 't-bien', name: 'Biển', slug: 'bien' },
  { id: 't-studio', name: 'Studio', slug: 'studio' }
]
const categories = [
  { id: 'c-family', name: 'Gia đình', slug: 'gia-dinh' },
  { id: 'c-baby', name: 'Trẻ em', slug: 'tre-em', parentId: 'c-family' }
]

function album(index, fields = {}) {
  const { tagSlugs = [], categorySlugs = [], ...rest } = fields
  return {
    id: `a${index}`,
    title: `Bộ ảnh ${index}`,
    slug: `bo-anh-${index}`,
    status: 'published',
    isFeatured: false,
    imageCount: 12,
    viewCount: 340,
    // The API returns link rows, not plain tags.
    tags: tags.filter(tag => tagSlugs.includes(tag.slug)).map(tag => ({ albumId: `a${index}`, tagId: tag.id, tag })),
    categories: categories
      .filter(item => categorySlugs.includes(item.slug))
      .map(item => ({ ...item, depth: 0, source: 'manual' })),
    ...rest
  }
}

const library = () => [
  album(1, { title: 'Nắng bên bờ biển', tagSlugs: ['bien', 'studio'], categorySlugs: ['gia-dinh'] }),
  album(2, { title: 'Tháng năm', tagSlugs: ['studio'], categorySlugs: ['tre-em'] }),
  album(3, { title: 'Bình minh trên đồi', categorySlugs: ['gia-dinh'] }),
  album(4, { title: 'Bản nháp chưa gắn thẻ', status: 'draft' }),
  ...Array.from({ length: 26 }, (_, i) => album(i + 5, { tagSlugs: ['studio'] }))
]

async function open(t, query = '', { width = 1280, labels = 200 } = {}) {
  const page = await browser.newPage({ viewport: { width, height: 900 } })
  page.setDefaultTimeout(5000)
  const errors = []
  const albums = library()
  const writes = []
  const server = { fail: undefined, wait: undefined }
  page.on('pageerror', error => errors.push(error.message))
  t.after(async () => {
    await page.close()
    assert.deepEqual(errors, [])
  })
  await page.route('**/*', async route => {
    const request = route.request()
    const url = new URL(request.url())
    if (url.origin === origin) {
      return route.fulfill({
        contentType: 'text/html',
        body: `<!doctype html><html lang="vi"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><style>${style}</style><body class="bg-gray-50 text-gray-900"><main id="app" class="mx-auto w-full max-w-7xl px-4 py-6 sm:px-6 lg:px-8"></main><script>${script.replaceAll('</script', '<\\/script')}</script></body></html>`
      })
    }
    const headers = {
      'access-control-allow-origin': origin,
      'access-control-allow-headers': 'Authorization,Content-Type',
      'access-control-allow-methods': 'GET,POST,OPTIONS'
    }
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers })
    const respond = (json, status = 200) => route.fulfill({ json, status, headers })
    if (request.headers().authorization !== 'Bearer test-token') errors.push('missing admin authorization')
    if (url.pathname === '/tags') return respond(tags, labels)
    if (url.pathname === '/categories/admin') return respond(categories, labels)
    if (url.pathname === '/albums/admin') {
      const query = Object.fromEntries(url.searchParams)
      const limit = Number(query.limit)
      const page = Number(query.page)
      const rows = albums.filter(
        item =>
          (!query.status || item.status === query.status) &&
          (!query.category || item.categories.some(({ slug }) => slug === query.category)) &&
          (!query.tag || item.tags.some(({ tag }) => tag.slug === query.tag)) &&
          (query.untagged !== 'true' || item.tags.length === 0) &&
          (!query.search || item.title.toLowerCase().includes(query.search.toLowerCase()))
      )
      return respond({
        data: rows.slice((page - 1) * limit, page * limit),
        pagination: {
          hasMore: page * limit < rows.length,
          nextCursor: null,
          limit,
          page,
          total: rows.length,
          totalPages: Math.ceil(rows.length / limit)
        }
      })
    }
    if (url.pathname === '/albums/admin/bulk-tags' && request.method() === 'POST') {
      const data = request.postDataJSON()
      writes.push(data)
      await server.wait
      if (server.fail) return respond(...server.fail)
      const tag = tags.find(({ id }) => id === data.tagId)
      const changed = albums.filter(
        item =>
          data.albumIds.includes(item.id) &&
          item.tags.some(({ tagId }) => tagId === tag.id) === (data.action === 'remove')
      )
      for (const item of changed) {
        item.tags =
          data.action === 'add'
            ? [...item.tags, { albumId: item.id, tagId: tag.id, tag }]
            : item.tags.filter(({ tagId }) => tagId !== tag.id)
      }
      return respond({ changedIds: changed.map(({ id }) => id) })
    }
    errors.push(`unexpected request ${request.method()} ${url.pathname}`)
    return respond({}, 404)
  })
  await page.goto(`${origin}/admin/albums${query}`)
  return {
    page,
    albums,
    writes,
    server,
    button: name => page.getByRole('button', { name, exact: true }),
    pick: title => page.getByRole('checkbox', { name: `Chọn ${title}`, exact: true }),
    category: page.getByRole('combobox', { name: 'Lọc theo danh mục' }),
    tag: page.getByRole('combobox', { name: 'Lọc theo thẻ' }),
    untagged: page.getByRole('button', { name: 'Chưa có thẻ', exact: true }),
    row: title => page.getByRole('row').filter({ hasText: title }),
    total: count => page.getByText(new RegExp(`Đang xem .* trên ${count}$`)),
    query: () => new URL(page.url()).search
  }
}

async function screenshot(page, name) {
  if (process.env.ALBUM_LIST_SCREENSHOTS) {
    await page.screenshot({
      path: path.join(process.env.ALBUM_LIST_SCREENSHOTS, `${name}.png`),
      fullPage: true,
      animations: 'disabled'
    })
  }
}

test('combines category, tag, status and search, and starts again at page 1', async t => {
  const list = await open(t, '?page=2')
  await expect(list.total(30)).toBeVisible()
  await screenshot(list.page, 'list-1280')

  await list.tag.selectOption({ label: 'Studio' })
  await expect(list.total(28)).toBeVisible()
  assert.equal(list.query(), '?tag=studio')
  await expect(list.row('Nắng bên bờ biển')).toContainText('Biển, Studio')

  await list.category.selectOption({ label: 'Gia đình' })
  await expect(list.total(1)).toBeVisible()
  await list.page.getByRole('button', { name: 'Đã xuất bản' }).click()
  await list.page.getByPlaceholder('Tìm kiếm bộ ảnh...').fill('nắng')
  await expect(list.row('Nắng bên bờ biển')).toBeVisible()
  const kept = '?status=published&search=n%E1%BA%AFng&category=gia-dinh&tag=studio'
  assert.equal(list.query(), kept)
  // Editing an album and coming back uses the address, so it must carry the filter.
  assert.equal(
    await list.row('Nắng bên bờ biển').getByRole('link').getAttribute('href'),
    `/admin/albums/bo-anh-1${kept}`
  )
  await list.page.reload()
  await expect(list.total(1)).toBeVisible()
  await expect(list.tag).toHaveValue('studio')
  await expect(list.category).toHaveValue('gia-dinh')
})

test('finds albums without tags and never combines that with a tag', async t => {
  const list = await open(t, '?tag=studio')
  await expect(list.total(28)).toBeVisible()

  await list.untagged.click()
  await expect(list.total(2)).toBeVisible()
  await expect(list.untagged).toHaveAttribute('aria-pressed', 'true')
  await expect(list.tag).toHaveValue('')
  assert.equal(list.query(), '?untagged=true')
  await expect(list.row('Bình minh trên đồi')).toBeVisible()
  await screenshot(list.page, 'untagged-1280')

  await list.page.getByRole('button', { name: 'Nháp', exact: true }).click()
  await expect(list.total(1)).toBeVisible()
  await expect(list.row('Bản nháp chưa gắn thẻ')).toBeVisible()

  await list.tag.selectOption({ label: 'Biển' })
  await expect(list.untagged).toHaveAttribute('aria-pressed', 'false')
  assert.equal(list.query(), '?status=draft&tag=bien')

  await list.untagged.click()
  await list.untagged.click()
  await expect(list.untagged).toHaveAttribute('aria-pressed', 'false')
  assert.equal(list.query(), '?status=draft')
})

test('explains an empty result for a deleted tag and clears the filter', async t => {
  const list = await open(t, '?status=draft&search=nh%C3%A1p&tag=da-xoa', { width: 390 })
  await expect(list.page.getByText('Không có bộ ảnh nào khớp với bộ lọc.')).toBeVisible()
  // The box shows what is being filtered instead of claiming "all tags".
  await expect(list.tag).toHaveValue('da-xoa')
  await expect(list.page.getByRole('link', { name: 'Tạo bộ ảnh đầu tiên' })).toHaveCount(0)
  await screenshot(list.page, 'empty-390')

  await list.page.getByRole('button', { name: 'Xóa bộ lọc' }).click()
  await expect(list.total(30)).toBeVisible()
  await expect(list.page.getByPlaceholder('Tìm kiếm bộ ảnh...')).toHaveValue('')
  assert.equal(list.query(), '')
  await screenshot(list.page, 'list-390')
  assert.equal(await list.page.evaluate(() => document.documentElement.scrollWidth), 390)
})

test('still lists albums when the filter choices cannot be loaded', async t => {
  const list = await open(t, '?tag=studio', { labels: 500 })
  await expect(list.total(28)).toBeVisible()
  await expect(list.tag).toHaveValue('studio')
  await expect(list.page.getByText('Không thể tải danh mục và thẻ để lọc')).toBeVisible()
})

test('adds one tag to the chosen albums and undoes only what changed', async t => {
  const list = await open(t)
  await expect(list.total(30)).toBeVisible()
  await expect(list.button('Thêm thẻ')).toHaveCount(0)
  for (const title of ['Nắng bên bờ biển', 'Tháng năm', 'Bình minh trên đồi']) await list.pick(title).check()
  await expect(list.page.getByText('Đã chọn 3 bộ')).toBeVisible()
  await screenshot(list.page, 'selected-1280')

  await list.button('Thêm thẻ').click()
  const dialog = list.page.getByRole('dialog', { name: 'Thêm thẻ cho 3 bộ ảnh' })
  await expect(dialog.getByRole('button', { name: 'Thêm thẻ' })).toBeDisabled()
  await dialog.getByRole('combobox', { name: 'Thẻ' }).selectOption({ label: 'Biển' })
  assert.deepEqual(list.writes, [])
  await screenshot(list.page, 'dialog-1280')
  await dialog.getByRole('button', { name: 'Thêm thẻ' }).click()

  await expect(list.page.getByText('Đã thêm Biển cho 2 bộ, 1 bộ đã có sẵn')).toBeVisible()
  await expect(list.row('Bình minh trên đồi')).toContainText('Biển')
  await expect(list.pick('Tháng năm')).not.toBeChecked()
  await screenshot(list.page, 'undo-1280')

  await list.button('Hoàn tác').click()
  await expect(list.page.getByText('Đã hoàn tác: gỡ Biển khỏi 2 bộ')).toBeVisible()
  await expect(list.button('Hoàn tác')).toHaveCount(0)
  await expect(list.row('Nắng bên bờ biển')).toContainText('Biển, Studio')
  await expect(list.row('Bình minh trên đồi')).not.toContainText('Biển')
  assert.deepEqual(list.writes, [
    { action: 'add', tagId: 't-bien', albumIds: ['a1', 'a2', 'a3'] },
    { action: 'remove', tagId: 't-bien', albumIds: ['a2', 'a3'] }
  ])
})

test('forgets the selection when the page, filter or search changes', async t => {
  const list = await open(t)
  const all = list.page.getByRole('checkbox', { name: 'Chọn cả trang' })
  const changes = [
    () => list.button('2').click(),
    () => list.category.selectOption({ label: 'Gia đình' }),
    () => list.page.getByPlaceholder('Tìm kiếm bộ ảnh...').fill('nắng')
  ]
  for (const change of changes) {
    await all.check()
    await expect(list.page.getByText(/^Đã chọn \d+ bộ$/)).toBeVisible()
    await change()
    await expect(list.page.getByText(/^Đã chọn \d+ bộ$/)).toHaveCount(0)
    await expect(all).not.toBeChecked()
  }
})

test('goes back to a page that exists after the last page is labelled', async t => {
  const list = await open(t, '?tag=studio&page=2')
  await list.page.getByRole('checkbox', { name: 'Chọn cả trang' }).check()
  await expect(list.page.getByText('Đã chọn 4 bộ')).toBeVisible()
  await list.button('Gỡ thẻ').click()
  const dialog = list.page.getByRole('dialog', { name: 'Gỡ thẻ khỏi 4 bộ ảnh' })
  // Only a tag that one of these albums has can be removed.
  assert.deepEqual(await dialog.getByRole('option').allTextContents(), ['Chọn thẻ', 'Studio'])
  await dialog.getByRole('combobox', { name: 'Thẻ' }).selectOption({ label: 'Studio' })
  await dialog.getByRole('button', { name: 'Gỡ thẻ' }).click()
  await expect(list.total(24)).toBeVisible()
  await expect(list.page.getByText('Đã gỡ Studio khỏi 4 bộ')).toBeVisible()
  assert.equal(list.query(), '?tag=studio')
})

test('keeps the choice and says why when nothing was saved', async t => {
  const list = await open(t, '', { width: 390 })
  await list.pick('Tháng năm').check()
  await screenshot(list.page, 'selected-390')
  await list.button('Thêm thẻ').click()
  const dialog = list.page.getByRole('dialog')
  await dialog.getByRole('combobox', { name: 'Thẻ' }).selectOption({ label: 'Biển' })
  list.server.fail = [{ message: 'Thẻ này vừa bị xóa. Tải lại trang rồi chọn lại.' }, 404]
  await dialog.getByRole('button', { name: 'Thêm thẻ' }).click()
  await expect(dialog.getByRole('alert')).toHaveText('Thẻ này vừa bị xóa. Tải lại trang rồi chọn lại.')
  await screenshot(list.page, 'failed-390')
  list.server.fail = undefined
  await dialog.getByRole('button', { name: 'Thêm thẻ' }).click()
  await expect(list.page.getByText('Đã thêm Biển cho 1 bộ')).toBeVisible()

  list.server.fail = [{}, 500]
  await list.button('Hoàn tác').click()
  await expect(list.page.getByText('Chưa thể hoàn tác. Vui lòng thử lại.')).toBeVisible()
  list.server.fail = undefined
  let finish
  list.server.wait = new Promise(resolve => (finish = resolve))
  await list.button('Hoàn tác').click()
  // A new change now would lose its own undo when this one finishes.
  await list.pick('Nắng bên bờ biển').check()
  await expect(list.button('Thêm thẻ')).toBeDisabled()
  await expect(list.button('Gỡ thẻ')).toBeDisabled()
  finish()
  await expect(list.page.getByText('Đã hoàn tác: gỡ Biển khỏi 1 bộ')).toBeVisible()
  await screenshot(list.page, 'undone-390')
})
