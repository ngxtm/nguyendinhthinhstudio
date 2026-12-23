const { test, before, after, beforeEach, afterEach } = require('node:test')
const { build } = require('esbuild')
const { chromium, expect: playwrightExpect } = require('@playwright/test')
const { createServer } = require('node:http')
const path = require('node:path')

const root = path.resolve(__dirname, '..')
// A busy machine needs longer than Playwright's five seconds.
const expect = playwrightExpect.configure({ timeout: 20000 })
const tagNames = { birthday: 'Birthday', studio: 'Studio', beach: 'Ngoại Cảnh' }
const categoryNames = { birthday: 'Tiệc', beach: 'Biển' }
// Twelve birthday albums, the first ten in the studio, and three on the beach.
const albums = [
  ...Array.from({ length: 12 }, (_, i) => ({
    slug: `tiec-${i + 1}`,
    tags: i < 10 ? ['birthday', 'studio'] : ['birthday']
  })),
  ...Array.from({ length: 3 }, (_, i) => ({ slug: `bien-${i + 1}`, tags: ['beach'] }))
]
let server, browser, page, bundle, requests, hold

function matching(query) {
  const tags = (query.get('tag') ?? '').split(',').filter(Boolean)
  return albums.filter(
    album =>
      tags.every(tag => album.tags.includes(tag)) &&
      (!query.get('category') || album.tags.includes(query.get('category'))) &&
      album.slug.replace('-', ' ').includes(query.get('search') ?? '')
  )
}

// Stands in for the server page and Next's router: the address changes only once
// the new props are ready, and a newer navigation drops one still loading.
const harness = `
  import { use, useEffect, useLayoutEffect, useState, startTransition, Suspense } from 'react'
  import { createRoot } from 'react-dom/client'
  import GalleryClient from './src/app/(public)/thu-vien/GalleryClient'
  import GalleryFilters from './src/app/(public)/thu-vien/GalleryFilters'
  import { galleryFiltersHref, parseGalleryFilters, toAlbumFilter } from './src/lib/gallery-filters'
  const load = async (href = location.href, method) => {
    const { searchParams } = new URL(href, location.href)
    const filters = parseGalleryFilters(Object.fromEntries(searchParams))
    const filter = toAlbumFilter(filters)
    const query = new URLSearchParams(filter)
    const [options, first] = await Promise.all([
      fetch('/page-options?' + query).then(r => r.json()),
      fetch('/page-albums?' + query).then(r => r.json())
    ])
    return { filters, filter, options, first, href, method }
  }
  const initial = load()
  function Page() {
    const [request, setRequest] = useState(initial)
    window.go = (href, method) => setRequest(load(href, method))
    useEffect(() => {
      const back = () => startTransition(() => window.go())
      addEventListener('popstate', back)
      return () => removeEventListener('popstate', back)
    }, [])
    const { filters, filter, options, first, href, method } = use(request)
    // Like Next, change the address together with the screen.
    useLayoutEffect(() => {
      if (method) history[method](null, '', href)
    }, [href, method])
    return <GalleryClient initialAlbums={first.data} initialPagination={first.pagination}
      basePath={galleryFiltersHref(filters)} filter={filter} empty={<p>Không có bộ nào</p>}
      toolbar={<GalleryFilters filters={filters} options={options} />} />
  }
  createRoot(document.getElementById('root')).render(<Suspense><Page /></Suspense>)
`

before(async () => {
  bundle = await build({
    absWorkingDir: root,
    bundle: true,
    write: false,
    platform: 'browser',
    jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"development"', 'process.env': '{}' },
    stdin: { contents: harness, resolveDir: root, loader: 'tsx' },
    plugins: [
      {
        name: 'fixtures',
        setup(b) {
          const fixture = name => () => ({ path: name, namespace: 'fixture' })
          b.onResolve({ filter: /^next\/navigation$/ }, fixture('navigation'))
          b.onResolve({ filter: /^@\/lib\/api(\/albums)?$/ }, fixture('api'))
          b.onResolve({ filter: /AlbumPreviewCard$/ }, fixture('card'))
          b.onLoad({ filter: /.*/, namespace: 'fixture' }, ({ path: name }) => ({
            resolveDir: root,
            loader: 'tsx',
            contents: {
              navigation: `
                const go = method => (href, options) => {
                  if (options?.scroll !== false) throw new Error('The page would jump to the top')
                  window.go(href, method)
                }
                const router = { push: go('pushState'), replace: go('replaceState') }
                export const useRouter = () => router`,
              api: `export const listAlbums = params => fetch('/albums?' + new URLSearchParams(
                Object.entries(params).filter(([, value]) => value !== undefined))).then(r => r.json())`,
              card: `export default ({ album }) => <h2>{album.title}</h2>`
            }[name]
          }))
        }
      }
    ]
  })
  server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost')
    const json = value => {
      res.setHeader('Content-Type', 'application/json')
      res.end(JSON.stringify(value))
    }
    if (url.pathname === '/app.js') return res.end(bundle.outputFiles[0].contents)
    if (url.pathname === '/thu-vien')
      return res.end(
        '<!doctype html><html lang="vi"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><div id="root"></div><script src="/app.js"></script>'
      )
    const query = url.searchParams
    const found = matching(query)
    if (url.pathname === '/page-options') {
      requests.push(query.toString())
      await hold
      const available = (category, tag) =>
        matching(
          new URLSearchParams({
            ...Object.fromEntries(query),
            category,
            tag: [query.get('tag'), tag].filter(Boolean).join(',')
          })
        ).length > 0
      return json({
        categories: Object.entries(categoryNames).map(([slug, name]) => ({
          id: slug,
          slug,
          name,
          available: available(slug, '')
        })),
        tags: Object.entries(tagNames).map(([slug, name]) => ({
          id: slug,
          slug,
          name,
          available: available(query.get('category') ?? '', slug)
        }))
      })
    }
    if (url.pathname === '/page-albums' || url.pathname === '/albums') {
      const start = query.get('cursor') ? found.findIndex(album => album.slug === query.get('cursor')) + 1 : 0
      const data = found.slice(start, start + 8).map(({ slug }) => ({ id: slug, slug, title: slug }))
      const hasMore = found.length > start + 8
      return json({ data, pagination: { hasMore, nextCursor: hasMore ? data.at(-1).id : null, limit: 8, page: 1 } })
    }
    res.statusCode = 404
    res.end()
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  browser = await chromium.launch()
})

after(async () => {
  await browser?.close()
  await new Promise(resolve => server?.close(resolve) ?? resolve())
})

beforeEach(async () => {
  requests = []
  hold = undefined
  page = await browser.newPage()
  page.setDefaultTimeout(20000)
  page.on('pageerror', error => console.error('page error:', error.message))
})
afterEach(() => page.close())

const open = (query = '') => page.goto(`http://127.0.0.1:${server.address().port}/thu-vien${query}`)
const tag = name => page.getByRole('group', { name: 'Thẻ' }).getByRole('button', { name })
const search = () => page.getByRole('searchbox', { name: 'Tìm bộ ảnh' })
const category = () => page.getByRole('button', { name: /^Danh mục:/ })
const option = name => page.getByRole('option', { name })
const status = () => page.getByRole('status')
const clearButton = () => page.getByRole('button', { name: 'Xóa bộ lọc' })
const titles = () => page.locator('h2').allTextContents()
// Reads the photos on the page: the bar itself must not tell how many there are.
const expectAlbums = count => expect(page.locator('h2')).toHaveCount(count)
const address = () => decodeURIComponent(new URL(page.url()).search)
const options = { timeout: 90000 }

test(
  'choosing tags narrows the list, keeps the choice in the address and loads the rest on scroll',
  options,
  async () => {
    await open()
    await expectAlbums(15)
    await tag('Birthday').click()
    await expectAlbums(12)
    expect(address()).toBe('?tag=birthday')
    await expect(tag('Birthday')).toHaveAttribute('aria-pressed', 'true')
    // No birthday album is on the beach.
    await expect(tag('Ngoại Cảnh')).toBeDisabled()

    await tag('Studio').click()
    await expectAlbums(10)
    expect(address()).toBe('?tag=birthday,studio')
    await page.mouse.wheel(0, 5000)
    await expect.poll(async () => (await titles()).length).toBe(10)
    expect((await titles()).every(title => title.startsWith('tiec-'))).toBe(true)
  }
)

test('two quick choices both count', options, async () => {
  await open()
  await expectAlbums(15)
  let release
  hold = new Promise(resolve => (release = resolve))
  await tag('Birthday').click()
  await expect(tag('Birthday')).toHaveAttribute('aria-pressed', 'true')
  await expect(status()).toHaveText('Đang lọc…')
  await tag('Studio').click()
  release()
  await expectAlbums(10)
  expect(address()).toBe('?tag=birthday,studio')
})

test('typing searches once, survives slow results and never loses letters', options, async () => {
  await open()
  await expectAlbums(15)
  requests = []
  let release
  hold = new Promise(resolve => (release = resolve))
  await search().pressSequentially('bien', { delay: 20 })
  await expect.poll(() => requests).toEqual(['search=bien'])
  // Keep typing while the first result is still on its way.
  await search().pressSequentially(' 2', { delay: 20 })
  release()
  await expectAlbums(1)
  await expect(search()).toHaveValue('bien 2')
  expect(await titles()).toEqual(['bien-2'])
})

test('Back leaves a search in one step and restores the earlier choice', options, async () => {
  await open()
  await tag('Birthday').click()
  await expectAlbums(12)
  await search().fill('tiec')
  await expect.poll(address).toBe('?tag=birthday&search=tiec')
  await search().fill('tiec 1')
  await expectAlbums(4)

  await page.goBack()
  await expectAlbums(12)
  await expect(search()).toHaveValue('')
  await expect(tag('Birthday')).toHaveAttribute('aria-pressed', 'true')
  await page.goBack()
  await expectAlbums(15)
  await expect(tag('Birthday')).toHaveAttribute('aria-pressed', 'false')
})

test('Back stays in the gallery when typing went on before the first result', options, async () => {
  await open()
  await expectAlbums(15)
  requests = []
  let release
  hold = new Promise(resolve => (release = resolve))
  await search().fill('bien')
  await expect.poll(() => requests.length).toBe(1)
  await search().fill('bien 2')
  await expect.poll(() => requests.length).toBe(2)
  release()
  await expectAlbums(1)
  await page.goBack()
  await expectAlbums(15)
  await expect(search()).toHaveValue('')
})

test('a shared link with no match can be undone tag by tag or all at once', options, async () => {
  await open('?category=birthday&tag=beach')
  await expect(page.getByText('Không có bộ nào')).toBeVisible()
  await expect(category()).toHaveText('Tiệc')
  await tag('Ngoại Cảnh').click()
  await expectAlbums(12)

  await clearButton().click()
  await expectAlbums(15)
  await expect(status()).toHaveText('Đã cập nhật danh sách')
  expect(address()).toBe('')
  await expect(category()).toHaveText('Tất cả danh mục')
  await expect(clearButton()).toHaveCount(0)
})

test('the bar never shows how many albums there are', options, async () => {
  const bar = page.getByRole('region', { name: 'Lọc bộ ảnh' })
  for (const query of ['', '?tag=birthday', '?category=beach&tag=studio']) {
    await open(query)
    await category().click()
    await expect(option('Tiệc')).toBeVisible()
    expect(await bar.innerText()).not.toMatch(/\d/)
    expect(await bar.ariaSnapshot()).not.toMatch(/: .*\d|"[^"]*\d[^"]*"/)
  }
})

test('the category box works with a mouse and closes without choosing', options, async () => {
  await open()
  await expectAlbums(15)
  await category().click()
  await expect(option('Tất cả danh mục')).toHaveAttribute('aria-selected', 'true')
  await option('Biển').click()
  await expectAlbums(3)
  expect(address()).toBe('?category=beach')
  await expect(category()).toHaveText('Biển')
  await expect(page.getByRole('listbox')).toHaveCount(0)

  // No beach album is in the studio, but the chosen category can be left.
  await expect(tag('Studio')).toBeDisabled()
  await category().click()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('listbox')).toHaveCount(0)
  await category().click()
  await page.locator('h1').click()
  await expect(page.getByRole('listbox')).toHaveCount(0)
  expect(address()).toBe('?category=beach')

  await page.goBack()
  await expectAlbums(15)
  await expect(category()).toHaveText('Tất cả danh mục')
})

test('a category that leaves nothing cannot be chosen', options, async () => {
  await open('?tag=studio')
  await expectAlbums(10)
  await category().click()
  await expect(option('Biển')).toHaveAttribute('aria-disabled', 'true')
  await option('Biển').click({ force: true })
  await expectAlbums(10)
  expect(address()).toBe('?tag=studio')
})

test('the category is chosen from the keyboard and keeps the tags', options, async () => {
  await open('?tag=studio')
  await expectAlbums(10)
  await category().focus()
  await page.keyboard.press('Space')
  await expect(option('Tất cả danh mục')).toHaveAttribute('data-focus', '')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('listbox')).toHaveCount(0)
  await page.keyboard.press('Enter')
  await expect(option('Tất cả danh mục')).toHaveAttribute('data-focus', '')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await expect.poll(address).toBe('?category=birthday&tag=studio')
  await expect(category()).toBeFocused()
  await tag('Studio').focus()
  await page.keyboard.press('Space')
  await expectAlbums(12)
})

test('the page can still scroll while the list is open', options, async () => {
  await open()
  await expectAlbums(15)
  await category().click()
  await expect(page.getByRole('listbox')).toBeVisible()
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).overflow)).not.toBe('hidden')
})
