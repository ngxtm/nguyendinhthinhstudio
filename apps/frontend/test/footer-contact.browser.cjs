const { test } = require('node:test')
const { chromium, expect } = require('@playwright/test')
const { build } = require('esbuild')
const { readFile } = require('node:fs/promises')
const path = require('node:path')
const postcss = require('postcss')

const root = path.resolve(__dirname, '..')

test('the footer offers the same working contact links as the header', { timeout: 60000 }, async () => {
  const from = path.join(root, 'src/app/globals.css')
  const { css } = await postcss([require('@tailwindcss/postcss')({ base: root })]).process(await readFile(from, 'utf8'), {
    from
  })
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
        import Footer from './src/app/components/common/Footer'
        import SocialLinks from './src/app/components/common/SocialLinks'
        const footer = await Footer()
        createRoot(document.getElementById('root')).render(<><header><SocialLinks iconSize="responsive" /></header>{footer}</>)
      `,
      resolveDir: root,
      loader: 'tsx'
    },
    format: 'esm',
    plugins: [
      {
        name: 'fixture',
        setup(b) {
          b.onResolve({ filter: /i18n\/server$/ }, () => ({ path: 'i18n', namespace: 'fixture' }))
          b.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({
            contents: 'export const getPublicLocalization = async () => ({ t: text => text })'
          }))
        }
      }
    ]
  })
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({ viewport: { width: 375, height: 800 } })
    await page.setContent(`<style>${css}</style><div id="root"></div>`)
    await page.addScriptTag({ type: 'module', content: bundle.outputFiles[0].text })
    const footer = page.getByRole('contentinfo')
    for (const [name, href] of [
      ['Phone', 'tel:+84983885473'],
      ['Facebook', 'https://www.facebook.com/nguyendinhthinhstudio'],
      ['TikTok', 'https://www.tiktok.com/@nguyendinhthinhstudio'],
      ['Zalo', 'https://zalo.me/0983885473']
    ]) {
      await expect(page.getByRole('banner').getByRole('link', { name })).toHaveAttribute('href', href)
      const link = footer.getByRole('link', { name, exact: true })
      await expect(link).toHaveAttribute('href', href)
      // Large enough to tap on a phone.
      expect((await link.boundingBox()).width).toBeGreaterThanOrEqual(40)
    }
    await expect(footer.locator('a[href^="tel:"]')).toHaveCount(1)
  } finally {
    await browser.close()
  }
})
