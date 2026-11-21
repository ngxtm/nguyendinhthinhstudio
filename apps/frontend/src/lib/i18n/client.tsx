'use client'

import { createContext, useContext, useMemo } from 'react'
import type { PublicLocale } from '@ndt/types'
import { DEFAULT_LOCALE } from './locale'
import { createTranslator, sourceText, type Messages, type Translate } from './messages'

const Localization = createContext<{ locale: PublicLocale; t: Translate }>({
  locale: DEFAULT_LOCALE,
  t: sourceText
})

export function LocalizationProvider({
  locale,
  messages,
  children
}: {
  locale: PublicLocale
  messages: Messages
  children: React.ReactNode
}) {
  const parent = useContext(Localization)
  const value = useMemo(() => {
    const translate = createTranslator(messages)
    const t: Translate = (source, values) =>
      Object.hasOwn(messages, source) ? translate(source, values) : parent.t(source, values)
    return { locale, t }
  }, [locale, messages, parent])
  return <Localization.Provider value={value}>{children}</Localization.Provider>
}

export function useLocalization() {
  return useContext(Localization)
}
