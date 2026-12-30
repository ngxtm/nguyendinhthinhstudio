/**
 * Album Detail Page (Public) with Full SEO
 * Server Component with dynamic metadata + Client-side lightbox
 */

import { Metadata } from 'next';
import {
  ApiError,
  getAlbumImageBatch,
  getRelatedAlbums,
  normalizeAlbumTags,
  normalizeAlbumCategories,
} from '@/lib/api';
import { absoluteUrl, DEFAULT_SOCIAL_IMAGE, SITE_URL, serializeStructuredData } from '@/lib/seo';
import { getCachedPublicAlbum, getPublicAlbumPage } from '@/lib/server/public-album-page';
import { redirectOldSlugOrNotFound } from '@/lib/server/slug-redirect';
import AlbumDetailClient from './AlbumDetailClient';
import { getPublicLocalization, getSiteRequest } from '@/lib/i18n/server';
import { localeDetails } from '@/lib/i18n/locale';

type Props = {
  params: Promise<{ slug: string }>;
};

export const revalidate = 60;

async function getPublicAlbumOrNotFound(slug: string) {
  const { locale } = await getSiteRequest();
  return getCachedPublicAlbum(slug, locale).catch((error: unknown) => {
    if (error instanceof ApiError && error.status === 404) return redirectOldSlugOrNotFound('album', decodeURIComponent(slug));
    throw error;
  });
}

/**
 * Generate dynamic metadata for SEO
 */
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const [{ slug }, { locale, t }] = await Promise.all([params, getPublicLocalization()]);
  const album = await getPublicAlbumOrNotFound(slug);

    const resolvedTags = normalizeAlbumTags(album.tags);
    const tagNames = resolvedTags.map((t) => t.name);
    const tagNamesString = tagNames.join(', ');
    const resolvedCategories = normalizeAlbumCategories(album.categories);
    const primaryCategory = album.primaryCategory || resolvedCategories.find((cat) => cat.source === 'manual') || resolvedCategories[0] || null;
    const categoryName = primaryCategory?.name || '';

    // Build comprehensive description
    const description =
      album.metaDescription ||
      album.description ||
      [
        t('Xem bộ sưu tập {title} với {count} ảnh chất lượng cao.', { title: album.title, count: album.imageCount }),
        categoryName && t('Thể loại: {name}.', { name: categoryName }),
        tagNames.length && t('Tags: {tags}.', { tags: tagNamesString }),
        t('Nhiếp ảnh chuyên nghiệp bởi NDTStudio.')
      ].filter(Boolean).join(' ');

    const title = album.metaTitle || t('{0} | Thư viện ảnh NDTStudio', { 0: album.title });
    const canonical = absoluteUrl(`/thu-vien/${album.slug}`);

    // Get cover image for Open Graph
    const coverImageUrl = album.coverImage?.largeUrl;
    const socialImage = coverImageUrl || DEFAULT_SOCIAL_IMAGE;

    return {
      title: { absolute: title },
      description,
      keywords: [album.title, categoryName, ...tagNames, t('nhiếp ảnh'), t('chụp ảnh'), 'NDTStudio'].join(', '),
      authors: [{ name: 'NDTStudio' }],
      creator: 'NDTStudio',
      publisher: 'NDTStudio',

      // Open Graph for Facebook
      openGraph: {
        title,
        description,
        type: 'article',
        url: canonical,
        siteName: 'NDTStudio',
        images: coverImageUrl
          ? [
              {
                url: coverImageUrl,
                alt: album.title,
              },
            ]
          : [{ url: socialImage, alt: 'NDTStudio' }],
        locale: localeDetails[locale].openGraph,
      },

      // Twitter Card
      twitter: {
        card: 'summary_large_image',
        title,
        description,
        images: [socialImage],
        creator: '@ndtstudio',
      },

      // Additional metadata
      robots: {
        index: album.status === 'published',
        follow: true,
        googleBot: {
          index: album.status === 'published',
          follow: true,
          'max-image-preview': 'large',
          'max-snippet': -1,
        },
      },

      // Alternate languages (if you have multi-language support)
      alternates: {
        canonical,
      },
    };
}

/**
 * Server Component - Fetch data and pass to client
 */
export default async function AlbumDetailPage({ params }: Props) {
  const [{ slug }, { locale, t }] = await Promise.all([params, getPublicLocalization()]);
  const albumPromise = getPublicAlbumOrNotFound(slug);
  const { album, relatedAlbums, initialImagePage } = await getPublicAlbumPage(slug, {
    getAlbum: () => albumPromise,
    getRelatedAlbums: slug => getRelatedAlbums(slug, locale),
    getAlbumImageBatch: albumId => getAlbumImageBatch(albumId, undefined, locale),
  });

  const resolvedTags = normalizeAlbumTags(album.tags);
  const resolvedCategories = normalizeAlbumCategories(album.categories);
  const albumForClient = {
    ...album,
    tags: resolvedTags,
    categories: resolvedCategories,
    primaryCategory: album.primaryCategory || resolvedCategories.find((cat) => cat.source === 'manual') || resolvedCategories[0] || null,
  };

  const relatedForClient = relatedAlbums.map((related) => {
    const relatedTags = normalizeAlbumTags(related.tags);
    const relatedCategories = normalizeAlbumCategories(related.categories);
    return {
      ...related,
      tags: relatedTags,
      categories: relatedCategories,
      primaryCategory: related.primaryCategory || relatedCategories.find((cat) => cat.source === 'manual') || null,
    };
  });

  // Generate JSON-LD structured data for Google
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'ImageGallery',
    inLanguage: locale,
    name: album.title,
    description: album.description || album.title,
    creator: {
      '@type': 'Organization',
      name: 'NDTStudio',
      url: SITE_URL,
    },
    datePublished: album.publishedAt,
    image: initialImagePage.data.map((img) => ({
      '@type': 'ImageObject',
      contentUrl: img.largeUrl,
      thumbnail: img.thumbnailUrl,
      width: img.width,
      height: img.height,
      caption: img.altText || album.title,
    })),
    associatedMedia: initialImagePage.data.map((img) => ({
      '@type': 'ImageObject',
      contentUrl: img.largeUrl,
      thumbnail: img.thumbnailUrl,
      width: img.width,
      height: img.height,
    })),
    keywords: resolvedTags.map((t) => t.name).join(', '),
    genre: albumForClient.primaryCategory?.name,
    interactionStatistic: {
      '@type': 'InteractionCounter',
      interactionType: 'https://schema.org/ViewAction',
      userInteractionCount: album.viewCount,
    },
  };

  // Generate BreadcrumbList for better SEO
  const breadcrumbJsonLd = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      {
        '@type': 'ListItem',
        position: 1,
        name: t('Trang chủ'),
        item: SITE_URL,
      },
      {
        '@type': 'ListItem',
        position: 2,
        name: t('Thư viện'),
        item: absoluteUrl('/thu-vien'),
      },
      {
        '@type': 'ListItem',
        position: 3,
        name: album.title,
        item: absoluteUrl(`/thu-vien/${album.slug}`),
      },
    ],
  };

  return (
    <>
      {/* Client Component handles interactivity */}
      <AlbumDetailClient
        key={album.id}
        album={albumForClient}
        relatedAlbums={relatedForClient}
        initialImagePage={initialImagePage}
      />

      {/* JSON-LD Structured Data for Google */}
      <script
        id="image-gallery-schema"
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeStructuredData(jsonLd) }}
      />
      <script
        id="breadcrumb-schema"
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeStructuredData(breadcrumbJsonLd) }}
      />
    </>
  );
}
