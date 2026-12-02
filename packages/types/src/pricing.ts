import type { TranslationLocale } from './localization.js';

export type PricingCategoryId =
    | 'ca-nhan'
    | 'couple'
    | 'gia-dinh'
    | 'wedding'
    | 'video'
    | 'team'
    | 'thue-studio';
export type PricingPrices = Record<string, number>;

export interface PricingRate {
    id: string;
    label: string;
    priceVnd: number;
    unit: string;
}

export interface PricingCatalogPackage {
    id: string;
    name: string;
    tier: string;
    priceVnd: number;
    unit: string;
    additionalRates?: PricingRate[];
    /** Default content lines shown on the package card. Absent when the card has no editable lines. */
    features?: string[];
}

/** One content line. `included` selects the tick or cross icon on a tier block. */
export interface PricingFeature {
    text: string;
    included: boolean;
    /** Admin-entered translations of `text`. A missing locale falls back to the static catalog, then to `text`. */
    translations?: Partial<Record<TranslationLocale, string>>;
}

export interface PricingCatalogTier {
    id: string;
    label: string;
    features: PricingFeature[];
}

export interface PricingCatalogCategory {
    id: PricingCategoryId;
    label: string;
    tiers?: PricingCatalogTier[];
    packages: PricingCatalogPackage[];
}

export interface PricingContent {
    /** Card lines keyed by package id. */
    packages: Record<string, PricingFeature[]>;
    /** Tier block lines keyed by tier id. */
    tiers: Record<string, PricingFeature[]>;
}

export interface PublicPricing {
    category: PricingCategoryId;
    prices: PricingPrices;
    hiddenPackageIds: string[];
    content: PricingContent;
    publishedAt: string | null;
}

export interface AdminPricing {
    category: PricingCategoryId;
    revision: string;
    draft: PricingPrices;
    published: PricingPrices;
    draftHiddenPackageIds: string[];
    publishedHiddenPackageIds: string[];
    draftContent: PricingContent;
    publishedContent: PricingContent;
    draftSavedAt: string | null;
    publishedAt: string | null;
}

export interface UpdatePricing {
    revision: string;
    prices: PricingPrices;
    hiddenPackageIds?: string[];
    content?: PricingContent;
}
