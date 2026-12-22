/**
 * Tags API Service
 */

import { apiClient, adminApiClient } from './client';
import type { Tag, Album } from './albums';
import { normalizeAlbumTags, normalizeAlbumCategories } from './albums';
import type { PublicLocale } from '@ndt/types';
import { withApiLocale } from '../i18n/locale';

export interface CreateTagDto {
  name: string;
  slug: string;
  description?: string;
  aiMeaning?: string;
  excludedTagIds?: string[];
}

export interface UpdateTagDto {
  name?: string;
  slug?: string;
  description?: string;
  aiMeaning?: string;
  excludedTagIds?: string[];
}

/**
 * Get all tags
 */
export async function getTags(admin = false): Promise<Tag[]> {
  return (admin ? adminApiClient : apiClient)<Tag[]>('/tags');
}

/**
 * Get tag by ID
 */
export async function getTag(id: string): Promise<Tag> {
  return apiClient<Tag>(`/tags/${id}`);
}

/**
 * Create new tag (Admin only)
 */
export async function createTag(data: CreateTagDto) {
  return adminApiClient<Tag & { aiScan?: { id: string } }>('/tags', {
    method: 'POST',
    body: JSON.stringify(data),
  });
}

/**
 * Update tag (Admin only)
 */
export async function updateTag(id: string, data: UpdateTagDto): Promise<Tag> {
  return adminApiClient<Tag>(`/tags/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(data),
  });
}

/**
 * Delete tag (Admin only)
 */
export async function deleteTag(id: string, usageVersion: string): Promise<void> {
  const query = new URLSearchParams({ usageVersion });
  return adminApiClient<void>(`/tags/${encodeURIComponent(id)}?${query}`, {
    method: 'DELETE',
  });
}

/**
 * Check tag usage in albums
 */
export async function checkTagUsage(id: string): Promise<{
  labelName: string;
  usageVersion: string;
  isUsed: boolean;
  albumCount: number;
  albums: Array<{ id: string; title: string; slug: string }>;
}> {
  return adminApiClient(`/tags/${id}/usage`, { cache: 'no-store' });
}

/**
 * Bulk remove tag from all albums
 */
export async function bulkRemoveTagFromAlbums(tagId: string, usageVersion: string): Promise<{
  removed: number;
}> {
  return adminApiClient(`/tags/${tagId}/bulk-remove`, {
    method: 'POST',
    body: JSON.stringify({ usageVersion }),
  });
}

export interface TagAlbumsResponse {
  tag: Tag;
  data: Album[];
  pagination: {
    limit: number;
    offset: number;
    nextOffset: number | null;
    hasMore: boolean;
    totalPrimary: number;
    totalFallback: number;
  };
}

export async function getTagAlbums(
  slug: string,
  params?: { limit?: number; offset?: number; locale?: PublicLocale }
): Promise<TagAlbumsResponse> {
  const searchParams = new URLSearchParams();

  if (params?.limit !== undefined) {
    searchParams.set('limit', String(params.limit));
  }

  if (params?.offset !== undefined) {
    searchParams.set('offset', String(params.offset));
  }

  const query = searchParams.toString();

  const response = await apiClient<TagAlbumsResponse>(
    withApiLocale(`/tags/slug/${encodeURIComponent(slug)}/albums${query ? `?${query}` : ''}`, params?.locale)
  );

  return {
    ...response,
    data: response.data.map(album => {
      const normalizedTags = normalizeAlbumTags(album.tags);
      const normalizedCategories = normalizeAlbumCategories(album.categories);
      const primaryCategory = album.primaryCategory || normalizedCategories.find(cat => cat.source === 'manual') || null;

      return {
        ...album,
        tags: normalizedTags,
        categories: normalizedCategories,
        primaryCategory,
      };
    }),
  };
}
