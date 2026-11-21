import { BadRequestException, Injectable, type PipeTransform } from '@nestjs/common';
import localization from '@ndt/types/public-localization.json';
import { IsIn, IsOptional } from 'class-validator';
import type { PublicLocale, TranslationLocale } from '@ndt/types';

export const PUBLIC_LOCALES = Object.keys(localization.locales) as PublicLocale[];

export class LocalizableQuery {
  @IsOptional()
  @IsIn(PUBLIC_LOCALES)
  locale?: PublicLocale;
}

@Injectable()
export class PublicLocalePipe implements PipeTransform<unknown, PublicLocale> {
  transform(value: unknown): PublicLocale {
    if (value === undefined) return 'vi';
    if (typeof value !== 'string' || !PUBLIC_LOCALES.includes(value as PublicLocale)) {
      throw new BadRequestException('Unsupported locale');
    }
    return value as PublicLocale;
  }
}

export function requireTranslationLocale(value: string): TranslationLocale {
  if (value === 'vi' || !PUBLIC_LOCALES.includes(value as PublicLocale)) {
    throw new BadRequestException('Unsupported translation locale');
  }
  return value as TranslationLocale;
}
