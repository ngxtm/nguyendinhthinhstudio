import {
  BadRequestException,
  ConflictException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import catalog from '@ndt/types/pricing-catalog.json';
import type {
  AdminPricing,
  PricingCategoryId,
  PricingCatalogCategory,
  PricingContent,
  PricingFeature,
  PricingPrices,
  PublicPricing,
  TranslationLocale,
  UpdatePricing,
} from '@ndt/types';
import { PrismaService } from '../prisma/prisma.service';
import {
  PRICING_CONTENT_MAX_LINES,
  PRICING_CONTENT_MAX_LINE_LENGTH,
  PRICING_SETTINGS_PREFIX,
  PRICING_TRANSLATION_LOCALES,
} from './pricing.constants';

@Injectable()
export class PricingService {
  constructor(private readonly prisma: PrismaService) {}

  private category(id: string) {
    const category = catalog.find((item) => item.id === id);
    if (!category) throw new NotFoundException('Không tìm thấy nhóm bảng giá.');
    return category as PricingCatalogCategory;
  }

  private validatePrices(category: string, prices: unknown): PricingPrices {
    const packages = this.category(category).packages.flatMap((item) => [
      item,
      ...(item.additionalRates ?? []),
    ]);
    if (
      !prices ||
      typeof prices !== 'object' ||
      Array.isArray(prices) ||
      Object.keys(prices).length !== packages.length ||
      packages.some((item) => {
        const value: unknown = Object.prototype.hasOwnProperty.call(
          prices,
          item.id,
        )
          ? (prices as Record<string, unknown>)[item.id]
          : undefined;
        return (
          typeof value !== 'number' ||
          !Number.isSafeInteger(value) ||
          value < 1 ||
          value > 999_999_999
        );
      })
    ) {
      throw new BadRequestException(
        'Hãy nhập đủ giá các gói bằng VNĐ, từ 1 đến 999.999.999 đồng, không có số lẻ.',
      );
    }
    return Object.fromEntries(
      packages.map((item) => [item.id, (prices as PricingPrices)[item.id]]),
    );
  }

  private validateHiddenPackageIds(category: string, value: unknown): string[] {
    const packageIds = new Set(
      this.category(category).packages.map((item) => item.id),
    );
    if (
      !Array.isArray(value) ||
      value.some((id) => typeof id !== 'string' || !packageIds.has(id)) ||
      new Set(value).size !== value.length
    ) {
      throw new BadRequestException('Danh sách gói ngừng bán không hợp lệ.');
    }
    return [...value] as string[];
  }

  private defaultContent(categoryId: string): PricingContent {
    const category = this.category(categoryId);
    return {
      packages: Object.fromEntries(
        category.packages
          .filter((item) => item.features !== undefined)
          .map((item) => [
            item.id,
            item.features!.map((text) => ({ text, included: true })),
          ]),
      ),
      tiers: Object.fromEntries(
        (category.tiers ?? []).map((tier) => [
          tier.id,
          tier.features.map((feature) => ({ ...feature })),
        ]),
      ),
    };
  }

  private validateFeatures(value: unknown): PricingFeature[] {
    if (!Array.isArray(value) || value.length > PRICING_CONTENT_MAX_LINES) {
      throw new BadRequestException(
        `Mỗi danh sách nội dung có tối đa ${PRICING_CONTENT_MAX_LINES} dòng.`,
      );
    }
    return value.map((line: unknown) => {
      const item = line as Partial<PricingFeature> | null;
      const text = typeof item?.text === 'string' ? item.text.trim() : '';
      if (
        !item ||
        typeof item !== 'object' ||
        typeof item.included !== 'boolean' ||
        text.length < 1 ||
        text.length > PRICING_CONTENT_MAX_LINE_LENGTH
      ) {
        throw new BadRequestException(
          `Mỗi dòng nội dung phải có từ 1 đến ${PRICING_CONTENT_MAX_LINE_LENGTH} ký tự.`,
        );
      }
      const translations = this.validateTranslations(item.translations);
      return translations
        ? { text, included: item.included, translations }
        : { text, included: item.included };
    });
  }

  /** Blank translations are dropped so the page falls back to the static catalog. */
  private validateTranslations(
    value: unknown,
  ): PricingFeature['translations'] | undefined {
    if (value === undefined || value === null) return undefined;
    if (typeof value !== 'object' || Array.isArray(value)) {
      throw new BadRequestException('Bản dịch không hợp lệ.');
    }
    const result: Partial<Record<TranslationLocale, string>> = {};
    for (const [locale, raw] of Object.entries(value)) {
      if (
        !PRICING_TRANSLATION_LOCALES.includes(locale as TranslationLocale) ||
        typeof raw !== 'string'
      ) {
        throw new BadRequestException('Bản dịch không hợp lệ.');
      }
      const text = raw.trim();
      if (text.length > PRICING_CONTENT_MAX_LINE_LENGTH) {
        throw new BadRequestException(
          `Mỗi bản dịch có tối đa ${PRICING_CONTENT_MAX_LINE_LENGTH} ký tự.`,
        );
      }
      if (text) result[locale as TranslationLocale] = text;
    }
    return Object.keys(result).length ? result : undefined;
  }

  private validateContent(category: string, value: unknown): PricingContent {
    const expected = this.defaultContent(category);
    const keysMatch = (actual: unknown, wanted: object) =>
      !!actual &&
      typeof actual === 'object' &&
      !Array.isArray(actual) &&
      Object.keys(actual).length === Object.keys(wanted).length &&
      Object.keys(wanted).every((key) =>
        Object.prototype.hasOwnProperty.call(actual, key),
      );
    const input = value as Partial<PricingContent> | null;
    if (
      !input ||
      typeof input !== 'object' ||
      !keysMatch(input.packages, expected.packages) ||
      !keysMatch(input.tiers, expected.tiers)
    ) {
      throw new BadRequestException('Nội dung các gói không hợp lệ.');
    }
    const clean = (
      group: Record<string, unknown>,
      wanted: Record<string, PricingFeature[]>,
    ) =>
      Object.fromEntries(
        Object.keys(wanted).map((key) => [
          key,
          this.validateFeatures(group[key]),
        ]),
      );
    return {
      packages: clean(
        input.packages as Record<string, unknown>,
        expected.packages,
      ),
      tiers: clean(input.tiers as Record<string, unknown>, expected.tiers),
    };
  }

  private catalogPrices(packages: PricingCatalogCategory['packages']) {
    return Object.fromEntries(
      packages
        .flatMap((item) => [item, ...(item.additionalRates ?? [])])
        .map((item) => [item.id, item.priceVnd]),
    );
  }

  private readPrices(category: PricingCatalogCategory, prices: unknown) {
    // Only older stored studio snapshots lack both makeup rates. Keep writes
    // and partially damaged snapshots subject to full price validation.
    if (
      category.id === 'thue-studio' &&
      prices &&
      typeof prices === 'object' &&
      !Array.isArray(prices)
    ) {
      const room = this.catalogPrices(
        category.packages.filter((item) => item.id === 'phong-makeup'),
      );
      if (Object.keys(room).every((id) => !(id in prices))) {
        return this.validatePrices(category.id, { ...prices, ...room });
      }
    }
    return this.validatePrices(category.id, prices);
  }

  private read(categoryId: string, value?: string): AdminPricing {
    const category = this.category(categoryId);
    if (value === undefined) {
      const defaults = this.catalogPrices(category.packages);
      return {
        category: categoryId as PricingCategoryId,
        revision: 'initial',
        draft: { ...defaults },
        published: { ...defaults },
        draftHiddenPackageIds: [],
        publishedHiddenPackageIds: [],
        draftContent: this.defaultContent(categoryId),
        publishedContent: this.defaultContent(categoryId),
        draftSavedAt: null,
        publishedAt: null,
      };
    }
    try {
      const parsed = JSON.parse(value) as AdminPricing;
      if (
        parsed.category !== categoryId ||
        typeof parsed.revision !== 'string' ||
        !parsed.revision ||
        ![parsed.draftSavedAt, parsed.publishedAt].every(
          (date) =>
            date === null ||
            (typeof date === 'string' && Number.isFinite(Date.parse(date))),
        )
      ) {
        throw new Error('Invalid pricing state');
      }
      return {
        category: parsed.category,
        revision: parsed.revision,
        draft: this.readPrices(category, parsed.draft),
        published: this.readPrices(category, parsed.published),
        draftHiddenPackageIds: this.validateHiddenPackageIds(
          categoryId,
          parsed.draftHiddenPackageIds === undefined
            ? []
            : parsed.draftHiddenPackageIds,
        ),
        publishedHiddenPackageIds: this.validateHiddenPackageIds(
          categoryId,
          parsed.publishedHiddenPackageIds === undefined
            ? []
            : parsed.publishedHiddenPackageIds,
        ),
        // Rows saved before editable content existed fall back to the catalog defaults.
        draftContent:
          parsed.draftContent === undefined
            ? this.defaultContent(categoryId)
            : this.validateContent(categoryId, parsed.draftContent),
        publishedContent:
          parsed.publishedContent === undefined
            ? this.defaultContent(categoryId)
            : this.validateContent(categoryId, parsed.publishedContent),
        draftSavedAt: parsed.draftSavedAt,
        publishedAt: parsed.publishedAt,
      };
    } catch {
      throw new InternalServerErrorException(
        'Không thể đọc bảng giá đã lưu. Vui lòng liên hệ quản trị viên.',
      );
    }
  }

  async getConfiguration(category: string): Promise<AdminPricing> {
    this.category(category);
    const row = await this.prisma.siteSettings.findUnique({
      where: { key: PRICING_SETTINGS_PREFIX + category },
    });
    return this.read(category, row?.value);
  }

  async getPublished(category: string): Promise<PublicPricing> {
    const state = await this.getConfiguration(category);
    return {
      category: state.category,
      prices: state.published,
      hiddenPackageIds: state.publishedHiddenPackageIds,
      content: state.publishedContent,
      publishedAt: state.publishedAt,
    };
  }

  async save(
    category: string,
    input: UpdatePricing,
    publish: boolean,
  ): Promise<AdminPricing> {
    const prices = this.validatePrices(category, input.prices);
    const key = PRICING_SETTINGS_PREFIX + category;
    const row = await this.prisma.siteSettings.findUnique({ where: { key } });
    const current = this.read(category, row?.value);
    if (input.revision !== current.revision) this.conflict();
    // Older clients only edit prices; preserve the saved availability when omitted.
    const hiddenPackageIds = this.validateHiddenPackageIds(
      category,
      input.hiddenPackageIds === undefined
        ? current.draftHiddenPackageIds
        : input.hiddenPackageIds,
    );
    // Same rule for content: omitted means keep what is saved.
    const content =
      input.content === undefined
        ? current.draftContent
        : this.validateContent(category, input.content);
    const now = new Date().toISOString();
    const next: AdminPricing = {
      ...current,
      revision: randomUUID(),
      draft: prices,
      draftHiddenPackageIds: hiddenPackageIds,
      draftContent: content,
      draftSavedAt: now,
      ...(publish
        ? {
            published: { ...prices },
            publishedHiddenPackageIds: [...hiddenPackageIds],
            publishedContent: structuredClone(content),
            publishedAt: now,
          }
        : {}),
    };
    const value = JSON.stringify(next);
    if (row) {
      // Compare the exact document as well as the revision so two admins cannot overwrite one another.
      const result = await this.prisma.siteSettings.updateMany({
        where: { key, value: row.value },
        data: { value },
      });
      if (result.count !== 1) this.conflict();
    } else {
      try {
        await this.prisma.siteSettings.create({ data: { key, value } });
      } catch (error) {
        if ((error as { code?: string }).code === 'P2002') this.conflict();
        throw error;
      }
    }
    return next;
  }

  private conflict(): never {
    throw new ConflictException(
      'Bảng giá đã được thay đổi ở phiên khác. Hãy tải lại bảng giá trước khi lưu.',
    );
  }
}
