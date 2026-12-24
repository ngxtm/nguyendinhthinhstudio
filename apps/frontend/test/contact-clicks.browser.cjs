const { test } = require('node:test')
const assert = require('node:assert/strict')
const { createServer } = require('node:http')
const { chromium, expect } = require('@playwright/test')
const { build } = require('esbuild')
const path = require('node:path')

const message = 'Chào NDTStudio, tôi muốn chụp concept “Hồng Cute”: https://ndtstudio.com.vn/thu-vien/hong-cute'
const links = {
  phone: 'tel:+84983885473',
  'zalo same tab': 'https://zalo.me/0983885473',
  facebook: 'https://www.facebook.com/nguyendinhthinhstudio',
  internal: '#noi-dung',
  'tiktok video': 'https://www.tiktok.com/@nguyendinhthinhstudio/video/7300000000000000000',
  instagram: 'https://www.instagram.com/nguyendinhthinhstudio',
  email: 'mailto:studio@example.com',
  'fake zalo': 'https://zalo.me.evil.com/0983885473'
}

let browser, pages, api, pageOrigin, script
let mode = 'ok'
let received = []

const listen = server => new Promise(resolve => server.listen(0, 'localhost', resolve))

test.before(async () => {
  api = createServer(async (req, res) => {
    let body = ''
    for await (const chunk of req) body += chunk
    received.push({ method: req.method, url: req.url, type: req.headers['content-type'], body })
    if (mode === 'reset') return req.socket.destroy()
    if (mode === 'hang') return
    res.writeHead(mode === 'error' ? 500 : 204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': '*'
    })
    res.end()
  })
  await listen(api)
  const root = path.resolve(__dirname, '..')
  const bundle = await build({
    absWorkingDir: root,
    bundle: true,
    write: false,
    platform: 'browser',
    jsx: 'automatic',
    define: {
      'process.env.NODE_ENV': '"development"',
      'process.env.NEXT_PUBLIC_API_URL': JSON.stringify(`http://localhost:${api.address().port}`),
      'process.env': '{}'
    },
    stdin: {
      contents: `
        import { createRoot } from 'react-dom/client'
        import ContactClicks from './src/app/components/common/ContactClicks'
        import ConceptRequest from './src/app/(public)/thu-vien/[slug]/ConceptRequest'
        const links = ${JSON.stringify(links)}
        createRoot(document.getElementById('root')).render(<>
          <ContactClicks />
          <ConceptRequest title="Hồng Cute" slug="hong-cute" />
          {Object.entries(links).map(([name, href]) => <p key={name}>
            <a href={href} target={name === 'zalo same tab' ? undefined : '_blank'} rel="noreferrer"><span>{name}</span></a>
          </p>)}
        </>)
      `,
      resolveDir: root,
      loader: 'tsx'
    }
  })
  script = bundle.outputFiles[0].text
  pages = createServer((req, res) => {
    if (req.url === '/bundle.js') {
      res.setHeader('Content-Type', 'text/javascript')
      return res.end(script)
    }
    res.setHeader('Content-Type', 'text/html')
    res.end('<!doctype html><meta charset="utf-8"><div id="root"></div><script src="/bundle.js"></script>')
  })
  await listen(pages)
  pageOrigin = `http://localhost:${pages.address().port}`
  // Nothing may leave this machine.
  browser = await chromium.launch({ args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost'] })
})

test.after(async () => {
  await browser?.close()
  for (const server of [pages, api]) {
    server?.closeAllConnections()
    server?.close()
  }
})

const sent = () => received.map(request => Object.fromEntries(new URLSearchParams(request.body)))

// Interception answers preflights by itself, so the tests that look for one run without it.
async function open(t, { route = '/thu-vien/hong-cute', intercept = true } = {}) {
  mode = 'ok'
  received = []
  const context = await browser.newContext({ permissions: ['clipboard-read'] })
  t.after(() => context.close())
  if (intercept) await context.route(/^https:/, r => r.fulfill({ contentType: 'text/html', body: 'ok' }))
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto(pageOrigin + route)
  await expect(page.getByRole('link', { name: 'phone' })).toBeVisible()
  return { context, page, errors }
}

async function askForConcept(context, page) {
  const popup = context.waitForEvent('page')
  await page.getByRole('link', { name: 'Tôi muốn chụp concept này' }).click()
  const zalo = await popup
  await expect(zalo).toHaveURL('https://zalo.me/0983885473')
  await page.bringToFront()
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), message)
  await expect(page.getByRole('status')).toContainText('Đã chép tin nhắn')
}

test('asking for a concept records one Zalo click for the album', { timeout: 60000 }, async t => {
  const { context, page, errors } = await open(t)
  await askForConcept(context, page)
  await expect.poll(() => received.length).toBe(1)
  await page.waitForTimeout(300)
  assert.deepEqual(sent(), [{ channel: 'zalo', albumSlug: 'hong-cute' }])
  assert.equal(received[0].url, '/stats/contact-clicks')
  assert.deepEqual(errors, [])
})

test('the click is sent without a preflight', { timeout: 60000 }, async t => {
  const { page } = await open(t, { intercept: false })
  await page.getByRole('link', { name: 'phone' }).click()
  await expect.poll(() => received.length).toBe(1)
  await page.waitForTimeout(300)
  assert.deepEqual(
    received.map(r => [r.method, r.type]),
    [['POST', 'application/x-www-form-urlencoded']]
  )
})

test('a link that replaces the page is still recorded', { timeout: 60000 }, async t => {
  const { page } = await open(t, { intercept: false })
  await page.getByRole('link', { name: 'zalo same tab' }).click()
  await expect.poll(() => page.url()).not.toContain('localhost')
  await expect.poll(() => sent()).toEqual([{ channel: 'zalo', albumSlug: 'hong-cute' }])
})

for (const failure of ['error', 'reset', 'hang']) {
  test(`Zalo still opens with the message ready when the API answers: ${failure}`, { timeout: 60000 }, async t => {
    const { context, page, errors } = await open(t)
    mode = failure
    await askForConcept(context, page)
    await expect.poll(() => received.length).toBeGreaterThan(0)
    const popup = context.waitForEvent('page')
    await page.getByRole('link', { name: 'facebook' }).click()
    await expect(await popup).toHaveURL(links.facebook)
    assert.deepEqual(errors, [])
  })
}

test('ordinary links, videos, look-alikes and right clicks send nothing', { timeout: 60000 }, async t => {
  const { page } = await open(t, { route: '/thu-vien' })
  for (const name of ['internal', 'tiktok video', 'instagram', 'email', 'fake zalo']) {
    await page.getByRole('link', { name, exact: true }).click()
    await page.bringToFront()
  }
  await page.getByRole('link', { name: 'facebook' }).click({ button: 'right' })
  // A real contact click afterwards proves the earlier ones had time to arrive.
  await page.getByRole('link', { name: 'phone' }).click()
  await expect.poll(() => received.length).toBe(1)
  await page.waitForTimeout(300)
  assert.deepEqual(sent(), [{ channel: 'phone' }])
})

test('a middle click counts, and the album follows the current address', { timeout: 60000 }, async t => {
  const { page } = await open(t, { route: '/lien-he' })
  await page.getByRole('link', { name: 'facebook' }).click({ button: 'middle' })
  await expect.poll(() => sent()).toEqual([{ channel: 'facebook' }])
  await page.evaluate(() => history.pushState(null, '', '/thu-vien/n%C3%A0ng-sen'))
  await page.getByRole('link', { name: 'phone' }).click()
  await expect.poll(() => sent()[1]).toEqual({ channel: 'phone', albumSlug: 'nàng-sen' })
})
