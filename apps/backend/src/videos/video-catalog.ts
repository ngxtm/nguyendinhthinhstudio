import { BadRequestException } from '@nestjs/common';
import { requireTranslationLocale } from '../content-translations/content-locale';

type Labels = { title: string; description: string };
export type VideoEntry = Labels & {
  id: string;
  category: string;
  published: boolean;
  featured: boolean;
  videoKey?: string;
  posterKey?: string;
  tiktokUrl?: string;
  albumSlug?: string;
  duration?: number;
  translations?: Record<string, Labels>;
};
export type Catalog = { videos: VideoEntry[]; categories: string[]; version: string };

function seed(id: string, kind: string, title: string, category: string, description: string): VideoEntry {
  return {
    id, title, description, category, published: true, featured: false,
    tiktokUrl: 'https://www.tiktok.com/@nguyendinhthinhstudio/' + kind + '/' + id,
  };
}

export const initialCatalog: Catalog = {
  version: 'initial',
  categories: ['Hậu trường', 'Wedding', 'Concept', 'Tạo dáng'],
  videos: [
    seed('7531227572168920338', 'video', 'Một buổi chụp tại studio', 'Hậu trường', 'Hậu trường một buổi chụp ảnh tại studio'),
    seed('7484559239889816840', 'video', 'Hậu trường chụp cưới', 'Wedding', 'Behind the scenes buổi chụp cưới'),
    seed('7522692690752867602', 'video', 'Hướng dẫn tạo dáng', 'Tạo dáng', 'Hướng dẫn tạo dáng chụp ảnh'),
    seed('7536610904654368008', 'photo', 'Bộ sưu tập ảnh studio', 'Concept', 'Những khoảnh khắc đẹp nhất từ buổi chụp concept'),
    seed('7535426507011902738', 'photo', 'Gợi ý tạo dáng', 'Tạo dáng', 'Hướng dẫn tạo dáng chụp ảnh'),
  ],
};

function check(valid: unknown, message = 'Dữ liệu video không hợp lệ'): asserts valid {
  if (!valid) throw new BadRequestException(message);
}

function object(value: unknown): Record<string, unknown> {
  check(value && typeof value === 'object' && !Array.isArray(value));
  return value as Record<string, unknown>;
}

function text(value: unknown, max: number, required = false) {
  const s = value ?? '';
  check(typeof s === 'string' && s.length <= max && (!required || s.trim()));
  return s.trim();
}

function labels(value: Record<string, unknown>, required = false) {
  return { title: text(value.title, 150, required), description: text(value.description, 1000) };
}

export function parseTikTok(input: unknown) {
  const link = text(input, 2048, true);
  const match = /^https:\/\/(?:www\.)?tiktok\.com\/@([a-zA-Z0-9_.]+)\/(video|photo)\/(\d{10,24})\/?(?:[?#].*)?$/.exec(link);
  check(match, 'Hãy dán liên kết TikTok đầy đủ');
  const [, handle, type, id] = match;
  return { id, handle, url: 'https://www.tiktok.com/@' + handle + '/' + type + '/' + id };
}

export function parseCatalog(input: unknown): Catalog {
  const { version, videos, categories } = object(input);
  check(Array.isArray(videos) && videos.length <= 300 && Array.isArray(categories) && categories.length <= 100);
  const groups = categories.map(c => text(c, 60, true));
  check(new Set(groups.map(c => c.toLowerCase())).size === groups.length, 'Danh mục bị trùng');
  const ids = new Set<string>();
  const sources = new Set<string>();
  const entries = videos.map((raw): VideoEntry => {
    const v = object(raw);
    const id = text(v.id, 64, true);
    const category = text(v.category, 60, true);
    check(/^[\w-]+$/.test(id) && !ids.has(id) && groups.includes(category));
    ids.add(id);
    check(typeof v.featured === 'boolean' && typeof v.published === 'boolean');
    const item: VideoEntry = { id, category, ...labels(v, true), featured: v.featured, published: v.published };
    const video = text(v.videoKey, 100);
    const tiktok = text(v.tiktokUrl, 2048);
    check(Boolean(video) !== Boolean(tiktok), 'Chọn một nguồn TikTok hoặc MP4');
    let source = video;
    if (tiktok) {
      const post = parseTikTok(tiktok);
      item.tiktokUrl = post.url;
      source = post.id;
    } else {
      check(video.endsWith('.mp4'));
      item.videoKey = video;
    }
    check(!sources.has(source), 'Video này đã có trong thư viện');
    sources.add(source);
    if (v.posterKey) {
      item.posterKey = text(v.posterKey, 100);
      check(item.posterKey.endsWith('.webp'));
    }
    if (v.albumSlug) {
      item.albumSlug = text(v.albumSlug, 200);
      check(/^[a-zA-Z0-9_-]+$/.test(item.albumSlug));
    }
    if (v.duration != null) {
      check(typeof v.duration === 'number' && Number.isInteger(v.duration) && v.duration > 0 && v.duration <= 86400);
      item.duration = v.duration;
    }
    if (v.translations) {
      item.translations = {};
      for (const [locale, translation] of Object.entries(object(v.translations))) {
        item.translations[requireTranslationLocale(locale)] = labels(object(translation));
      }
    }
    return item;
  });
  return { version: text(version, 64, true), categories: groups, videos: entries };
}
