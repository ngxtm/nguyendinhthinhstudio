const { test } = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const { readFile } = require('node:fs/promises')
const { build } = require('esbuild')
const { chromium } = require('@playwright/test')
const postcss = require('postcss')

const root = path.resolve(__dirname, '..')
const appUrl = 'https://studio.test/admin/ai-suggestions'
const apiUrl = 'https://api.studio.test'
const base = '/albums/admin/ai-suggestions'
const session = 'fixture-admin'

async function fixture() {
  const cssFile = path.join(root, 'src/app/globals.css')
  const css = await postcss([require('@tailwindcss/postcss')({ base: root })]).process(
    await readFile(cssFile, 'utf8'),
    { from: cssFile }
  )
  const bundle = await build({
    absWorkingDir: root,
    bundle: true,
    write: false,
    platform: 'browser',
    jsx: 'automatic',
    define: {
      'process.env.NODE_ENV': '"production"',
      'process.env.NEXT_PUBLIC_API_URL': JSON.stringify(apiUrl),
      'process.env.NEXT_PUBLIC_ADMIN_API_ORIGINS': JSON.stringify(apiUrl)
    },
    stdin: {
      contents: `
        import { createRoot } from 'react-dom/client'
        import AdminShell from './src/app/admin/AdminShell'
        import Page from './src/app/admin/ai-suggestions/page'
        import Tags from './src/app/admin/tags/page'
        import Categories from './src/app/admin/categories/page'
        import Edit from './src/app/admin/albums/[id]/edit/page'
        import NewAlbum from './src/app/admin/albums/new/page'
        const routes = { edit: Edit, new: NewAlbum, tags: Tags, categories: Categories }
        const Content = routes[location.pathname.split('/').pop()] ?? Page
        createRoot(document.getElementById('app')).render(<AdminShell><Content /></AdminShell>)
      `,
      loader: 'tsx',
      resolveDir: root
    },
    plugins: [
      {
        name: 'admin-fixtures',
        setup(builder) {
          builder.onResolve(
            { filter: /^(next\/(navigation|link|image)|.*\/auth\/(session|supabase))$/ },
            ({ path }) => ({ path, namespace: 'fixture' })
          )
          builder.onLoad({ filter: /.*/, namespace: 'fixture' }, ({ path }) => ({
            loader: 'jsx',
            resolveDir: root,
            contents:
              path === 'next/link'
                ? 'export default function Link(props){ return <a {...props} /> }'
                : path === 'next/image'
                  ? 'export default function Image({fill,unoptimized, ...props}){return <img {...props} /> }'
                  : `
              export const usePathname=()=>location.pathname, useSearchParams=()=>new URLSearchParams(location.search)
              export const useParams=()=>({id:'anh-0'})
              export const useRouter=()=>({push:path=>location.assign(path)})
              export const getAccessTokenRole=()=>'admin', signOutAndReturnToAdminLogin=()=>{}
              export const getBrowserSupabase=()=>({auth:{
                getSession:async()=>({data:{session:{access_token:'${session}'}}}),
                onAuthStateChange:()=>({data:{subscription:{unsubscribe(){}}}})
              }})
            `
          }))
        }
      }
    ]
  })
  return (
    '<!doctype html><html lang="vi"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><style>' +
    css.css +
    '</style><div id="app"></div><script>' +
    bundle.outputFiles[0].text.replaceAll('</script', '<\\/script') +
    '</script></html>'
  )
}

const names = ['Nắng bên bờ biển', 'Một ngày ở Hội An', 'Tháng năm', 'Bình minh trên đồi']
const labels = ['Biển', 'Áo dài', 'Gia đình', 'Ngoại cảnh']
function review(index) {
  return {
    id: 'r' + index,
    scanId: 's' + index,
    kind: index % 2 ? 'category' : 'tag',
    label: labels[index],
    score: [0.97, 0.91, 0.86, 0.83][index],
    provider: index === 1 ? 'cloudflare' : 'omniroute',
    stale: false,
    album: {
      id: 'a' + index,
      title: names[index],
      slug: 'anh-' + index,
      thumbnailUrl: 'https://studio.test/image/' + index
    }
  }
}

async function screenshot(page, name) {
  if (process.env.ALBUM_REVIEW_SCREENSHOTS) {
    await page.screenshot({
      path: path.join(process.env.ALBUM_REVIEW_SCREENSHOTS, name + '.png'),
      fullPage: true,
      animations: 'disabled',
      style: '[data-sonner-toaster]{display:none!important}'
    })
  }
}

test('admin classification with synthetic covers and intercepted API', async t => {
  const html = await fixture()
  const browser = await chromium.launch({ headless: true })
  t.after(() => browser.close())
  const errors = []
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 } })
  page.setDefaultTimeout(5000)
  page.on('pageerror', err => errors.push(err.message))
  const writes = []
  let items = [0, 1, 2, 3].map(review)
  let scans = []
  let enabled = true
  let autoScan = true
  let failReview = false
  let failList = false
  let previousReviews
  const failedCovers = new Set()
  const coverRequests = []
  const category = { id: 'c1', name: 'Trẻ em', slug: 'tre-em', source: 'manual', depth: 0 }
  let categories = [category]
  let directAlbums = []
  let categoryHasChildren = true
  let renamedLabel
  let usageVersion = 'a'.repeat(64)
  const tag = { id: 't1', name: 'Hoa sen', slug: 'hoa-sen' }
  const approvedTag = { id: 't2', name: 'Mùa hè', slug: 'mua-he' }
  const edited = {
    id: 'a0',
    slug: 'anh-0',
    title: names[0],
    tags: [],
    categories: [category],
    status: 'published',
    isFeatured: false,
    classificationVersion: 'a'.repeat(64)
  }
  let pageSize = 20
  let suggest
  await page.route('**/*', async route => {
    const request = route.request()
    const url = new URL(request.url())
    if (url.origin === 'https://studio.test') {
      if (url.pathname.startsWith('/image/')) {
        coverRequests.push(url.href)
        if (failedCovers.has(url.href)) return route.fulfill({ status: 503, body: '' })
        const i = Number(url.pathname.split('/').pop())
        const color = ['#90c9da', '#d89459', '#9aafb9', '#b4b987'][i]
        return route.fulfill({
          contentType: 'image/svg+xml',
          body:
            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 360 240"><rect width="360" height="240" fill="' +
            color +
            '"/><circle cx="260" cy="74" r="34" fill="#fff5dc"/><path d="M0 180L130 94L360 208V240H0Z" fill="#254654" opacity=".65"/><path d="M0 206L270 143L360 175V240H0Z" fill="#122e3b" opacity=".6"/></svg>'
        })
      }
      return route.fulfill({ contentType: 'text/html', body: html })
    }
    const headers = {
      'access-control-allow-origin': 'https://studio.test',
      'access-control-allow-headers': 'Authorization,Content-Type',
      'access-control-allow-methods': 'GET,POST,PATCH,DELETE,OPTIONS'
    }
    if (url.origin !== apiUrl) {
      errors.push('unexpected origin')
      return route.abort()
    }
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers })
    if (request.headers().authorization !== 'Bearer ' + session) errors.push('missing admin authorization')
    const respond = (json, status = 200) => route.fulfill({ json, status, headers })
    const endpoint = url.pathname
    if (request.method() === 'DELETE' && ['/tags/t1', '/categories/c1'].includes(endpoint)) {
      const version = url.searchParams.get('usageVersion')
      writes.push({ endpoint, version })
      if (version !== usageVersion) return respond({ code: 'label_usage_changed' }, 409)
      return respond({})
    }
    if (request.method() === 'POST') {
      const data = request.postData() ? request.postDataJSON() : undefined
      writes.push({ endpoint, data })
      if (endpoint === '/albums/admin/a0/ai-suggestions') {
        const [json, status] = await suggest(data)
        return respond(json, status)
      }
      if (endpoint === '/albums') {
        if (data.status !== 'draft' || data.shootDate === '') return respond({}, 400)
        return respond({ id: 'draft', ...data }, 201)
      }
      if (endpoint === '/categories/c1/bulk-remove' || endpoint === '/tags/t1/bulk-remove') {
        if (data?.usageVersion !== usageVersion) return respond({ code: 'label_usage_changed' }, 409)
        const removed = directAlbums.length
        directAlbums = []
        usageVersion = 'c'.repeat(64)
        return respond({ removed })
      }
      if (endpoint === '/tags' || endpoint === '/categories')
        return respond({ id: 'fixture', ...data, aiScan: { id: 's2' } }, 201)
      if (endpoint === base + '/scans') {
        scans.unshift({
          id: 'manual',
          status: 'running',
          label: 'Trẻ em',
          kind: 'category',
          labelId: 'c1',
          pendingCount: 0,
          processed: 12,
          skipped: 0,
          total: 26,
          createdAt: '2026-10-21T02:00:00Z'
        })
        return respond({ id: 'manual' }, 201)
      }
      if (endpoint === base + '/scans/manual/pause' || endpoint === base + '/scans/manual/resume') {
        scans[0].status = endpoint.endsWith('/pause') ? 'paused' : 'running'
        scans[0].lastError = null
        return respond({ id: 'manual' })
      }
      if (endpoint === base + '/reviews') {
        if (failReview) return respond({}, 503)
        const count = items.length
        items = items.filter(r => !data.ids.includes(r.id))
        return respond({
          approved: data.action === 'approve' ? count - items.length : 0,
          dismissed: data.action === 'dismiss' ? count - items.length : 0,
          skipped: 0
        })
      }
    }
    if (endpoint === '/tags') return respond([tag, approvedTag])
    if (endpoint === '/categories') return respond(categories.map(c => ({ ...c, albumCount: 0 })))
    if (endpoint === '/categories/admin') return respond(categories)
    if (endpoint === '/categories/c1' && request.method() === 'PATCH') {
      const data = request.postDataJSON()
      writes.push({ endpoint, data })
      return respond({ ...category, ...data })
    }
    if (endpoint === '/categories/c1/usage' || endpoint === '/tags/t1/usage') {
      const isCategory = endpoint.startsWith('/categories/')
      const inherited = isCategory && categoryHasChildren
      return respond({
        isUsed: inherited || directAlbums.length > 0,
        labelName: renamedLabel ?? (isCategory ? category : tag).name,
        usageVersion,
        albumCount: directAlbums.length,
        ...(isCategory && { inheritedCount: inherited ? 2 : 0, childrenCount: inherited ? 1 : 0 }),
        albums: directAlbums
      })
    }
    if (endpoint === '/albums/admin/slug/anh-0') return edited.slug === 'anh-0' ? respond(edited) : respond({}, 404)
    if (endpoint === '/albums/admin/a0') return respond(edited)
    if (endpoint === '/albums/a0' && request.method() === 'PATCH') {
      const data = request.postDataJSON()
      writes.push({ endpoint, data })
      if (data.tagSlugs && data.classificationVersion !== edited.classificationVersion)
        return respond({ code: 'album_classification_changed' }, 409)
      return respond(edited)
    }
    if (endpoint === base + '/candidates' && url.searchParams.get('includeTotal') === 'true')
      return respond({ items: [], total: 26 })
    if (endpoint === base + '/scans')
      return respond({
        enabled,
        autoScan,
        page: 1,
        pageSize: 20,
        total: scans.length,
        items: scans,
        pendingCount: items.length,
        activeCount: scans.filter(job => ['running', 'queued'].includes(job.status)).length
      })
    if (endpoint === base + '/reviews') {
      if (failList) return respond({}, 503)
      const id = url.searchParams.get('scanId')
      const page = Number(url.searchParams.get('page'))
      const rows = (previousReviews ?? items).filter(r => !id || r.scanId === id)
      previousReviews = undefined
      return respond({ items: rows.slice((page - 1) * pageSize, page * pageSize), page, pageSize, total: rows.length })
    }
    if (endpoint.endsWith('/ai-guidance')) return respond({ meaning: '', excludedTagIds: [] })
    errors.push('unexpected request ' + endpoint)
    return respond({}, 404)
  })
  const button = name => page.getByRole('button', { name, exact: true })
  await page.goto(appUrl)
  await page.getByRole('heading', { name: 'Gợi ý phân loại' }).waitFor()
  await page.getByRole('link', { name: 'Gợi ý phân loại' }).waitFor()
  await page.getByText('97%', { exact: true }).waitFor()
  await page.getByText('Clef Flash', { exact: true }).waitFor()
  assert.equal(await page.getByRole('link', { name: names[0] }).getAttribute('href'), '/admin/albums/anh-0')
  await screenshot(page, 'reviews')
  await page.getByLabel('Chọn cả trang').check()
  await button('Duyệt 4 gợi ý').click()
  await page.getByRole('dialog').waitFor()
  assert.deepEqual(writes, [])
  await page.keyboard.press('Escape')
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  await page.getByLabel('Chọn cả trang').uncheck()
  for (const name of names.slice(0, 2)) await page.getByRole('checkbox', { name: new RegExp(name) }).check()
  await button('Duyệt 2 gợi ý').click()
  await screenshot(page, 'confirmation')
  await button('Xác nhận duyệt').click()
  await page.getByRole('link', { name: names[0] }).waitFor({ state: 'detached' })
  assert.deepEqual(writes, [{ endpoint: base + '/reviews', data: { action: 'approve', ids: ['r0', 'r1'] } }])
  scans = [
    {
      id: 's2',
      label: 'Gia đình',
      kind: 'tag',
      status: 'completed',
      total: 30,
      processed: 30,
      skipped: 1,
      pendingCount: 1
    },
    {
      id: 's3',
      label: 'Ngoại cảnh',
      kind: 'category',
      status: 'failed',
      total: 21,
      processed: 5,
      skipped: 0,
      pendingCount: 1,
      lastError: 'quota'
    }
  ].map(r => ({ ...r, createdAt: '2026-10-20T04:20:00Z' }))
  await button('Quét bộ ảnh cũ').click()
  await button('Danh mục').click()
  await page.getByRole('combobox', { name: 'Chọn danh mục' }).selectOption('c1')
  await page.getByText('26 bộ ảnh', { exact: true }).waitFor()
  await screenshot(page, 'manual')
  assert.equal(writes.length, 1)
  await button('Bắt đầu quét').click()
  await button('Tạm dừng').waitFor()
  assert.deepEqual(writes.at(-1), { endpoint: base + '/scans', data: { categoryId: 'c1' } })
  await page.getByText(/hết hạn mức/i).waitFor()
  await screenshot(page, 'scans')
  await button('Tạm dừng').click()
  await button('Tiếp tục').click()
  await button('Tạm dừng').waitFor()
  assert.deepEqual(
    writes.slice(-2).map(w => w.endpoint),
    [base + '/scans/manual/pause', base + '/scans/manual/resume']
  )
  await page.setViewportSize({ width: 390, height: 844 })
  await page.waitForFunction(() => document.querySelector('aside').getBoundingClientRect().right <= 0)
  await screenshot(page, 'mobile-scans')
  await page.getByRole('button', { name: 'Xem gợi ý cho Gia đình' }).click()
  await page.getByRole('link', { name: names[2] }).waitFor()
  assert.equal(await page.getByRole('link', { name: names[3] }).count(), 0)
  await screenshot(page, 'mobile-reviews')
  await button('Bỏ qua').click()
  await button('Xác nhận bỏ qua').click()
  await page.getByText('Không có gợi ý chờ duyệt', { exact: true }).waitFor()
  assert.deepEqual(writes.at(-1), { endpoint: base + '/reviews', data: { action: 'dismiss', ids: ['r2'] } })
  await button('Bỏ bộ lọc').click()
  await page.getByRole('link', { name: names[3] }).waitFor()
  await page.setViewportSize({ width: 1280, height: 800 })
  for (const [path, action] of [
    ['tags', 'Thêm thẻ'],
    ['categories', 'Thêm danh mục']
  ]) {
    await page.goto('https://studio.test/admin/' + path)
    await button(action).click()
    await page.getByPlaceholder(/^VD:/).fill('Nắng sớm')
    const count = writes.length
    await button('Tạo mới').click()
    await button('Xem lượt quét').click()
    await page.waitForURL(appUrl + '?tab=scans')
    await page.getByRole('button', { name: 'Xem gợi ý cho Gia đình' }).waitFor()
    assert.equal(writes.length, count + 1)
    assert.equal(writes.at(-1).endpoint, '/' + path)
  }
  await t.test('retries the interrupted scan only when the label name and meaning are unchanged', async () => {
    const failed = { ...scans[0], status: 'failed', lastError: 'label_changed' }
    scans = [
      failed,
      { ...failed, id: 'renamed', label: 'Ảnh cưới', renamed: true },
      { ...failed, id: 'redefined', label: 'Ngoài trời', meaningChanged: true }
    ]
    await page.goto(appUrl + '?tab=scans')
    await page.getByText(/Nhãn đã đổi tên/).waitFor()
    await page.getByText(/Phần giải thích cho AI đã đổi/).waitFor()
    await page.getByText(/Thử lại để quét tiếp/).waitFor()
    assert.equal(await button('Thử lại').count(), 1)
    const before = writes.length
    await button('Thử lại').click()
    await button('Tạm dừng').waitFor()
    assert.equal(await page.getByText(/Thử lại để quét tiếp/).count(), 0)
    assert.deepEqual(
      writes.slice(before).map(w => w.endpoint),
      [base + '/scans/manual/resume']
    )
  })
  await t.test(
    'keeps saved reviews usable while scanning is disabled and excludes stale items from approval',
    async () => {
      enabled = false
      autoScan = false
      items = [review(0), { ...review(1), stale: true, album: { ...review(1).album, thumbnailUrl: null } }]
      failList = true
      await page.setViewportSize({ width: 320, height: 640 })
      await page.goto(appUrl)
      await page.getByRole('alert').filter({ hasText: 'Không thể tải' }).waitFor()
      failList = false
      await button('Thử lại').click()
      await page.getByText(/Quét AI đang tắt/).waitFor()
      assert.equal(await button('Quét bộ ảnh cũ').isDisabled(), true)
      await page.getByText('Gợi ý đã cũ').waitFor()
      assert.equal(await button('Duyệt').count(), 1)
      await page.getByLabel('Chọn cả trang').check()
      await button('Duyệt 1 gợi ý').click()
      await page.getByRole('dialog').waitFor()
      assert.equal(await page.getByRole('dialog').getByText(names[1]).count(), 0)
      assert.equal(await page.locator('main').evaluate(e => e.scrollWidth <= e.clientWidth), true)
      failReview = true
      await button('Xác nhận duyệt').click()
      await page.getByRole('dialog').getByRole('alert').waitFor()
      failReview = false
      await button('Xác nhận duyệt').click()
      await page.getByRole('link', { name: names[0] }).waitFor({ state: 'detached' })
      assert.deepEqual(
        writes.slice(-2).map(w => w.data),
        Array(2).fill({ action: 'approve', ids: ['r0'] })
      )
      await page.getByLabel('Chọn cả trang').check()
      assert.equal(await page.getByRole('button', { name: /^Duyệt/ }).count(), 0)
      await screenshot(page, 'disabled-stale')
    }
  )

  await t.test(
    'returns to the previous page after its last suggestion is reviewed, without carrying selection across pages',
    async () => {
      enabled = true
      scans = []
      items = [0, 1, 2].map(review)
      pageSize = 2
      await page.goto(appUrl)
      await page.getByLabel('Chọn cả trang').check()
      await button('Trang sau').click()
      await page.getByRole('link', { name: names[2] }).waitFor()
      assert.equal(await page.getByLabel('Chọn cả trang').isChecked(), false)
      await button('Duyệt').click()
      await button('Xác nhận duyệt').click()
      await page.getByRole('link', { name: names[0] }).waitFor()
      assert.equal(await page.getByLabel('Chọn cả trang').isChecked(), false)
      await button('Trang sau').waitFor({ state: 'detached' })
      assert.deepEqual(writes.at(-1).data, { action: 'approve', ids: ['r2'] })
    }
  )
  await t.test('shows new suggestions automatically when a running scan completes', async () => {
    items = []
    scans = [
      {
        id: 's3',
        kind: 'category',
        label: labels[3],
        status: 'running',
        processed: 2,
        total: 3,
        pendingCount: 0,
        skipped: 0,
        createdAt: '2026-10-20T04:20:00Z'
      }
    ]
    await page.goto(appUrl)
    await page.getByText('Chỉ quét thủ công').waitFor()
    await page.getByText(/Gợi ý mới sẽ tự hiện/).waitFor()
    scans[0] = { ...scans[0], status: 'completed', processed: 3, pendingCount: 1 }
    items = [review(3)]
    await page.getByRole('link', { name: names[3] }).waitFor({ timeout: 9000 })
    await button('Lượt quét').click()
    await page.getByText('Hoàn tất', { exact: true }).waitFor()
    assert.equal(await page.locator('main').evaluate(e => e.scrollWidth <= e.clientWidth), true)
  })
  await t.test(
    'reloads a changed cover on polling and retries the same failed URL only on manual refresh',
    async () => {
      items = [review(0), review(1)]
      scans[0] = { ...scans[0], status: 'running' }
      const [same, replaced] = items.map(item => item.album.thumbnailUrl)
      failedCovers.add(same)
      failedCovers.add(replaced)
      coverRequests.length = 0
      await page.goto(appUrl)
      await page.getByText('Không tải được ảnh bìa', { exact: true }).nth(1).waitFor()
      await page.getByLabel('Chọn cả trang').check()
      failedCovers.clear()
      const replacement = replaced + '?revision=2'
      items[1].album.thumbnailUrl = replacement
      scans[0] = { ...scans[0], status: 'completed' }
      const loaded = title =>
        page.waitForFunction(
          name => [...document.images].some(img => img.alt === name && img.complete && img.naturalWidth > 0),
          title,
          { timeout: 9000 }
        )
      await loaded(names[1])
      assert.equal(coverRequests.filter(url => url === same).length, 1)
      await button('Làm mới').click()
      await loaded(names[0])
      assert.equal(coverRequests.filter(url => url === same).length, 2)
      assert.equal(coverRequests.filter(url => url === replacement).length, 1)
      assert.equal(await page.getByLabel('Chọn cả trang').isChecked(), true)
      await button('Duyệt 2 gợi ý').click()
      await page.getByRole('dialog').waitFor()
      await page.keyboard.press('Escape')
    }
  )
  await t.test('recovers the last suggestion if the scan commits between the two list reads', async () => {
    previousReviews = []
    items = [review(3)]
    await page.goto(appUrl)
    await page.getByRole('button', { name: 'Chờ duyệt 1' }).waitFor()
    await page.getByRole('link', { name: names[3] }).waitFor()
  })
  await t.test('suggests missing labels in the album editor and saves only the chosen ones', async () => {
    const outdoor = { id: 'c2', name: 'Ngoại cảnh', slug: 'ngoai-canh', source: 'manual', depth: 0 }
    categories = [category, outdoor]
    let release
    const answered = new Promise(resolve => (release = resolve))
    // The API checks a limited number of labels per page.
    suggest = async ({ page }) => {
      if (page === 1) return [{ tags: [{ ...approvedTag, score: 0.93 }], categories: [], nextPage: 2 }]
      await answered
      return [{ tags: [], categories: [{ id: 'c2', name: outdoor.name, slug: outdoor.slug, score: 0.84 }], nextPage: null }]
    }
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.goto('https://studio.test/admin/albums/anh-0/edit')
    await page.getByPlaceholder('Bộ ảnh đẹp với chủ đề hoa sen...').fill('Mô tả đang soạn')
    const before = writes.length
    await button('Gợi ý bằng AI').click()
    assert.equal(await button('AI đang xem ảnh…').isDisabled(), true)
    release()
    const summer = button('Mùa hè 93%')
    const outside = button('Ngoại cảnh 84%')
    await outside.waitFor()
    const endpoint = '/albums/admin/a0/ai-suggestions'
    assert.deepEqual(writes.slice(before), [
      { endpoint, data: { page: 1 } },
      { endpoint, data: { page: 2 } }
    ])
    // Nothing is chosen until the admin clicks, and a second click undoes it.
    assert.equal(await page.getByRole('button', { name: 'Mùa hè', exact: true, pressed: false }).count(), 1)
    await screenshot(page, 'edit-suggestions')
    await summer.click()
    await page.getByRole('button', { name: 'Mùa hè', exact: true, pressed: true }).waitFor()
    await outside.click()
    await outside.click()
    await page.getByRole('button', { name: 'Ngoại cảnh 84%', pressed: false }).waitFor()
    await outside.click()
    await page.getByRole('button', { name: 'Ngoại cảnh 84%', pressed: true }).waitFor()
    await page.setViewportSize({ width: 390, height: 844 })
    await page.waitForFunction(() => document.querySelector('aside').getBoundingClientRect().right <= 0)
    assert.equal(await page.locator('main').evaluate(e => e.scrollWidth <= e.clientWidth), true)
    await screenshot(page, 'mobile-edit-suggestions')
    await page.setViewportSize({ width: 1280, height: 800 })
    assert.equal(writes.length, before + 2)
    await button('Lưu thay đổi').click()
    await page.waitForURL('https://studio.test/admin/albums/anh-0')
    assert.deepEqual(writes.at(-1).data, {
      description: 'Mô tả đang soạn',
      categoryIds: ['c1', 'c2'],
      tagSlugs: ['mua-he'],
      classificationVersion: edited.classificationVersion
    })
    categories = [category]
  })
  await t.test('keeps the album form when AI has nothing to add, fails or needs a published album', async () => {
    await page.goto('https://studio.test/admin/albums/anh-0/edit')
    const description = page.getByPlaceholder('Bộ ảnh đẹp với chủ đề hoa sen...')
    await description.fill('Mô tả đang soạn')
    await button('Hoa sen').click()
    for (const [answer, message] of [
      [[{ code: 'album_ai_disabled' }, 503], /AI đang tắt/],
      [[{ code: 'album_ai_busy' }, 429], /AI đang bận/],
      [[{ code: 'album_ai_unavailable', primary: 'quota', backup: 'timeout' }, 503], /hết hạn mức/],
      [[{ code: 'album_ai_unavailable', primary: 'timeout', backup: 'network' }, 503], /AI chưa gợi ý được/],
      [[{ tags: [], categories: [], nextPage: null }], /không thấy thiếu/]
    ]) {
      suggest = async () => answer
      await button('Gợi ý bằng AI').click()
      await page.getByRole('status').filter({ hasText: message }).waitFor()
    }
    assert.equal(await description.inputValue(), 'Mô tả đang soạn')
    assert.equal(await page.getByRole('button', { name: 'Hoa sen', exact: true, pressed: true }).count(), 1)

    edited.status = 'draft'
    await page.goto('https://studio.test/admin/albums/anh-0/edit')
    await page.getByText('Xuất bản xong mới gợi ý được', { exact: false }).waitFor()
    // Choosing "published" in the form does not publish the album yet.
    await page.getByRole('radio', { name: 'Đã xuất bản' }).check()
    assert.equal(await button('Gợi ý bằng AI').count(), 0)
    edited.status = 'published'
  })
  await t.test(
    'a stale album editor sends only changes and can reload approved labels without losing text',
    async () => {
      const editUrl = 'https://studio.test/admin/albums/anh-0/edit'
      const description = page.getByPlaceholder('Bộ ảnh đẹp với chủ đề hoa sen...')
      await page.goto(editUrl)
      await description.fill('Giữ phần mô tả này')
      edited.tags = [{ tag: approvedTag }]
      edited.classificationVersion = 'b'.repeat(64)
      await button('Hoa sen').click()
      await button('Lưu thay đổi').click()
      await page.getByRole('alert').filter({ hasText: 'đã thay đổi' }).waitFor()
      assert.deepEqual(writes.at(-1).data, {
        description: 'Giữ phần mô tả này',
        tagSlugs: ['hoa-sen'],
        classificationVersion: 'a'.repeat(64)
      })
      await button('Tải lại thẻ và danh mục').click()
      await page.getByRole('button', { name: 'Mùa hè', pressed: true }).waitFor()
      assert.equal(await description.inputValue(), 'Giữ phần mô tả này')
      await button('Lưu thay đổi').click()
      await page.waitForURL('https://studio.test/admin/albums/anh-0')
      assert.deepEqual(writes.at(-1).data, { description: 'Giữ phần mô tả này' })
      await page.goto(editUrl)
      await button('Hoa sen').click()
      await button('Lưu thay đổi').click()
      await page.waitForURL('https://studio.test/admin/albums/anh-0')
      assert.deepEqual(writes.at(-1).data, {
        tagSlugs: ['mua-he', 'hoa-sen'],
        classificationVersion: edited.classificationVersion
      })
    }
  )
  await t.test('keeps cleared fields through a label conflict and sends explicit nulls on retry', async () => {
    Object.assign(edited, {
      description: 'Nội dung cũ',
      shootDate: '2024-02-29T00:00:00.000Z',
      metaTitle: 'Tiêu đề cũ',
      metaDescription: 'Mô tả SEO cũ'
    })
    await page.goto('https://studio.test/admin/albums/anh-0/edit')
    const fields = [
      page.getByPlaceholder('Bộ ảnh đẹp với chủ đề hoa sen...'),
      page.locator('input[type="date"]'),
      page.getByPlaceholder('Nàng Sen - Bộ ảnh làm đẹp | NDTStudio'),
      page.getByPlaceholder('Khám phá bộ ảnh đẹp với chủ đề hoa sen tại NDTStudio...')
    ]
    for (const field of fields) {
      assert.ok(await field.inputValue())
      await field.fill('')
    }
    await button('Hoa sen').click()
    edited.classificationVersion = 'd'.repeat(64)
    await button('Lưu thay đổi').click()
    await button('Tải lại thẻ và danh mục').click()
    await button('Tải lại thẻ và danh mục').waitFor({ state: 'hidden' })
    for (const field of fields) assert.equal(await field.inputValue(), '')
    await button('Lưu thay đổi').click()
    await page.waitForURL('https://studio.test/admin/albums/anh-0')
    assert.deepEqual(writes.at(-1).data, {
      description: null, shootDate: null, metaTitle: null, metaDescription: null
    })
  })
  await t.test('recovers a renamed album by ID without sending the old slug or losing typed edits', async () => {
    edited.tags = []
    edited.classificationVersion = 'a'.repeat(64)
    await page.goto('https://studio.test/admin/albums/anh-0/edit')
    const description = page.getByPlaceholder('Bộ ảnh đẹp với chủ đề hoa sen...')
    await description.fill('Mô tả đang soạn')
    await button('Hoa sen').click()
    edited.slug = 'anh-doi-ten'
    edited.tags = [{ tag: approvedTag }]
    edited.classificationVersion = 'c'.repeat(64)
    await button('Lưu thay đổi').click()
    await button('Tải lại thẻ và danh mục').click()
    await page.getByRole('button', { name: 'Mùa hè', pressed: true }).waitFor()
    assert.equal(await description.inputValue(), 'Mô tả đang soạn')
    assert.equal(await page.getByPlaceholder('nang-sen-bo-anh-lam-dep').inputValue(), edited.slug)
    assert.equal(
      await page.getByRole('link', { name: 'Quay lại', exact: true }).getAttribute('href'),
      '/admin/albums/anh-doi-ten'
    )
    await button('Hoa sen').click()
    await button('Lưu thay đổi').click()
    await page.waitForURL('https://studio.test/admin/albums/anh-doi-ten')
    assert.deepEqual(writes.at(-1).data, {
      description: 'Mô tả đang soạn',
      tagSlugs: ['mua-he', 'hoa-sen'],
      classificationVersion: edited.classificationVersion
    })
  })
  await t.test('creates a draft without a shoot date and explains when it can be published', async () => {
    await page.goto('https://studio.test/admin/albums/new')
    await page.getByPlaceholder('Nàng Sen - Bộ ảnh làm đẹp', { exact: true }).fill('Bộ ảnh mới')
    assert.equal(await page.getByRole('radio', { name: 'Đã xuất bản' }).count(), 0)
    await page.getByText(/bản nháp.*ảnh bìa.*xuất bản/i).waitFor()
    await page.getByPlaceholder('Chọn danh mục...').press('ArrowDown')
    await page.getByRole('option', { name: /Trẻ em/ }).click()
    await page.keyboard.press('Escape')
    await button('Tạo bộ ảnh').click()
    await page.waitForURL('https://studio.test/admin/albums/bo-anh-moi')
    assert.equal(writes.at(-1).endpoint, '/albums')
    assert.equal(writes.at(-1).data.status, 'draft')
    assert.deepEqual(writes.at(-1).data.categoryIds, ['c1'])
    assert.equal('shootDate' in writes.at(-1).data, false)
  })
  for (const [resource, id] of [['tags', 't1'], ['categories', 'c1']]) {
    await t.test(`requires fresh confirmation when the ${resource} preview changes at the same count`, async () => {
      usageVersion = 'a'.repeat(64)
      renamedLabel = undefined
      categoryHasChildren = true
      directAlbums = [{ id: 'a1', title: 'Ngày hè', slug: 'ngay-he' }]
      await page.goto(`https://studio.test/admin/${resource}`)
      await page.getByTitle('Xóa', { exact: true }).first().click()
      await page.getByText('Ngày hè', { exact: true }).waitFor()
      const action = page.getByRole('button', { name: /khỏi .*1 bộ ảnh/ })
      await action.click()
      const initial = writes.length
      usageVersion = 'b'.repeat(64)
      renamedLabel = 'Tên vừa đổi'
      directAlbums = [{ id: 'a2', title: 'Bộ ảnh vừa duyệt', slug: 'moi-duyet' }]
      await button('Xóa hàng loạt').click()
      await page.getByText('Bộ ảnh vừa duyệt', { exact: true }).waitFor()
      await page.getByRole('alert').filter({ hasText: /xác nhận lại/ }).waitFor()
      await button('Xóa hàng loạt').waitFor({ state: 'hidden' })
      assert.match(await action.innerText(), /Tên vừa đổi/)
      const endpoint = `/${resource}/${id}/bulk-remove`
      assert.deepEqual(writes.slice(initial), [{ endpoint, data: { usageVersion: 'a'.repeat(64) } }])
      await action.click()
      await button('Xóa hàng loạt').click()
      await page.getByText('Bộ ảnh vừa duyệt', { exact: true }).waitFor({ state: 'detached' })
      assert.deepEqual(writes.at(-1), { endpoint, data: { usageVersion: 'b'.repeat(64) } })
    })
    await t.test(`refreshes the unused ${resource} preview after a rename and awaits confirmation`, async () => {
      usageVersion = 'd'.repeat(64)
      renamedLabel = undefined
      categoryHasChildren = false
      directAlbums = []
      await page.goto(`https://studio.test/admin/${resource}`)
      await page.getByTitle('Xóa', { exact: true }).first().click()
      await button('Xác nhận xóa').waitFor()
      const initial = writes.length
      const endpoint = `/${resource}/${id}`
      usageVersion = 'e'.repeat(64)
      renamedLabel = 'Tên vừa đổi'
      await button('Xác nhận xóa').click()
      const dialog = page.getByRole('dialog')
      await dialog.getByRole('alert').filter({ hasText: /xác nhận lại/ }).waitFor()
      await dialog.getByText(/Tên vừa đổi/).first().waitFor()
      assert.deepEqual(writes.slice(initial), [{ endpoint, version: 'd'.repeat(64) }])
      await button('Xác nhận xóa').click()
      await dialog.waitFor({ state: 'hidden' })
      assert.deepEqual(writes.at(-1), { endpoint, version: 'e'.repeat(64) })
      usageVersion = 'a'.repeat(64)
    })
  }
  await t.test('clears a parent explicitly and distinguishes inherited category usage', async () => {
    categoryHasChildren = true
    renamedLabel = undefined
    const parent = { id: 'p', slug: 'family', name: 'Gia đình' }
    categories = [{ ...category, parentId: parent.id, parent, childrenCount: 1, albumCount: 2 }, parent]
    await page.goto('https://studio.test/admin/categories')
    const row = page.getByRole('row').filter({ hasText: 'tre-em' })
    await row.getByText('2 bộ ảnh', { exact: true }).waitFor()
    await row.getByTitle('Chỉnh sửa').click()
    await button('Cập nhật').click()
    await page.getByRole('heading', { name: 'Chỉnh sửa danh mục' }).waitFor({ state: 'hidden' })
    assert.equal('parentId' in writes.at(-1).data, false)
    await row.getByTitle('Chỉnh sửa').click()
    await page.getByPlaceholder('Tìm kiếm danh mục cha...').press('ArrowDown')
    await page.getByRole('option', { name: '(Không chọn)' }).click()
    await button('Cập nhật').click()
    await page.getByRole('heading', { name: 'Chỉnh sửa danh mục' }).waitFor({ state: 'hidden' })
    assert.equal(writes.at(-1).endpoint, '/categories/c1')
    assert.equal(writes.at(-1).data.parentId, null)
    directAlbums = [{ id: 'a1', title: 'Ngày hè', slug: 'ngay-he' }]
    await row.getByTitle('Xóa', { exact: true }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('button', { name: /Gỡ .* khỏi 1 bộ ảnh được gán trực tiếp/ }).click()
    await button('Xóa hàng loạt').click()
    await page.getByText('Ngày hè', { exact: true }).waitFor({ state: 'detached' })
    assert.equal(writes.at(-1).endpoint, '/categories/c1/bulk-remove')
    await dialog.getByText(/2 bộ ảnh kế thừa/).waitFor()
    await dialog.getByText(/1 danh mục con/).waitFor()
    assert.equal(await dialog.getByRole('button', { name: /Xóa|Gỡ/ }).count(), 0)
  })
  assert.deepEqual(errors, [])
})
