import { createPublicMetadata } from '@/lib/seo'
import { getPublicLocalization } from '@/lib/i18n/server'
import SavedAlbumsClient from './SavedAlbumsClient'

export async function generateMetadata() {
  const { locale, t } = await getPublicLocalization()
  return createPublicMetadata({
    title: t('Bộ ảnh đã lưu | NDTStudio'),
    description: t('Các bộ ảnh bạn đã lưu trên thiết bị này.'),
    path: '/da-luu',
    // What it shows is different for every visitor.
    index: false,
    locale
  })
}

export default function SavedAlbumsPage() {
  return <SavedAlbumsClient />
}
