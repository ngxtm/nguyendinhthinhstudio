import { cache } from 'react'
import { getCategoryNavigation } from '@/lib/api/categories'
import { getSiteRequest } from '@/lib/i18n/server'

export const getPublicCategoryNavigation = cache(async () => {
  const { locale } = await getSiteRequest()
  try {
    return await getCategoryNavigation(locale)
  } catch (error) {
    console.error('Failed to load public category navigation:', error)
    return []
  }
})

export const getPublicCategorySlugs = cache(async () => {
  const roots = await getPublicCategoryNavigation()
  const slugs = new Set<string>()
  const pending = [...roots]

  while (pending.length) {
    const category = pending.pop()
    if (!category) continue
    slugs.add(category.slug)
    if (category.children) pending.push(...category.children)
  }

  return slugs
})
