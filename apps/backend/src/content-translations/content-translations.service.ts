import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { ContentTranslation, TranslatableResource, TranslationLocale } from '@ndt/types';
import { PrismaService } from '../prisma/prisma.service';
import { contentTables, identifier, parseTranslation, translationFields } from './translation-fields';

@Injectable()
export class ContentTranslationsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(resource: TranslatableResource, id: string) {
    const table = contentTables[resource];
    const translatedColumns = translationFields[resource].map(field => Prisma.sql`translation.${identifier(field)}`);
    const rows = await this.prisma.$queryRaw<(ContentTranslation & { locale: TranslationLocale | null })[]>`
      SELECT translation."locale", ${Prisma.join(translatedColumns)}
      FROM ${identifier(table.base)} AS source
      LEFT JOIN ${identifier(table.translation)} AS translation
        ON translation.${identifier(table.foreignKey)} = source."id"
      WHERE source."id" = ${id}
      ORDER BY translation."locale"
    `;
    if (!rows.length) throw new NotFoundException('Content not found');

    const translations: Partial<Record<TranslationLocale, ContentTranslation>> = {};
    for (const { locale, ...fields } of rows) {
      if (locale) translations[locale] = fields;
    }
    return translations;
  }

  async save(resource: TranslatableResource, id: string, locale: TranslationLocale, payload: unknown) {
    const patch = parseTranslation(resource, payload);
    const table = contentTables[resource];
    const fields = Object.keys(patch).map(identifier);
    const assignments = fields.map(field => Prisma.sql`${field} = EXCLUDED.${field}`);

    // Upsert only submitted fields so edits to separate fields or locales can coexist.
    const [translation] = await this.prisma.$queryRaw<ContentTranslation[]>`
      INSERT INTO ${identifier(table.translation)} (${identifier(table.foreignKey)}, "locale", ${Prisma.join(fields)})
      SELECT "id", ${locale}, ${Prisma.join(Object.values(patch))}
      FROM ${identifier(table.base)}
      WHERE "id" = ${id}
      FOR KEY SHARE
      ON CONFLICT (${identifier(table.foreignKey)}, "locale")
        DO UPDATE SET ${Prisma.join(assignments)}
      RETURNING ${Prisma.join(translationFields[resource].map(identifier))}
    `;
    if (!translation) throw new NotFoundException('Content not found');
    return translation;
  }
}
