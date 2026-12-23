import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import sharp from 'sharp';
import { INestApplication, Logger, ValidationPipe } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { type Prisma, PrismaClient } from '@prisma/client';
import { startAlbumPostgres } from './album-postgres';
import { verifiedSession } from './verified-session';
import request from 'supertest';
import { AlbumsModule } from '../src/albums/albums.module';
import { AlbumScanWorker } from '../src/albums/ai-suggestions/album-scan.worker';
import { AlbumSuggestionsService } from '../src/albums/ai-suggestions/album-suggestions.service';
import { AuditService } from '../src/audit/audit.service';
import { AuditInterceptor } from '../src/audit/audit.interceptor';
import { JWT_VERIFIER } from '../src/auth/jwt-verifier.provider';
import { CategoriesModule } from '../src/categories/categories.module';
import { IMAGE_UPLOAD_CONTROLLER_RUNTIME } from '../src/images/images.controller';
import { ImagesService } from '../src/images/images.service';
import { StorageService } from '../src/images/storage.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { TagsModule } from '../src/tags/tags.module';

import type { Server } from 'node:http';

type Json<T> = { body: T; text: string; status: number };
type AlbumSnapshot = {
  id: string;
  slug: string;
  title: string;
  classificationVersion: string;
};
type Feed = { data: { id: string }[]; pagination: object };
type PublicCategory = { id: string; hasAlbums: boolean };
type AdminCategory = { id: string; albumCount: number };
function asJson<T>(response: request.Response): Json<T> {
  return response;
}

type CreatedLabel = { id: string; aiScan?: { id: string } };
type ResultPage = { total: number; items: { id: string }[] };
type AdminAlbum = {
  tags: { tag: { slug: string } }[];
  categories: { slug: string; source: string; depth: number }[];
};

const root = '/albums/admin/ai-suggestions';

describe('album scans through the admin API (disposable PostgreSQL)', () => {
  jest.setTimeout(110_000);
  let database: Awaited<ReturnType<typeof startAlbumPostgres>>;
  let db: PrismaClient;
  let afterGalleryCandidates: (() => Promise<void>) | undefined;
  let beforePublicImages: (() => Promise<void>) | undefined;
  let app: INestApplication;
  let api: ReturnType<typeof request.agent>;
  let http: jest.SpiedFunction<typeof fetch>;
  const config: Record<string, string> = {
    ALBUM_AI_ENABLED: 'false',
    ALBUM_AI_AUTO_SCAN_ENABLED: 'false',
    NODE_ENV: 'test',
    IMAGE_DELIVERY_MODE: 'imgproxy',
    IMGPROXY_BASE_URL: 'https://thumbs.example.test',
    IMGPROXY_KEY: '11'.repeat(32),
    IMGPROXY_SALT: '22'.repeat(32),
    CLOUDFLARE_R2_BUCKET_NAME: 'fixture',
    OMNIROUTE_BASE_URL: 'http://omniroute:20128/v1',
    OMNIROUTE_API_KEY: 'fixture-omni',
    CLOUDFLARE_AI_ACCOUNT_ID: 'a'.repeat(32),
    CLOUDFLARE_AI_API_TOKEN: 'fixture-backup',
  };
  let role = 'admin';
  const actor = randomUUID();
  const session = verifiedSession(actor);
  const auditLog = new Logger('fixture');
  const events: ReturnType<AuditService['emit']>[] = [];

  beforeAll(async () => {
    jest.spyOn(auditLog, 'log').mockImplementation((entry: string) => {
      events.push(JSON.parse(entry) as ReturnType<AuditService['emit']>);
    });
    http = jest
      .spyOn(globalThis, 'fetch')
      .mockRejectedValue(new Error('Unexpected network call'));
    database = await startAlbumPostgres();
    database.deploy();
    db = new PrismaClient({ datasourceUrl: database.url });
    await db.$connect();
    await boot();
  });

  async function boot() {
    const module = await Test.createTestingModule({
      imports: [AlbumsModule, CategoriesModule, TagsModule],
    })
      .overrideProvider(PrismaService)
      .useValue(
        db.$extends({
          query: {
            image: {
              async findMany({ args, query }) {
                if (beforePublicImages) {
                  const change = beforePublicImages;
                  beforePublicImages = undefined;
                  await change();
                }
                return query(args);
              },
            },
            album: {
              async findMany({ args, query }) {
                const result = await query(args);
                if (args.select?.featuredOrder && afterGalleryCandidates) {
                  const change = afterGalleryCandidates;
                  afterGalleryCandidates = undefined;
                  await change();
                }
                return result;
              },
            },
          },
        }),
      )
      .overrideProvider(ConfigService)
      .useValue(new ConfigService(config))
      .overrideProvider(StorageService)
      .useValue({
        createUploadObjectKey: () => 'staging/' + randomUUID(),
        createFinalObjectKey: () => 'albums/fixture/' + randomUUID(),
        signFixedExpiryPut: () =>
          Promise.resolve('https://storage.example.test/fixture'),
        verifyObject: () => Promise.resolve('"fixture"'),
      })
      .overrideProvider(IMAGE_UPLOAD_CONTROLLER_RUNTIME)
      .useValue({ mode: 'disabled', presignEnabled: false })
      .overrideProvider(AuditService)
      .useValue(new AuditService(auditLog))
      .overrideProvider(JWT_VERIFIER)
      .useValue(session.verifier)
      .compile();
    app = module.createNestApplication();
    app.useLogger(false);
    app.useGlobalInterceptors(
      new AuditInterceptor(app.get(Reflector), app.get(AuditService)),
    );
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        transformOptions: { enableImplicitConversion: true },
      }),
    );
    await app.init();
    api = request
      .agent(app.getHttpServer() as Server)
      .use((req: request.Test) =>
        req.set('Authorization', session.authorization(role)),
      );
  }

  async function album(
    status = 'published',
    deleteStatus = 'active',
    uploadStatus = 'completed',
  ) {
    const id = randomUUID();
    const coverImageId = randomUUID();
    await db.album.create({
      data: {
        id,
        title: 'Ảnh cũ',
        slug: id,
        status,
        deleteStatus,
        images: {
          create: {
            id: coverImageId,
            filename: 'fixture.webp',
            uploadStatus,
            r2ObjectKey: 'albums/' + id + '/cover.webp',
          },
        },
      },
    });
    return db.album.update({ where: { id }, data: { coverImageId } });
  }

  async function classify(scores: Record<string, number>) {
    const bytes = await sharp({
      create: { width: 8, height: 8, channels: 3, background: '#abc' },
    })
      .webp()
      .toBuffer();
    http.mockImplementation((url) => {
      if (
        typeof url === 'string' &&
        url.startsWith('https://thumbs.example.test/')
      ) {
        return Promise.resolve(
          new Response(Uint8Array.from(bytes), {
            headers: { 'Content-Type': 'image/webp' },
          }),
        );
      }
      if (url === 'http://omniroute:20128/v1/responses') {
        return Promise.resolve(
          Response.json({
            status: 'completed',
            output: [
              {
                type: 'message',
                content: [
                  { type: 'output_text', text: JSON.stringify(scores) },
                ],
              },
            ],
          }),
        );
      }
      return Promise.reject(new Error('Unexpected network call'));
    });
  }

  beforeEach(async () => {
    afterGalleryCandidates = undefined;
    beforePublicImages = undefined;
    events.length = 0;
    await db.imageUpload.deleteMany();
    await db.albumScan.deleteMany();
    await db.tag.deleteMany();
    // Keep the real text IDs seeded by the gallery navigation migration.
    await db.category.deleteMany({
      where: { NOT: { id: { startsWith: 'gallery-category-' } } },
    });
    await db.album.deleteMany();
    role = 'admin';
    config.ALBUM_AI_ENABLED = 'true';
    config.ALBUM_AI_AUTO_SCAN_ENABLED = 'true';
    http.mockReset().mockRejectedValue(new Error('Unexpected network call'));
  });

  afterAll(async () => {
    try {
      await app?.close();
      await db?.$disconnect();
    } finally {
      http?.mockRestore();
      await database?.container.stop();
    }
  });

  it('keeps private fields out of all public album responses including localized tag feeds', async () => {
    const a = await album();
    await db.album.update({
      where: { id: a.id },
      data: {
        googleDriveLink: 'private-fixture',
        imageCount: 17,
        scheduledPublishAt: new Date(),
        metaTitle: 'Public SEO',
        tags: {
          create: { tag: { create: { name: 'Studio', slug: 'studio' } } },
        },
        categories: { create: { categoryId: 'gallery-category-wedding' } },
      },
    });
    const guest = request(app.getHttpServer() as Server);
    const paths = [
      '/albums',
      '/albums?sortBy=gallery',
      '/albums?tag=studio',
      '/albums?category=wedding',
      '/tags/slug/studio/albums?locale=en',
      '/albums/' + a.slug,
    ];
    for (const path of paths) {
      const { body } = await guest
        .get(path)
        .expect(200)
        .then(asJson<{ data?: unknown[] }>);
      const item = body.data ? body.data[0] : body;
      expect(item).toMatchObject({
        id: a.id,
        imageCount: 1,
        metaTitle: 'Public SEO',
        coverImage: { id: a.coverImageId },
      });
      for (const key of [
        'googleDriveLink',
        'scheduledPublishAt',
        'deleteStartedAt',
        'deleteStatus',
        'classificationVersion',
        'classificationRevision',
        'importAltApplied',
        'r2ObjectKey',
      ]) {
        expect(JSON.stringify(item)).not.toContain('"' + key + '"');
      }
    }
    await api
      .get('/albums/admin/' + a.id)
      .expect(200)
      .expect(({ body }) =>
        expect(body).toMatchObject({ googleDriveLink: 'private-fixture' }),
      );
  });

  describe('gallery filters', () => {
    type Filters = {
      categories: { slug: string; name: string; available: boolean }[];
      tags: { slug: string; name: string; available: boolean }[];
    };
    const wedding = 'gallery-category-wedding';
    let guest: ReturnType<typeof request>;

    async function listed(query: string) {
      const { body } = await guest
        .get('/albums?sortBy=gallery&page=1&limit=50&' + query)
        .expect(200)
        .then(asJson<{ data: { title: string }[] }>);
      return body.data.map(({ title }) => title).sort();
    }
    async function choices(query: string) {
      const { body } = await guest
        .get('/albums/filters?' + query)
        .expect(200)
        .then(asJson<Filters>);
      return {
        tags: Object.fromEntries(body.tags.map((t) => [t.slug, t.available])),
        categories: Object.fromEntries(
          body.categories.map((c) => [c.slug, c.available]),
        ),
        order: body.tags.map((t) => t.slug),
        names: body.tags.map((t) => t.name),
      };
    }

    beforeEach(async () => {
      guest = request(app.getHttpServer() as Server);
      await db.category.update({
        where: { id: wedding },
        data: { showInNavigation: true },
      });
      await db.tag.createMany({
        data: [
          { id: 'cute', name: 'Dễ Thương', slug: 'de-thuong' },
          { id: 'studio', name: 'Studio', slug: 'studio' },
          { id: 'sea', name: 'Biển', slug: 'bien' },
          { id: 'unused', name: 'Chưa dùng', slug: 'chua-dung' },
        ],
      });
      for (const [title, tagIds, categoryIds, status] of [
        ['Hồng Cute', ['cute', 'studio'], [wedding]],
        ['Áo Dài Tết', ['studio'], []],
        ['Nắng', ['studio', 'sea'], [wedding]],
        ['Phong Cách', ['studio'], []],
        ['Hồng nháp', ['cute', 'studio'], [wedding], 'draft'],
      ] as [string, string[], string[], string?][]) {
        const { id } = await album(status);
        await db.album.update({
          where: { id },
          data: {
            title,
            tags: { create: tagIds.map((tagId) => ({ tagId })) },
            categories: {
              create: categoryIds.map((categoryId) => ({ categoryId })),
            },
          },
        });
      }
    });

    it.each([
      ['', ['Hồng Cute', 'Nắng', 'Phong Cách', 'Áo Dài Tết']],
      ['tag=studio', ['Hồng Cute', 'Nắng', 'Phong Cách', 'Áo Dài Tết']],
      ['tag=studio,de-thuong', ['Hồng Cute']],
      ['tag=bien,de-thuong', []],
      ['tag=studio,khong-co', []],
      ['category=wedding&tag=studio', ['Hồng Cute', 'Nắng']],
      ['category=khong-co', []],
      ['search=hong', ['Hồng Cute']],
      ['search=ao%20dai', ['Áo Dài Tết']],
      ['search=de%20thuong', ['Hồng Cute']],
      ['category=wedding&search=bien', ['Nắng']],
      ['search=%25', ['Hồng Cute', 'Nắng', 'Phong Cách', 'Áo Dài Tết']],
    ])(
      'offers exactly the choices that leave an album for "%s"',
      async (query, titles) => {
        expect(await listed(query)).toEqual(titles);
        const params = new URLSearchParams(query);
        const { tags, categories } = await choices(query);
        for (const [slug, available] of Object.entries(tags)) {
          const next = new URLSearchParams(params);
          next.set('tag', [params.get('tag'), slug].filter(Boolean).join(','));
          expect([slug, (await listed(next.toString())).length > 0]).toEqual([
            slug,
            available,
          ]);
        }
        for (const [slug, available] of Object.entries(categories)) {
          const next = new URLSearchParams(params);
          next.set('category', slug);
          expect([slug, (await listed(next.toString())).length > 0]).toEqual([
            slug,
            available,
          ]);
        }
      },
    );

    it('offers what is left and keeps the choices in one order', async () => {
      expect(await choices('tag=de-thuong')).toMatchObject({
        tags: { 'de-thuong': true, studio: true, bien: false },
        categories: { wedding: true },
      });
      // Another category replaces this one, so it stays available.
      expect((await choices('category=khong-co')).categories).toMatchObject({
        wedding: true,
      });
      const { order } = await choices('');
      expect(order).toEqual(['bien', 'de-thuong', 'studio']);
      expect((await choices('tag=bien')).order).toEqual(order);
    });

    it('translates the choices and finds them by their translated name', async () => {
      await db.tagTranslation.create({
        data: { tagId: 'sea', locale: 'en', name: 'Beach' },
      });
      expect((await choices('locale=en')).names).toContain('Beach');
      expect(await listed('locale=en&search=beach')).toEqual(['Nắng']);
      expect(await listed('search=beach')).toEqual([]);
    });

    it('pages through one filter without mixing in other albums', async () => {
      const first = await guest
        .get('/albums?sortBy=gallery&page=1&limit=1&category=wedding')
        .expect(200)
        .then(
          asJson<{
            data: { title: string }[];
            pagination: { nextCursor: string };
          }>,
        );
      const second = await guest
        .get(
          '/albums?sortBy=gallery&limit=5&category=wedding&cursor=' +
            first.body.pagination.nextCursor,
        )
        .expect(200)
        .then(asJson<{ data: { title: string }[] }>);
      expect(
        [...first.body.data, ...second.body.data].map((a) => a.title).sort(),
      ).toEqual(['Hồng Cute', 'Nắng']);
    });

    it('refuses oversized filters from visitors but not from the admin list', async () => {
      const long = 'search=' + 'x'.repeat(101);
      for (const path of ['/albums?', '/albums/filters?']) {
        await guest.get(path + long).expect(400);
        await guest.get(path + 'tag=a,b,c,d,e,f').expect(400);
        await guest.get(path + 'tag=a&tag=b').expect(400);
      }
      await guest.get('/albums/filters?status=draft').expect(400);
      await api.get('/albums/admin?' + long).expect(200);
    });
  });

  it.each(['pending', 'another album'])(
    'never exposes an invalid legacy cover from %s through a public feed',
    async (reason) => {
      const source = await album();
      const target = await album(
        'published',
        'active',
        reason === 'pending' ? 'pending' : 'completed',
      );
      const coverImageId = target.coverImageId;
      if (reason === 'another album') {
        await db.image.update({
          where: { id: coverImageId },
          data: { albumId: (await album('draft')).id },
        });
      }
      await db.album.update({
        where: { id: target.id },
        data: {
          tags: {
            create: { tag: { create: { name: 'Legacy', slug: 'legacy' } } },
          },
          imageCount: 8,
        },
      });
      const guest = request(app.getHttpServer() as Server);
      const detail = await guest.get('/albums/' + target.slug).expect(200);
      const feed = await guest
        .get('/tags/slug/legacy/albums')
        .expect(200)
        .then(asJson<Feed>);
      const related = await guest
        .get('/albums/' + source.slug + '/related')
        .expect(200)
        .then(asJson<unknown[]>);
      expect(feed.body.data[0]).toMatchObject({ _count: { images: 0 } });
      for (const item of [detail.body, feed.body.data[0], related.body[0]]) {
        expect(item).toMatchObject({
          id: target.id,
          coverImage: null,
          imageCount: 0,
        });
        expect(JSON.stringify(item)).not.toContain(coverImageId);
      }
    },
  );

  it.each(['cover', 'candidate', 'source'])(
    'rechecks a cached recommendation after a change to its %s',
    async (change) => {
      const source = await album();
      const target = await album();
      const guest = request(app.getHttpServer() as Server);
      const related = () =>
        guest
          .get('/albums/' + source.slug + '/related')
          .expect(200)
          .then(({ body }: Json<unknown[]>) => body);
      expect(await related()).toMatchObject([
        {
          id: target.id,
          imageCount: 1,
          coverImage: { id: target.coverImageId },
        },
      ]);
      if (change === 'cover') {
        await db.image.update({
          where: { id: target.coverImageId },
          data: { uploadStatus: 'pending' },
        });
        expect(await related()).toMatchObject([
          { id: target.id, imageCount: 0, coverImage: null },
        ]);
        return;
      }
      if (change === 'candidate') {
        await db.album.update({
          where: { id: target.id },
          data: { status: 'draft' },
        });
      } else {
        await db.album.update({
          where: { id: source.id },
          data: { deleteStatus: 'deleting' },
        });
      }
      expect(await related()).toEqual([]);
    },
  );

  it.each(['', '/batch'])(
    'hides the images if an album is unpublished during the image read %s',
    async (suffix) => {
      const target = await album();
      beforePublicImages = async () => {
        await db.album.update({
          where: { id: target.id },
          data: { status: 'draft' },
        });
      };
      const guest = request(app.getHttpServer() as Server);
      const result = await guest
        .get('/images/album/' + target.id + suffix)
        .expect(200)
        .then(asJson<{ data?: unknown[] }>);
      expect(result.body.data ?? result.body).toEqual([]);
      await guest.get('/images/album/' + target.id + suffix).expect(404);
    },
  );

  it('uses only published active albums in the tag feed and for categories', async () => {
    const categoryId = 'gallery-category-wedding';
    const tag = await db.tag.create({ data: { name: 'Feed', slug: 'feed' } });
    const primary = await album();
    const fallback = await album();
    for (const a of [
      primary,
      await album('draft'),
      await album('published', 'deleting'),
    ]) {
      await db.album.update({
        where: { id: a.id },
        data: {
          tags: { create: { tagId: tag.id } },
          categories: { create: { categoryId } },
        },
      });
    }
    await album('published', 'deleted');
    const guest = request(app.getHttpServer() as Server);
    const feed = await guest
      .get('/tags/slug/feed/albums')
      .expect(200)
      .then(asJson<Feed>);
    expect(feed.body.data.map(({ id }) => id)).toEqual([
      primary.id,
      fallback.id,
    ]);
    expect(feed.body.pagination).toMatchObject({
      hasPrimary: true,
      hasMore: false,
    });
    const list = await guest
      .get('/categories')
      .expect(200)
      .then(asJson<PublicCategory[]>);
    expect(list.body.find(({ id }) => id === categoryId).hasAlbums).toBe(true);
    const detail = await guest
      .get('/categories/' + categoryId)
      .expect(200)
      .then(asJson<PublicCategory>);
    expect(detail.body.hasAlbums).toBe(true);
  });

  it('never tells visitors how many albums there are', async () => {
    const categoryId = 'gallery-category-wedding';
    await db.category.update({
      where: { id: categoryId },
      data: { showInNavigation: true },
    });
    const tag = await db.tag.create({ data: { name: 'Feed', slug: 'feed' } });
    const albums = await Promise.all(Array.from({ length: 7 }, () => album()));
    for (const { id } of albums) {
      await db.album.update({
        where: { id },
        data: {
          tags: { create: { tagId: tag.id } },
          categories: { create: { categoryId } },
        },
      });
    }
    const guest = request(app.getHttpServer() as Server);
    for (const path of [
      '/albums?limit=2',
      '/albums?sortBy=gallery&limit=2&page=1',
      '/albums?sortBy=gallery&limit=2&page=2&category=wedding',
      '/albums/filters',
      '/albums/filters?tag=feed',
      '/albums/filters?locale=en',
      '/albums/' + albums[0].slug,
      '/albums/' + albums[0].slug + '/related',
      '/categories',
      '/categories/navigation',
      '/categories/navigation?locale=en',
      '/categories/indexable',
      '/categories/slug/wedding',
      '/categories/' + categoryId,
      '/tags',
      '/tags/' + tag.id,
      '/tags/slug/feed/albums?limit=2',
    ]) {
      const { text } = await guest.get(path).expect(200);
      // Seven albums, or four pages of two. How many photos one album has is public.
      expect([path, text.match(/"\w+":[74]\b/g)]).toEqual([path, null]);
      expect([
        path,
        text.match(/"(album\w*Count|total\w*|count|_count)":(?!{"images":)/gi),
      ]).toEqual([path, null]);
    }
    await api
      .get('/categories/admin')
      .expect(200)
      .expect(({ body }: Json<AdminCategory[]>) =>
        expect(body.find(({ id }) => id === categoryId)?.albumCount).toBe(7),
      );
    await api
      .get('/albums/admin?page=1&limit=2')
      .expect(200)
      .expect(({ body }: Json<{ pagination: object }>) =>
        expect(body.pagination).toMatchObject({ total: 7, totalPages: 4 }),
      );
  });

  it('counts draft and inherited links only in the protected category list', async () => {
    const parent = await category('family');
    const child = await category('baby', parent.id);
    const { body: draft } = await api
      .post('/albums')
      .send({ title: 'Private draft', categoryIds: [child.id] })
      .expect(201)
      .then(asJson<AlbumSnapshot>);
    const guest = request(app.getHttpServer() as Server);
    const publicList = await guest
      .get('/categories')
      .expect(200)
      .then(asJson<PublicCategory[]>);
    const adminList = await api
      .get('/categories/admin')
      .expect(200)
      .then(asJson<AdminCategory[]>);
    for (const { id } of [parent, child]) {
      expect(publicList.body.find((row) => row.id === id)?.hasAlbums).toBe(
        false,
      );
      expect(adminList.body.find((row) => row.id === id)?.albumCount).toBe(1);
    }
    expect(publicList.text).not.toContain(draft.id);
    expect(await usageOf('/categories/' + parent.id)).toMatchObject({
      albumCount: 0,
      inheritedCount: 1,
    });
    expect(await usageOf('/categories/' + child.id)).toMatchObject({
      albumCount: 1,
      inheritedCount: 0,
    });
    await deleteAfterPreview('/categories/' + child.id, 409);
    await guest.get('/categories/admin').expect(401);
    role = 'staff';
    await api.get('/categories/admin').expect(403);
  });

  it('refills the gallery page if the only selected album goes private during the read', async () => {
    const visible = await album();
    const featured = await album();
    await db.album.update({
      where: { id: featured.id },
      data: { isFeatured: true },
    });
    afterGalleryCandidates = async () => {
      await db.album.update({
        where: { id: featured.id },
        data: { status: 'draft' },
      });
    };
    const page = await request(app.getHttpServer() as Server)
      .get('/albums?sortBy=gallery&limit=1&page=1')
      .expect(200)
      .then(asJson<Feed>);
    expect(page.body.data).toMatchObject([{ id: visible.id }]);
    expect(page.body.pagination).toMatchObject({
      nextCursor: null,
      hasMore: false,
    });
  });

  it('validates the normalized status before create and publish, even in a label update', async () => {
    await api
      .post('/albums')
      .send({ title: 'Invisible', status: ' published ' })
      .expect(400);
    const draft = await api
      .post('/albums')
      .send({ title: 'Draft', status: ' draft ' })
      .expect(201)
      .then(asJson<AlbumSnapshot & { status: string }>);
    expect(draft.body.status).toBe('draft');
    for (const status of [' published ', 'unknown', '', null]) {
      await api
        .patch('/albums/' + draft.body.id)
        .send({
          status,
          tagSlugs: [],
          classificationVersion: draft.body.classificationVersion,
        })
        .expect(400);
    }
    await api.get('/albums/' + draft.body.slug).expect(404);
    const ready = await album('draft');
    const result = await api
      .patch('/albums/' + ready.id)
      .send({ status: ' published ' })
      .expect(200);
    expect(result.body).toHaveProperty('publishedAt');
    expect(result.body).not.toMatchObject({ publishedAt: null });
    const deleting = await album('draft', 'deleting');
    await api.patch('/albums/' + deleting.id + '/publish').expect(409);
  });

  async function waitForBlocked(tx: Prisma.TransactionClient, count: number) {
    for (let i = 0; i < 150; i++) {
      const [row] = await tx.$queryRaw<{ waiting: number }[]>`
        SELECT count(*)::int AS waiting FROM pg_stat_activity
        WHERE datname = current_database() AND cardinality(pg_blocking_pids(pid)) > 0
      `;
      if (row.waiting >= count) return;
      await tx.$executeRaw`SELECT pg_stat_clear_snapshot()`;
      await delay(10);
    }
    throw new Error('Concurrent request did not reach the PostgreSQL lock');
  }

  async function importDraft() {
    const draft = await album('draft');
    const added = await db.image.create({
      data: {
        albumId: draft.id,
        filename: 'second.webp',
        orderIndex: 2,
        uploadStatus: 'completed',
        r2ObjectKey: 'albums/' + draft.id + '/second.webp',
      },
    });
    await db.album.update({
      where: { id: draft.id },
      data: { coverImageId: null, shootDate: new Date('2026-07-01') },
    });
    const { body } = await api
      .get('/albums/admin/' + draft.id)
      .expect(200)
      .then(asJson<AlbumSnapshot>);
    return {
      id: draft.id,
      path: '/albums/' + draft.id + '/finalize-import',
      approval: {
        title: draft.title,
        slug: draft.slug,
        shootDate: '2026-07-01',
        classificationVersion: body.classificationVersion,
        tagSlugs: [],
        categoryIds: [],
        coverImageId: added.id,
        images: [
          { id: draft.coverImageId, altText: 'First photo' },
          { id: added.id, altText: 'Second photo' },
        ],
      },
    };
  }

  it('publishes the approved cover and alt text once, including after a lost HTTP response', async () => {
    const { id, path, approval } = await importDraft();
    const send = () => api.patch(path).send(approval);
    role = 'staff';
    await send().expect(403);
    role = 'admin';
    await api
      .patch(path)
      .send({ ...approval, images: [] })
      .expect(400);
    await api
      .patch(path)
      .send({ ...approval, images: [approval.images[1], approval.images[1]] })
      .expect(400);
    const result = await send().expect(200);
    expect(result.body).toMatchObject({
      id,
      status: 'published',
      coverImageId: approval.coverImageId,
    });
    const first = await api
      .get('/albums/admin/' + id)
      .expect(200)
      .then(asJson<AlbumSnapshot & { images: unknown[] }>);
    expect(first.body.images).toMatchObject(approval.images);
    expect(first.body.classificationVersion).toBe(
      approval.classificationVersion,
    );
    await send().expect(200);
    const replay = await api.get('/albums/admin/' + id).expect(200);
    expect(replay.body).toEqual(first.body);
    await api
      .patch(path)
      .send({ ...approval, title: 'Other' })
      .expect(409);
    expect((await api.get('/albums/admin/' + id)).body).toEqual(first.body);
  });

  it('repairs only explicitly matched blank alt text without republishing a legacy album', async () => {
    const { id, path, approval } = await importDraft();
    const publishedAt = new Date('2026-07-02T05:00:00Z');
    await db.album.update({
      where: { id },
      data: {
        status: 'published',
        publishedAt,
        coverImageId: approval.coverImageId,
      },
    });
    const [first, second] = approval.images;
    await db.image.update({ where: { id: first.id }, data: { altText: '' } });
    const repair = {
      ...approval,
      expectedStatus: 'published',
      images: [
        { ...first, expectedBlankAlt: '' },
        { ...second, expectedBlankAlt: null },
      ],
    };
    type Gallery = { coverImage: { id: string }; images: { id: string }[] };
    const admin = () =>
      api
        .get('/albums/admin/' + id)
        .expect(200)
        .then(asJson<Gallery>);
    const before = await admin();
    await api.patch(path).send(approval).expect(409);
    const send = () => api.patch(path).send(repair);
    await send().expect(200);
    const after = await admin();
    expect(after.body).toMatchObject({
      publishedAt: publishedAt.toISOString(),
      status: 'published',
      images: approval.images,
    });
    expect(after.body).toEqual({
      ...before.body,
      coverImage: { ...before.body.coverImage, altText: second.altText },
      images: before.body.images.map((image, index) => ({
        ...image,
        altText: approval.images[index].altText,
      })),
    });
    await send().expect(200);
    expect((await admin()).body).toEqual(after.body);
  });

  it.each(['', ' ', null])(
    'keeps a later editor deletion when a lost published repair retries the same blank (%p)',
    async (blank) => {
      const { id, path, approval } = await importDraft();
      const [first, second] = approval.images;
      await db.album.update({
        where: { id },
        data: {
          status: 'published',
          publishedAt: new Date(),
          coverImageId: approval.coverImageId,
        },
      });
      await db.image.update({
        where: { id: first.id },
        data: { altText: blank },
      });
      const retry = () =>
        api.patch(path).send({
          ...approval,
          expectedStatus: 'published',
          images: [
            { ...first, expectedBlankAlt: blank },
            { ...second, expectedBlankAlt: null },
          ],
        });
      await retry().expect(200);
      await retry().expect(200);
      await api
        .patch('/images/' + first.id)
        .send({ altText: blank })
        .expect(200);
      const read = () => api.get('/albums/admin/' + id).expect(200);
      const edited = await read();
      expect(edited.body).toMatchObject({
        images: [{ id: first.id, altText: blank }, second],
      });
      await retry()
        .expect(409)
        .expect(({ body }) =>
          expect(body).toMatchObject({ code: 'album_import_content_changed' }),
        );
      expect((await read()).body).toEqual(edited.body);
    },
  );

  it('does not refill another caption cleared during draft alt recovery', async () => {
    const { id, path, approval } = await importDraft();
    const [first, second] = approval.images;
    await db.image.update({ where: { id: first.id }, data: { altText: '' } });
    await db.image.update({
      where: { id: second.id },
      data: { altText: second.altText },
    });
    const repair = {
      ...approval,
      expectedStatus: 'draft',
      images: [{ ...first, expectedBlankAlt: '' }, second],
    };
    const admin = () => api.get('/albums/admin/' + id).expect(200);
    expect((await admin()).body).toMatchObject({
      images: [{ altText: '' }, second],
    });
    await db.image.update({
      where: { id: second.id },
      data: { altText: null },
    });
    const edited = await admin();
    await api.patch(path).send(repair).expect(409);
    expect((await admin()).body).toEqual(edited.body);

    // A newly uploaded image is explicitly observed without a caption.
    await api
      .patch(path)
      .send({
        ...repair,
        images: [repair.images[0], { ...second, expectedBlankAlt: null }],
      })
      .expect(200);
    expect((await admin()).body).toMatchObject({
      status: 'published',
      images: approval.images,
    });
  });

  it('rejects stale legacy repairs before changing any image or publishing a draft', async () => {
    const { id, path, approval } = await importDraft();
    const [first, second] = approval.images;
    await db.image.update({ where: { id: first.id }, data: { altText: ' ' } });
    await db.image.update({
      where: { id: second.id },
      data: { altText: 'Edited' },
    });
    const repair = (expectedStatus: string, expectedBlankAlt: string | null) =>
      api.patch(path).send({
        ...approval,
        expectedStatus,
        images: [
          { ...first, expectedBlankAlt: ' ' },
          { ...second, expectedBlankAlt },
        ],
      });
    const admin = () => api.get('/albums/admin/' + id).expect(200);
    const before = await admin();
    await repair('draft', 'Edited').expect(400);
    await repair('draft', '').expect(409);
    expect((await admin()).body).toEqual(before.body);
    await db.image.update({ where: { id: second.id }, data: { altText: '' } });
    await repair('published', '').expect(409);
    await repair('draft', null).expect(409);
    await repair('draft', '').expect(200);
    expect((await admin()).body).toMatchObject({
      status: 'published',
      images: approval.images,
    });
    await repair('draft', '').expect(200);
  });

  it.each([
    'labels',
    'extra image',
    'moved image',
    'cover',
    'metadata',
    'alt text',
    'deleting',
    'scheduled',
    'upload',
  ])(
    'leaves every field untouched if the approved draft changes before finalization (%s)',
    async (change) => {
      const { id, path, approval } = await importDraft();
      const where = { id };
      const imageId = approval.images[1].id;
      switch (change) {
        case 'labels':
          await db.album.update({
            where,
            data: {
              tags: {
                create: {
                  tag: { create: { name: 'Added', slug: 'added' } },
                },
              },
            },
          });
          break;
        case 'extra image':
          await db.image.create({
            data: {
              albumId: id,
              filename: 'late.webp',
              uploadStatus: 'completed',
              r2ObjectKey: 'albums/' + id + '/late.webp',
            },
          });
          break;
        case 'moved image':
          await db.image.update({
            where: { id: imageId },
            data: { albumId: (await album()).id },
          });
          break;
        case 'cover':
          await db.album.update({
            where,
            data: { coverImageId: approval.images[0].id },
          });
          break;
        case 'metadata':
          await db.album.update({ where, data: { title: 'Edited' } });
          break;
        case 'alt text':
          await db.image.update({
            where: { id: imageId },
            data: { altText: 'Edited' },
          });
          break;
        case 'deleting':
          await db.album.update({ where, data: { deleteStatus: 'deleting' } });
          break;
        case 'scheduled':
          await db.album.update({ where, data: { status: 'scheduled' } });
          break;
        case 'upload':
          await db.imageUpload.create({
            data: {
              albumId: id,
              filename: 'pending.webp',
              contentType: 'image/webp',
              fileSize: 10,
              uploadObjectKey: randomUUID(),
              finalObjectKey: randomUUID(),
              expiresAt: new Date(Date.now() + 60000),
            },
          });
          break;
      }
      const admin = () => api.get('/albums/admin/' + id).expect(200);
      const before = await admin();
      const result = await api
        .patch(path)
        .send(approval)
        .expect(409)
        .then(asJson<{ code: string }>);
      expect(result.body.code).toMatch(/^album_/);
      expect((await admin()).body).toEqual(before.body);
      if (change === 'moved image') {
        const moved = await db.image.findUniqueOrThrow({
          where: { id: imageId },
        });
        expect(moved.altText).toBeNull();
      }
    },
  );

  function admitDraftUpload(albumId: string) {
    return app
      .get(ImagesService)
      .getUploadUrl(
        {
          albumId,
          clientRequestId: randomUUID(),
          filename: 'demo.webp',
          fileSize: 512,
          contentType: 'image/webp',
          processedSha256: 'a'.repeat(64),
          expectedAlbumStatus: 'draft',
        },
        actor,
      )
      .then(
        (result) => result.outcome,
        (error: unknown) =>
          (error as { response?: { code?: string } }).response?.code,
      );
  }

  it.each(['import', 'publish', 'with labels'])(
    'refuses upload admission if %s publishes the draft while presign waits',
    async (operation) => {
      const { id, path, approval } = await importDraft();
      if (operation !== 'import') {
        await db.album.update({
          where: { id },
          data: { coverImageId: approval.coverImageId },
        });
      }
      const publish = () =>
        (operation === 'import'
          ? api.patch(path).send(approval)
          : api.patch('/albums/' + id).send({
              status: 'published',
              ...(operation === 'with labels' && {
                tagSlugs: [],
                classificationVersion: approval.classificationVersion,
              }),
            })
        ).then((r) => r.status);
      let publication: Promise<number>;
      let admission: Promise<string>;
      await db.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'image-upload-album:' + id}, 0))`;
        publication = publish();
        await waitForBlocked(tx, 1);
        admission = admitDraftUpload(id);
        await waitForBlocked(tx, 2);
      });
      expect(await Promise.all([publication, admission])).toEqual([
        200,
        'upload_request_conflict',
      ]);
      expect(await db.imageUpload.count({ where: { albumId: id } })).toBe(0);
    },
  );

  it.each(['import', 'publish', 'with labels'])(
    'blocks %s if an upload was admitted while waiting to publish',
    async (operation) => {
      const { id, path, approval } = await importDraft();
      if (operation !== 'import') {
        await db.album.update({
          where: { id },
          data: { coverImageId: approval.coverImageId },
        });
      }
      let publication: Promise<number>;
      let admission: Promise<string>;
      await db.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'image-upload-album:' + id}, 0))`;
        admission = admitDraftUpload(id);
        await waitForBlocked(tx, 1);
        publication = (
          operation === 'import'
            ? api.patch(path).send(approval)
            : api.patch('/albums/' + id).send({
                status: 'published',
                ...(operation === 'with labels' && {
                  tagSlugs: [],
                  classificationVersion: approval.classificationVersion,
                }),
              })
        ).then((r) => r.status);
        await waitForBlocked(tx, 2);
      });
      expect(await Promise.all([admission, publication])).toEqual([
        'ready',
        409,
      ]);
      expect((await db.album.findUniqueOrThrow({ where: { id } })).status).toBe(
        'draft',
      );
    },
  );

  it('only accepts a completed cover belonging to the active album', async () => {
    const a = await album('draft');
    const path = '/albums/' + a.id + '/cover';
    const pending = await db.image.create({
      data: {
        albumId: a.id,
        filename: 'waiting.webp',
        uploadStatus: 'pending',
        r2ObjectKey: 'albums/demo/waiting.webp',
      },
    });
    await api.patch(path).send({ imageId: pending.id }).expect(400);
    await api
      .patch(path)
      .send({ imageId: (await album()).coverImageId })
      .expect(400);
    await api.patch(path).send({ imageId: a.coverImageId }).expect(200);
    await db.album.update({
      where: { id: a.id },
      data: { deleteStatus: 'deleting' },
    });
    await api.patch(path).send({ imageId: a.coverImageId }).expect(409);
  });

  it('rechecks cover ownership after waiting for a gallery move', async () => {
    const a = await album('draft');
    const b = await album('draft');
    const extra = await db.image.create({
      data: {
        albumId: a.id,
        filename: 'moving.webp',
        uploadStatus: 'completed',
        r2ObjectKey: 'albums/demo/moving.webp',
      },
    });
    let change: Promise<number>;
    await db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'album-images:' + a.id}, 0))`;
      await tx.$queryRaw`SELECT id FROM "Album" WHERE id = ${a.id} FOR UPDATE`;
      change = api
        .patch('/albums/' + a.id + '/cover')
        .send({ imageId: extra.id })
        .then((r) => r.status);
      await waitForBlocked(tx, 1);
      await tx.image.update({
        where: { id: extra.id },
        data: { albumId: b.id },
      });
    });
    expect(await change).toBe(400);
    expect(
      (await db.album.findUniqueOrThrow({ where: { id: a.id } })).coverImageId,
    ).toBe(a.coverImageId);
  });

  it('cannot claim an expired upload after a publication lock wait', async () => {
    const a = await album('draft');
    expect(await admitDraftUpload(a.id)).toBe('ready');
    const { id: uploadId } = await db.imageUpload.findFirstOrThrow({
      where: { albumId: a.id },
    });
    const expiresAt = new Date(Date.now() + 600);
    await db.imageUpload.update({
      where: { id: uploadId },
      data: { expiresAt },
    });
    let claim: Promise<number>;
    await db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'image-upload-album:' + a.id}, 0))`;
      await tx.$queryRaw`SELECT id FROM "ImageUpload" WHERE id = ${uploadId} FOR UPDATE`;
      claim = app
        .get(ImagesService)
        .confirmUpload({ uploadId }, actor)
        .then(
          () => 200,
          (error: unknown) => (error as { status?: number }).status,
        );
      await waitForBlocked(tx, 1);
      await delay(Math.max(0, expiresAt.getTime() - Date.now() + 5));
      await tx.album.update({
        where: { id: a.id },
        data: { status: 'published' },
      });
    });
    expect(await claim).toBe(400);
    expect(await db.image.count({ where: { albumId: a.id } })).toBe(1);
  });

  it('exposes only the requesting admin’s import receipts on explicit draft inspection', async () => {
    const draft = await album('draft');
    const createReceipt = (createdByAdminId: string) =>
      db.imageUpload.create({
        data: {
          albumId: draft.id,
          createdByAdminId,
          clientRequestId: randomUUID(),
          resultImageId: draft.coverImageId,
          status: 'consumed',
          filename: 'fixture.webp',
          contentType: 'image/webp',
          fileSize: 42,
          uploadObjectKey: randomUUID(),
          finalObjectKey: randomUUID(),
          expiresAt: new Date(Date.now() + 60000),
        },
      });
    const own = await createReceipt(actor);
    await createReceipt(randomUUID());
    const path = '/albums/admin/' + draft.id;
    const normal = await api
      .get(path)
      .expect(200)
      .then(asJson<AlbumSnapshot>);
    expect(normal.body).not.toHaveProperty('importUploads');
    const inspect = () => api.get(path).query({ importUploads: 'true' });
    role = 'staff';
    await inspect().expect(403);
    role = 'admin';
    const { body } = await inspect()
      .expect(200)
      .then(asJson<{ importUploads: unknown[] }>);
    expect(body.importUploads).toEqual([
      {
        id: own.id,
        clientRequestId: own.clientRequestId,
        resultImageId: draft.coverImageId,
      },
    ]);
  });

  it('keeps a draft private while an admitted upload can still complete', async () => {
    const a = await album('draft');
    const upload = await db.imageUpload.create({
      data: {
        albumId: a.id,
        filename: 'pending.webp',
        contentType: 'image/webp',
        fileSize: 10,
        uploadObjectKey: randomUUID(),
        finalObjectKey: randomUUID(),
        expiresAt: new Date(Date.now() + 60000),
      },
    });
    await api.patch('/albums/' + a.id + '/publish').expect(409);
    await api
      .patch('/albums/' + a.id)
      .send({ status: 'scheduled' })
      .expect(409);
    await db.imageUpload.update({
      where: { id: upload.id },
      data: { expiresAt: new Date(0) },
    });
    await api.patch('/albums/' + a.id + '/publish').expect(200);
  });

  it.each([
    '2026-02-29',
    '2026-04-31',
    '1900-02-29',
    '0000-01-01',
    '2026-07-01T00:00:00+07:00',
    '2026-07-01T00:00:00Z',
    ' 2026-07-01 ',
  ])(
    'rejects invalid shoot date %s on create, edit and import without rolling the day',
    async (shootDate) => {
      const { id, path, approval } = await importDraft();
      await api
        .post('/albums')
        .send({ title: 'Test date', shootDate })
        .expect(400);
      await api
        .patch('/albums/' + id)
        .send({ shootDate })
        .expect(400);
      await api
        .patch(path)
        .send({ ...approval, shootDate })
        .expect(400);
      const read = await api.get('/albums/admin/' + id).expect(200);
      expect(read.body).toMatchObject({
        status: 'draft',
        shootDate: '2026-07-01T00:00:00.000Z',
      });
    },
  );

  it('stores a valid leap day in UTC while accepting blank shoot dates only on optional fields', async () => {
    const result = await api
      .post('/albums')
      .send({ title: 'Leap year', shootDate: '2000-02-29' })
      .expect(201);
    expect(result.body).toMatchObject({
      shootDate: '2000-02-29T00:00:00.000Z',
    });
    const { path, approval } = await importDraft();
    for (const [index, shootDate] of [null, '', '   ', undefined].entries()) {
      const created = await api
        .post('/albums')
        .send({ title: 'Optional ' + index, shootDate })
        .expect(201);
      expect(created.body).toMatchObject({ shootDate: null });
      await api
        .patch(path)
        .send({ ...approval, shootDate })
        .expect(400);
    }
  });

  it.each([null, '', '   '])(
    'clears optional album fields with %p and preserves omitted values',
    async (blank: string | null) => {
      const { id } = await album('draft');
      const patch = (body: object) => api.patch('/albums/' + id).send(body);
      const read = () => api.get('/albums/admin/' + id).expect(200);
      const metadata = {
        description: 'Chụp trong studio',
        metaTitle: 'Mùa hè',
        metaDescription: 'Ánh sáng mùa hè',
        googleDriveLink: 'https://example.test/photos',
        shootDate: '2024-02-29',
      };
      await patch(metadata).expect(200);
      await patch({ title: 'Đổi tên' }).expect(200);
      const saved = { ...metadata, shootDate: '2024-02-29T00:00:00.000Z' };
      expect((await read()).body).toMatchObject(saved);
      await patch({ description: blank, shootDate: 'invalid' }).expect(400);
      expect((await read()).body).toMatchObject(saved);
      await patch({
        description: blank,
        shootDate: blank,
        metaTitle: blank,
        metaDescription: blank,
      }).expect(200);
      expect((await read()).body).toMatchObject({
        title: 'Đổi tên',
        description: null,
        shootDate: null,
        metaTitle: null,
        metaDescription: null,
        googleDriveLink: metadata.googleDriveLink,
      });
    },
  );

  it('instructs an old client to reload without replacing labels or other submitted fields', async () => {
    const a = await album();
    const result = await api
      .patch('/albums/' + a.id)
      .send({ title: 'Stale', categoryIds: ['gallery-category-wedding'] })
      .expect(409)
      .then(asJson<{ message: string }>);
    expect(result.body).toMatchObject({
      code: 'album_classification_changed',
      reason: 'version_required',
    });
    expect(result.body.message).toMatch(/tải lại/i);
    expect((await api.get('/albums/admin/' + a.id)).body).toMatchObject({
      title: a.title,
    });
  });

  it.each([
    ['tags', 'approve'],
    ['categories', 'approve'],
    ['tags', 'delete'],
    ['categories', 'delete'],
  ] as const)(
    'serializes deletion of %s with approval when %s goes first',
    async (resource, first) => {
      const a = await album();
      const { body: label } = await api
        .post('/' + resource)
        .send({ name: 'Race', slug: 'race' })
        .expect(201)
        .then(asJson<CreatedLabel>);
      await classify(resource === 'tags' ? { t0: 0.95 } : { c0: 0.95 });
      await app.get(AlbumScanWorker).runNext();
      const { body: pending } = await api
        .get(root + '/reviews')
        .expect(200)
        .then(asJson<ResultPage>);
      const approve = () =>
        api
          .post(root + '/reviews')
          .send({ ids: [pending.items[0].id], action: 'approve' })
          .then(asJson<{ approved: number }>);
      const path = '/' + resource + '/' + label.id;
      const { usageVersion } = await usageOf(path);
      const remove = () =>
        api
          .delete(path)
          .query({ usageVersion })
          .then((res) => res);
      let approval: ReturnType<typeof approve>;
      let deletion: ReturnType<typeof remove>;
      // Force the approval and deletion to queue behind the same row. Checking
      // usage outside the delete transaction would see zero links at this point.
      await db.$transaction(async (tx) => {
        if (resource === 'tags') {
          await tx.$queryRaw`SELECT id FROM "Tag" WHERE id = ${label.id} FOR UPDATE`;
        } else {
          await tx.$queryRaw`SELECT id FROM "Category" WHERE id = ${label.id} FOR UPDATE`;
        }
        if (first === 'approve') {
          approval = approve();
          await waitForBlocked(tx, 1);
          deletion = remove();
        } else {
          deletion = remove();
          await waitForBlocked(tx, 1);
          approval = approve();
        }
        await waitForBlocked(tx, 2);
      });
      const [reviewed, deleted] = await Promise.all([approval, deletion]);
      const applied = first === 'approve' ? 1 : 0;
      expect(reviewed.status).toBe(200);
      expect(reviewed.body.approved).toBe(applied);
      expect(deleted.status).toBe(applied ? 409 : 200);
      const current = await api
        .get('/albums/admin/' + a.id)
        .expect(200)
        .then(asJson<AdminAlbum>);
      expect(current.body[resource]).toHaveLength(applied);
    },
  );

  async function category(slug: string, parentId?: string) {
    return db.category.create({ data: { name: slug, slug, parentId } });
  }

  async function categorized(...categoryIds: string[]) {
    const a = await album();
    const snapshot = await api
      .get('/albums/admin/' + a.id)
      .expect(200)
      .then(asJson<AlbumSnapshot>);
    const result = await api
      .patch('/albums/' + a.id)
      .send({
        categoryIds,
        classificationVersion: snapshot.body.classificationVersion,
      })
      .expect(200);
    return result.body as AdminAlbum & {
      id: string;
      classificationVersion: string;
    };
  }

  async function links(id: string) {
    const { body } = await api
      .get('/albums/admin/' + id)
      .expect(200)
      .then(asJson<AdminAlbum>);
    return body.categories.map((c) => [c.slug, c.source, c.depth]);
  }

  it('keeps the original main category when an editor adds another one', async () => {
    const parent = await category('main-parent');
    const wedding = await category('main-wedding', parent.id);
    const beauty = await category('main-beauty');
    const a = await categorized(wedding.id);
    const { slug } = await db.album.findUniqueOrThrow({ where: { id: a.id } });
    await db.albumCategory.updateMany({
      where: { albumId: a.id },
      data: { createdAt: new Date('2026-01-01') },
    });
    const edit = async (...categoryIds: string[]) => {
      const { body: current } = await api
        .get('/albums/admin/' + a.id)
        .expect(200)
        .then(asJson<AlbumSnapshot>);
      await api
        .patch('/albums/' + a.id)
        .send({
          categoryIds,
          classificationVersion: current.classificationVersion,
        })
        .expect(200);
      const { body } = await api
        .get('/albums/' + slug)
        .expect(200)
        .then(asJson<{ primaryCategory: { slug: string } }>);
      return body.primaryCategory.slug;
    };
    expect(await edit(beauty.id, wedding.id)).toBe('main-wedding');
    expect(await links(a.id)).toEqual([
      ['main-beauty', 'manual', 0],
      ['main-wedding', 'manual', 0],
      ['main-parent', 'parent', 1],
    ]);
    expect(await edit(beauty.id)).toBe('main-beauty');
    expect(await links(a.id)).toEqual([['main-beauty', 'manual', 0]]);
  });

  it('rebuilds every descendant path on reparent and detach while retaining direct choices', async () => {
    const top = await category('top');
    const old = await category('old', top.id);
    const next = await category('next');
    const branch = await category('branch', old.id);
    const leaf = await category('leaf', branch.id);
    const a = await categorized(leaf.id, top.id);
    const move = (parentId: string | null) =>
      api.patch('/categories/' + branch.id).send({ parentId });
    await move(leaf.id).expect(400);
    await move(next.id).expect(200);
    expect(await links(a.id)).toEqual([
      ['leaf', 'manual', 0],
      ['top', 'manual', 0],
      ['branch', 'parent', 1],
      ['next', 'parent', 2],
    ]);
    await api
      .patch('/albums/' + a.id)
      .send({
        categoryIds: [old.id],
        classificationVersion: a.classificationVersion,
      })
      .expect(409);
    const eligible = await api
      .get(root + '/candidates')
      .query({
        categoryId: old.id,
        includeTotal: 'true',
      })
      .expect(200)
      .then(asJson<ResultPage>);
    expect(eligible.body.total).toBe(1);
    await move(null).expect(200);
    expect(await links(a.id)).toEqual([
      ['leaf', 'manual', 0],
      ['top', 'manual', 0],
      ['branch', 'parent', 1],
    ]);
  });

  type Usage = {
    labelName: string;
    usageVersion: string;
    albumCount: number;
    albums: { id: string }[];
  };

  async function usageOf(path: string) {
    return api
      .get(path + '/usage')
      .expect(200)
      .then(({ body }: Json<Usage>) => body);
  }

  async function deleteAfterPreview(path: string, status = 200) {
    const { usageVersion } = await usageOf(path);
    await api.delete(path).query({ usageVersion }).expect(status);
  }

  it.each(['tags', 'categories'])(
    'requires a fresh preview to delete an unused renamed label in %s',
    async (resource) => {
      const { body } = await api
        .post('/' + resource)
        .send({ name: 'Light', slug: 'light' })
        .expect(201)
        .then(asJson<CreatedLabel>);
      const path = '/' + resource + '/' + body.id;
      const { usageVersion } = await usageOf(path);
      await api.patch(path).send({ name: 'Moonlight' }).expect(200);
      await api.delete(path).query({ usageVersion }).expect(409);
      await api.delete(path).expect(409);
      await api.delete(path).query({ usageVersion: 'bad' }).expect(400);
      expect(await usageOf(path)).toMatchObject({ labelName: 'Moonlight' });
      await deleteAfterPreview(path);
      await api.get(path + '/usage').expect(404);
    },
  );

  it.each(['tags', 'categories'])(
    'denies and audits staff access to %s previews and bulk removal',
    async (resource) => {
      const path = '/' + resource + '/private';
      role = 'staff';
      await api.get(path + '/usage').expect(403);
      await api
        .post(path + '/bulk-remove')
        .send({})
        .expect(403);
      expect(events).toMatchObject([
        { actorId: actor, result: 'denied' },
        { actorId: actor, result: 'denied' },
      ]);
    },
  );

  it.each(['tags', 'categories'])(
    'requires new confirmation for bulk removal of %s after an approval or a same-count swap',
    async (resource) => {
      const original = await album();
      const next = await album();
      const { body: label } = await api
        .post('/' + resource)
        .send({ name: 'Light', slug: 'light' })
        .expect(201)
        .then(asJson<CreatedLabel>);
      const path = '/' + resource + '/' + label.id;
      const assign = async (id: string, add: boolean) => {
        const { body } = await api
          .get('/albums/admin/' + id)
          .expect(200)
          .then(asJson<AlbumSnapshot>);
        const fields =
          resource === 'tags'
            ? { tagSlugs: add ? ['light'] : [] }
            : { categoryIds: add ? [label.id] : [] };
        await api
          .patch('/albums/' + id)
          .send({
            ...fields,
            classificationVersion: body.classificationVersion,
          })
          .expect(200);
      };
      await assign(original.id, true);
      const before = await usageOf(path);
      expect(before.albumCount).toBe(1);
      await classify(resource === 'tags' ? { t0: 0.95 } : { c0: 0.95 });
      await app.get(AlbumScanWorker).runNext();
      const { body: pending } = await api
        .get(root + '/reviews')
        .expect(200)
        .then(asJson<ResultPage>);
      expect(pending.items).toHaveLength(1);
      await api
        .post(root + '/reviews')
        .send({ ids: [pending.items[0].id], action: 'approve' })
        .expect(200)
        .expect({ approved: 1, dismissed: 0, skipped: 0 });

      const remove = (usageVersion?: string) =>
        api.post(path + '/bulk-remove').send({ usageVersion });
      await remove(before.usageVersion).expect(409);
      expect((await usageOf(path)).albumCount).toBe(2);
      await assign(original.id, false);
      await remove(before.usageVersion).expect(409);
      await remove().expect(409);
      await remove('invalid').expect(400);
      const current = await usageOf(path);
      expect(current.albums.map(({ id }) => id)).toEqual([next.id]);
      expect(current.usageVersion).not.toBe(before.usageVersion);
      await remove(current.usageVersion).expect(201);
      expect((await usageOf(path)).albumCount).toBe(0);
    },
  );

  it('binds backfill additions to the approved tag IDs and keeps existing links', async () => {
    const a = await album();
    const create = async (name: string, slug: string) =>
      api
        .post('/tags')
        .send({ name, slug })
        .expect(201)
        .then(({ body }: Json<CreatedLabel>) => body.id);
    const keep = await create('Studio', 'studio');
    const planned = await create('Light', 'light');
    const current = async () =>
      api
        .get('/albums/admin/' + a.id)
        .expect(200)
        .then(({ body }: Json<AlbumSnapshot>) => body);
    const patch = (body: object) => api.patch('/albums/' + a.id).send(body);
    await patch({
      classificationVersion: (await current()).classificationVersion,
      tagSlugs: ['studio'],
    }).expect(200);
    const before = await usageOf('/tags/' + keep);
    const { classificationVersion } = await current();
    const addition = { id: planned, slug: 'light' };
    const apply = (addTags: object[]) =>
      patch({ classificationVersion, addTags });
    await api
      .patch('/tags/' + planned)
      .send({ slug: 'moonlight' })
      .expect(200);
    const replacement = await create('Other', 'light');
    await apply([addition]).expect(409);
    expect((await current()).classificationVersion).toBe(classificationVersion);
    expect((await usageOf('/tags/' + replacement)).albumCount).toBe(0);
    expect((await usageOf('/tags/' + planned)).albumCount).toBe(0);

    const approved = { id: replacement, slug: 'light' };
    await apply([approved, addition]).expect(400);
    await apply([approved, approved]).expect(400);
    await apply([{ slug: 'light' }]).expect(400);
    await patch({
      classificationVersion,
      addTags: [approved],
      tagSlugs: [],
    }).expect(400);
    await patch({ addTags: [approved] }).expect(409);
    await apply([approved]).expect(200);
    expect(await usageOf('/tags/' + keep)).toEqual(before);
    expect((await usageOf('/tags/' + replacement)).albumCount).toBe(1);
  });

  it('rechecks the tag ID when the slug changes during the backfill write', async () => {
    const a = await album();
    const tag = await db.tag.create({ data: { name: 'Light', slug: 'light' } });
    const { body } = await api
      .get('/albums/admin/' + a.id)
      .expect(200)
      .then(asJson<AlbumSnapshot>);
    let pending: Promise<request.Response>;
    await db.$transaction(async (tx) => {
      await tx.tag.update({
        where: { id: tag.id },
        data: { slug: 'moonlight' },
      });
      await tx.tag.create({ data: { name: 'Replacement', slug: tag.slug } });
      pending = api
        .patch('/albums/' + a.id)
        .send({
          classificationVersion: body.classificationVersion,
          addTags: [{ id: tag.id, slug: tag.slug }],
        })
        .then((response) => response);
      await waitForBlocked(tx, 1);
    });
    expect(await pending).toMatchObject({
      status: 409,
      body: {
        code: 'album_classification_changed',
        reason: 'tag_identity_changed',
      },
    });
    await api
      .get('/albums/admin/' + a.id)
      .expect(200)
      .expect(({ body }) => expect(body).toMatchObject({ tags: [] }));
  });

  it('rejects a lost backfill replay after the editor returns to an empty album', async () => {
    const a = await album();
    // Simulate the first write after upgrading an unclassified legacy album.
    await db.album.update({
      where: { id: a.id },
      data: { classificationRevision: null },
    });
    await api.post('/tags').send({ name: 'Light', slug: 'light' }).expect(201);
    const { body: empty } = await api
      .get('/albums/admin/' + a.id)
      .expect(200)
      .then(asJson<AlbumSnapshot>);
    expect(empty.classificationVersion).toBe(
      '643d5437104296e21d906ecb15b2c96ad278f20cfc4af53b12bb6069bd853726',
    );
    const patch = (snapshot: AlbumSnapshot, tagSlugs: string[]) =>
      api.patch('/albums/' + a.id).send({
        classificationVersion: snapshot.classificationVersion,
        tagSlugs,
      });
    const { body: tagged } = await patch(empty, ['light'])
      .expect(200)
      .then(asJson<AlbumSnapshot>);
    await patch(tagged, []).expect(200);
    await patch(empty, ['light']).expect(409);
    await api
      .get('/albums/admin/' + a.id)
      .expect(200)
      .expect(({ body }) => expect(body).toMatchObject({ tags: [] }));
  });

  it.each(['tags', 'categories'])(
    'protects a fresh approval of the same %s link and a renamed label from an old confirmation',
    async (resource) => {
      const a = await album();
      const { body: label } = await api
        .post('/' + resource)
        .send({ name: 'Light', slug: 'light' })
        .expect(201)
        .then(asJson<CreatedLabel>);
      const path = '/' + resource + '/' + label.id;
      const remove = (preview: Usage) =>
        api
          .post(path + '/bulk-remove')
          .send({ usageVersion: preview.usageVersion });
      const { body: initial } = await api
        .get('/albums/admin/' + a.id)
        .expect(200)
        .then(asJson<AlbumSnapshot>);
      const { body: stale } = await api
        .patch('/albums/' + a.id)
        .send({
          classificationVersion: initial.classificationVersion,
          ...(resource === 'tags'
            ? { tagSlugs: ['light'] }
            : { categoryIds: [label.id] }),
        })
        .expect(200)
        .then(asJson<AlbumSnapshot>);
      const original = await usageOf(path);
      await remove(original).expect(201);
      await classify(resource === 'tags' ? { t0: 0.97 } : { c0: 0.97 });
      await app.get(AlbumScanWorker).runNext();
      const { body: pending } = await api
        .get(root + '/reviews')
        .expect(200)
        .then(asJson<ResultPage>);
      await api
        .post(root + '/reviews')
        .send({ ids: pending.items.map(({ id }) => id), action: 'approve' })
        .expect(200)
        .expect({ approved: 1, dismissed: 0, skipped: 0 });
      const approved = await usageOf(path);
      expect(approved.albums).toEqual(original.albums);
      await remove(original).expect(409);
      await api
        .patch('/albums/' + a.id)
        .send({
          classificationVersion: stale.classificationVersion,
          ...(resource === 'tags' ? { tagSlugs: [] } : { categoryIds: [] }),
        })
        .expect(409);
      await api.patch(path).send({ name: 'Moonlight' }).expect(200);
      await remove(approved).expect(409);
      const renamed = await usageOf(path);
      expect(renamed).toMatchObject({ labelName: 'Moonlight', albumCount: 1 });
      expect((await usageOf(path)).usageVersion).toBe(renamed.usageVersion);
      await remove(renamed).expect(201);
      expect((await usageOf(path)).albumCount).toBe(0);
    },
  );

  it('bulk removal affects only direct links and recomputes the shortest surviving inherited path', async () => {
    const p = await category('parent');
    const c = await category('child', p.id);
    const leaf = await category('leaf', c.id);
    const sibling = await category('sibling', p.id);
    const direct = await categorized(p.id);
    const inherited = await categorized(leaf.id, sibling.id);
    const both = await categorized(c.id, p.id);
    const usage = () =>
      api
        .get('/categories/' + p.id + '/usage')
        .expect(200)
        .then(({ body }: Json<{ albumCount: number }>) => body);
    const remove = async (id: string) => {
      const path = '/categories/' + id;
      const { usageVersion } = await usageOf(path);
      return api
        .post(path + '/bulk-remove')
        .send({ usageVersion })
        .expect(201)
        .then(({ body }: Json<{ removed: number }>) => body.removed);
    };
    expect((await usage()).albumCount).toBe(2);
    expect(await remove(p.id)).toBe(2);
    expect(await links(direct.id)).toEqual([]);
    expect(await links(both.id)).toEqual([
      ['child', 'manual', 0],
      ['parent', 'parent', 1],
    ]);
    expect(await usage()).toMatchObject({
      albumCount: 0,
      inheritedCount: 2,
      childrenCount: 2,
      isUsed: true,
    });
    expect(await remove(p.id)).toBe(0);
    expect(await remove(sibling.id)).toBe(1);
    expect(await links(inherited.id)).toEqual([
      ['leaf', 'manual', 0],
      ['child', 'parent', 1],
      ['parent', 'parent', 2],
    ]);
    expect(await remove(leaf.id)).toBe(1);
    expect(await links(inherited.id)).toEqual([]);
    expect(await remove(c.id)).toBe(1);
    expect(await links(both.id)).toEqual([]);
    for (const item of [leaf, c, sibling])
      await deleteAfterPreview('/categories/' + item.id);
    expect(await usage()).toMatchObject({
      isUsed: false,
      albumCount: 0,
      inheritedCount: 0,
    });
    await deleteAfterPreview('/categories/' + p.id);
  });

  it.each(['start assignment', 'start reparent'])(
    'uses the final tree for a concurrent category assignment and move (%s)',
    async (first) => {
      const old = await category('previous');
      const next = await category('next');
      const leaf = await category('leaf', old.id);
      const a = await categorized();
      const assign = () =>
        api
          .patch('/albums/' + a.id)
          .send({
            categoryIds: [leaf.id],
            classificationVersion: a.classificationVersion,
          })
          .then((r) => r.status);
      const move = () =>
        api
          .patch('/categories/' + leaf.id)
          .send({ parentId: next.id })
          .then((r) => r.status);
      let assignment: Promise<number>;
      let reparent: Promise<number>;
      await db.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM "Category" WHERE id = ${leaf.id} FOR UPDATE`;
        if (first === 'start assignment') {
          assignment = assign();
          await waitForBlocked(tx, 1);
          reparent = move();
        } else {
          reparent = move();
          await waitForBlocked(tx, 1);
          assignment = assign();
        }
        await waitForBlocked(tx, 2);
      });
      expect(await Promise.all([assignment, reparent])).toEqual([200, 200]);
      expect(await links(a.id)).toEqual([
        ['leaf', 'manual', 0],
        ['next', 'parent', 1],
      ]);
    },
  );

  it('refuses a cycle if two parent changes arrive at the same time', async () => {
    const a = await category('a');
    const b = await category('b');
    const attempts = await Promise.all([
      api.patch('/categories/' + a.id).send({ parentId: b.id }),
      api.patch('/categories/' + b.id).send({ parentId: a.id }),
    ]);
    expect(attempts.map((r) => r.status).sort()).toEqual([200, 400]);
  });

  it('accepts the seeded gallery categories for count, preview, scan and approval', async () => {
    const a = await album();
    const { body: categories } = await api
      .get('/categories')
      .expect(200)
      .then(asJson<{ id: string }[]>);
    const seeded = categories.filter(({ id }) =>
      id.startsWith('gallery-category-'),
    );
    expect(seeded).toHaveLength(20);
    for (const { id: categoryId } of seeded) {
      await api
        .get(root + '/candidates')
        .query({ categoryId, includeTotal: 'true' })
        .expect(200)
        .expect(({ body }: Json<ResultPage>) => expect(body.total).toBe(1));
    }
    const target = { categoryId: 'gallery-category-wedding' };
    await classify({ c0: 0.92 });
    await api
      .post('/albums/admin/' + a.id + '/ai-suggestions')
      .send(target)
      .expect(200)
      .expect(({ body }: Json<AdminAlbum>) =>
        expect(body.categories).toMatchObject([{ slug: 'wedding' }]),
      );
    await api
      .post(root + '/scans')
      .send(target)
      .expect(201);
    await app.get(AlbumScanWorker).runNext();
    const { body } = await api
      .get(root + '/reviews')
      .expect(200)
      .then(asJson<ResultPage>);
    await api
      .post(root + '/reviews')
      .send({ action: 'approve', ids: [body.items[0].id] })
      .expect(200)
      .expect({ approved: 1, dismissed: 0, skipped: 0 });
    await api
      .get('/albums/admin/' + a.id)
      .expect(200)
      .expect(({ body }: Json<AdminAlbum>) =>
        expect(body.categories).toMatchObject([
          { slug: 'wedding', source: 'manual' },
        ]),
      );
    for (const categoryId of [
      null,
      '',
      ' ',
      ['gallery-category-wedding'],
      'bad/id',
      'x'.repeat(256),
    ]) {
      await api
        .post(root + '/scans')
        .send({ categoryId })
        .expect(400);
    }
  });

  it('rejects stale label replacements after review and allows independent metadata and views', async () => {
    const a = await album();
    const detail = async () =>
      (
        await api
          .get('/albums/admin/slug/' + a.slug)
          .expect(200)
          .then(
            asJson<
              AdminAlbum & {
                classificationVersion: string;
                description: string;
              }
            >,
          )
      ).body;
    const patch = (data: object) => api.patch('/albums/' + a.id).send(data);
    const initial = await detail();
    await classify({ t0: 0.94 });
    await api.post('/tags').send({ name: 'Hoa', slug: 'hoa' }).expect(201);
    await app.get(AlbumScanWorker).runNext();
    await classify({ c0: 0.92 });
    await api
      .post(root + '/scans')
      .send({ categoryId: 'gallery-category-beauty' })
      .expect(201);
    await app.get(AlbumScanWorker).runNext();
    const { body } = await api
      .get(root + '/reviews')
      .expect(200)
      .then(asJson<ResultPage>);
    await api
      .post(root + '/reviews')
      .send({ action: 'approve', ids: body.items.map((row) => row.id) })
      .expect(200)
      .expect({ approved: 2, dismissed: 0, skipped: 0 });

    await patch({ description: 'Chỉ sửa mô tả' }).expect(200);
    for (const data of [
      { tagSlugs: [] },
      {
        categoryIds: [],
        classificationVersion: initial.classificationVersion,
        status: 'published',
      },
    ]) {
      await patch({ ...data, description: 'Stale' })
        .expect(409)
        .expect(({ body }: Json<{ code: string }>) =>
          expect(body.code).toBe('album_classification_changed'),
        );
    }
    const current = await detail();
    expect(current.description).toBe('Chỉ sửa mô tả');
    expect(current.tags).toMatchObject([{ tag: { slug: 'hoa' } }]);
    expect(current.categories.map((c) => c.slug)).toEqual(['beauty', 'nu']);
    expect(current.classificationVersion).not.toEqual(
      initial.classificationVersion,
    );
    await api.post('/albums/' + a.slug + '/view').expect(201);
    await patch({
      tagSlugs: [],
      classificationVersion: current.classificationVersion,
    }).expect(200);
    const after = await detail();
    expect(after.tags).toHaveLength(0);
    expect(after.categories).toHaveLength(2);
    expect(after.classificationVersion).not.toEqual(
      current.classificationVersion,
    );
    await patch({
      categoryIds: ['gallery-category-wedding'],
      classificationVersion: current.classificationVersion,
    }).expect(409);
  });

  it.each(['draft', 'cover replacement'] as const)(
    'starts a new retry budget after a %s during backoff',
    async (change) => {
      const albums = [await album(), await album()].sort((a, b) =>
        a.id.localeCompare(b.id),
      );
      const [a, b] = albums;
      await api.post('/tags').send({ name: 'Đêm', slug: 'dem' }).expect(201);
      const worker = app.get(AlbumScanWorker);
      const advance = () =>
        db.albumScan.updateMany({ data: { availableAt: new Date(0) } });
      for (let i = 0; i < 2; i++) {
        http.mockResolvedValueOnce(new Response(null, { status: 502 }));
        expect(await worker.runNext()).toBe(true);
        await advance();
      }
      if (change === 'draft')
        await db.album.update({
          where: { id: a.id },
          data: { status: 'draft' },
        });
      else
        await db.image.update({
          where: { id: a.coverImageId },
          data: { r2ObjectKey: 'albums/replaced.webp' },
        });
      http.mockResolvedValueOnce(new Response(null, { status: 502 }));
      await worker.runNext();
      await api
        .get(root + '/scans')
        .expect(200)
        .expect(({ body }: Json<ResultPage>) => {
          expect(body.items).toMatchObject([
            { status: 'running', processed: 0, skipped: 0, lastError: 'cover' },
          ]);
        });
      await advance();
      await classify({ t0: 0.92 });
      await worker.runNext();
      await api
        .get(root + '/reviews')
        .expect(200)
        .expect(({ body }: Json<ResultPage>) => {
          expect(body.items).toMatchObject([
            { album: { id: change === 'draft' ? b.id : a.id } },
          ]);
        });
    },
  );

  it.each(['UTC', 'Asia/Ho_Chi_Minh', 'America/New_York'])(
    'honors lease and retry times in a %s session',
    async (zone) => {
      await album();
      await api.post('/tags').send({ name: 'Nắng', slug: 'nang' }).expect(201);
      // Pin this worker to one session without changing the pool used by the HTTP tests.
      const client = new PrismaService({
        datasourceUrl: database.url + '?connection_limit=1',
      });
      try {
        await client.$queryRaw`SELECT set_config('TimeZone', ${zone}, false)`;
        const worker = new AlbumScanWorker(
          client,
          new ConfigService(config),
          app.get(AlbumSuggestionsService),
        );
        http.mockResolvedValueOnce(new Response(null, { status: 502 }));
        expect(await worker.runNext()).toBe(true);
        expect(await worker.runNext()).toBe(false);
        await api
          .get(root + '/scans')
          .expect(200)
          .expect(({ body }: Json<ResultPage>) => {
            expect(body.items).toMatchObject([
              { status: 'running', lastError: 'cover', processed: 0 },
            ]);
          });
        await db.albumScan.updateMany({ data: { availableAt: new Date(0) } });
        await classify({ t0: 0.91 });
        expect(await worker.runNext()).toBe(true);
        await api
          .get(root + '/reviews')
          .expect(200)
          .expect(({ body }: Json<ResultPage>) => {
            expect(body.total).toBe(1);
          });
      } finally {
        await client.$disconnect();
      }
    },
  );

  it.each([
    ['primary', 200],
    ['primary', 403],
    ['backup', 400],
    ['backup', 403],
  ] as const)(
    'skips only the cover refused by the %s on HTTP %i and continues automatically',
    async (provider, status) => {
      const albums = [await album(), await album()].sort((a, b) =>
        a.id.localeCompare(b.id),
      );
      await api
        .post('/tags')
        .send({ name: 'Buổi sáng', slug: 'buoi-sang' })
        .expect(201);
      await classify({ t0: 0.92 });
      const normal = http.getMockImplementation();
      const sent: string[] = [];
      http.mockImplementation(async (url, options) => {
        if (typeof url === 'string' && url.startsWith('https://thumbs.'))
          return normal(url, options);
        const isLuna = url === 'http://omniroute:20128/v1/responses';
        sent.push(isLuna ? 'luna' : 'clef');
        if (sent.length === 1)
          return provider === 'primary'
            ? Response.json(
                {
                  output: [{ type: 'message', content: [{ type: 'refusal' }] }],
                },
                { status },
              )
            : new Response(null, { status: 429 });
        if (!isLuna)
          return Response.json(
            { errors: [{ code: 'content_policy_violation' }] },
            { status },
          );
        return normal(url, options);
      });
      const worker = app.get(AlbumScanWorker);
      await worker.runNext();
      expect(await worker.runNext()).toBe(true);
      expect(sent).toEqual(
        provider === 'primary' ? ['luna', 'luna'] : ['luna', 'clef', 'luna'],
      );
      await api
        .get(root + '/scans')
        .expect(200)
        .expect(({ body }: Json<ResultPage>) => {
          expect(body.items).toMatchObject([
            { status: 'completed', skipped: 1, processed: 2, pendingCount: 1 },
          ]);
        });
      await api
        .get(root + '/reviews')
        .expect(200)
        .expect(({ body }: Json<ResultPage>) => {
          expect(body.items).toMatchObject([{ album: { id: albums[1].id } }]);
        });
    },
  );

  it('stops at the current cover on a wrapped credentials error', async () => {
    await album();
    await album();
    await api.post('/tags').send({ name: 'Nắng', slug: 'nang' }).expect(201);
    await classify({ t0: 0.94 });
    const normal = http.getMockImplementation();
    http.mockImplementation(async (url, options) =>
      url === 'http://omniroute:20128/v1/responses'
        ? Response.json({ error: { code: 'invalid_api_key' } }, { status: 502 })
        : normal(url, options),
    );
    const worker = app.get(AlbumScanWorker);
    await worker.runNext();
    expect(await worker.runNext()).toBe(false);
    await api
      .get(root + '/scans')
      .expect(200)
      .expect(({ body }: Json<ResultPage>) => {
        expect(body.items).toMatchObject([
          { status: 'failed', skipped: 0, processed: 0, lastError: 'rejected' },
        ]);
      });
    expect(http).toHaveBeenCalledTimes(2);
  });

  it.each(['approve', 'dismiss'] as const)(
    'audits a bulk %s with only verified actor, identifiers and results',
    async (action) => {
      const a = await album();
      const { body: tag } = await api
        .post('/tags')
        .send({ name: 'Nắng', slug: 'nang' })
        .expect(201)
        .then(asJson<CreatedLabel>);
      const worker = app.get(AlbumScanWorker);
      await classify({ t0: 0.93 });
      await worker.runNext();
      await api
        .post(root + '/scans')
        .send({ categoryId: 'gallery-category-wedding' })
        .expect(201);
      await classify({ c0: 0.99 });
      await worker.runNext();
      const {
        body: { items },
      } = await api
        .get(root + '/reviews')
        .expect(200)
        .then(asJson<ResultPage>);
      const ids = [...items.map((row) => row.id), randomUUID()];
      const counts = {
        approved: action === 'approve' ? 2 : 0,
        dismissed: action === 'dismiss' ? 2 : 0,
        skipped: 1,
      };
      const requestId = randomUUID();
      await api
        .post(root + '/reviews')
        .set('X-Request-Id', requestId)
        .send({ action, ids })
        .expect(200)
        .expect(counts);
      const audit = events.filter((e) => e.requestId === requestId);
      expect(audit).toHaveLength(1);
      expect(audit[0]).toMatchObject({
        actorId: actor,
        action: 'album_suggestion.' + action,
        result: 'success',
        resourceType: 'album_suggestion',
        metadata: { ...counts, requestedIds: ids },
      });
      expect(audit[0].metadata.targets).toHaveLength(2);
      expect(audit[0].metadata.targets).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            albumId: a.id,
            tagId: tag.id,
            scanId: tag.aiScan.id,
          }),
          expect.objectContaining({
            albumId: a.id,
            categoryId: 'gallery-category-wedding',
          }),
        ]),
      );
      expect(JSON.stringify(audit)).not.toMatch(
        /Ảnh cũ|Nắng|albums\/|coverKey|Bearer |eyJhbGci|https?:|thumbnail|score/,
      );
    },
  );

  it('correlates manual scan actions and excludes rejected requests from successful decisions', async () => {
    const categoryId = 'gallery-category-wedding';
    const { body: scan } = await api
      .post(root + '/scans')
      .send({ categoryId })
      .expect(201)
      .then(asJson<{ id: string }>);
    await api.post(root + '/scans/' + scan.id + '/pause').expect(200);
    await api.post(root + '/scans/' + scan.id + '/resume').expect(200);
    await api.post(root + '/scans/' + scan.id + '/resume').expect(409);
    await api
      .post(root + '/reviews')
      .send({ action: 'approve', ids: [randomUUID()], actorId: 'unverified' })
      .expect(400);
    role = 'staff';
    await api
      .post(root + '/reviews')
      .send({ action: 'dismiss', ids: [randomUUID()] })
      .expect(403);
    expect(events).toMatchObject([
      {
        action: 'album_scan.start',
        resourceId: scan.id,
        resourceType: 'album_scan',
        metadata: { categoryId },
        result: 'success',
      },
      { action: 'album_scan.pause', resourceId: scan.id, result: 'success' },
      { action: 'album_scan.resume', resourceId: scan.id, result: 'success' },
      {
        action: 'album_scan.resume',
        resourceId: scan.id,
        result: 'failed',
        metadata: { status: 409 },
      },
      { actorId: actor, result: 'failed', metadata: { status: 400 } },
      { actorId: actor, result: 'denied' },
    ]);
    for (const event of events) {
      expect(event).toMatchObject({ actorKind: 'user', actorId: actor });
    }
    expect(JSON.stringify(events)).not.toMatch(/unverified|Bearer |eyJhbGci/);
  });

  it('does not attribute unauthenticated requests to a supplied actor', async () => {
    await request(app.getHttpServer() as Server)
      .post(root + '/reviews')
      .send({ actorId: actor })
      .expect(401);
    expect(events).toMatchObject([{ result: 'denied', actorId: null }]);
  });

  it('records a single effective decision for competing approval and dismissal', async () => {
    await album();
    await api.post('/tags').send({ name: 'Nắng', slug: 'nang' }).expect(201);
    await classify({ t0: 0.95 });
    await app.get(AlbumScanWorker).runNext();
    const {
      body: {
        items: [{ id }],
      },
    } = await api
      .get(root + '/reviews')
      .expect(200)
      .then(asJson<ResultPage>);
    events.length = 0;
    await Promise.all(
      ['approve', 'dismiss'].map((action) =>
        api
          .post(root + '/reviews')
          .send({ action, ids: [id] })
          .expect(200),
      ),
    );
    expect(events).toHaveLength(2);
    const skipped = events.find((event) => event.metadata.skipped === 1);
    expect(skipped).toMatchObject({
      resourceId: id,
      metadata: { targets: [] },
    });
    const applied = events.find((event) => event.metadata.skipped === 0);
    expect(applied).toMatchObject({
      resourceId: id,
      metadata: { targets: [{ suggestionId: id }] },
    });
    expect(await db.albumTag.count()).toBe(
      applied.action === 'album_suggestion.approve' ? 1 : 0,
    );
  });

  it.each(['child first', 'parent first', 'together', 'concurrently'])(
    'keeps both approved parent and child as direct categories (%s)',
    async (order) => {
      const a = await album();
      const top = await db.category.create({
        data: { name: 'Top', slug: 'top' },
      });
      const create = async (slug: string, parentId: string) => {
        const { body } = await api
          .post('/categories')
          .send({ name: slug, slug, parentId })
          .expect(201)
          .then(asJson<CreatedLabel>);
        await app.get(AlbumScanWorker).runNext();
        const {
          body: { items },
        } = await api
          .get(root + '/reviews')
          .query({ scanId: body.aiScan.id })
          .expect(200)
          .then(asJson<ResultPage>);
        expect(items).toHaveLength(1);
        return { id: body.id, suggestion: items[0].id };
      };
      await classify({ c0: 0.95 });
      const parent = await create('parent', top.id);
      const child = await create('child', parent.id);
      const approve = (...ids: string[]) =>
        api
          .post(root + '/reviews')
          .send({ action: 'approve', ids })
          .expect(200)
          .expect({ approved: ids.length, dismissed: 0, skipped: 0 });
      if (order === 'together')
        await approve(child.suggestion, parent.suggestion);
      else if (order === 'concurrently')
        await Promise.all([
          approve(child.suggestion),
          approve(parent.suggestion),
        ]);
      else if (order === 'parent first') {
        await approve(parent.suggestion);
        await approve(child.suggestion);
      } else {
        await approve(child.suggestion);
        // Existing suggestions may be explicitly approved. A fresh scan should not propose inherited links.
        await api
          .get(root + '/candidates')
          .query({ categoryId: parent.id, includeTotal: 'true' })
          .expect(200)
          .expect(({ body }: Json<ResultPage>) => expect(body.total).toBe(0));
        await api
          .get(root + '/reviews')
          .expect(200)
          .expect(({ body }: Json<ResultPage>) =>
            expect(body.items).toMatchObject([
              { id: parent.suggestion, stale: false },
            ]),
          );
        await approve(parent.suggestion);
      }
      const read = async () =>
        (
          await api
            .get('/albums/admin/' + a.id)
            .expect(200)
            .then(asJson<AdminAlbum & { classificationVersion: string }>)
        ).body;
      const links = ({ categories }: AdminAlbum) =>
        categories
          .map(({ slug, source, depth }) => [slug, source, depth])
          .sort();
      const current = await read();
      expect(links(current)).toEqual([
        ['child', 'manual', 0],
        ['parent', 'manual', 0],
        ['top', 'parent', 1],
      ]);
      await api
        .patch('/albums/' + a.id)
        .send({
          categoryIds: [parent.id],
          classificationVersion: current.classificationVersion,
        })
        .expect(200);
      expect(links(await read())).toEqual([
        ['parent', 'manual', 0],
        ['top', 'parent', 1],
      ]);
    },
  );

  it.each(['tag', 'category'])(
    'excludes another album’s cover from %s counts, pages and worker progress',
    async (kind) => {
      const [first, wrong, last] = [
        await album(),
        await album(),
        await album(),
      ].sort((a, b) => a.id.localeCompare(b.id));
      const other = await db.image.create({
        data: {
          albumId: first.id,
          filename: 'other.webp',
          uploadStatus: 'completed',
          r2ObjectKey: 'albums/' + first.id + '/other.webp',
        },
      });
      await db.album.update({
        where: { id: wrong.id },
        data: { coverImageId: other.id },
      });
      const target =
        kind === 'tag'
          ? {
              tagId: (
                await db.tag.create({ data: { name: 'Test', slug: 'test' } })
              ).id,
            }
          : { categoryId: 'gallery-category-wedding' };
      await api
        .post('/albums/admin/' + wrong.id + '/ai-suggestions')
        .send(target)
        .expect(422);
      for (const [cursor, row, nextCursor] of [
        [undefined, first, first.id],
        [first.id, last, null],
      ] as const) {
        await api
          .get(root + '/candidates')
          .query({
            ...target,
            limit: 1,
            includeTotal: 'true',
            ...(cursor && { cursor }),
          })
          .expect(200)
          .expect({
            total: 2,
            items: [{ id: row.id, title: row.title }],
            nextCursor,
          });
      }
      expect(http).not.toHaveBeenCalled();
      await api
        .post(root + '/scans')
        .send(target)
        .expect(201);
      const newer = await album();
      await db.album.update({
        where: { id: newer.id },
        data: { createdAt: new Date(Date.now() + 86400000) },
      });
      await classify(kind === 'tag' ? { t0: 0.96 } : { c0: 0.96 });
      const worker = app.get(AlbumScanWorker);
      for (const processed of [1, 2]) {
        expect(await worker.runNext()).toBe(true);
        await api
          .get(root + '/scans')
          .expect(200)
          .expect(({ body }: Json<ResultPage>) =>
            expect(body.items).toMatchObject([
              {
                total: 2,
                processed,
                skipped: 0,
                status: processed === 2 ? 'completed' : 'running',
              },
            ]),
          );
      }
      expect(await worker.runNext()).toBe(false);
      // Two covers, the extra photo of the first album and two answers.
      expect(http).toHaveBeenCalledTimes(5);
      const ids = await db.albumSuggestion.findMany({
        select: { albumId: true },
        orderBy: { albumId: 'asc' },
      });
      expect(ids).toEqual([{ albumId: first.id }, { albumId: last.id }]);
    },
  );

  it('keeps scans and pending decisions private and enforces exactly one target in PostgreSQL', async () => {
    const tables = await db.$queryRaw<
      { name: string; rls: boolean; exposed: boolean }[]
    >`
      SELECT relname::text AS name, relrowsecurity AS rls,
        has_table_privilege('anon', oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE')
        OR has_table_privilege('authenticated', oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE')
        OR has_table_privilege('service_role', oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE') AS exposed
      FROM pg_class
      WHERE relnamespace = 'public'::regnamespace
        AND relname IN ('AlbumScan', 'AlbumSuggestion')
      ORDER BY relname
    `;
    expect(tables).toEqual([
      { name: 'AlbumScan', rls: true, exposed: false },
      { name: 'AlbumSuggestion', rls: true, exposed: false },
    ]);
    const tag = await db.tag.create({ data: { name: 'Sen', slug: 'sen' } });
    const category = await db.category.create({
      data: { name: 'Hoa', slug: 'hoa' },
    });
    for (const target of [{}, { tagId: tag.id, categoryId: category.id }]) {
      await expect(
        db.albumScan.create({ data: { label: 'Sen', ...target } }),
      ).rejects.toThrow('AlbumScan_one_target');
    }
    expect(await db.albumScan.count()).toBe(0);
  });

  it('keeps automatic scans opt-in, supports manual backfill and prevents duplicate work', async () => {
    config.ALBUM_AI_AUTO_SCAN_ENABLED = 'false';
    const { body: tag } = await api
      .post('/tags')
      .send({ name: 'Phố', slug: 'pho' })
      .expect(201)
      .then(asJson<CreatedLabel>);
    const target = { tagId: tag.id };
    expect(tag.aiScan).toBeUndefined();
    expect(events).toMatchObject([
      {
        action: 'tag.create',
        resourceType: 'tag',
        resourceId: tag.id,
        actorId: actor,
        result: 'success',
      },
    ]);
    expect(events[0].metadata).toEqual({});
    const path = root + '/scans';
    await api
      .get(path)
      .expect(200)
      .expect(({ body }: Json<ResultPage>) => {
        expect(body).toMatchObject({
          enabled: true,
          autoScan: false,
          total: 0,
        });
      });
    const created: Json<{ id: string }> = await api
      .post(path)
      .send(target)
      .expect(201);
    expect(created.body.id).toBeDefined();
    await api.post(path).send(target).expect(409);
    await api.post(path).send({}).expect(400);
    await api
      .post(path)
      .send({ ...target, categoryId: tag.id })
      .expect(400);
    await api.post(path).send({ categoryId: tag.id }).expect(404);
    await api.post(path + '/' + created.body.id + '/pause').expect(200);
    await api
      .get(path)
      .expect(200)
      .expect(({ body }: Json<ResultPage>) => {
        expect(body).toMatchObject({
          activeCount: 0,
          items: [{ status: 'paused' }],
        });
      });
    config.ALBUM_AI_ENABLED = 'false';
    config.ALBUM_AI_AUTO_SCAN_ENABLED = 'true';
    await api
      .post('/categories')
      .send({ name: 'Áo dài', slug: 'ao-dai' })
      .expect(201);
    await api.post(path).send(target).expect(503);
    await api.post(path + '/' + created.body.id + '/resume').expect(503);
    await api
      .get(path)
      .expect(200)
      .expect(({ body }: Json<ResultPage>) => {
        expect(body).toMatchObject({
          enabled: false,
          autoScan: false,
          total: 1,
        });
      });
    config.ALBUM_AI_ENABLED = 'true';
    await api.post(path + '/' + created.body.id + '/resume').expect(200);
    await api.post(path + '/' + created.body.id + '/resume').expect(409);
    expect(http).not.toHaveBeenCalled();
  });

  it('requires a fresh scan after a paused tag has been renamed', async () => {
    const { body: tag } = await api
      .post('/tags')
      .send({ name: 'Mùa hạ', slug: 'mua-ha' })
      .expect(201)
      .then(asJson<CreatedLabel>);
    const path = root + '/scans';
    const previous = path + '/' + tag.aiScan.id;
    await api.post(previous + '/pause').expect(200);
    await api
      .patch('/tags/' + tag.id)
      .send({ name: 'Mùa thu' })
      .expect(200);
    await api.post(previous + '/resume').expect(409);
    const fresh = await api
      .post(path)
      .send({ tagId: tag.id })
      .expect(201)
      .then(asJson<{ id: string }>);
    expect(fresh.body.id).not.toBe(tag.aiScan.id);
    const scans = await api
      .get(path)
      .expect(200)
      .then(asJson<ResultPage>);
    expect(scans.body.items).toMatchObject([
      {
        id: fresh.body.id,
        status: 'queued',
        label: 'Mùa thu',
        renamed: false,
        processed: 0,
      },
    ]);
    expect(http).not.toHaveBeenCalled();
  });

  describe('guidance for the AI', () => {
    const meaning = 'Chụp trong phòng, phông nền dựng; không phải ngoài trời';
    const scans = root + '/scans';

    async function newTag(name: string, slug: string, extra: object = {}) {
      const { body } = await api
        .post('/tags')
        .send({ name, slug, ...extra })
        .expect(201)
        .then(asJson<CreatedLabel>);
      return body;
    }
    async function tagged(...tagIds: string[]) {
      const a = await album();
      await db.albumTag.createMany({
        data: tagIds.map((tagId) => ({ albumId: a.id, tagId })),
      });
      return a;
    }
    async function scan(tagId: string) {
      await api.post(scans).send({ tagId }).expect(201);
      const worker = app.get(AlbumScanWorker);
      while (await worker.runNext());
    }
    function questions() {
      return http.mock.calls
        .filter(([url]) => url === 'http://omniroute:20128/v1/responses')
        .map(([, init]) => {
          const { input } = JSON.parse(init.body as string) as {
            input: { content: { text?: string }[] }[];
          };
          return JSON.parse(input[0].content[0].text) as object[];
        });
    }

    beforeEach(() => {
      config.ALBUM_AI_AUTO_SCAN_ENABLED = 'false';
    });

    it('asks with the saved meaning and never offers a tag to an album that has an excluded one', async () => {
      const outdoor = await newTag('Ngoại Cảnh', 'ngoai-canh');
      const studio = await newTag('Studio', 'studio', {
        aiMeaning: '  ' + meaning + '  ',
        excludedTagIds: [outdoor.id],
      });
      const plain = await album();
      await tagged(outdoor.id);
      const indoor = await tagged(studio.id);
      await classify({ t0: 0.98 });

      await scan(studio.id);
      expect(await db.albumSuggestion.findMany()).toMatchObject([
        { albumId: plain.id },
      ]);
      expect(questions()).toEqual([
        [{ key: 't0', kind: 'tag', name: 'Studio', meaning }],
      ]);
      // The choice was saved on one tag and applies to both.
      await scan(outdoor.id);
      const offered = await db.albumSuggestion.findMany({
        where: { scan: { tagId: outdoor.id } },
      });
      expect(offered.map(({ albumId }) => albumId)).toEqual([plain.id]);
      const { body } = await api
        .get(root + '/candidates')
        .query({ tagId: outdoor.id, includeTotal: 'true' })
        .expect(200)
        .then(asJson<{ total: number }>);
      expect(body.total).toBe(1);

      const preview = '/albums/admin/' + indoor.id + '/ai-suggestions';
      http.mockClear();
      await api.post(preview).send({});
      expect(questions()).toHaveLength(1);
      expect(JSON.stringify(questions())).not.toContain('Ngoại Cảnh');
    });

    it('requires a fresh scan after the meaning changes and then replaces the old proposals', async () => {
      const studio = await newTag('Studio', 'studio');
      const a = await album();
      await classify({ t0: 0.98 });
      await scan(studio.id);
      const [old] = await db.albumSuggestion.findMany();
      expect(old.albumId).toBe(a.id);
      await api.post(scans).send({ tagId: studio.id }).expect(409);

      const { id } = await db.albumScan.update({
        where: { tagId: studio.id },
        data: { status: 'paused' },
      });
      await api
        .patch('/tags/' + studio.id)
        .send({ aiMeaning: meaning })
        .expect(200);
      await api.post(scans + '/' + id + '/resume').expect(409);
      await api
        .get(scans)
        .expect(200)
        .expect(({ body }: Json<ResultPage>) =>
          expect(body.items).toMatchObject([
            { renamed: false, meaningChanged: true },
          ]),
        );
      await classify({ t0: 0.1 });
      await scan(studio.id);
      expect(await db.albumSuggestion.count()).toBe(0);
    });

    it('discards an answer if the meaning changes while the AI is working', async () => {
      const studio = await newTag('Studio', 'studio');
      await album();
      await classify({ t0: 0.98 });
      const answer = http.getMockImplementation();
      http.mockImplementation(async (url, init) => {
        if (url === 'http://omniroute:20128/v1/responses') {
          await db.labelGuidance.create({
            data: { tagId: studio.id, meaning },
          });
        }
        return answer(url, init);
      });
      await scan(studio.id);
      expect(questions()).toHaveLength(1);
      expect(await db.albumSuggestion.count()).toBe(0);
      expect(
        await db.albumScan.findUnique({ where: { tagId: studio.id } }),
      ).toMatchObject({ status: 'failed', lastError: 'label_changed' });
    });

    it('drops a proposal once its album has an excluded tag and refuses both tags in one approval', async () => {
      const outdoor = await newTag('Ngoại Cảnh', 'ngoai-canh');
      const studio = await newTag('Studio', 'studio');
      const a = await album();
      const b = await album();
      await classify({ t0: 0.98 });
      await scan(studio.id);
      await scan(outdoor.id);
      await api
        .patch('/tags/' + studio.id)
        .send({ excludedTagIds: [outdoor.id] })
        .expect(200);
      const pending = await db.albumSuggestion.findMany();
      expect(pending).toHaveLength(4);
      const decide = (ids: string[], status: number) =>
        api
          .post(root + '/reviews')
          .send({ action: 'approve', ids })
          .expect(status);
      await decide(
        pending.map(({ id }) => id),
        409,
      );
      expect(await db.albumSuggestion.count()).toBe(4);
      expect(await db.albumTag.count()).toBe(0);

      await db.albumTag.create({
        data: { albumId: a.id, tagId: outdoor.id },
      });
      const scanOf = await db.albumScan.findUnique({
        where: { tagId: studio.id },
      });
      const forStudio = pending.filter(({ scanId }) => scanId === scanOf.id);
      await api
        .get(root + '/reviews')
        .query({ scanId: scanOf.id })
        .expect(200)
        .expect(
          ({
            body,
          }: Json<{ items: { stale: boolean; album: { id: string } }[] }>) =>
            expect(
              body.items.map((item) => [item.album.id === a.id, item.stale]),
            ).toEqual(
              expect.arrayContaining([
                [true, true],
                [false, false],
              ]),
            ),
        );
      await decide(
        forStudio.map(({ id }) => id),
        200,
      );
      expect(
        await db.albumTag.findMany({ where: { tagId: studio.id } }),
      ).toMatchObject([{ albumId: b.id }]);
    });

    it('stays private, survives edits that omit it, and can be cleared', async () => {
      const outdoor = await newTag('Ngoại Cảnh', 'ngoai-canh');
      const studio = await newTag('Studio', 'studio', {
        aiMeaning: meaning,
        excludedTagIds: [outdoor.id],
      });
      const { body: beach } = await api
        .post('/categories')
        .send({ name: 'Biển', slug: 'bien', aiMeaning: meaning })
        .expect(201)
        .then(asJson<CreatedLabel>);
      const a = await tagged(studio.id);
      await db.albumCategory.create({
        data: { albumId: a.id, categoryId: beach.id },
      });
      const guest = request(app.getHttpServer() as Server);
      for (const path of [
        '/tags',
        '/tags/' + studio.id,
        '/tags/slug/studio/albums',
        '/categories',
        '/categories/' + beach.id,
        '/categories/slug/bien',
        '/categories/indexable',
        '/albums',
        '/albums/' + a.slug,
      ]) {
        const { text } = await guest.get(path).expect(200);
        expect(text).not.toContain(meaning);
        expect(text).not.toMatch(/guidance|exclusion|excluded/i);
      }
      const saved = '/tags/' + studio.id + '/ai-guidance';
      await guest.get(saved).expect(401);
      await guest.get('/categories/' + beach.id + '/ai-guidance').expect(401);

      await api
        .patch('/tags/' + studio.id)
        .send({ name: 'Trong studio' })
        .expect(200);
      await api
        .get(saved)
        .expect(200)
        .expect({ meaning, excludedTagIds: [outdoor.id] });
      await api
        .get('/categories/' + beach.id + '/ai-guidance')
        .expect(200)
        .expect({ meaning });

      for (const body of [
        { excludedTagIds: [studio.id] },
        { excludedTagIds: [randomUUID()] },
        { excludedTagIds: ['x'] },
        { aiMeaning: 'a'.repeat(501) },
      ]) {
        await api
          .patch('/tags/' + studio.id)
          .send(body)
          .expect(400);
      }
      // Clearing it from the other tag removes both directions.
      await api
        .patch('/tags/' + outdoor.id)
        .send({ excludedTagIds: [] })
        .expect(200);
      await api
        .patch('/tags/' + studio.id)
        .send({ aiMeaning: ' ' })
        .expect(200);
      await api.get(saved).expect({ meaning: '', excludedTagIds: [] });
      expect(await db.tagExclusion.count()).toBe(0);
    });

    it('drafts a meaning only from published covers that carry the label', async () => {
      const studio = await newTag('Studio', 'studio');
      const shown = await tagged(studio.id);
      await album();
      for (const hidden of [
        await album('draft'),
        await album('published', 'deleting'),
        await album('published', 'active', 'pending'),
      ]) {
        await db.albumTag.create({
          data: { albumId: hidden.id, tagId: studio.id },
        });
      }
      await classify({ t0: 0 });
      const answer = http.getMockImplementation();
      http.mockImplementation((url, init) =>
        url === 'http://omniroute:20128/v1/responses'
          ? Promise.resolve(
              Response.json({
                status: 'completed',
                output: [
                  {
                    type: 'message',
                    content: [
                      {
                        type: 'output_text',
                        text: JSON.stringify({ meaning }),
                      },
                    ],
                  },
                ],
              }),
            )
          : answer(url, init),
      );
      await api
        .post(root + '/meaning')
        .send({ kind: 'tag', name: 'Tên mới', tagId: studio.id })
        .expect(200)
        .expect({ meaning, covers: 1 });
      const [cover] = http.mock.calls[0];
      expect(
        Buffer.from((cover as string).split('/').pop(), 'base64url').toString(),
      ).toContain(shown.id);
      // A renamed label must not be contrasted with its own saved name.
      expect(http.mock.lastCall[1].body).not.toContain('Studio');
      expect(await db.labelGuidance.count()).toBe(0);
    });

    it('starts an automatic scan with the meaning entered for a new label', async () => {
      config.ALBUM_AI_AUTO_SCAN_ENABLED = 'true';
      const studio = await newTag('Studio', 'studio', { aiMeaning: meaning });
      await album();
      await db.album.updateMany({
        data: { createdAt: new Date('2026-01-01') },
      });
      await classify({ t0: 0.98 });
      expect(await app.get(AlbumScanWorker).runNext()).toBe(true);
      expect(
        await db.albumSuggestion.count({ where: { scanId: studio.aiScan.id } }),
      ).toBe(1);
      expect(questions()[0]).toMatchObject([{ meaning }]);
    });
  });

  describe('photos sent to the AI', () => {
    let a: Awaited<ReturnType<typeof album>>;
    let scanId: string;
    const key = (name: string) => 'albums/' + a.id + '/' + name + '.webp';

    async function photos(names: string[], uploadStatus = 'completed') {
      for (const [index, name] of names.entries()) {
        await db.image.create({
          data: {
            albumId: a.id,
            filename: name,
            uploadStatus,
            orderIndex: index + 1,
            r2ObjectKey: key(name),
          },
        });
      }
    }
    function photoName(url: unknown) {
      if (
        typeof url !== 'string' ||
        !url.startsWith('https://thumbs.example.test/')
      )
        return undefined;
      return Buffer.from(url.split('/').pop(), 'base64url')
        .toString()
        .replace(/^.*\/(\w+)\.webp$/, '$1');
    }
    const loaded = () =>
      http.mock.calls.map(([url]) => photoName(url)).filter(Boolean);

    beforeEach(async () => {
      config.ALBUM_AI_AUTO_SCAN_ENABLED = 'false';
      a = await album();
      const tag = await db.tag.create({ data: { name: 'Hoa', slug: 'hoa' } });
      await classify({ t0: 0.95 });
      const { body } = await api
        .post(root + '/scans')
        .send({ tagId: tag.id })
        .expect(201)
        .then(asJson<{ id: string }>);
      scanId = body.id;
    });

    it.each([
      [[], ['cover']],
      [['p1'], ['cover', 'p1']],
      [
        ['p1', 'p2'],
        ['cover', 'p1', 'p2'],
      ],
      [
        ['p1', 'p2', 'p3', 'p4', 'p5', 'p6'],
        ['cover', 'p3', 'p5'],
      ],
    ])('for an album with extra photos %j sends %j', async (extra, sent) => {
      await photos(extra);
      await photos(['pending1', 'pending2'], 'pending');
      expect(await app.get(AlbumScanWorker).runNext()).toBe(true);
      expect(loaded().sort()).toEqual(sent);
      const [, init] = http.mock.calls.find(
        ([url]) => url === 'http://omniroute:20128/v1/responses',
      );
      const { input } = JSON.parse(init.body as string) as {
        input: { content: { type: string }[] }[];
      };
      expect(
        input[0].content.filter(({ type }) => type === 'input_image'),
      ).toHaveLength(sent.length);
      expect(init.body).not.toMatch(/albums\/|thumbs\.example|Ảnh cũ/);
      expect(await db.albumSuggestion.count({ where: { scanId } })).toBe(1);
    });

    it.each(['before the photos are sent', 'while the AI is working'])(
      'proposes nothing when one of the photos is removed %s',
      async (moment) => {
        await photos(['p1', 'p2']);
        const answer = http.getMockImplementation();
        const early = moment.startsWith('before');
        let asked = false;
        http.mockImplementation(async (url, init) => {
          const ai = url === 'http://omniroute:20128/v1/responses';
          asked ||= ai;
          // Only after the photo was chosen, so it is known to be in use.
          if (early ? photoName(url) === 'p1' : ai)
            await db.image.deleteMany({ where: { r2ObjectKey: key('p1') } });
          return answer(url, init);
        });
        expect(await app.get(AlbumScanWorker).runNext()).toBe(true);
        expect(asked).toBe(!early);
        expect(await db.albumSuggestion.count()).toBe(0);
        expect(
          await db.albumScan.findUnique({ where: { id: scanId } }),
        ).toMatchObject({ status: 'completed', skipped: 1 });
      },
    );
  });

  it('resumes automatically on backend startup and proposes only eligible older covers, without applying labels', async () => {
    const eligible = await album();
    await album('draft');
    await album('published', 'deleting');
    await album('published', 'active', 'pending');
    const linked = await album();
    await classify({ t0: 0.94 });
    const { body: tag } = await api
      .post('/tags')
      .send({ name: 'Hoa', slug: 'hoa' })
      .expect(201)
      .then(asJson<CreatedLabel>);
    await db.albumTag.create({ data: { albumId: linked.id, tagId: tag.id } });
    await delay(10);
    await album();
    await app.close();
    await boot();
    try {
      for (let index = 0; index < 70 && http.mock.calls.length < 2; index++)
        await delay(100);
      await delay(150);
      const { body } = await api
        .get(root + '/scans')
        .expect(200)
        .then(asJson<ResultPage>);
      expect(body).toMatchObject({
        activeCount: 0,
        pendingCount: 1,
        items: [
          {
            status: 'completed',
            total: 1,
            processed: 1,
            skipped: 0,
            pendingCount: 1,
          },
        ],
      });
      expect(http).toHaveBeenCalledTimes(2);
      await api
        .get('/albums/admin/' + eligible.id)
        .expect(200)
        .expect(({ body }: Json<AdminAlbum>) => {
          expect(body.tags).toEqual([]);
        });
    } finally {
      await app.close();
      config.ALBUM_AI_ENABLED = 'false';
      await boot();
    }
  });

  it('lists pending proposals with a signed thumbnail and no object keys or private fields', async () => {
    const a = await album();
    const { body: category } = await api
      .post('/categories')
      .send({ name: 'Nhóm', slug: 'nhom' })
      .expect(201)
      .then(asJson<CreatedLabel>);
    await classify({ c0: 0.85 });
    const worker = app.get(AlbumScanWorker);
    await Promise.all([worker.runNext(), worker.runNext()]);
    expect(http).toHaveBeenCalledTimes(2);
    const { body, text } = await api
      .get(root + '/reviews')
      .query({ scanId: category.aiScan.id })
      .expect(200)
      .expect('Cache-Control', 'no-store')
      .then(
        asJson<{ items: { id: string; album: { thumbnailUrl: string } }[] }>,
      );
    expect(body).toMatchObject({
      total: 1,
      items: [
        {
          scanId: category.aiScan.id,
          label: 'Nhóm',
          kind: 'category',
          score: 0.85,
          provider: 'omniroute',
          stale: false,
          album: {
            id: a.id,
            title: 'Ảnh cũ',
            slug: a.slug,
          },
        },
      ],
    });
    expect(body.items[0].id).toBeDefined();
    expect(body.items[0].album.thumbnailUrl).toMatch(
      /^https:\/\/thumbs\.example\.test\//,
    );
    expect(text).not.toMatch(
      /albums\/|coverKey|r2ObjectKey|leaseId|googleDriveLink/,
    );
    await api
      .get(root + '/reviews')
      .query({ scanId: randomUUID() })
      .expect(200)
      .expect(({ body }: Json<ResultPage>) => {
        expect(body.items).toEqual([]);
      });
    await api
      .post(root + '/scans')
      .send({ categoryId: category.id })
      .expect(409);
  });

  it('consumes each approval once under concurrent requests and preserves manual tags added after scanning', async () => {
    const a = await album();
    await classify({ t0: 0.96 });
    for (const slug of ['xanh', 'vang']) {
      await api.post('/tags').send({ name: slug, slug }).expect(201);
      await app.get(AlbumScanWorker).runNext();
    }
    const {
      body: { items },
    } = await api
      .get(root + '/reviews')
      .expect(200)
      .then(asJson<ResultPage>);
    expect(items).toHaveLength(2);
    await db.tag.create({
      data: { name: 'Cũ', slug: 'cu', albums: { create: { albumId: a.id } } },
    });
    const approve = (id: string) =>
      api
        .post(root + '/reviews')
        .send({ action: 'approve', ids: [id] })
        .expect(200);
    const responses: Json<{ approved: number; skipped: number }>[] =
      await Promise.all([
        approve(items[0].id),
        approve(items[1].id),
        approve(items[0].id),
      ]);
    expect(responses.map((r) => r.body.approved).sort()).toEqual([0, 1, 1]);
    expect(responses.map((r) => r.body.skipped).sort()).toEqual([0, 0, 1]);
    const { body } = await api
      .get('/albums/admin/' + a.id)
      .expect(200)
      .then(asJson<AdminAlbum>);
    expect(body.tags.map(({ tag }) => tag.slug).sort()).toEqual([
      'cu',
      'vang',
      'xanh',
    ]);
    await api
      .get(root + '/reviews')
      .expect(200)
      .expect(({ body }: Json<ResultPage>) => expect(body.total).toBe(0));
  });

  it('merges multiple categories with shared ancestors, preserving direct links and shortest inherited depths', async () => {
    const a = await album();
    const top = await db.category.create({
      data: { name: 'Top', slug: 'top' },
    });
    const parent = await db.category.create({
      data: { name: 'Parent', slug: 'parent', parentId: top.id },
    });
    const child = await db.category.create({
      data: { name: 'Child', slug: 'child', parentId: parent.id },
    });
    await db.albumCategory.createMany({
      data: [
        { albumId: a.id, categoryId: child.id, source: 'manual', depth: 0 },
        { albumId: a.id, categoryId: parent.id, source: 'parent', depth: 1 },
        { albumId: a.id, categoryId: top.id, source: 'parent', depth: 2 },
      ],
    });
    await classify({ c0: 0.8 });
    for (const [slug, parentId] of [
      ['shorter', top.id],
      ['deeper', child.id],
    ]) {
      await api
        .post('/categories')
        .send({ name: slug, slug, parentId })
        .expect(201);
      await app.get(AlbumScanWorker).runNext();
    }
    const {
      body: { items },
    } = await api
      .get(root + '/reviews')
      .expect(200)
      .then(asJson<ResultPage>);
    expect(items).toHaveLength(2);
    await api
      .post(root + '/reviews')
      .send({ action: 'approve', ids: items.map((r) => r.id) })
      .expect(200)
      .expect({ approved: 2, skipped: 0, dismissed: 0 });
    const { body } = await api
      .get('/albums/admin/' + a.id)
      .expect(200)
      .then(asJson<AdminAlbum>);
    expect(
      body.categories
        .map(({ slug, source, depth }) => [slug, source, depth])
        .sort(),
    ).toEqual([
      ['child', 'manual', 0],
      ['deeper', 'manual', 0],
      ['parent', 'parent', 1],
      ['shorter', 'manual', 0],
      ['top', 'parent', 1],
    ]);
  });

  it('keeps both direct categories when two editors approve siblings concurrently', async () => {
    const a = await album();
    const parent = await db.category.create({
      data: { name: 'Chân dung', slug: 'chan-dung' },
    });
    await classify({ c0: 0.94 });
    for (const slug of ['studio', 'outdoor']) {
      await api
        .post('/categories')
        .send({ name: slug, slug, parentId: parent.id })
        .expect(201);
      await app.get(AlbumScanWorker).runNext();
    }
    const {
      body: { items },
    } = await api
      .get(root + '/reviews')
      .expect(200)
      .then(asJson<ResultPage>);
    expect(items).toHaveLength(2);
    await Promise.all(
      items.map(({ id }) =>
        api
          .post(root + '/reviews')
          .send({ action: 'approve', ids: [id] })
          .expect(200)
          .expect({ approved: 1, skipped: 0, dismissed: 0 }),
      ),
    );
    const { body } = await api
      .get('/albums/admin/' + a.id)
      .expect(200)
      .then(asJson<AdminAlbum>);
    expect(
      body.categories
        .map(({ slug, source, depth }) => [slug, source, depth])
        .sort(),
    ).toEqual([
      ['chan-dung', 'parent', 1],
      ['outdoor', 'manual', 0],
      ['studio', 'manual', 0],
    ]);
  });

  it.each([
    ['rename', 'fallback'],
    ['delete', 'fallback'],
    ['link', 'fallback'],
    ['slug', 'success'],
    ['rename', 'success'],
    ['batch link', 'fallback'],
    ['batch rename', 'success'],
  ])('invalidates a preview on %s before %s', async (change, outcome) => {
    const a = await album();
    const tag = await db.tag.create({ data: { name: 'Biển', slug: 'bien' } });
    const where = { id: tag.id };
    const batch = change.startsWith('batch');
    const scores: Record<string, number> = { t0: 0.93 };
    if (batch) {
      const count = await db.category.count();
      for (let i = 0; i < count; i++) scores['c' + i] = 0.1;
    }
    await classify(scores);
    const normal = http.getMockImplementation();
    http.mockImplementation(async (url, init) => {
      if (url === 'http://omniroute:20128/v1/responses') {
        if (change === 'delete') await db.tag.delete({ where });
        else if (change.endsWith('link')) {
          await db.albumTag.create({ data: { tagId: tag.id, albumId: a.id } });
        } else {
          const data = change === 'slug' ? { slug: 'sea' } : { name: 'Mưa' };
          await db.tag.update({ where, data });
        }
        if (outcome === 'fallback') return new Response(null, { status: 429 });
      }
      return normal(url, init);
    });
    const result = await api
      .post('/albums/admin/' + a.id + '/ai-suggestions')
      .send(batch ? {} : { tagId: tag.id });
    expect(http).toHaveBeenCalledTimes(2);
    if (change === 'link') expect(result.status).toBe(422);
    else {
      expect(result.status).toBe(409);
      expect(result.body).toMatchObject({ code: 'label_changed' });
    }
    expect(result.text).not.toContain(tag.name);
  });

  it.each(['during inference', 'after preview', 'slug after preview'])(
    'rejects a changed category %s without persisting a stale suggestion',
    async (stage) => {
      await album();
      const { body } = await api
        .post('/categories')
        .send({ name: 'Biển', slug: 'bien' })
        .expect(201)
        .then(asJson<CreatedLabel>);
      await classify({ c0: 0.96 });
      const change = () =>
        db.category.update({
          where: { id: body.id },
          data: stage.startsWith('slug') ? { slug: 'sea' } : { name: 'Sóng' },
        });
      const service = app.get(AlbumSuggestionsService);
      const preview = service.preview.bind(
        service,
      ) as AlbumSuggestionsService['preview'];
      const spy = jest.spyOn(service, 'preview');
      if (stage === 'during inference') {
        const normal = http.getMockImplementation();
        http.mockImplementation(async (url, init) => {
          if (url === 'http://omniroute:20128/v1/responses') await change();
          return normal(url, init);
        });
      } else {
        spy.mockImplementationOnce(async (...args) => {
          const response = await preview(...args);
          await change();
          return response;
        });
      }
      try {
        await app.get(AlbumScanWorker).runNext();
      } finally {
        spy.mockRestore();
      }
      expect(http).toHaveBeenCalledTimes(2);
      expect(await db.albumSuggestion.count()).toBe(0);
      expect(
        await db.albumScan.findUnique({ where: { id: body.aiScan.id } }),
      ).toMatchObject({
        status: 'failed',
        lastError: 'label_changed',
        processed: 0,
        leaseId: null,
      });
      const slugOnly = stage === 'slug after preview';
      const scans = await api
        .get(root + '/scans')
        .expect(200)
        .then(asJson<ResultPage>);
      expect(scans.body.items).toMatchObject([
        { id: body.aiScan.id, renamed: !slugOnly, pendingCount: 0 },
      ]);
      const resume = api.post(root + '/scans/' + body.aiScan.id + '/resume');
      if (!slugOnly) {
        await resume.expect(409);
        expect(await app.get(AlbumScanWorker).runNext()).toBe(false);
        return;
      }
      await resume.expect(200);
      expect(await app.get(AlbumScanWorker).runNext()).toBe(true);
      expect(http).toHaveBeenCalledTimes(4);
      const retried = await api
        .get(root + '/scans')
        .expect(200)
        .then(asJson<ResultPage>);
      expect(retried.body.items).toMatchObject([
        {
          id: body.aiScan.id,
          status: 'completed',
          processed: 1,
          pendingCount: 1,
          lastError: null,
        },
      ]);
      expect(await db.albumCategory.count()).toBe(0);
    },
  );

  it('stores a Clef Flash proposal when the primary hits quota, without applying it', async () => {
    const a = await album();
    await api.post('/tags').send({ name: 'Nắng', slug: 'nang' }).expect(201);
    await classify({ t0: 0.1 });
    const normal = http.getMockImplementation();
    const fallback =
      'https://api.cloudflare.com/client/v4/accounts/' +
      config.CLOUDFLARE_AI_ACCOUNT_ID +
      '/ai/run/@cf/cloudflare/clef-flash';
    http.mockImplementation(async (url, options) => {
      if (url === 'http://omniroute:20128/v1/responses')
        return new Response(null, { status: 429 });
      if (url === fallback)
        return Response.json({
          success: true,
          result: { answers: { t0: { type: 'noul', noul: 0.93 } } },
        });
      return normal(url, options);
    });
    await app.get(AlbumScanWorker).runNext();
    expect(http).toHaveBeenCalledTimes(3);
    await api
      .get(root + '/reviews')
      .expect(200)
      .expect(({ body }: Json<ResultPage>) =>
        expect(body.items).toMatchObject([
          {
            provider: 'cloudflare',
            score: 0.93,
            stale: false,
            album: { id: a.id },
          },
        ]),
      );
    expect(await db.albumTag.count()).toBe(0);
  });

  it.each(['deleted', 'draft', 'new-cover'])(
    'continues past an album changed during inference (%s)',
    async (change) => {
      const ids = [(await album()).id, (await album()).id].sort();
      await api.post('/tags').send({ name: 'Gió', slug: 'gio' }).expect(201);
      await classify({ t0: 0.95 });
      const normal = http.getMockImplementation();
      http.mockImplementation(async (url, options) => {
        if (url === 'http://omniroute:20128/v1/responses') {
          http.mockImplementation(normal);
          const where = { id: ids[0] };
          if (change === 'deleted') await db.album.delete({ where });
          else
            await db.album.update({
              where,
              data:
                change === 'draft'
                  ? { status: 'draft' }
                  : { coverImageId: null },
            });
        }
        return normal(url, options);
      });
      const worker = app.get(AlbumScanWorker);
      await worker.runNext();
      await worker.runNext();
      await api
        .get(root + '/scans')
        .expect(200)
        .expect(({ body }: Json<ResultPage>) =>
          expect(body.items).toMatchObject([
            { status: 'completed', processed: 2, skipped: 1, pendingCount: 1 },
          ]),
        );
      await api
        .get(root + '/reviews')
        .expect(200)
        .expect(({ body }: Json<ResultPage>) =>
          expect(body.items).toMatchObject([
            { album: { id: ids[1] }, stale: false },
          ]),
        );
    },
  );

  it('discards a result after lease expiry even before another worker claims the job', async () => {
    await album();
    const { body: tag } = await api
      .post('/tags')
      .send({ name: 'Hoa', slug: 'hoa' })
      .expect(201)
      .then(asJson<CreatedLabel>);
    await classify({ t0: 0.82 });
    const normal = http.getMockImplementation();
    http.mockImplementation(async (url, options) => {
      if (url === 'http://omniroute:20128/v1/responses') {
        http.mockImplementation(normal);
        await db.albumScan.update({
          where: { id: tag.aiScan.id },
          data: { availableAt: new Date(0) },
        });
      }
      return normal(url, options);
    });
    const worker = app.get(AlbumScanWorker);
    await worker.runNext();
    expect(await db.albumSuggestion.count()).toBe(0);
    await worker.runNext();
    expect(await db.albumSuggestion.count()).toBe(1);
    expect(http).toHaveBeenCalledTimes(4);
  });

  it('stops on exhausted providers and resumes at the saved cursor without duplicate reviews', async () => {
    await album();
    await album();
    await classify({ t0: 0.81 });
    const { body: tag } = await api
      .post('/tags')
      .send({ name: 'Gió', slug: 'gio' })
      .expect(201)
      .then(asJson<CreatedLabel>);
    const worker = app.get(AlbumScanWorker);
    await worker.runNext();
    await api
      .get(root + '/scans')
      .expect(200)
      .expect(({ body }: Json<ResultPage>) => {
        expect(body.items).toMatchObject([
          { status: 'running', processed: 1, total: 2 },
        ]);
      });
    const normal = http.getMockImplementation();
    http.mockImplementation(async (url, options) =>
      typeof url === 'string' && url.startsWith('https://thumbs.')
        ? normal(url, options)
        : new Response('provider private response', { status: 429 }),
    );
    await worker.runNext();
    expect(await worker.runNext()).toBe(false);
    await api
      .get(root + '/scans')
      .expect(200)
      .expect(({ body, text }: Json<ResultPage>) => {
        expect(body.items).toMatchObject([
          {
            status: 'failed',
            processed: 1,
            lastError: 'quota',
            pendingCount: 1,
          },
        ]);
        expect(text).not.toMatch(/private response|leaseId|cursor|fixture-/);
      });
    await classify({ t0: 0.95 });
    await api.post(root + '/scans/' + tag.aiScan.id + '/resume').expect(200);
    await worker.runNext();
    await api
      .get(root + '/scans')
      .expect(200)
      .expect(({ body }: Json<ResultPage>) => {
        expect(body.items).toMatchObject([
          {
            status: 'completed',
            processed: 2,
            total: 2,
            pendingCount: 2,
            lastError: null,
          },
        ]);
      });
    expect(http).toHaveBeenCalledTimes(7);
  });

  it('backs off, limits attempts per bad cover and continues with the following album', async () => {
    await album();
    await album();
    const { body: tag } = await api
      .post('/tags')
      .send({ name: 'Đêm', slug: 'dem' })
      .expect(201)
      .then(asJson<CreatedLabel>);
    const worker = app.get(AlbumScanWorker);
    for (let attempt = 0; attempt < 3; attempt++) {
      http.mockResolvedValueOnce(new Response(null, { status: 502 }));
      expect(await worker.runNext()).toBe(true);
      if (attempt < 2) {
        expect(await worker.runNext()).toBe(false);
        await api
          .get(root + '/scans')
          .expect(200)
          .expect(({ body }: Json<ResultPage>) => {
            expect(body.items).toMatchObject([
              { status: 'running', processed: 0, lastError: 'cover' },
            ]);
          });
        // Simulate elapsed backoff without sleeping for real minutes.
        await db.albumScan.update({
          where: { id: tag.aiScan.id },
          data: { availableAt: new Date(0) },
        });
      }
    }
    await classify({ t0: 0.79 });
    await worker.runNext();
    await api
      .get(root + '/scans')
      .expect(200)
      .expect(({ body }: Json<ResultPage>) => {
        expect(body.items).toMatchObject([
          { status: 'completed', processed: 2, skipped: 1, pendingCount: 0 },
        ]);
      });
    expect(http).toHaveBeenCalledTimes(5);
  });

  it('skips changed covers, draft albums, renamed or deleted labels and links added since the review opened', async () => {
    const target = await album();
    await classify({ t0: 0.98 });
    const worker = app.get(AlbumScanWorker);
    const decide = async (id: string) => {
      await api
        .post(root + '/reviews')
        .send({ action: 'approve', ids: [id] })
        .expect(200)
        .expect({ approved: 0, dismissed: 0, skipped: 1 });
    };
    for (const slug of [
      'cover',
      'draft',
      'key',
      'linked',
      'rename',
      'deleted',
    ]) {
      const { body: tag } = await api
        .post('/tags')
        .send({ name: slug, slug })
        .expect(201)
        .then(asJson<CreatedLabel>);
      await worker.runNext();
      const {
        body: { items },
      } = await api
        .get(root + '/reviews')
        .expect(200)
        .then(asJson<ResultPage>);
      expect(items).toHaveLength(1);
      const where = { id: target.id };
      if (slug === 'cover')
        await db.album.update({ where, data: { coverImageId: null } });
      if (slug === 'draft')
        await db.album.update({ where, data: { status: 'draft' } });
      if (slug === 'key')
        await db.image.update({
          where: { id: target.coverImageId },
          data: { r2ObjectKey: 'albums/changed.webp' },
        });
      if (slug === 'linked')
        await db.albumTag.create({
          data: { albumId: target.id, tagId: tag.id },
        });
      if (slug === 'rename')
        await api
          .patch('/tags/' + tag.id)
          .send({ name: 'Renamed' })
          .expect(200);
      if (slug === 'deleted') await deleteAfterPreview('/tags/' + tag.id);
      await api
        .get(root + '/reviews')
        .expect(200)
        .expect(({ body }: Json<ResultPage>) => {
          if (slug === 'deleted') expect(body.items).toEqual([]);
          else
            expect(body.items).toMatchObject([
              { stale: true, album: { thumbnailUrl: null } },
            ]);
        });
      await decide(items[0].id);
      await db.album.update({
        where,
        data: { coverImageId: target.coverImageId, status: 'published' },
      });
    }
    await api
      .get('/albums/admin/' + target.id)
      .expect(200)
      .expect(({ body }: Json<AdminAlbum>) => {
        expect(body.tags.map(({ tag }) => tag.slug)).toEqual(['linked']);
      });
  });

  it('allows one explicit dismissal, leaves the album unchanged, and permits a fresh manual scan', async () => {
    const a = await album();
    const { body: tag } = await api
      .post('/tags')
      .send({ name: 'Ảnh', slug: 'anh' })
      .expect(201)
      .then(asJson<CreatedLabel>);
    await classify({ t0: 0.8 });
    await app.get(AlbumScanWorker).runNext();
    const {
      body: { items },
    } = await api
      .get(root + '/reviews')
      .expect(200)
      .then(asJson<ResultPage>);
    const id = items[0].id;
    await api
      .post(root + '/reviews')
      .send({ action: 'dismiss', ids: [id] })
      .expect(200)
      .expect({ dismissed: 1, approved: 0, skipped: 0 });
    await api
      .post(root + '/reviews')
      .send({ action: 'approve', ids: [id] })
      .expect(200)
      .expect({ dismissed: 0, approved: 0, skipped: 1 });
    await api
      .get('/albums/admin/' + a.id)
      .expect(200)
      .expect(({ body }: Json<AdminAlbum>) => expect(body.tags).toEqual([]));
    const { body: newJob } = await api
      .post(root + '/scans')
      .send({ tagId: tag.id })
      .expect(201)
      .then(asJson<{ id: string }>);
    expect(newJob.id).not.toBe(tag.aiScan.id);
  });

  it.each(['pause', 'withdraw'])(
    'checks eligibility again before sending to fallback after %s',
    async (action) => {
      const a = await album();
      const { body: tag } = await api
        .post('/tags')
        .send({ name: 'Núi', slug: 'nui' })
        .expect(201)
        .then(asJson<CreatedLabel>);
      await classify({ t0: 0.9 });
      const normal = http.getMockImplementation();
      http.mockImplementation(async (url, options) => {
        if (url === 'http://omniroute:20128/v1/responses') {
          if (action === 'pause')
            await api
              .post(root + '/scans/' + tag.aiScan.id + '/pause')
              .expect(200);
          else
            await db.album.update({
              where: { id: a.id },
              data: { status: 'draft' },
            });
          return new Response(null, { status: 429 });
        }
        return normal(url, options);
      });
      await app.get(AlbumScanWorker).runNext();
      expect(http).toHaveBeenCalledTimes(2);
      expect(
        await db.albumScan.findUnique({ where: { id: tag.aiScan.id } }),
      ).toMatchObject(
        action === 'pause'
          ? { status: 'paused', processed: 0 }
          : { status: 'completed', processed: 1, skipped: 1 },
      );
      expect(await db.albumSuggestion.count()).toBe(0);
    },
  );

  it('stops before inference if paused during cover download and reclaims a crashed worker lease', async () => {
    await album();
    const { body: tag } = await api
      .post('/tags')
      .send({ name: 'Test', slug: 'test' })
      .expect(201)
      .then(asJson<CreatedLabel>);
    await classify({ t0: 0.94 });
    const worker = app.get(AlbumScanWorker);
    const normal = http.getMockImplementation();
    let release: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let started: () => void;
    const ready = new Promise<void>((resolve) => {
      started = resolve;
    });
    http.mockImplementationOnce(async (url, options) => {
      started();
      await gate;
      return normal(url, options);
    });
    const active = worker.runNext();
    await ready;
    await api.post(root + '/scans/' + tag.aiScan.id + '/pause').expect(200);
    release();
    await active;
    expect(http).toHaveBeenCalledTimes(1);
    await api
      .get(root + '/scans')
      .expect(200)
      .expect(({ body }: Json<ResultPage>) => {
        expect(body.items).toMatchObject([
          { status: 'paused', processed: 0, pendingCount: 0 },
        ]);
      });
    await db.albumScan.update({
      where: { id: tag.aiScan.id },
      data: {
        status: 'running',
        leaseId: randomUUID(),
        availableAt: new Date(0),
      },
    });
    await worker.runNext();
    await api
      .get(root + '/scans')
      .expect(200)
      .expect(({ body }: Json<ResultPage>) => {
        expect(body.items).toMatchObject([
          { status: 'completed', processed: 1, pendingCount: 1 },
        ]);
      });
  });

  it('protects every scan and review endpoint and rejects invalid batches before inference', async () => {
    const id = randomUUID();
    const paths = [
      '/scans',
      '/reviews',
      '/scans/' + id + '/pause',
      '/scans/' + id + '/resume',
    ];
    const anonymous = request(app.getHttpServer() as Server);
    role = 'staff';
    for (const suffix of paths) {
      await anonymous
        .post(root + suffix)
        .send({})
        .expect(401);
      await api
        .post(root + suffix)
        .send({})
        .expect(403);
      if (suffix === '/scans' || suffix === '/reviews') {
        await anonymous.get(root + suffix).expect(401);
        await api.get(root + suffix).expect(403);
      }
    }
    role = 'admin';
    for (const ids of [
      [],
      [id, id],
      ['no'],
      Array.from({ length: 21 }, () => randomUUID()),
    ]) {
      await api
        .post(root + '/reviews')
        .send({ action: 'approve', ids })
        .expect(400);
    }
    await api
      .post(root + '/reviews')
      .send({ action: 'apply', ids: [id] })
      .expect(400);
    await api
      .post(root + '/reviews')
      .send({ action: 'approve', ids: [id], score: 1 })
      .expect(400);
    await api
      .get(root + '/reviews')
      .query({ page: 0 })
      .expect(400);
    await api
      .get(root + '/reviews')
      .query({ scanId: 'x' })
      .expect(400);
    expect(http).not.toHaveBeenCalled();
  });

  it('estimates manual scan size before any images are sent, excluding drafts and existing links', async () => {
    const first = await album();
    await album();
    await album();
    await album('draft');
    const tag = await db.tag.create({
      data: {
        name: 'Ước lượng',
        slug: 'uoc-luong',
        albums: { create: { albumId: first.id } },
      },
    });
    const { body } = await api
      .get(root + '/candidates')
      .query({ tagId: tag.id, limit: 1, includeTotal: 'true' })
      .expect(200)
      .then(asJson<ResultPage>);
    expect(body.total).toBe(2);
    expect(body.items).toHaveLength(1);
    expect(http).not.toHaveBeenCalled();
  });

  it('enqueues one durable scan per new label without waiting for AI', async () => {
    const tag: Json<CreatedLabel> = await api
      .post('/tags')
      .send({ name: 'Cát', slug: 'cat' })
      .expect(201);
    const category: Json<CreatedLabel> = await api
      .post('/categories')
      .send({ name: 'Biển', slug: 'bien' })
      .expect(201);
    expect(events).toHaveLength(2);
    for (const [index, kind, response] of [
      [0, 'tag', tag],
      [1, 'category', category],
    ] as const) {
      expect(events[index]).toMatchObject({
        action: kind + '.create',
        resourceType: kind,
        resourceId: response.body.id,
        actorId: actor,
        result: 'success',
      });
      expect(events[index].requestId).toEqual(expect.any(String));
      expect(events[index].metadata).toEqual({
        scanId: response.body.aiScan.id,
      });
    }
    expect(JSON.stringify(events)).not.toMatch(/Biển|Cát|Bearer |eyJhbGci/);
    await api.post('/tags').send({ name: 'Cát', slug: 'cat' }).expect(409);
    expect(events).toHaveLength(3);
    expect(events[2]).toMatchObject({
      action: 'tag.create',
      resourceId: null,
      resourceType: 'tag',
      result: 'failed',
    });
    expect(events[2].metadata).toEqual({ status: 409 });
    const { body } = await api
      .get(root + '/scans')
      .expect(200)
      .expect('Cache-Control', 'no-store')
      .then(asJson<ResultPage>);
    expect(body).toMatchObject({
      enabled: true,
      autoScan: true,
      total: 2,
      activeCount: 2,
      pendingCount: 0,
    });
    expect(body.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: tag.body.aiScan.id,
          label: 'Cát',
          kind: 'tag',
          status: 'queued',
          processed: 0,
        }),
        expect.objectContaining({
          id: category.body.aiScan.id,
          label: 'Biển',
          kind: 'category',
          status: 'queued',
        }),
      ]),
    );

    expect(http).not.toHaveBeenCalled();
  });
});
