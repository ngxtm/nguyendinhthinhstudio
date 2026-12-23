import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { build, type Plugin } from 'esbuild'

const root = fileURLToPath(new URL('..', import.meta.url))

/** Replaces the parts of the page that only exist inside a running Next.js server. */
function stubs(modules: Record<string, string>): Plugin {
  return {
    name: 'stubs',
    setup(build) {
      build.onResolve({ filter: /.*/ }, ({ path }) =>
        path in modules ? { path, namespace: 'stub' } : path.endsWith('.css') ? { path, namespace: 'css' } : undefined
      )
      build.onLoad({ filter: /.*/, namespace: 'stub' }, ({ path }) => ({
        contents: modules[path],
        loader: 'jsx',
        resolveDir: root
      }))
      build.onLoad({ filter: /.*/, namespace: 'css' }, () => ({ contents: 'module.exports = {}' }))
    }
  }
}

async function run(contents: string, modules: Record<string, string>) {
  const bundle = await build({
    absWorkingDir: root,
    bundle: true,
    write: false,
    platform: 'node',
    format: 'cjs',
    jsx: 'automatic',
    packages: 'external',
    tsconfig: 'tsconfig.json',
    stdin: { contents, resolveDir: root, loader: 'tsx' },
    plugins: [stubs(modules)]
  })
  const module = { exports: {} as Record<string, unknown> }
  new Function('module', 'exports', 'require', bundle.outputFiles[0].text)(
    module,
    module.exports,
    createRequire(import.meta.url)
  )
  return module.exports
}

const i18nServer = `export const getPublicLocalization = async () => ({ locale: 'vi', messages: {}, t: text => text })
export const getSiteRequest = async () => ({ admin: false, locale: 'vi' })`

test('only the newest album cover skips lazy loading on the homepage', async () => {
  const { html } = await run(
    `import { renderToStaticMarkup } from 'react-dom/server'
     import LatestCollections from './src/app/components/layout/LatestCollections'
     const albums = ['first', 'second', 'third'].map(id => ({
       id, title: id, slug: id, description: null, categories: [],
       coverImage: { id, width: 800, height: 1200, smallUrl: '/' + id + '.webp' }
     }))
     export const html = LatestCollections({ albums }).then(renderToStaticMarkup)`,
    {
      '@/lib/i18n/server': i18nServer,
      'next/link': `export default ({ children, href }) => <a href={href}>{children}</a>`,
      './LatestCollectionCarousel': `export default ({ children }) => <div>{children}</div>`
    }
  )
  const images = [...((await html) as string).matchAll(/<img[^>]*>/g)].map(([tag]) => ({
    src: tag.match(/src="([^"]*)"/)?.[1],
    lazy: tag.includes('loading="lazy"')
  }))
  assert.deepEqual(images, [
    { src: '/first.webp', lazy: false },
    { src: '/second.webp', lazy: true },
    { src: '/third.webp', lazy: true }
  ])
})

test('every page preloads only the font used by the site header', async () => {
  // next/font preloads a font on every page below the file that declares it, unless preload is false.
  // The root 404 page counts as part of every page.
  const { preloaded } = await run(
    `import { preloaded } from 'font-log'
     import './src/app/layout'
     import './src/app/not-found'
     export { preloaded }`,
    {
      'font-log': `export const preloaded = []
        export const font = name => options => {
          if (options.preload !== false) preloaded.push(name)
          return { variable: name, className: name }
        }`,
      'next/font/google': `import { font } from 'font-log'
        export const Geist = font('Geist')
        export const Geist_Mono = font('Geist Mono')
        export const Inter = font('Inter')
        export const Montserrat = font('Montserrat')
        export const Source_Serif_4 = font('Source Serif 4')`,
      'next/font/local': `import { font } from 'font-log'
        export default options => font(options.src)(options)`,
      '@/lib/i18n/server': i18nServer,
      '@/lib/i18n/client': `export const LocalizationProvider = ({ children }) => children`,
      './components/common/LanguageSwitcher': `export default () => null`,
      'next/link': `export default () => null`,
      'next/image': `export default () => null`
    }
  )
  assert.deepEqual(preloaded, ['Montserrat'])
})
