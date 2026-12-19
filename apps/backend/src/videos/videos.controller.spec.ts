import { BadRequestException, ConflictException } from '@nestjs/common';
import { VideosController } from './videos.controller';
import { initialCatalog, parseCatalog } from './video-catalog';
import { SiteSettingsService } from '../site-settings/site-settings.service';

function fixture() {
  let row: { value: string } | null = null;
  const store = {
    findUnique: jest.fn(async () => row),
    createMany: jest.fn(async ({ data }) => {
      row = data[0];
      return { count: 1 };
    }),
    updateMany: jest.fn(async ({ data }) => {
      row = data;
      return { count: 1 };
    }),
  };
  const assets = { url: jest.fn(async (key: string) => 'signed/' + key) };
  return { store, controller: new VideosController({ siteSettings: store } as never, assets as never) };
}

test('five unique original posts are available without a database write', async () => {
  const { controller, store } = fixture();
  const result = await controller.list();
  expect(result.videos).toHaveLength(5);
  expect(parseCatalog(initialCatalog)).toEqual(initialCatalog);
  expect(store.createMany).not.toHaveBeenCalled();
});

test('only published videos are localized and signed for guests, with stable featured ordering', async () => {
  const { controller, store } = fixture();
  const videos = structuredClone(initialCatalog.videos);
  videos[0].published = false;
  videos[2].featured = true;
  videos[2].translations = { en: { title: 'Posing', description: '' } };
  delete videos[2].tiktokUrl;
  videos[2].videoKey = 'videos/example.mp4';
  const saved = await controller.save({ ...initialCatalog, videos });
  expect(saved.videos).toHaveLength(5);
  expect(JSON.stringify(store.createMany.mock.calls)).not.toContain('signed/');
  const result = await controller.list('en');
  expect(result.videos).toHaveLength(4);
  expect(result.videos[0]).toMatchObject({ title: 'Posing', videoUrl: 'signed/videos/example.mp4' });
  expect(result.videos[0]).not.toHaveProperty('videoKey');
  expect(result.videos[0]).not.toHaveProperty('translations');
  expect(result.categories).not.toContain('Hậu trường');
  await expect(controller.save(initialCatalog)).rejects.toThrow(ConflictException);
  await controller.save({ ...saved, videos: [] });
  expect((await controller.list()).videos).toHaveLength(0);
});

test('rejects stale concurrent updates and generic settings writes', async () => {
  const { controller, store } = fixture();
  const saved = await controller.save(initialCatalog);
  store.updateMany.mockResolvedValueOnce({ count: 0 });
  await expect(controller.save(saved)).rejects.toThrow(ConflictException);
  await expect(new SiteSettingsService({} as never).upsert('video-catalog', {})).rejects.toThrow(BadRequestException);
});

test('normalizes TikTok URLs and blocks duplicates, mixed sources and invalid posts', () => {
  const one = initialCatalog.videos[0];
  const tracked = { ...one, id: 'copy', tiktokUrl: one.tiktokUrl + '?tracking=1' };
  expect(parseCatalog({ ...initialCatalog, videos: [tracked] }).videos[0].tiktokUrl).toBe(one.tiktokUrl);
  for (const videos of [[one, tracked], [{ ...one, videoKey: 'videos/file.mp4' }],
    [{ ...one, tiktokUrl: 'https://example.org/@user/video/12345678901' }], [{ ...one, published: 'false' }]]) {
    expect(() => parseCatalog({ ...initialCatalog, videos })).toThrow(BadRequestException);
  }
});
