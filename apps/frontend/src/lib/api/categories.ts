/**
 * Categories API Service
 */

import { apiClient, adminApiClient } from './client'
import type { PublicLocale } from '@ndt/types'
import { withApiLocale } from '../i18n/locale'

export interface Category {
  id: string
  name: string
  slug: string
  description?: string
  parentId?: string | null
  parent?: Category | null
  children?: Category[]
  albumCount: number
  childrenCount?: number
  showInNavigation: boolean
  navigationOrder: number
  createdAt: string
  updatedAt: string
}

export interface PublicCategory extends Omit<
  Category,
  'createdAt' | 'albumCount' | 'childrenCount' | 'parent' | 'children'
> {
  hasAlbums: boolean
  parent?: Pick<Category, 'id' | 'name' | 'slug'> | null
  children?: PublicCategory[]
}

export interface CreateCategoryDto {
  name: string
  slug: string
  description?: string
  aiMeaning?: string
  parentId?: string
  showInNavigation?: boolean
  navigationOrder?: number
}

export interface UpdateCategoryDto {
  name?: string
  slug?: string
  description?: string
  aiMeaning?: string
  parentId?: string | null
  showInNavigation?: boolean
  navigationOrder?: number
}

export async function getCategoryNavigation(locale?: PublicLocale): Promise<PublicCategory[]> {
  return apiClient<PublicCategory[]>(withApiLocale('/categories/navigation', locale))
}

export async function getIndexableCategories(): Promise<PublicCategory[]> {
  return apiClient<PublicCategory[]>('/categories/indexable')
}

export async function getPublicCategoryBySlug(slug: string, locale?: PublicLocale): Promise<PublicCategory> {
  return apiClient<PublicCategory>(withApiLocale(`/categories/slug/${encodeURIComponent(slug)}`, locale))
}

/**
 * Get all categories
 */
export async function getCategories(admin = false): Promise<Category[]> {
  return admin
    ? adminApiClient<Category[]>('/categories/admin', { cache: 'no-store' })
    : apiClient<Category[]>('/categories')
}

/**
 * Get category by ID
 */
export async function getCategory(id: string): Promise<Category> {
  return apiClient<Category>(`/categories/${id}`)
}

/**
 * Create new category (Admin only)
 */
export async function createCategory(data: CreateCategoryDto) {
  return adminApiClient<Category & { aiScan?: { id: string } }>('/categories', {
    method: 'POST',
    body: JSON.stringify(data)
  })
}

/**
 * Update category (Admin only)
 */
export async function updateCategory(id: string, data: UpdateCategoryDto): Promise<Category> {
  return adminApiClient<Category>(`/categories/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(data)
  })
}

/**
 * Delete category (Admin only)
 */
export async function deleteCategory(id: string, usageVersion: string): Promise<void> {
  const query = new URLSearchParams({ usageVersion })
  return adminApiClient<void>(`/categories/${encodeURIComponent(id)}?${query}`, {
    method: 'DELETE'
  })
}

/**
 * Check category usage in albums
 */
export async function checkCategoryUsage(id: string): Promise<{
  labelName: string
  usageVersion: string
  isUsed: boolean
  albumCount: number
  inheritedCount: number
  childrenCount: number
  albums: Array<{ id: string; title: string; slug: string }>
}> {
  return adminApiClient(`/categories/${id}/usage`, { cache: 'no-store' })
}

/**
 * Remove direct assignments. Descendants can still imply this category.
 */
export async function bulkRemoveCategoryFromAlbums(categoryId: string, usageVersion: string): Promise<{
  removed: number
}> {
  return adminApiClient(`/categories/${categoryId}/bulk-remove`, {
    method: 'POST',
    body: JSON.stringify({ usageVersion })
  })
}

/**
 * Generate slug from name
 */
export function generateSlug(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '') // Remove diacritics
    .replace(/đ/g, 'd')
    .replace(/[^a-z0-9\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
}
