const { test } = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const { readFile } = require('node:fs/promises')
const { build } = require('esbuild')
const { chromium } = require('@playwright/test')
const postcss = require('postcss')

test('Home photos fill their frames across the mobile image reset breakpoint', async () => {
  const root = path.resolve(__dirname, '..')
  const from = path.join(root, 'src/app/globals.css')
  const css = await postcss([require('@tailwindcss/postcss')({ base: root })]).process(await readFile(from, 'utf8'), {
    from
  })
  const bundle = await build({
    bundle: true,
    write: false,
    jsx: 'automatic',
    tsconfig: path.join(root, 'tsconfig.json'),
    stdin: {
      resolveDir: root,
      loader: 'tsx',
      contents: `
        import { createRoot } from 'react-dom/client'
        import HomePhoto from './src/app/components/layout/HomePhoto'
        createRoot(document.body).render(
          [['hero', '40vh'], ['collection', '600px']].map(([name, height]) => (
            <div key={name} style={{ position: 'relative', height }}>
              <HomePhoto image={{ fallback: '/images/home-fallback/' + name + '-01.webp' }} alt={name} sizes="100vw" />
            </div>
          ))
        )
      `
    }
  })
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage()
    await page.route('https://home.test/**', route => {
      const url = new URL(route.request().url())
      if (url.pathname === '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><body></body>' })
      return route.fulfill({ path: path.join(root, 'public', url.pathname) })
    })
    await page.goto('https://home.test/')
    await page.addStyleTag({ content: css.css })
    await page.addScriptTag({ content: bundle.outputFiles[0].text })
    await page.waitForFunction(() => document.images.length === 2)
    await page.evaluate(() => Promise.all(Array.from(document.images, image => image.decode())))
    for (const width of [390, 440, 768, 769, 1440]) {
      await page.setViewportSize({ width, height: 960 })
      const gaps = await page.evaluate(() =>
        Array.from(document.images, image => image.parentElement.clientHeight - image.clientHeight)
      )
      assert.deepEqual(gaps, [0, 0], 'viewport width ' + width)
    }
  } finally {
    await browser.close()
  }
})
