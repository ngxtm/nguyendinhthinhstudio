import { expect, test, type Page } from '@playwright/test'

const base = process.env.FRONTEND_BASE_URL
const album = process.env.LOCALIZATION_TEST_ALBUM
const switcher = (page: Page) => page.locator('[data-language-switcher]')

async function chooseLanguage(page: Page, name: string, lang: string) {
  await switcher(page).getByRole('button').click()
  await page.getByRole('option', { name, exact: true }).click()
  await expect(page.locator('html')).toHaveAttribute('lang', lang)
}

test.skip(!base, 'Set FRONTEND_BASE_URL to a running local app')

test('desktop remembers languages and renders identical VND amounts at the same URL', async ({ page, browser }) => {
  const target = `${base}/bang-gia/thue-studio?source=localization#studio-amenities`
  await page.goto(target)
  await expect(page.locator('html')).toHaveAttribute('lang', 'vi')
  await expect(page.getByRole('heading', { name: /BẢNG GIÁ THUÊ STUDIO/ })).toBeVisible()

  const amount = async () => (await page.locator('article .tabular-nums').allTextContents())
    .map(value => value.match(/[\d.]+\s*₫/)?.[0])
  const originalPrices = await amount()
  expect(originalPrices.length).toBeGreaterThan(0)

  const button = switcher(page).getByRole('button')
  await expect(button.locator('img')).toHaveAttribute('src', '/flags/vn.svg')
  await button.focus()
  await page.keyboard.press('ArrowUp')
  const menu = page.getByRole('listbox')
  await expect(menu).toBeVisible()
  const [buttonBox, menuBox] = await Promise.all([button.boundingBox(), menu.boundingBox()])
  expect(menuBox!.y + menuBox!.height).toBeLessThan(buttonBox!.y)
  expect(buttonBox!.x).toBeLessThan(40)
  await page.keyboard.press('End')
  await page.keyboard.press('Enter')
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh-Hant')
  await expect(page.getByRole('heading', { name: '影棚租賃價格', exact: true })).toBeVisible()
  expect(await amount()).toEqual(originalPrices)
  await expect(page).toHaveURL(target)

  for (const [name, locale] of [
    ['简体中文', 'zh-Hans'], ['English', 'en'], ['Русский', 'ru']
  ]) {
    await chooseLanguage(page, name, locale)
    expect(await amount()).toEqual(originalPrices)
    await expect(page).toHaveURL(target)
  }

  const russianHtml = await page.reload()
  if (!russianHtml) throw new Error('Reloading the Russian pricing page returned no response')
  await expect(page.getByRole('heading', { name: 'Цены на аренду студии', exact: true })).toBeVisible()
  expect(russianHtml.ok()).toBe(true)
  expect((await russianHtml.text()).match(/<html[^>]*>/)?.[0]).toContain('lang="ru"')
  const cacheControl = russianHtml.headers()['cache-control']
  expect(cacheControl).toMatch(/no-store|no-cache/)
  expect(cacheControl).not.toContain('s-maxage')
  await expect(page.locator('meta[property="og:locale"]')).toHaveAttribute('content', 'ru_RU')
  await expect(page.locator('link[rel=canonical]')).toHaveAttribute('href', 'https://ndtstudio.com.vn/bang-gia/thue-studio')

  const guestContext = await browser.newContext()
  try {
    const guest = await guestContext.newPage()
    await guest.goto(target)
    await expect(guest.locator('html')).toHaveAttribute('lang', 'vi')
    await expect(guest.locator('meta[property="og:locale"]')).toHaveAttribute('content', 'vi_VN')
    const sharedPreview = await guest.request.get(target, { headers: { 'user-agent': 'Twitterbot' } })
    expect((await sharedPreview.text()).match(/<html[^>]*>/)?.[0]).toContain('lang="vi"')
  } finally {
    await guestContext.close()
  }

  if (album) {
    await expect(page.getByRole('heading', { name: 'Бумажный фон' })).toHaveCount(0)
    await expect(page.getByRole('heading', { name: 'Гримёрная', exact: true })).toBeVisible()
    expect(originalPrices).toEqual(['2.345.678 ₫', '456.789 ₫', '150.000 ₫', '70.000 ₫'])
    await page.goto(`${base}/bang-gia/ca-nhan`)
    await expect(page.getByRole('heading', { name: 'PREMIUM II', exact: true })).toHaveCount(0)
    await expect(page.getByRole('heading', { name: 'PREMIUM I', exact: true }).locator('..')).toContainText(/4\.567\s*k/)
    await page.getByRole('button', { name: 'Выездная фотосъёмка', exact: true }).click()
    await expect(page.getByRole('link', { name: 'ПОДРОБНЕЕ', exact: true })).toHaveAttribute('href', '/lien-he#ho-tro-nhanh')
  }

  await page.locator('header nav').getByRole('link', { name: 'Контакты', exact: true }).click()
  await expect(page).toHaveURL(`${base}/lien-he`)
  await expect(page.locator('html')).toHaveAttribute('lang', 'ru')
})

test('touch users can switch on an album and the switcher stays out of the lightbox', async ({ browser }) => {
  test.skip(!album, 'Set LOCALIZATION_TEST_ALBUM to the local translated album fixture')
  const context = await browser.newContext({
    viewport: { width: 390, height: 640 },
    isMobile: true,
    hasTouch: true,
    reducedMotion: 'reduce'
  })
  try {
    const page = await context.newPage()
    const target = `${base}/thu-vien/${album}?source=localization#album-gallery`
    await page.goto(target)
    await switcher(page).getByRole('button').tap()
    await page.getByRole('option', { name: '简体中文', exact: true }).tap()
    await expect(page.getByRole('heading', { name: 'NDTStudio 测试相册', exact: true })).toBeVisible()
    await switcher(page).getByRole('button').tap()
    await page.getByRole('option', { name: '繁體中文', exact: true }).tap()
    await expect(page.getByRole('heading', { name: 'NDTStudio 測試相簿', exact: true })).toBeVisible()
    await expect(page).toHaveURL(target)
    await expect(page.getByText('Mô tả tiếng Việt gốc')).toBeVisible()
    await expect(page.locator('meta[property="og:locale"]')).toHaveAttribute('content', 'zh_TW')

    await page.locator('#album-gallery a[data-pswp-width]').first().tap()
    await expect(page.locator('.pswp')).toBeVisible()
    await expect(page.locator('.pswp__item').last()).toHaveCSS('display', 'block')
    await expect(switcher(page)).toBeHidden()
    await page.keyboard.press('Tab')
    expect(await page.evaluate(() => document.activeElement?.closest('[data-language-switcher]'))).toBeNull()
    await page.locator('.pswp__button--close').tap()
    await expect(switcher(page)).toBeVisible()
    await expect(switcher(page).getByRole('button')).toContainText('繁中')

    await page.goto(`${base}/bang-gia/thue-studio`)
    await switcher(page).getByRole('button').tap()
    await page.getByRole('option', { name: 'Русский', exact: true }).tap()
    await expect(page.getByRole('heading', { name: 'Цены на аренду студии', exact: true })).toBeInViewport()
    const pageFits = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
    expect(pageFits).toBe(true)
    await page.getByRole('button', { name: 'Открыть меню' }).tap()
    await expect(page.locator('header').getByRole('link', { name: 'Контакты', exact: true })).toBeInViewport()
  } finally {
    await context.close()
  }
})
