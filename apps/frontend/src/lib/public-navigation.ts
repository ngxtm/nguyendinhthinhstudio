import type { PublicCategory } from './api/categories'
import { sourceText, type Translate } from './i18n/messages'

export interface PublicSubMenuItem {
  href: string
  label: string
  children?: PublicSubMenuItem[]
}

export interface PublicNavigationItem {
  href: string
  label: string
  children?: PublicSubMenuItem[]
}

function categoryMenuItem(category: PublicCategory): PublicSubMenuItem {
  const children = category.children?.map(categoryMenuItem)
  return {
    href: `/thu-vien/danh-muc/${category.slug}`,
    label: category.name,
    ...(children?.length ? { children } : {})
  }
}

export function buildPublicNavigation(categories: PublicCategory[], t: Translate = sourceText): PublicNavigationItem[] {
  const galleryChildren = categories.map(categoryMenuItem)
  return [
    { href: '/', label: t('Trang Chủ') },
    {
      href: '/gioi-thieu',
      label: t('Giới Thiệu'),
      children: [
        { href: '/gioi-thieu/chinh-sach', label: t('Chính Sách') },
        { href: '/gioi-thieu/dich-vu', label: t('Dịch Vụ') },
        { href: '/gioi-thieu/quy-trinh', label: t('Quy Trình') }
      ]
    },
    {
      href: '/thu-vien',
      label: t('Thư Viện Ảnh'),
      ...(galleryChildren.length ? { children: galleryChildren } : {})
    },
    { href: '/video', label: t('Video') },
    {
      href: '/bang-gia',
      label: t('Bảng Giá'),
      children: [
        { href: '/bang-gia/ca-nhan', label: t('Bảng Giá Cá Nhân') },
        { href: '/bang-gia/couple', label: t('Bảng Giá Couple') },
        { href: '/bang-gia/wedding', label: t('Bảng Giá Wedding') },
        { href: '/bang-gia/team', label: t('Bảng Giá Team') },
        { href: '/bang-gia/gia-dinh', label: t('Bảng Giá Gia Đình') },
        { href: '/bang-gia/video', label: t('Bảng Giá Video') },
        { href: '/bang-gia/thue-studio', label: t('Bảng Giá Thuê Studio') }
      ]
    },
    { href: '/lien-he', label: t('Liên Hệ') }
  ]
}

export function categoryHref(slug: string, publicSlugs: ReadonlySet<string>): string {
  return publicSlugs.has(slug) ? `/thu-vien/danh-muc/${slug}` : '/thu-vien'
}
