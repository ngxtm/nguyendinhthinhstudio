import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import localization from '@ndt/types/public-localization.json';
import type { ContentTranslation, TranslatableResource } from '@ndt/types';

export const translationFields = localization.fields;
export const contentTables = {
  albums: { base: 'Album', translation: 'AlbumTranslation', foreignKey: 'albumId' },
  categories: { base: 'Category', translation: 'CategoryTranslation', foreignKey: 'categoryId' },
  tags: { base: 'Tag', translation: 'TagTranslation', foreignKey: 'tagId' },
  images: { base: 'Image', translation: 'ImageTranslation', foreignKey: 'imageId' },
} satisfies Record<TranslatableResource, { base: string; translation: string; foreignKey: string }>;

export function requireResource(value: string): TranslatableResource {
  if (!Object.prototype.hasOwnProperty.call(contentTables, value)) {
    throw new NotFoundException('Unknown translatable resource');
  }
  return value as TranslatableResource;
}

// Callers pass identifiers selected from the content tables or field allowlists.
export function identifier(name: string) {
  return Prisma.raw(`"${name.replaceAll('"', '""')}"`);
}

export function parseTranslation(resource: TranslatableResource, payload: unknown): ContentTranslation {
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
    throw new BadRequestException('Expected translation fields');
  }
  const patch: ContentTranslation = {};
  const entries = Object.entries(payload);
  if (!entries.length) throw new BadRequestException('Expected at least one translation field');

  for (const [field, value] of entries) {
    if (!translationFields[resource].includes(field)) {
      throw new BadRequestException(`Unsupported translation field: ${field}`);
    }
    if (value !== null && (typeof value !== 'string' || value.length > 20_000 || value.includes('\0'))) {
      throw new BadRequestException(`Invalid text for ${field}`);
    }
    patch[field] = typeof value === 'string' ? value.trim() || null : null;
  }
  return patch;
}
