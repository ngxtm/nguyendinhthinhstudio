const { test } = require('node:test')
const assert = require('node:assert/strict')
const { build } = require('esbuild')
const { chromium, expect } = require('@playwright/test')
const { createServer } = require('node:http')
const { readFile } = require('node:fs/promises')
const path = require('node:path')
const postcss = require('postcss')
require('tsx/cjs')
const { PricingService } = require('../../backend/src/pricing/pricing.service.ts')
const { LOCALE_COOKIE } = require('../src/lib/i18n/locale.ts')

async function fixture(studioSnapshot) {
  const root = path.resolve(__dirname, '..')
  const rows = new Map()
  if (studioSnapshot) {
    const key = 'pricing.thue-studio'
    rows.set(key, { key, value: JSON.stringify(studioSnapshot) })
  }
  const prisma = {
    siteSettings: {
      findUnique: async ({ where }) => rows.get(where.key) ?? null,
      create: async ({ data }) => {
        if (rows.has(data.key)) throw { code: 'P2002' }
        rows.set(data.key, { ...data })
        return data
      },
      updateMany: async ({ where, data }) => {
        if (rows.get(where.key)?.value !== where.value) return { count: 0 }
        rows.set(where.key, { key: where.key, ...data })
        return { count: 1 }
      }
    }
  }
  // Run the actual publication service against isolated memory storage; no project database is touched.
  const service = new PricingService(prisma)
  let failWrite = false
  const writes = []
  const css = await postcss([require('@tailwindcss/postcss')({ base: root })]).process(
    await readFile(path.join(root, 'src/app/globals.css'), 'utf8'),
    { from: path.join(root, 'src/app/globals.css') }
  )
  const bundle = await build({
    absWorkingDir: root,
    bundle: true,
    write: false,
    platform: 'browser',
    jsx: 'automatic',
    stdin: {
      contents: `
        import React from 'react';
        import {createRoot} from 'react-dom/client';
        import {Toaster} from 'sonner';
        import Page from './src/app/admin/pricing/page';
        import Individual from './src/app/(public)/bang-gia/ca-nhan/PriceClient';
        import Wedding from './src/app/(public)/bang-gia/wedding/PriceClient';
        import Video from './src/app/(public)/bang-gia/video/PriceClient';
        import Studio from './src/app/(public)/bang-gia/thue-studio/PriceClient';
        import {getPublishedPricing} from '@/lib/api/pricing';
        import {LocalizationProvider} from '@/lib/i18n/client';
        import {loadPricingMessages} from '@/lib/i18n/catalog';
        import {LOCALE_COOKIE, parseLocale} from '@/lib/i18n/locale';
        const root = createRoot(document.getElementById('root'));
        if (location.pathname.startsWith('/bang-gia/')) {
          const category = location.pathname.split('/')[2];
          const Component = { 'ca-nhan': Individual, wedding: Wedding, video: Video, 'thue-studio': Studio }[category];
          const locale = parseLocale(document.cookie.split('; ').find(pair => pair.startsWith(LOCALE_COOKIE+'='))?.split('=')[1]);
          Promise.all([getPublishedPricing(category), loadPricingMessages(locale)]).then(([data, messages]) =>
            root.render(<LocalizationProvider locale={locale} messages={messages}>
              <Component prices={data.prices} hiddenPackageIds={data.hiddenPackageIds}/>
            </LocalizationProvider>)
          );
        } else root.render(<main className="mx-auto max-w-7xl p-4 sm:p-8"><Page/><Toaster position="top-right" richColors closeButton duration={3000}/></main>);
      `,
      resolveDir: root,
      loader: 'tsx'
    },
    plugins: [
      {
        name: 'isolated-pricing-api',
        setup(build) {
          build.onResolve({ filter: /^@\/lib\/api\/pricing$/ }, () => ({ path: 'api', namespace: 'fixture' }))
          build.onResolve({ filter: /^next\/link$/ }, () => ({ path: 'link', namespace: 'fixture-link' }))
          build.onLoad({ filter: /.*/, namespace: 'fixture-link' }, () => ({
            contents: "import React from 'react'; export default function Link(props) { return <a {...props}/> }",
            loader: 'jsx',
            resolveDir: root
          }))
          build.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({
            contents: `
            async function request(url, options) {
              const response = await fetch(url, options); const data = await response.json();
              if (!response.ok) { const error = new Error(data.message); error.data = data; error.status = response.status; throw error; }
              return data;
            }
            export const getAdminPricing = (category, signal) => request('/pricing/admin/'+category, {signal});
            export const getPublishedPricing = category => request('/pricing/'+category, {cache:'no-store'});
            export const savePricingDraft = (category, input) => request('/pricing/admin/'+category+'/draft', {method:'PUT', headers:{'Content-Type':'application/json'}, body:JSON.stringify(input)});
            export const publishPricing = (category, input) => request('/pricing/admin/'+category+'/publish', {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(input)});
          `,
            loader: 'js',
            resolveDir: root
          }))
        }
      }
    ]
  })
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost')
    if (url.pathname === '/bundle.js') {
      res.setHeader('Content-Type', 'text/javascript')
      res.end(bundle.outputFiles[0].text)
      return
    }
    if (url.pathname === '/style.css') {
      res.setHeader('Content-Type', 'text/css')
      res.end(css.css)
      return
    }
    if (url.pathname.startsWith('/pricing/')) {
      res.setHeader('Content-Type', 'application/json')
      res.setHeader('Cache-Control', 'no-store')
      try {
        const segments = url.pathname.split('/').filter(Boolean)
        if (segments[1] !== 'admin') {
          res.end(JSON.stringify(await service.getPublished(segments[1])))
          return
        }
        const category = segments[2]
        if (req.method === 'GET') {
          res.end(JSON.stringify(await service.getConfiguration(category)))
          return
        }
        let raw = ''
        for await (const chunk of req) raw += chunk
        const input = JSON.parse(raw)
        writes.push({ category, action: segments[3], ...input })
        if (failWrite) {
          failWrite = false
          throw { status: 503, message: 'Chưa thể lưu bảng giá. Hãy thử lại.' }
        }
        res.end(JSON.stringify(await service.save(category, input, segments[3] === 'publish')))
      } catch (error) {
        res.statusCode = error.status ?? 500
        res.end(JSON.stringify({ message: error.message }))
      }
      return
    }
    res.setHeader('Content-Type', 'text/html; charset=utf-8')
    res.end(
      '<!doctype html><html lang="vi"><head><meta name="viewport" content="width=device-width, initial-scale=1"><title>Kiểm thử bảng giá NDTStudio</title><link rel="stylesheet" href="/style.css"></head><body style="background:#f9fafb"><div id="root"></div><script src="/bundle.js"></script></body></html>'
    )
  })
  await new Promise(resolve => server.listen(process.argv.includes('--serve') ? 4329 : 0, '127.0.0.1', resolve))
  return {
    server,
    url: `http://127.0.0.1:${server.address().port}`,
    service,
    writes,
    failNextWrite: () => {
      failWrite = true
    }
  }
}

if (process.argv.includes('--serve')) {
  fixture()
    .then(({ url }) => console.log(`Pricing UI fixture ready at ${url}`))
    .catch(error => {
      console.error(error)
      process.exitCode = 1
    })
} else {
  test(
    'studio rental: hourly draft and publication, package visibility, amenities and mobile',
    { timeout: 90000 },
    async () => {
      const app = await fixture()
      const browser = await chromium.launch({ headless: true })
      try {
        const page = await browser.newPage({ viewport: { width: 1440, height: 1100 } })
        const publicPage = await browser.newPage({ viewport: { width: 1440, height: 1100 } })
        await page.goto(app.url)
        await page.getByRole('button', { name: 'Thuê studio', exact: true }).click()
        await expect(page.getByRole('textbox', { name: 'Giá Phông vô cực', exact: true })).toHaveValue('750.000')
        const hourly = page.getByRole('textbox', { name: 'Giá Phông vô cực · Mỗi giờ tiếp theo', exact: true })
        await expect(hourly).toHaveValue('350.000')
        await expect(
          page.getByRole('textbox', { name: 'Giá Phông giấy · Mỗi giờ tiếp theo', exact: true })
        ).toHaveValue('150.000')
        const makeupInitial = page.getByRole('textbox', { name: 'Giá Phòng Makeup', exact: true })
        const makeupHourly = page.getByRole('textbox', { name: 'Giá Phòng Makeup · Mỗi giờ tiếp theo', exact: true })
        await expect(makeupInitial).toHaveValue('150.000')
        await expect(makeupHourly).toHaveValue('70.000')
        await publicPage.goto(`${app.url}/bang-gia/thue-studio`)
        const infinity = publicPage
          .getByRole('article')
          .filter({ has: publicPage.getByRole('heading', { name: 'Phông vô cực', exact: true }) })
        const paper = publicPage
          .getByRole('article')
          .filter({ has: publicPage.getByRole('heading', { name: 'Phông giấy', exact: true }) })
        const makeup = publicPage
          .getByRole('article')
          .filter({ has: publicPage.getByRole('heading', { name: 'Phòng Makeup', exact: true }) })
        await expect(makeup).toContainText(/2 giờ đầu\s*150\.000\s*₫/)
        await expect(makeup).toContainText(/Mỗi giờ tiếp theo\s*70\.000\s*₫\/giờ/)
        await expect(makeup.getByRole('link', { name: 'Liên hệ thuê phòng' })).toHaveAttribute(
          'href',
          '/lien-he#ho-tro-nhanh'
        )
        await expect(infinity).toContainText('750.000')
        await expect(infinity).toContainText('350.000')
        await expect(paper).toContainText('350.000')
        await expect(paper).toContainText('150.000')
        await expect(publicPage.getByRole('heading', { name: '02 máy lạnh 5 HP', exact: true })).toBeVisible()
        await expect(publicPage.getByRole('heading', { name: 'Tiện ích khi thuê studio chụp ảnh' })).toBeVisible()
        await expect(publicPage.getByRole('heading', { name: '01 bàn makeup', exact: true })).toBeVisible()
        await expect(publicPage.getByText('Thuê thêm máy lạnh:', { exact: false })).toContainText('400.000')
        await hourly.fill('375000')
        await makeupInitial.fill('160000')
        await makeupHourly.fill('80000')
        await page.getByRole('button', { name: 'Lưu nháp', exact: true }).click()
        await expect(page.getByRole('button', { name: 'Lưu nháp', exact: true })).toBeDisabled()
        await publicPage.reload()
        await expect(infinity).toContainText('350.000')
        await expect(infinity).not.toContainText('375.000')
        await expect(makeup.locator('.tabular-nums')).toHaveText(['150.000 ₫', '70.000 ₫/giờ'])
        await page.reload()
        await page.getByRole('button', { name: 'Thuê studio', exact: true }).click()
        await expect(hourly).toHaveValue('375.000')
        await expect(makeupInitial).toHaveValue('160.000')
        await expect(makeupHourly).toHaveValue('80.000')
        await page.getByRole('button', { name: 'Xuất bản giá', exact: true }).click()
        await expect(page.getByRole('button', { name: 'Xuất bản giá', exact: true })).toBeDisabled()
        await publicPage.reload()
        await expect(infinity).toContainText('375.000')
        await expect(infinity).toContainText('750.000')
        await expect(makeup.locator('.tabular-nums')).toHaveText(['160.000 ₫', '80.000 ₫/giờ'])
        await page.getByRole('button', { name: 'Ngừng bán Phông giấy', exact: true }).click()
        await page.getByRole('button', { name: 'Xuất bản giá', exact: true }).click()
        await expect(page.getByRole('button', { name: 'Xuất bản giá', exact: true })).toBeDisabled()
        await publicPage.reload()
        await expect(paper).toHaveCount(0)
        await expect(infinity).toBeVisible()
        await expect(makeup).toBeVisible()
        await expect(publicPage.getByRole('link', { name: 'Liên hệ thuê studio', exact: true })).toHaveAttribute(
          'href',
          '/lien-he#ho-tro-nhanh'
        )
        await publicPage.setViewportSize({ width: 390, height: 844 })
        assert.equal(await publicPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
        await page.getByRole('button', { name: 'Ngừng bán Phông vô cực', exact: true }).click()
        await page.getByRole('button', { name: 'Xuất bản giá', exact: true }).click()
        await expect(page.getByRole('button', { name: 'Xuất bản giá', exact: true })).toBeDisabled()
        await publicPage.reload()
        await expect(makeup).toBeVisible()
        await expect(publicPage.getByRole('article')).toHaveCount(1)
        await expect(publicPage.locator('#studio-amenities, #studio-space, #studio-extras')).toHaveCount(0)
        await page.getByRole('button', { name: 'Ngừng bán Phòng Makeup', exact: true }).click()
        await page.getByRole('button', { name: 'Xuất bản giá', exact: true }).click()
        await expect(page.getByRole('button', { name: 'Xuất bản giá', exact: true })).toBeDisabled()
        await publicPage.reload()
        await expect(publicPage.getByRole('article')).toHaveCount(0)
        await expect(publicPage.getByRole('heading', { name: 'Các gói dịch vụ đang tạm ngừng mở bán' })).toBeVisible()
        await expect(publicPage.locator('body')).not.toContainText('Phòng Makeup')
        await page.getByRole('button', { name: 'Mở bán lại Phòng Makeup', exact: true }).click()
        await page.getByRole('button', { name: 'Xuất bản giá', exact: true }).click()
        await expect(page.getByRole('button', { name: 'Xuất bản giá', exact: true })).toBeDisabled()
        await publicPage.reload()
        await expect(makeup.locator('.tabular-nums')).toHaveText(['160.000 ₫', '80.000 ₫/giờ'])
      } finally {
        await browser.close()
        await new Promise(resolve => app.server.close(resolve))
      }
    }
  )

  test(
    'studio rental: five languages keep VND prices, room contact and readable cards at every width',
    { timeout: 90000 },
    async () => {
      const app = await fixture()
      const browser = await chromium.launch({ headless: true })
      try {
        const page = await browser.newPage()
        const target = `${app.url}/bang-gia/thue-studio`
        for (const [locale, name, contact, unit] of [
          ['vi', 'Phòng Makeup', 'Liên hệ thuê phòng', '/giờ'],
          ['en', 'Makeup room', 'Ask about room rental', '/hour'],
          ['ru', 'Гримёрная', 'Узнать об аренде гримёрной', '/ч'],
          ['zh-Hans', '化妆间', '咨询租用化妆间', '/小时'],
          ['zh-Hant', '化妝間', '洽詢租用化妝間', '/小時']
        ]) {
          await page.context().addCookies([{ name: LOCALE_COOKIE, value: locale, url: app.url }])
          await page.goto(target)
          const cards = page.getByRole('article')
          await expect(cards).toHaveCount(3)
          const room = cards.last()
          await expect(room.getByRole('heading', { name, exact: true })).toBeVisible()
          await expect(room.getByRole('link', { name: contact, exact: true })).toHaveAttribute(
            'href',
            '/lien-he#ho-tro-nhanh'
          )
          await expect(cards.locator('.tabular-nums')).toHaveText([
            '750.000 ₫',
            '350.000 ₫' + unit,
            '350.000 ₫',
            '150.000 ₫' + unit,
            '150.000 ₫',
            '70.000 ₫' + unit
          ])
          assert.equal(page.url(), target)
          for (const width of [320, 390, 768, 820, 1024, 1440]) {
            await page.setViewportSize({ width, height: 900 })
            const clipped = await page
              .locator('body, article, article h2, article .tabular-nums, article a')
              .evaluateAll(elements => elements.filter(el => el.scrollWidth > el.clientWidth + 1).map(el => el.tagName))
            assert.deepEqual(clipped, [], `${locale} at ${width}px`)
          }
        }
      } finally {
        await browser.close()
        await new Promise(resolve => app.server.close(resolve))
      }
    }
  )

  test(
    'studio rental: old prices preserve hidden backdrops and let admins hide the room independently',
    { timeout: 90000 },
    async () => {
      const published = {
        'phong-vo-cuc': 2345678,
        'phong-vo-cuc-hourly': 456789,
        'phong-giay': 350000,
        'phong-giay-hourly': 150000
      }
      const app = await fixture({
        category: 'thue-studio',
        revision: 'legacy',
        published,
        draft: { ...published, 'phong-vo-cuc': 3000000 },
        draftHiddenPackageIds: ['phong-giay'],
        publishedHiddenPackageIds: ['phong-giay'],
        draftSavedAt: null,
        publishedAt: null
      })
      const browser = await chromium.launch({ headless: true })
      try {
        const page = await browser.newPage({ viewport: { width: 768, height: 1024 } })
        await page.context().addCookies([{ name: LOCALE_COOKIE, value: 'ru', url: app.url }])
        await page.goto(`${app.url}/bang-gia/thue-studio`)
        const prices = page.locator('article .tabular-nums')
        await expect(prices).toHaveText(['2.345.678 ₫', '456.789 ₫/ч', '150.000 ₫', '70.000 ₫/ч'])
        await expect(page.getByRole('heading', { name: 'Бумажный фон' })).toHaveCount(0)
        await expect(page.getByRole('heading', { name: 'Гримёрная' })).toBeVisible()
        const admin = await app.service.getConfiguration('thue-studio')
        assert.equal(admin.draft['phong-vo-cuc'], 3000000)
        await app.service.save(
          'thue-studio',
          {
            revision: admin.revision,
            prices: admin.published,
            hiddenPackageIds: ['phong-makeup']
          },
          true
        )
        await page.reload()
        await expect(prices).toHaveText(['2.345.678 ₫', '456.789 ₫/ч', '350.000 ₫', '150.000 ₫/ч'])
        await expect(page.getByRole('heading', { name: 'Бумажный фон' })).toBeVisible()
        await expect(page.locator('body')).not.toContainText(/гримёрн/i)
        await expect(page.locator('#studio-amenities')).toBeVisible()
      } finally {
        await browser.close()
        await new Promise(resolve => app.server.close(resolve))
      }
    }
  )

  test(
    'availability UI: stop, undo, draft, publish, reflow, restore, empty tiers and video',
    { timeout: 90000 },
    async () => {
      const app = await fixture()
      const browser = await chromium.launch({ headless: true })
      try {
        const page = await browser.newPage({ viewport: { width: 1440, height: 1100 } })
        const publicPage = await browser.newPage({ viewport: { width: 1440, height: 1100 } })
        await page.goto(app.url)
        await page.getByRole('button', { name: 'Wedding', exact: true }).click()
        const stopMini = page.getByRole('button', { name: 'Ngừng bán STANDARD MINI', exact: true })
        await stopMini.click()
        await expect(page.getByRole('button', { name: 'Xuất bản giá', exact: true })).toBeEnabled()
        await page.getByRole('button', { name: 'Hủy thay đổi', exact: true }).click()
        await expect(stopMini).toBeVisible()
        await expect(page.getByRole('button', { name: 'Xuất bản giá', exact: true })).toBeDisabled()
        await stopMini.click()
        await page.getByRole('button', { name: 'Ngừng bán STANDARD BASIC', exact: true }).click()
        app.failNextWrite()
        await page.getByRole('button', { name: 'Lưu nháp', exact: true }).click()
        await expect(page.getByRole('alert')).toContainText('Chưa thể lưu')
        await expect(page.getByRole('button', { name: 'Mở bán lại STANDARD MINI', exact: true })).toBeVisible()
        await page.getByRole('button', { name: 'Lưu nháp', exact: true }).click()
        await expect(page.getByRole('button', { name: 'Lưu nháp', exact: true })).toBeDisabled()
        await publicPage.goto(`${app.url}/bang-gia/wedding`)
        await expect(publicPage.getByRole('heading', { name: 'STANDARD MINI', exact: true })).toBeVisible()
        await page.reload()
        await page.getByRole('button', { name: 'Wedding', exact: true }).click()
        await expect(page.getByRole('button', { name: 'Mở bán lại STANDARD MINI', exact: true })).toBeVisible()
        await expect(page.getByRole('textbox', { name: 'Giá STANDARD MINI', exact: true })).toHaveValue('3.500.000')
        await page.getByRole('button', { name: 'Xuất bản giá', exact: true }).click()
        await expect(page.getByRole('button', { name: 'Xuất bản giá', exact: true })).toBeDisabled()
        await publicPage.reload()
        await expect(publicPage.getByRole('heading', { name: 'STANDARD MINI', exact: true })).toHaveCount(0)
        await expect(publicPage.getByRole('heading', { name: 'STANDARD BASIC', exact: true })).toHaveCount(0)
        const signature = publicPage.getByRole('heading', { name: 'STANDARD SIGNATURE', exact: true })
        await expect(signature).toBeVisible()
        const grid = signature.locator('xpath=../../../..')
        assert.equal(await grid.evaluate(el => getComputedStyle(el).gridTemplateColumns.split(' ').length), 1)
        await page.getByRole('button', { name: 'Mở bán lại STANDARD MINI', exact: true }).click()
        await page.getByRole('button', { name: 'Xuất bản giá', exact: true }).click()
        await expect(page.getByRole('button', { name: 'Xuất bản giá', exact: true })).toBeDisabled()
        await publicPage.reload()
        await expect(publicPage.getByRole('heading', { name: 'STANDARD MINI', exact: true })).toBeVisible()
        assert.equal(await grid.evaluate(el => getComputedStyle(el).gridTemplateColumns.split(' ').length), 2)
        await page.setViewportSize({ width: 390, height: 844 })
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true)
        const state = await app.service.getConfiguration('wedding')
        await app.service.save(
          'wedding',
          {
            revision: state.revision,
            prices: state.draft,
            hiddenPackageIds: ['standard-mini', 'standard-basic', 'standard-signature']
          },
          true
        )
        await publicPage.reload()
        await expect(publicPage.getByRole('heading', { name: 'STANDARD', exact: true })).toHaveCount(0)
        await expect(publicPage.getByRole('heading', { name: 'PREMIUM', exact: true })).toBeVisible()
        const next = await app.service.getConfiguration('wedding')
        await app.service.save(
          'wedding',
          { revision: next.revision, prices: next.draft, hiddenPackageIds: Object.keys(next.draft) },
          true
        )
        await publicPage.reload()
        await expect(publicPage.getByRole('heading', { name: 'Các gói dịch vụ đang tạm ngừng mở bán' })).toBeVisible()
        await expect(publicPage.getByRole('link', { name: 'Liên hệ tư vấn' })).toHaveAttribute(
          'href',
          '/lien-he#ho-tro-nhanh'
        )
        const video = await app.service.getConfiguration('video')
        const videoIds = Object.keys(video.draft)
        const keep = videoIds.find(id => id.startsWith('video-pro-'))
        await app.service.save(
          'video',
          {
            revision: video.revision,
            prices: video.draft,
            hiddenPackageIds: videoIds.filter(id => id !== keep)
          },
          true
        )
        await publicPage.goto(`${app.url}/bang-gia/video`)
        await expect(publicPage.getByRole('heading', { name: 'VIDEO PRO I', exact: true })).toBeVisible()
        await expect(publicPage.getByRole('heading', { name: 'VIDEO PRO II', exact: true })).toHaveCount(0)
        const videoNext = await app.service.getConfiguration('video')
        await app.service.save(
          'video',
          {
            revision: videoNext.revision,
            prices: videoNext.draft,
            hiddenPackageIds: videoIds
          },
          true
        )
        await publicPage.reload()
        await expect(publicPage.getByRole('heading', { name: 'Các gói dịch vụ đang tạm ngừng mở bán' })).toBeVisible()
      } finally {
        await browser.close()
        await new Promise(resolve => app.server.close(resolve))
      }
    }
  )

  test(
    'pricing UI: validation, private drafts, publication, failures, conflict and mobile',
    { timeout: 90000 },
    async () => {
      const app = await fixture()
      const browser = await chromium.launch({ headless: true })
      try {
        const page = await browser.newPage({ viewport: { width: 1440, height: 1100 } })
        const errors = []
        page.on('pageerror', error => errors.push(error.message))
        await page.goto(app.url)
        const price = page.getByRole('textbox', { name: 'Giá PREMIUM I', exact: true })
        await expect(price).toHaveValue('3.500.000')
        await expect(page.getByRole('button', { name: 'Xuất bản giá', exact: true })).toBeDisabled()
        await price.fill('-1')
        await expect(price).toHaveAttribute('aria-invalid', 'true')
        await expect(page.getByRole('button', { name: 'Lưu nháp', exact: true })).toBeDisabled()
        await price.fill('3900000')
        await price.press('Tab')
        await expect(price).toHaveValue('3.900.000')
        await page.getByRole('button', { name: 'Lưu nháp', exact: true }).click()
        await expect(page.getByRole('button', { name: 'Lưu nháp', exact: true })).toBeDisabled()
        assert.equal((await app.service.getPublished('ca-nhan')).prices['premium-i'], 3500000)
        await page.reload()
        await expect(price).toHaveValue('3.900.000')
        await expect(page.getByRole('button', { name: 'Xuất bản giá', exact: true })).toBeEnabled()
        await page.getByRole('button', { name: 'Xuất bản giá', exact: true }).click()
        await expect(page.getByRole('button', { name: 'Xuất bản giá', exact: true })).toBeDisabled()
        assert.equal((await app.service.getPublished('ca-nhan')).prices['premium-i'], 3900000)
        const publicPage = await browser.newPage()
        await publicPage.goto(`${app.url}/bang-gia/ca-nhan`)
        await expect(publicPage.getByText('3.900', { exact: false }).first()).toBeVisible()
        await publicPage.close()
        await price.fill('4100000')
        app.failNextWrite()
        await page.getByRole('button', { name: 'Lưu nháp', exact: true }).click()
        await expect(page.getByRole('alert')).toContainText('Chưa thể lưu')
        await expect(price).toHaveValue('4.100.000')
        await page.getByRole('button', { name: 'Lưu nháp', exact: true }).click()
        await expect(page.getByRole('button', { name: 'Lưu nháp', exact: true })).toBeDisabled()
        const current = await app.service.getConfiguration('ca-nhan')
        await app.service.save(
          'ca-nhan',
          { revision: current.revision, prices: { ...current.draft, 'premium-i': 4200000 } },
          false
        )
        await price.fill('4300000')
        await page.getByRole('button', { name: 'Xuất bản giá', exact: true }).click()
        await expect(page.getByRole('alert')).toContainText('phiên khác')
        await expect(price).toHaveValue('4.300.000')
        await expect(page.getByRole('button', { name: 'Xuất bản giá', exact: true })).toBeDisabled()
        page.once('dialog', dialog => dialog.accept())
        await page.getByRole('button', { name: 'Tải lại bảng giá', exact: true }).click()
        await expect(price).toHaveValue('4.200.000')
        await page.getByRole('button', { name: 'Gia đình', exact: true }).click()
        await expect(page.getByRole('textbox', { name: 'Giá FAMILY I', exact: true })).toHaveValue('1.500.000')
        await expect(page.getByRole('rowheader', { name: 'FAMILY I Premium · /người', exact: true })).toBeVisible()
        await page.setViewportSize({ width: 390, height: 844 })
        await expect(page.getByRole('button', { name: 'Xuất bản giá', exact: true })).toBeVisible()
        assert.equal(
          await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
          true,
          'table scrolls internally on mobile'
        )
        assert.deepEqual(errors, [])
        assert.deepEqual(
          app.writes.map(write => write.action),
          ['draft', 'publish', 'draft', 'draft', 'publish']
        )
      } finally {
        await browser.close()
        await new Promise(resolve => app.server.close(resolve))
      }
    }
  )
}
