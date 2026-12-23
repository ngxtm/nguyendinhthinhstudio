const { test, before, after } = require('node:test')
const { build } = require('esbuild')
const { chromium, expect } = require('@playwright/test')
const { createServer } = require('node:http')
const path = require('node:path')

const root = path.resolve(__dirname, '..')
const tag = { id: 't1', name: 'Hoa sen', slug: 'hoa-sen', description: '' }
const category = {
  id: 'c1',
  name: 'Cưới',
  slug: 'wedding',
  description: '',
  parentId: null,
  showInNavigation: true,
  navigationOrder: 1
}
const album = (id, tags) => ({ id, slug: id, title: `Album ${id}`, tags, categories: [], coverImage: null })

const other = { id: 't2', name: 'Biển', slug: 'bien', description: '' }

let server, browser, page, bundle, writes, tagAlbums, guidance, drafts, draftReply

function bundlePage() {
  return build({
    absWorkingDir: root,
    bundle: true,
    write: false,
    platform: 'browser',
    jsx: 'automatic',
    define: {
      'process.env.NODE_ENV': '"development"',
      'process.env': '{}'
    },
    stdin: {
      contents: `
        import {createRoot} from 'react-dom/client'
        import Tags from './src/app/admin/tags/page'
        import Categories from './src/app/admin/categories/page'
        import TagGallery from './src/app/(public)/thu-vien/tag/[slug]/TagGalleryClient'
        const root = createRoot(document.getElementById('root'))
        if (location.pathname === '/tags') root.render(<Tags/>)
        else if (location.pathname === '/categories') root.render(<Categories/>)
        else fetch('/tag-page').then(r => r.json()).then(page => root.render(
          <TagGallery slug="hoa-sen" initialTag={page.tag} initialAlbums={page.data} initialPagination={page.pagination}/>
        ))
      `,
      resolveDir: root,
      loader: 'tsx'
    },
    plugins: [
      {
        name: 'fixtures',
        setup(b) {
          const fixture = name => () => ({ path: name, namespace: 'fixture' })
          b.onResolve({ filter: /^@\/lib\/api$/ }, fixture('api'))
          b.onResolve({ filter: /^@\/lib\/api\/tags$/ }, fixture('api'))
          b.onResolve({ filter: /^@\/lib\/api\/albums$/ }, fixture('api'))
          b.onResolve({ filter: /^@\/lib\/api\/album-suggestions$/ }, fixture('suggestions'))
          b.onResolve({ filter: /useLabelCreated$/ }, fixture('created'))
          b.onResolve({ filter: /useLabelDeletion$/ }, fixture('deletion'))
          b.onResolve({ filter: /ContentTranslationDialog$/ }, fixture('empty'))
          b.onResolve({ filter: /common\/(DividerWithText|NavigationLinks)$/ }, fixture('empty'))
          b.onLoad({ filter: /.*/, namespace: 'fixture' }, ({ path: name }) => ({
            loader: 'js',
            resolveDir: root,
            contents: {
              api: `
                export { generateSlug } from './src/lib/api/categories'
                const get = url => fetch(url).then(r => r.json())
                const send = (url, body) => fetch(url, {method: 'POST', body: JSON.stringify(body)}).then(r => r.json())
                export const getTags = () => get('/tags.json')
                export const getCategories = () => get('/categories.json')
                export const createTag = body => send('/write', body)
                export const createCategory = body => send('/write', body)
                export const updateTag = (id, body) => send('/write', body)
                export const updateCategory = (id, body) => send('/write', body)
                export const getTagAlbums = () => get('/tag-page')
                export const listAlbums = () => get('/tag-page')
              `,
              suggestions: `export const getLabelGuidance = async (kind, id) => {
                const response = await fetch('/guidance/' + kind + '/' + id)
                if (!response.ok) throw new Error('failed')
                return response.json()
              }
              export const draftLabelMeaning = async (kind, name, id) => {
                const response = await fetch('/draft', { method: 'POST', body: JSON.stringify({ kind, name, id }) })
                if (!response.ok) throw new Error('failed')
                return response.json()
              }`,
              created: 'export const useLabelCreated = () => () => {}',
              deletion: 'export const useLabelDeletion = () => ({ modal: null, open() {} })',
              empty: 'export default () => null'
            }[name]
          }))
        }
      }
    ]
  })
}

before(async () => {
  bundle = (await bundlePage()).outputFiles[0].text
  server = createServer(async (req, res) => {
    const json = value => {
      res.setHeader('Content-Type', 'application/json')
      res.end(JSON.stringify(value))
    }
    if (req.url === '/bundle.js') {
      res.setHeader('Content-Type', 'text/javascript')
      return res.end(bundle)
    }
    if (req.url.startsWith('/guidance/')) {
      if (!guidance) res.statusCode = 500
      return json(guidance ?? {})
    }
    if (req.url === '/draft') {
      let body = ''
      req.on('data', chunk => (body += chunk))
      req.on('end', async () => {
        drafts.push(JSON.parse(body))
        const reply = await draftReply
        if (!reply) res.statusCode = 503
        json(reply ?? {})
      })
      return
    }
    if (req.url === '/tags.json') return json([tag, other])
    if (req.url === '/categories.json') return json([category])
    if (req.url === '/tag-page')
      return json({
        tag,
        data: tagAlbums,
        pagination: { limit: 20, offset: 0, nextOffset: null, hasMore: false, totalPrimary: 1, totalFallback: 1 }
      })
    if (req.url === '/write') {
      let body = ''
      for await (const chunk of req) body += chunk
      writes.push(JSON.parse(body))
      return json({ ...tag, ...JSON.parse(body) })
    }
    res.setHeader('Content-Type', 'text/html; charset=utf-8')
    res.end('<div id="root"></div><script src="/bundle.js"></script>')
  }).listen(0, '127.0.0.1')
  await new Promise(resolve => server.once('listening', resolve))
  browser = await chromium.launch()
})

after(async () => {
  await browser?.close()
  server?.close()
})

async function open(pathname) {
  writes = []
  drafts = []
  draftReply = { meaning: 'Hoa sen thật', covers: 8 }
  guidance = { meaning: 'Ý nghĩa đã lưu', excludedTagIds: ['t2'] }
  await page?.close()
  page = await browser.newPage()
  await page.goto(`http://127.0.0.1:${server.address().port}${pathname}`)
}

for (const [pathname, label, slug] of [
  ['/tags', 'thẻ', 'hoa-sen'],
  ['/categories', 'danh mục', 'wedding']
]) {
  test(`renaming on ${pathname} keeps the public link`, { timeout: 60000 }, async () => {
    await open(pathname)
    await page.getByTitle('Chỉnh sửa').first().click()
    const name = page.locator('form input[type=text]').first()
    await name.fill('Tên hoàn toàn mới')
    await expect(page.locator('form input[type=text]').nth(1)).toHaveValue(slug)
    await page.getByRole('button', { name: 'Cập nhật' }).click()
    await expect.poll(() => writes.length).toBe(1)
    expect(writes[0]).toMatchObject({ name: 'Tên hoàn toàn mới', slug })
  })

  test(`a new label on ${pathname} still gets a link from its name`, { timeout: 60000 }, async () => {
    await open(pathname)
    await page.getByRole('button', { name: new RegExp(`Thêm ${label}`, 'i') }).first().click()
    await page.locator('form input[type=text]').first().fill('Mùa xuân')
    await page.getByRole('button', { name: 'Tạo mới' }).click()
    await expect.poll(() => writes.length).toBe(1)
    expect(writes[0]).toMatchObject({ name: 'Mùa xuân', slug: 'mua-xuan' })
    expect(writes[0]).not.toHaveProperty('aiMeaning')
  })
}

test('an editor sees and changes what the AI is told about a tag', { timeout: 60000 }, async () => {
  await open('/tags')
  await page.getByTitle('Chỉnh sửa').first().click()
  const meaning = page.getByLabel('Giải thích cho AI')
  await expect(meaning).toHaveValue('Ý nghĩa đã lưu')
  const excluded = page.getByRole('group', { name: 'Không đi cùng thẻ' })
  await expect(excluded.getByRole('checkbox')).toHaveCount(1)
  await expect(excluded.getByLabel('Biển')).toBeChecked()
  await meaning.fill('Có hoa sen thật')
  await excluded.getByLabel('Biển').uncheck()
  await page.getByRole('button', { name: 'Cập nhật' }).click()
  await expect.poll(() => writes.length).toBe(1)
  expect(writes[0]).toMatchObject({ aiMeaning: 'Có hoa sen thật', excludedTagIds: [] })
  // The next new tag starts empty.
  await page.getByRole('button', { name: /Thêm thẻ/i }).first().click()
  await expect(meaning).toHaveValue('')
  await expect(excluded.getByRole('checkbox', { checked: true })).toHaveCount(0)
})

test('saving a label keeps its guidance when that could not be loaded', { timeout: 60000 }, async () => {
  for (const pathname of ['/tags', '/categories']) {
    await open(pathname)
    guidance = null
    await page.getByTitle('Chỉnh sửa').first().click()
    await expect(page.getByRole('alert')).toContainText('Không tải được')
    await expect(page.getByLabel('Giải thích cho AI')).toBeDisabled()
    await page.getByRole('button', { name: 'Cập nhật' }).click()
    await expect.poll(() => writes.length).toBe(1)
    expect(writes[0]).not.toHaveProperty('aiMeaning')
    expect(writes[0]).not.toHaveProperty('excludedTagIds')
  }
})

test('the AI drafts a meaning that the editor can undo and must save', { timeout: 60000 }, async () => {
  await open('/tags')
  await page.getByTitle('Chỉnh sửa').first().click()
  const meaning = page.getByLabel('Giải thích cho AI')
  await expect(meaning).toHaveValue('Ý nghĩa đã lưu')
  await page.getByRole('button', { name: 'AI viết lại' }).click()
  await expect(meaning).toHaveValue('Hoa sen thật')
  await expect(page.getByRole('status')).toContainText('ảnh bìa của 8 bộ')
  expect(drafts).toEqual([{ kind: 'tag', name: 'Hoa sen', id: 't1' }])
  expect(writes).toEqual([])
  await page.getByRole('button', { name: 'Hoàn tác' }).click()
  await expect(meaning).toHaveValue('Ý nghĩa đã lưu')

  await page.getByRole('button', { name: 'AI viết lại' }).click()
  await expect(meaning).toHaveValue('Hoa sen thật')
  await meaning.fill('Hoa sen thật, không phải hoa giả')
  await expect(page.getByRole('button', { name: 'Hoàn tác' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Cập nhật' }).click()
  await expect.poll(() => writes.length).toBe(1)
  expect(writes[0]).toMatchObject({ aiMeaning: 'Hoa sen thật, không phải hoa giả' })
})

test('a failed or late draft never replaces what is in the form', { timeout: 60000 }, async () => {
  await open('/tags')
  await page.getByTitle('Chỉnh sửa').first().click()
  const meaning = page.getByLabel('Giải thích cho AI')
  await expect(meaning).toHaveValue('Ý nghĩa đã lưu')
  draftReply = null
  await page.getByRole('button', { name: 'AI viết lại' }).click()
  await expect(page.getByRole('status')).toContainText('AI chưa viết được')
  await expect(meaning).toHaveValue('Ý nghĩa đã lưu')
  await expect(meaning).toBeEnabled()

  let answer
  draftReply = new Promise(resolve => (answer = resolve))
  await page.getByRole('button', { name: 'AI viết lại' }).click()
  await expect(meaning).toBeDisabled()
  // Saving now would lose the draft.
  await expect(page.getByRole('button', { name: 'Cập nhật' })).toBeDisabled()
  await page.getByRole('button', { name: 'Hủy' }).click()
  await page.getByRole('button', { name: /Thêm thẻ/i }).first().click()
  // A draft needs a name to work from.
  await expect(page.getByRole('button', { name: 'AI viết giúp' })).toBeDisabled()
  const late = page.waitForResponse('**/draft')
  answer({ meaning: 'Của thẻ cũ', covers: 8 })
  await (await late).finished()
  await page.getByPlaceholder(/^VD: Tết/).fill('Áo dài')
  await expect(page.getByRole('button', { name: 'AI viết giúp' })).toBeEnabled()
  await expect(meaning).toHaveValue('')
})

test('a category has a meaning but no excluded tags', { timeout: 60000 }, async () => {
  await open('/categories')
  await page.getByTitle('Chỉnh sửa').first().click()
  await expect(page.getByLabel('Giải thích cho AI')).toHaveValue('Ý nghĩa đã lưu')
  await expect(page.getByRole('group', { name: 'Không đi cùng thẻ' })).toHaveCount(0)
  await page.getByLabel('Giải thích cho AI').fill('Có váy cưới')
  await page.getByRole('button', { name: 'Cập nhật' }).click()
  await expect.poll(() => writes.length).toBe(1)
  expect(writes[0]).toMatchObject({ aiMeaning: 'Có váy cưới' })
  expect(writes[0]).not.toHaveProperty('excludedTagIds')
})

test('the admin tag card opens the page that lists that tag', { timeout: 60000 }, async () => {
  await open('/tags')
  await expect(page.getByRole('link', { name: /Xem trên trang chủ/ }).first()).toHaveAttribute('href', '/thu-vien/tag/hoa-sen')
})

test('the tag page separates tagged albums from other suggestions', { timeout: 60000 }, async () => {
  tagAlbums = [album('sen', [tag]), album('bien', [])]
  await open('/tag')
  const others = page.getByRole('region', { name: 'Các bộ ảnh khác' })
  await expect(others.getByRole('link')).toHaveCount(1)
  await expect(others.getByRole('link')).toHaveAttribute('href', '/thu-vien/bien')
  await expect(page.locator('a[href="/thu-vien/sen"]')).toBeVisible()
})

test('a tag without albums says so before suggesting others', { timeout: 60000 }, async () => {
  tagAlbums = [album('bien', [])]
  await open('/tag')
  await expect(page.getByText('Chưa có album nào cho tag này')).toBeVisible()
  await expect(page.getByRole('region', { name: 'Các bộ ảnh khác' }).getByRole('link')).toHaveCount(1)
})
