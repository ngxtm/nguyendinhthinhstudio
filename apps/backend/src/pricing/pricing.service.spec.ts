import { BadRequestException, ConflictException } from '@nestjs/common';
import { PricingService } from './pricing.service';
import { PrismaService } from '../prisma/prisma.service';
import { SiteSettingsService } from '../site-settings/site-settings.service';

describe('pricing drafts and publication', () => {
  let rows: Map<string, { key: string; value: string }>;
  let service: PricingService;
  let prisma: {
    siteSettings: {
      findUnique: jest.Mock;
      create: jest.Mock;
      updateMany: jest.Mock;
    };
  };

  beforeEach(() => {
    rows = new Map();
    prisma = {
      siteSettings: {
        findUnique: jest.fn(({ where }: { where: { key: string } }) =>
          Promise.resolve(rows.get(where.key) ?? null),
        ),
        create: jest.fn(
          ({ data }: { data: { key: string; value: string } }) => {
            if (rows.has(data.key))
              return Promise.reject(
                Object.assign(new Error('Unique conflict'), { code: 'P2002' }),
              );
            rows.set(data.key, { ...data });
            return Promise.resolve(data);
          },
        ),
        updateMany: jest.fn(
          ({
            where,
            data,
          }: {
            where: { key: string; value: string };
            data: { value: string };
          }) => {
            if (rows.get(where.key)?.value !== where.value)
              return Promise.resolve({ count: 0 });
            rows.set(where.key, { key: where.key, ...data });
            return Promise.resolve({ count: 1 });
          },
        ),
      },
    };
    service = new PricingService(prisma as unknown as PrismaService);
  });

  it('preserves existing prices without requiring a seed or a write on read', async () => {
    const result = await service.getPublished('ca-nhan');
    expect(result.prices['premium-i']).toBe(3_500_000);
    expect(result.publishedAt).toBeNull();
    expect(rows.size).toBe(0);
  });

  it('supports studio initial and hourly rates with package-level availability', async () => {
    const initial = await service.getConfiguration('thue-studio');
    expect(initial.draft).toEqual({
      'phong-vo-cuc': 750000,
      'phong-vo-cuc-hourly': 350000,
      'phong-giay': 350000,
      'phong-giay-hourly': 150000,
      'phong-makeup': 150000,
      'phong-makeup-hourly': 70000,
    });
    const prices = { ...initial.draft, 'phong-vo-cuc-hourly': 375000 };
    const draft = await service.save(
      'thue-studio',
      { revision: initial.revision, prices, hiddenPackageIds: ['phong-giay'] },
      false,
    );
    expect(
      (await service.getPublished('thue-studio')).prices['phong-vo-cuc-hourly'],
    ).toBe(350000);
    expect(
      (await service.getPublished('thue-studio')).hiddenPackageIds,
    ).toEqual([]);
    await service.save(
      'thue-studio',
      {
        revision: draft.revision,
        prices,
        hiddenPackageIds: draft.draftHiddenPackageIds,
      },
      true,
    );
    expect(
      (await service.getPublished('thue-studio')).prices['phong-vo-cuc-hourly'],
    ).toBe(375000);
    expect(
      (await service.getPublished('thue-studio')).hiddenPackageIds,
    ).toEqual(['phong-giay']);
    const state = await service.getConfiguration('thue-studio');
    await expect(
      service.save(
        'thue-studio',
        {
          revision: state.revision,
          prices,
          hiddenPackageIds: ['phong-vo-cuc-hourly'],
        },
        true,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    const incomplete = { ...prices };
    delete incomplete['phong-vo-cuc-hourly'];
    await expect(
      service.save(
        'thue-studio',
        { revision: state.revision, prices: incomplete },
        true,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('adds both makeup rates to old studio prices without writing or mixing draft and published values', async () => {
    const key = 'pricing.thue-studio';
    const published = {
      'phong-vo-cuc': 890000,
      'phong-vo-cuc-hourly': 395000,
      'phong-giay': 410000,
      'phong-giay-hourly': 160000,
    };
    const draft = { ...published, 'phong-giay': 490000 };
    const legacy = {
      category: 'thue-studio',
      revision: 'before-makeup',
      draft,
      published,
      draftHiddenPackageIds: ['phong-vo-cuc'],
      publishedHiddenPackageIds: ['phong-giay'],
      draftSavedAt: '2026-12-08T08:00:00Z',
      publishedAt: '2026-12-01T08:00:00Z',
    };
    const value = JSON.stringify(legacy);
    rows.set(key, { key, value });
    const makeup = { 'phong-makeup': 150000, 'phong-makeup-hourly': 70000 };
    const admin = await service.getConfiguration('thue-studio');
    expect(admin).toMatchObject({
      ...legacy,
      draft: { ...draft, ...makeup },
      published: { ...published, ...makeup },
    });
    const live = await service.getPublished('thue-studio');
    expect(live.prices).toEqual({ ...published, ...makeup });
    expect(live.hiddenPackageIds).toEqual(['phong-giay']);
    expect(rows.get(key)?.value).toBe(value);
    expect(prisma.siteSettings.updateMany).not.toHaveBeenCalled();

    const prices = { ...admin.draft, 'phong-makeup-hourly': 85000 };
    await service.save(
      'thue-studio',
      { revision: admin.revision, prices, hiddenPackageIds: ['phong-makeup'] },
      false,
    );
    expect(await service.getPublished('thue-studio')).toEqual(live);
    const saved = await service.getConfiguration('thue-studio');
    expect(saved.draft).toEqual(prices);
    expect(saved.draftHiddenPackageIds).toEqual(['phong-makeup']);
  });

  it('rejects incomplete studio submissions and damaged saved rates', async () => {
    const key = 'pricing.thue-studio';
    const state = await service.getConfiguration('thue-studio');
    const incomplete = { ...state.draft };
    delete incomplete['phong-makeup-hourly'];
    rows.set(key, {
      key,
      value: JSON.stringify({ ...state, draft: incomplete }),
    });
    await expect(service.getConfiguration('thue-studio')).rejects.toThrow(
      'Không thể đọc bảng giá đã lưu',
    );
    rows.delete(key);
    delete incomplete['phong-makeup'];
    await expect(
      service.save(
        'thue-studio',
        { revision: state.revision, prices: incomplete },
        true,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    delete incomplete['phong-giay'];
    rows.set(key, {
      key,
      value: JSON.stringify({ ...state, published: incomplete }),
    });
    await expect(service.getPublished('thue-studio')).rejects.toThrow(
      'Không thể đọc bảng giá đã lưu',
    );
  });

  it('keeps drafts private across reloads and publishes exactly the submitted prices atomically', async () => {
    const initial = await service.getConfiguration('ca-nhan');
    const prices = { ...initial.draft, 'premium-i': 3_900_000 };
    const saved = await service.save(
      'ca-nhan',
      { revision: initial.revision, prices },
      false,
    );
    expect((await service.getConfiguration('ca-nhan')).draft['premium-i']).toBe(
      3_900_000,
    );
    expect((await service.getPublished('ca-nhan')).prices['premium-i']).toBe(
      3_500_000,
    );
    expect(await service.getPublished('ca-nhan')).not.toHaveProperty('draft');
    expect(await service.getPublished('ca-nhan')).not.toHaveProperty(
      'revision',
    );
    const published = await service.save(
      'ca-nhan',
      { revision: saved.revision, prices },
      true,
    );
    expect(published.draft).toEqual(published.published);
    expect(published.publishedAt).not.toBeNull();
    expect((await service.getPublished('ca-nhan')).prices['premium-i']).toBe(
      3_900_000,
    );
    expect((await service.getPublished('couple')).prices['premium-i']).toBe(
      4_200_000,
    );
    const next = await service.save(
      'ca-nhan',
      {
        revision: published.revision,
        prices: { ...prices, 'premium-i': 4_000_000 },
      },
      false,
    );
    expect(next.publishedAt).toBe(published.publishedAt);
    expect((await service.getPublished('ca-nhan')).prices['premium-i']).toBe(
      3_900_000,
    );
  });

  it('allows publishing edits without an intermediate draft save', async () => {
    const state = await service.getConfiguration('gia-dinh');
    await service.save(
      'gia-dinh',
      {
        revision: state.revision,
        prices: { ...state.draft, 'family-i': 1_234_567 },
      },
      true,
    );
    expect((await service.getPublished('gia-dinh')).prices['family-i']).toBe(
      1_234_567,
    );
  });

  it('saves availability privately, publishes it with prices, and restores a package at its saved price', async () => {
    const initial = await service.getConfiguration('wedding');
    const hiddenPackageIds = ['standard-mini', 'standard-basic'];
    const saved = await service.save(
      'wedding',
      {
        revision: initial.revision,
        prices: initial.draft,
        hiddenPackageIds,
      },
      false,
    );
    expect(
      (await service.getConfiguration('wedding')).draftHiddenPackageIds,
    ).toEqual(hiddenPackageIds);
    expect((await service.getPublished('wedding')).hiddenPackageIds).toEqual(
      [],
    );
    const published = await service.save(
      'wedding',
      {
        revision: saved.revision,
        prices: saved.draft,
        hiddenPackageIds,
      },
      true,
    );
    expect((await service.getPublished('wedding')).hiddenPackageIds).toEqual(
      hiddenPackageIds,
    );
    expect(published.published['standard-mini']).toBe(3_500_000);
    expect((await service.getPublished('ca-nhan')).hiddenPackageIds).toEqual(
      [],
    );
    const restored = await service.save(
      'wedding',
      {
        revision: published.revision,
        prices: published.draft,
        hiddenPackageIds: [],
      },
      true,
    );
    expect(restored.publishedHiddenPackageIds).toEqual([]);
    expect(restored.published['standard-mini']).toBe(3_500_000);
  });

  it('reads legacy records as all on sale and preserves availability for price-only clients', async () => {
    const initial = await service.getConfiguration('team');
    const legacy = {
      ...initial,
      draftHiddenPackageIds: undefined,
      publishedHiddenPackageIds: undefined,
    };
    rows.set('pricing.team', {
      key: 'pricing.team',
      value: JSON.stringify(legacy),
    });
    expect(
      (await service.getConfiguration('team')).draftHiddenPackageIds,
    ).toEqual([]);
    expect((await service.getPublished('team')).hiddenPackageIds).toEqual([]);
    const hidden = await service.save(
      'team',
      {
        revision: initial.revision,
        prices: initial.draft,
        hiddenPackageIds: ['team-standard-x5'],
      },
      false,
    );
    const updated = await service.save(
      'team',
      {
        revision: hidden.revision,
        prices: { ...hidden.draft, 'team-standard-x5': 2_000_000 },
      },
      true,
    );
    expect(updated.publishedHiddenPackageIds).toEqual(['team-standard-x5']);
    expect(updated.published['team-standard-x5']).toBe(2_000_000);
  });

  it.each([
    null,
    {},
    'standard-mini',
    [false],
    ['unknown'],
    ['standard-mini', 'standard-mini'],
  ])(
    'rejects invalid availability %j without changing saved prices',
    async (hiddenPackageIds) => {
      const initial = await service.getConfiguration('wedding');
      await expect(
        service.save(
          'wedding',
          {
            revision: initial.revision,
            prices: initial.draft,
            hiddenPackageIds,
          } as never,
          true,
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(rows.size).toBe(0);
    },
  );

  it('rejects corrupt stored availability instead of silently reopening packages', async () => {
    const initial = await service.getConfiguration('wedding');
    rows.set('pricing.wedding', {
      key: 'pricing.wedding',
      value: JSON.stringify({ ...initial, publishedHiddenPackageIds: null }),
    });
    await expect(service.getPublished('wedding')).rejects.toMatchObject({
      status: 500,
    });
  });

  it.each([0, -1, 3.5, 1_000_000_000, NaN, Infinity, '3900000', null])(
    'rejects invalid monetary values %p',
    async (value) => {
      const state = await service.getConfiguration('ca-nhan');
      await expect(
        service.save(
          'ca-nhan',
          {
            revision: state.revision,
            prices: { ...state.draft, 'premium-i': value } as never,
          },
          false,
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(rows.size).toBe(0);
    },
  );

  it('rejects incomplete, unknown and extra package IDs', async () => {
    const state = await service.getConfiguration('ca-nhan');
    const missing = { ...state.draft };
    delete missing['premium-i'];
    for (const prices of [
      missing,
      { ...state.draft, invented: 1 },
      { ...missing, invented: 1 },
    ]) {
      await expect(
        service.save('ca-nhan', { revision: state.revision, prices }, true),
      ).rejects.toBeInstanceOf(BadRequestException);
    }
  });

  it('refuses stale revisions and simultaneous first writes', async () => {
    const state = await service.getConfiguration('video');
    const input = { revision: state.revision, prices: state.draft };
    const results = await Promise.allSettled([
      service.save('video', input, false),
      service.save('video', input, true),
    ]);
    expect(
      results.filter((result) => result.status === 'fulfilled'),
    ).toHaveLength(1);
    const rejected = results.find((result) => result.status === 'rejected');
    expect(rejected?.reason).toBeInstanceOf(ConflictException);
    await expect(service.save('video', input, true)).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('uses compare-and-swap to prevent a concurrent publication from overwriting another edit', async () => {
    const initial = await service.getConfiguration('team');
    const state = await service.save(
      'team',
      { revision: initial.revision, prices: initial.draft },
      false,
    );
    prisma.siteSettings.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(
      service.save(
        'team',
        { revision: state.revision, prices: state.draft },
        true,
      ),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('does not replace malformed persisted data with old default prices', async () => {
    rows.set('pricing.ca-nhan', { key: 'pricing.ca-nhan', value: '{broken' });
    await expect(service.getPublished('ca-nhan')).rejects.toMatchObject({
      status: 500,
    });
    await expect(service.getConfiguration('unknown')).rejects.toMatchObject({
      status: 404,
    });
  });

  describe('editable content lines', () => {
    it('starts from the catalog lines, including crossed-out tier lines', async () => {
      const state = await service.getConfiguration('ca-nhan');
      expect(state.draftContent.packages['premium-i'][0]).toEqual({
        text: '01 Layout Premium',
        included: true,
      });
      expect(
        state.draftContent.tiers['standard'].some((line) => !line.included),
      ).toBe(true);
      expect(Object.keys(state.draftContent.tiers)).toEqual([
        'premium',
        'standard',
        'vip',
      ]);
      // Family has no tier block and the studio has no card lines.
      expect(
        (await service.getConfiguration('gia-dinh')).draftContent.tiers,
      ).toEqual({});
      expect(
        (await service.getConfiguration('thue-studio')).draftContent.packages,
      ).toEqual({});
    });

    it('keeps edited lines in the draft until published and trims text', async () => {
      const initial = await service.getConfiguration('ca-nhan');
      const content = structuredClone(initial.draftContent);
      content.packages['premium-i'] = [
        { text: '  Tặng 10 ảnh  ', included: true },
      ];
      content.tiers['standard'] = [
        { text: 'Có phòng chờ', included: false },
        { text: 'Mức giá tiết kiệm', included: true },
      ];
      const saved = await service.save(
        'ca-nhan',
        { revision: initial.revision, prices: initial.draft, content },
        false,
      );
      expect(saved.draftContent.packages['premium-i']).toEqual([
        { text: 'Tặng 10 ảnh', included: true },
      ]);
      expect(
        (await service.getPublished('ca-nhan')).content.packages['premium-i'],
      ).toEqual(initial.publishedContent.packages['premium-i']);

      await service.save(
        'ca-nhan',
        { revision: saved.revision, prices: saved.draft, content },
        true,
      );
      const published = await service.getPublished('ca-nhan');
      expect(published.content.packages['premium-i']).toHaveLength(1);
      expect(published.content.tiers['standard'][0].included).toBe(false);
    });

    it('preserves saved content for clients that only send prices', async () => {
      const initial = await service.getConfiguration('ca-nhan');
      const content = structuredClone(initial.draftContent);
      content.packages['premium-i'] = [
        { text: 'Nội dung mới', included: true },
      ];
      const saved = await service.save(
        'ca-nhan',
        { revision: initial.revision, prices: initial.draft, content },
        false,
      );
      const after = await service.save(
        'ca-nhan',
        { revision: saved.revision, prices: saved.draft },
        true,
      );
      expect(after.publishedContent.packages['premium-i'][0].text).toBe(
        'Nội dung mới',
      );
    });

    it('stores trimmed translations, drops blank ones and rejects bad locales', async () => {
      let current = await service.getConfiguration('ca-nhan');
      const save = async (translations: unknown) => {
        const content = structuredClone(current.draftContent);
        (content.tiers['vip'] as unknown[]) = [
          { text: 'Dòng VIP', included: true, translations },
        ];
        current = await service.save(
          'ca-nhan',
          { revision: current.revision, prices: current.draft, content },
          true,
        );
        return current;
      };
      await expect(save({ en: 'x'.repeat(201) })).rejects.toBeInstanceOf(
        BadRequestException,
      );
      await expect(save({ vi: 'Dòng VIP' })).rejects.toBeInstanceOf(
        BadRequestException,
      );
      await expect(save({ en: 5 })).rejects.toBeInstanceOf(BadRequestException);
      await expect(save(['en'])).rejects.toBeInstanceOf(BadRequestException);
      expect(rows.size).toBe(0);

      const saved = await save({
        en: '  VIP line  ',
        ru: '   ',
        'zh-Hans': '贵宾',
      });
      expect(saved.publishedContent.tiers['vip'][0].translations).toEqual({
        en: 'VIP line',
        'zh-Hans': '贵宾',
      });
      const blank = await save({ en: ' ' });
      expect(blank.publishedContent.tiers['vip'][0]).toEqual({
        text: 'Dòng VIP',
        included: true,
      });
    });

    it('rejects blank, oversized, malformed and unknown content', async () => {
      const initial = await service.getConfiguration('ca-nhan');
      const attempt = (mutate: (content: any) => void) => {
        const content = structuredClone(initial.draftContent);
        mutate(content);
        return service.save(
          'ca-nhan',
          { revision: initial.revision, prices: initial.draft, content },
          false,
        );
      };
      const line = { text: 'ok', included: true };
      await expect(
        attempt((c) => (c.packages['premium-i'] = [{ ...line, text: '  ' }])),
      ).rejects.toBeInstanceOf(BadRequestException);
      await expect(
        attempt(
          (c) =>
            (c.packages['premium-i'] = [{ ...line, text: 'x'.repeat(201) }]),
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
      await expect(
        attempt(
          (c) => (c.tiers['vip'] = Array.from({ length: 21 }, () => line)),
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
      await expect(
        attempt((c) => (c.tiers['vip'] = [{ text: 'ok', included: 'yes' }])),
      ).rejects.toBeInstanceOf(BadRequestException);
      await expect(
        attempt((c) => (c.packages['unknown'] = [line])),
      ).rejects.toBeInstanceOf(BadRequestException);
      await expect(
        attempt((c) => delete c.tiers['vip']),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(rows.size).toBe(0);
    });
  });

  it('blocks the generic settings endpoint from bypassing the publication workflow', async () => {
    const settings = new SiteSettingsService(
      prisma as unknown as PrismaService,
    );
    await expect(settings.upsert('pricing.ca-nhan', {})).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(rows.size).toBe(0);
  });
});
