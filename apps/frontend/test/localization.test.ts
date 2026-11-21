import assert from 'node:assert/strict'
import test from 'node:test'
import { loadPricingMessages, loadPublicMessages } from '../src/lib/i18n/catalog'
import { parseLocale, publicLocales, withApiLocale } from '../src/lib/i18n/locale'
import { createTranslator } from '../src/lib/i18n/messages'
import { createPublicMetadata, serializeStructuredData } from '../src/lib/seo'

test('resolves only supported locale cookies and defaults to Vietnamese', () => {
  for (const locale of publicLocales) assert.equal(parseLocale(locale), locale)
  for (const value of [undefined, null, 'de', 'zh', 'constructor', ['ru', 'en']]) assert.equal(parseLocale(value), 'vi')
  assert.equal(withApiLocale('/albums?limit=8', 'ru'), '/albums?limit=8&locale=ru')
  assert.equal(withApiLocale('/albums', 'vi'), '/albums')
})

test('each catalog has the same keys, correct placeholders, and matching published currency copy', async () => {
  const englishPublic = await loadPublicMessages('en')
  const englishPricing = await loadPricingMessages('en')
  for (const locale of publicLocales.filter(language => language !== 'vi')) {
    const [copy, pricing] = await Promise.all([loadPublicMessages(locale), loadPricingMessages(locale)])
    assert.deepEqual(Object.keys(copy).sort(), Object.keys(englishPublic).sort())
    assert.deepEqual(Object.keys(pricing).sort(), Object.keys(englishPricing).sort())
    for (const [source, translation] of [...Object.entries(copy), ...Object.entries(pricing)]) {
      assert.ok(translation.trim(), `${locale}: ${source}`)
      assert.deepEqual(
        translation.match(/\{\w+\}/g)?.sort(),
        source.match(/\{\w+\}/g)?.sort(),
        `${locale}: ${source}`
      )
    }
    for (const [source, translation] of Object.entries(pricing)) {
      const prices = /\d[\d.]*(?:k\b|tr\d?\b|\s*₫|%)/g
      assert.deepEqual(translation.match(prices), source.match(prices), `${locale}: ${source}`)
    }
    const t = createTranslator(copy)
    assert.ok(t('Đổi ngôn ngữ ({language})', { language: 'English' }).includes('English'))
  }

  assert.equal(createTranslator(await loadPublicMessages('vi'))('Trang chủ'), 'Trang chủ')
})

test('Open Graph locale changes at the same canonical and edited text is safe in JSON-LD', () => {
  const inputs = { title: 'Contact', description: 'Bookings', path: '/lien-he' }
  const vi = createPublicMetadata(inputs)
  const ru = createPublicMetadata({ ...inputs, locale: 'ru' })
  assert.equal(ru.openGraph?.locale, 'ru_RU')
  assert.equal(ru.alternates?.canonical, vi.alternates?.canonical)
  assert.doesNotMatch(serializeStructuredData({ name: '</script>' }), /<\/script>/)
})
