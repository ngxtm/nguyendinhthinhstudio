const { test } = require('node:test')
const { chromium, expect } = require('@playwright/test')
const { build } = require('esbuild')
const path = require('node:path')

const message = 'Chào NDTStudio, tôi muốn chụp concept “Hồng Cute”: https://ndtstudio.com.vn/thu-vien/hong-cute'
let browser, script

test.before(async () => {
  const root = path.resolve(__dirname, '..')
  const bundle = await build({
    absWorkingDir: root,
    bundle: true,
    write: false,
    platform: 'browser',
    jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"development"', 'process.env': '{}' },
    stdin: {
      contents: `
        import { createRoot } from 'react-dom/client'
        import ConceptRequest from './src/app/(public)/thu-vien/[slug]/ConceptRequest'
        createRoot(document.getElementById('root')).render(<ConceptRequest title=" Hồng Cute " slug="hong-cute" />)
      `,
      resolveDir: root,
      loader: 'tsx'
    }
  })
  script = bundle.outputFiles[0].text
  browser = await chromium.launch()
})
test.after(() => browser?.close())

async function open(clipboard) {
  const context = await browser.newContext({ permissions: ['clipboard-read'] })
  await context.route('https://zalo.me/**', route => route.fulfill({ body: 'Zalo' }))
  const page = await context.newPage()
  // The clipboard needs a secure page.
  await context.route('http://localhost/', route =>
    route.fulfill({ contentType: 'text/html', body: '<meta charset="utf-8"><div id="root"></div>' })
  )
  await page.goto('http://localhost/')
  await page.evaluate(kind => {
    if (kind === 'works') return
    document.execCommand = () => false
    const writeText = async text => {
      if (kind === 'denied') throw new DOMException('denied', 'NotAllowedError')
      window.copied = text
    }
    Object.defineProperty(navigator, 'clipboard', { value: kind === 'missing' ? undefined : { writeText } })
  }, clipboard)
  await page.addScriptTag({ content: script })
  const popup = context.waitForEvent('page')
  await page.getByRole('link', { name: 'Tôi muốn chụp concept này' }).click()
  return { page, zalo: await popup }
}

test('asking for a concept opens Zalo with a message naming the album ready to paste', { timeout: 60000 }, async () => {
  const { page, zalo } = await open('works')
  await expect(zalo).toHaveURL('https://zalo.me/0983885473')
  await page.bringToFront()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(message)
  await expect(page.getByRole('status')).toContainText('Đã chép tin nhắn')
  await expect(page.getByRole('status')).toContainText(message)
})

test('the newer clipboard is used when the older copy is refused', { timeout: 60000 }, async () => {
  const { page } = await open('newer')
  await expect(page.getByRole('status')).toContainText('Đã chép tin nhắn')
  expect(await page.evaluate(() => window.copied)).toBe(message)
})

for (const clipboard of ['denied', 'missing']) {
  test(`the message can still be copied by hand when the clipboard is ${clipboard}`, { timeout: 60000 }, async () => {
    const { page, zalo } = await open(clipboard)
    await expect(zalo).toHaveURL('https://zalo.me/0983885473')
    await expect(page.getByRole('status')).toContainText('Chưa chép được tin nhắn')
    await expect(page.getByText(message, { exact: true })).toBeVisible()
  })
}
