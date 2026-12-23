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
        import { createRoot, hydrateRoot } from 'react-dom/client'
        import HomePhoto from './src/app/components/layout/HomePhoto'
        const broken = document.getElementById('broken')
        if (broken) {
          hydrateRoot(broken, <HomePhoto image={{
            fallback: '/images/home-fallback/collection-01.webp',
            variants: { smallUrl: '/missing.webp' }
          }} priority alt="collection" sizes="100vw" />)
        } else createRoot(document.body).render(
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
      if (url.pathname === '/missing.webp') return route.abort()
      if (url.pathname === '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><body></body>' })
      return route.fulfill({ path: path.join(root, 'public', url.pathname) })
    })
    await page.goto('https://home.test/')
    await page.addStyleTag({ content: css.css })
    await page.addScriptTag({ content: bundle.outputFiles[0].text })
    // Not decode(): Chromium may reject it while a good image is still loading.
    await page.waitForFunction(() => document.images.length === 2 && Array.from(document.images).every(i => i.naturalWidth))
    for (const width of [390, 440, 768, 769, 1440]) {
      await page.setViewportSize({ width, height: 960 })
      const gaps = await page.evaluate(() =>
        Array.from(document.images, image => image.parentElement.clientHeight - image.clientHeight)
      )
      assert.deepEqual(gaps, [0, 0], 'viewport width ' + width)
    }

    // Reproduce the browser finishing an unsuccessful request before hydration.
    await page.goto('https://home.test/')
    await page.setContent(`<div id="broken"><img src="/missing.webp" sizes="100vw" alt="collection"
      class="absolute inset-0 !h-full w-full object-cover" loading="eager" fetchpriority="high" decoding="async"></div>`)
    assert.equal(await page.locator('img').evaluate(i => i.complete && !i.naturalWidth), true)
    await page.addScriptTag({ content: bundle.outputFiles[0].text })
    await page.waitForFunction(() => document.images[0]?.naturalHeight === 400, null, { timeout: 5000 })
    assert.ok((await page.locator('img').getAttribute('src')).endsWith('/home-fallback/collection-01.webp'))
  } finally {
    await browser.close()
  }
})
