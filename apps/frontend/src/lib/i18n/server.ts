import { cookies, headers } from 'next/headers'
import { cache } from 'react'
import { loadPublicMessages } from './catalog'
import { DEFAULT_LOCALE, LOCALE_COOKIE, parseLocale } from './locale'
import { createTranslator } from './messages'

export const getSiteRequest = cache(async () => {
  const [requestHeaders, cookieStore] = await Promise.all([headers(), cookies()])
  // The admin proxy sets the nonce for the Vietnamese admin application.
  const admin = requestHeaders.has('x-nonce')
  return { admin, locale: admin ? DEFAULT_LOCALE : parseLocale(cookieStore.get(LOCALE_COOKIE)?.value) }
})

export const getPublicLocalization = cache(async () => {
  const { locale } = await getSiteRequest()
  const messages = await loadPublicMessages(locale)
  return { locale, messages, t: createTranslator(messages) }
})
