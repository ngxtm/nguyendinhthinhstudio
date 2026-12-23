const { test } = require('node:test')
const assert = require('node:assert/strict')
const { build } = require('esbuild')
const { chromium, expect } = require('@playwright/test')
const { readFile, mkdir } = require('node:fs/promises')
const path = require('node:path')
const postcss = require('postcss')

const origin = 'http://admin.test'
const apiOrigin = 'https://api.test'
let browser, script, style

test.before(async () => {
  const root = path.resolve(__dirname, '..')
  const css = await postcss([require('@tailwindcss/postcss')({ base: root })]).process(
    await readFile(path.join(root, 'src/app/globals.css'), 'utf8'),
    { from: path.join(root, 'src/app/globals.css') }
  )
  style = css.css
  const bundle = await build({
    absWorkingDir: root,
    bundle: true,
    write: false,
    platform: 'browser',
    jsx: 'automatic',
    define: {
      'process.env.NODE_ENV': '"development"',
      'process.env.NEXT_PUBLIC_API_URL': JSON.stringify(apiOrigin),
      'process.env.NEXT_PUBLIC_ADMIN_API_ORIGINS': JSON.stringify(apiOrigin),
      'process.env': '{}'
    },
    stdin: {
      contents:
        "import {createRoot} from 'react-dom/client'; import Page from './src/app/admin/page'; createRoot(document.getElementById('root')).render(<Page/>);",
      resolveDir: root,
      loader: 'tsx'
    },
    plugins: [
      {
        name: 'signed-in-admin',
        setup(build) {
          build.onResolve({ filter: /auth\/supabase$/ }, () => ({ path: 'session', namespace: 'fixture' }))
          build.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({
            contents:
              "export const getBrowserSupabase = () => ({ auth: { getSession: async () => ({ data: { session: { access_token: 'test-token' } } }) } })",
            loader: 'js'
          }))
        }
      }
    ]
  })
  script = bundle.outputFiles[0].text
  browser = await chromium.launch()
})
test.after(() => browser?.close())

const report = (days, extra = {}) => ({
  days,
  since: '2026-12-01',
  channels: { zalo: days * 40, phone: days * 3, facebook: 12, tiktok: 5 },
  albums: [
    { id: '1', title: 'Nàng Sen', slug: 'nang-sen', clicks: 1234, views: 56789 },
    {
      id: '2',
      title: 'Bộ ảnh có tên rất dài để kiểm tra việc xuống dòng trên màn hình điện thoại Áo_dài_truyền_thống_2026',
      slug: 'ten-dai',
      clicks: 7,
      views: 90
    },
    ...Array.from({ length: 8 }, (_, i) => ({
      id: `x${i}`,
      title: `Bộ ảnh ${i + 3}`,
      slug: `bo-${i + 3}`,
      clicks: 6 - Math.floor(i / 2),
      views: 80 - i
    }))
  ],
  ...extra
})

const empty = days => ({ days, since: null, channels: { zalo: 0, phone: 0, facebook: 0, tiktok: 0 }, albums: [] })

async function open(t, answer, width = 1280) {
  const page = await browser.newPage({ viewport: { width, height: 900 } })
  t.after(() => page.close())
  const errors = []
  const requests = []
  page.on('pageerror', error => errors.push(error.message))
  await page.route(`${origin}/**`, route => {
    const { pathname } = new URL(route.request().url())
    if (pathname === '/bundle.js') return route.fulfill({ contentType: 'text/javascript', body: script })
    if (pathname === '/style.css') return route.fulfill({ contentType: 'text/css', body: style })
    return route.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><html lang="vi"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/style.css"><body class="bg-gray-50 text-gray-900"><div class="lg:pl-64"><main id="root" class="mx-auto w-full max-w-7xl px-4 py-6 sm:px-6 lg:px-8"></main></div><script src="/bundle.js"></script></body></html>'
    })
  })
  await page.route(`${apiOrigin}/**`, async route => {
    const url = new URL(route.request().url())
    const headers = { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Headers': 'authorization' }
    const json = (body, status = 200) => route.fulfill({ status, headers, json: body })
    if (url.pathname !== '/stats/contact') {
      return json(
        url.pathname.includes('stats')
          ? { totalAlbums: 211, publishedAlbums: 198, draftAlbums: 13, totalImages: 4021, totalViews: 90210 }
          : { data: [], meta: {} }
      )
    }
    const days = Number(url.searchParams.get('days'))
    requests.push({ days, authorization: route.request().headers().authorization })
    const { status, body } = await answer(days)
    await json(body, status)
  })
  await page.goto(origin)
  const panel = page.getByRole('region', { name: 'Khách bấm liên hệ' })
  return { page, panel, errors, requests }
}

const fits = page => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)

async function screenshot(panel, name) {
  const directory = process.env.CONTACT_STATS_SHOTS
  if (!directory) return
  await mkdir(directory, { recursive: true })
  await panel.screenshot({ path: path.join(directory, name) })
}

for (const width of [390, 1280]) {
  test(`the clicks and albums are readable at ${width}px`, { timeout: 60000 }, async t => {
    const { page, panel, errors, requests } = await open(t, days => ({ body: report(days) }), width)
    await expect(panel.getByRole('button', { name: '30 ngày' })).toHaveAttribute('aria-pressed', 'true')
    await expect(panel).toContainText('Số ước lượng, bắt đầu đếm từ ngày 01/12/2026')
    await expect(panel).toContainText('lượt bấm, không phải số khách')
    // 1200 + 90 + 12 + 5
    for (const [name, value] of [['Tổng', '1.307'], ['Zalo', '1.200'], ['Gọi điện', '90'], ['Facebook', '12'], ['TikTok', '5']]) {
      await expect(panel.getByRole('group', { name, exact: true })).toContainText(value)
    }
    const row = panel.getByRole('row', { name: /Nàng Sen/ })
    await expect(row.getByRole('cell')).toHaveText(['Nàng Sen', '56.789', '1.234'])
    await expect(row.getByRole('link')).toHaveAttribute('href', '/admin/albums/nang-sen')
    await expect(panel.getByRole('columnheader')).toHaveText(['Bộ ảnh', 'Lượt xem', 'Lượt bấm'])
    assert.ok(await fits(page), 'no horizontal overflow')
    assert.deepEqual(requests, [{ days: 30, authorization: 'Bearer test-token' }])
    await screenshot(panel, `co-du-lieu-${width}.png`)
    assert.deepEqual(errors, [])
  })

  test(`no data is said plainly at ${width}px`, { timeout: 60000 }, async t => {
    const { page, panel } = await open(t, days => ({ body: empty(days) }), width)
    await expect(panel).toContainText('Chưa có dữ liệu')
    await expect(panel.getByRole('table')).toHaveCount(0)
    await expect(panel).not.toContainText('bắt đầu đếm từ ngày')
    assert.ok(await fits(page))
    await screenshot(panel, `chua-co-du-lieu-${width}.png`)
  })
}

test('an error stays inside the block and can be retried', { timeout: 60000 }, async t => {
  let fail = true
  const { page, panel } = await open(t, days => (fail ? { status: 500, body: {} } : { body: report(days) }), 390)
  await expect(panel.getByRole('alert')).toContainText('Không tải được số lượt bấm')
  await expect(page.getByText('4021')).toBeVisible()
  await expect(page.getByText('Thao Tác Nhanh')).toBeVisible()
  await screenshot(panel, 'loi-390.png')
  fail = false
  await panel.getByRole('button', { name: 'Thử lại' }).click()
  await expect(panel.getByRole('table')).toBeVisible()
  await expect(panel.getByRole('alert')).toHaveCount(0)
})

test('a slow answer for an earlier range never replaces the chosen one', { timeout: 60000 }, async t => {
  let release
  const slow = new Promise(resolve => (release = resolve))
  let answered = false
  const { panel, requests } = await open(t, async days => {
    if (days === 7) {
      await slow
      answered = true
    }
    return { body: report(days) }
  })
  const zalo = panel.getByRole('group', { name: 'Zalo', exact: true })
  await expect(zalo).toContainText('1.200')
  await panel.getByRole('button', { name: '7 ngày' }).click()
  await expect(panel.getByRole('status')).toContainText('Đang tải')
  await expect(panel.getByRole('table')).toHaveCount(0)
  await panel.getByRole('button', { name: '90 ngày' }).click()
  await expect(zalo).toContainText('3.600')
  release()
  await expect.poll(() => answered).toBe(true)
  await panel.page().waitForTimeout(300)
  await expect(zalo).toContainText('3.600')
  await expect(panel.getByRole('button', { name: '90 ngày' })).toHaveAttribute('aria-pressed', 'true')
  assert.deepEqual(
    requests.map(r => r.days),
    [30, 7, 90]
  )
})
