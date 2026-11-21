'use client'

import Image from 'next/image'
import { useState, useTransition } from 'react'
import { Listbox, ListboxButton, ListboxOption, ListboxOptions } from '@headlessui/react'
import { Check, ChevronUp } from 'lucide-react'
import type { PublicLocale } from '@ndt/types'
import { selectPublicLocale } from '@/lib/i18n/actions'
import { useLocalization } from '@/lib/i18n/client'
import { localeDetails, publicLocales } from '@/lib/i18n/locale'

function Flag({ locale }: { locale: PublicLocale }) {
  return (
    <Image src={`/flags/${localeDetails[locale].flag}.svg`} alt="" width={21} height={14} className="rounded-[2px]" />
  )
}

export default function LanguageSwitcher() {
  const { locale, t } = useLocalization()
  const [isPending, startTransition] = useTransition()
  const [failed, setFailed] = useState(false)

  function changeLanguage(next: PublicLocale) {
    if (next === locale) return
    setFailed(false)
    startTransition(async () => {
      try {
        await selectPublicLocale(next)
      } catch {
        setFailed(true)
      }
    })
  }

  return (
    <div
      data-language-switcher
      className="fixed bottom-[max(1rem,env(safe-area-inset-bottom))] left-[max(1rem,env(safe-area-inset-left))] z-40"
    >
      <Listbox value={locale} onChange={changeLanguage} disabled={isPending}>
        <ListboxButton
          aria-label={t('Đổi ngôn ngữ ({language})', { language: localeDetails[locale].name })}
          className="inline-flex min-h-11 items-center gap-2 rounded-full border border-white/15 bg-[#313132] px-3.5 text-xs font-semibold text-white shadow-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-neutral-500 disabled:opacity-80"
        >
          <Flag locale={locale} />
          {localeDetails[locale].label}
          <ChevronUp aria-hidden="true" size={14} />
        </ListboxButton>
        <ListboxOptions
          aria-label={t('Ngôn ngữ')}
          className="absolute bottom-full left-0 mb-2 max-h-[min(65dvh,18rem)] min-w-44 overflow-auto rounded-xl border border-white/15 bg-[#313132] p-1.5 text-white shadow-xl focus:outline-none"
        >
          {publicLocales.map(option => (
            <ListboxOption
              key={option}
              value={option}
              lang={option}
              className="flex min-h-11 cursor-pointer items-center gap-2.5 whitespace-nowrap rounded-lg px-3 text-sm data-focus:bg-white/15"
            >
              <Flag locale={option} />
              <span className="grow">{localeDetails[option].name}</span>
              {locale === option && <Check aria-hidden="true" size={15} />}
            </ListboxOption>
          ))}
        </ListboxOptions>
      </Listbox>
      {failed && (
        <p role="alert" className="absolute bottom-full mb-2 w-max max-w-52 rounded-lg bg-[#313132] p-2 text-xs text-white">
          {t('Chưa thể đổi ngôn ngữ. Vui lòng thử lại.')}
        </p>
      )}
    </div>
  )
}
