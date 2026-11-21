'use server'

import { cookies } from 'next/headers'
import { isPublicLocale, LOCALE_COOKIE } from './locale'

export async function selectPublicLocale(locale: unknown): Promise<void> {
  if (!isPublicLocale(locale)) throw new Error('Unsupported language')
  const cookieStore = await cookies()
  cookieStore.set(LOCALE_COOKIE, locale, {
    path: '/',
    maxAge: 365 * 24 * 60 * 60,
    sameSite: 'lax',
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production'
  })
}
