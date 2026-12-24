import { randomUUID } from 'node:crypto';
import { INestApplication, Logger, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { ThrottlerModule } from '@nestjs/throttler';
import { PrismaClient } from '@prisma/client';
import type { Server } from 'node:http';
import request from 'supertest';
import { startAlbumPostgres } from './album-postgres';
import { verifiedSession } from './verified-session';
import { AlbumsModule } from '../src/albums/albums.module';
import { JWT_VERIFIER } from '../src/auth/jwt-verifier.provider';
import { IMAGE_UPLOAD_CONTROLLER_RUNTIME } from '../src/images/images.controller';
import { StorageService } from '../src/images/storage.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { StatsModule } from '../src/stats/stats.module';
import { ApiThrottlerGuard } from '../src/throttling/api-throttler.guard';

type Report = {
  days: number;
  since: string | null;
  channels: Record<string, number>;
  albums: {
    id: string;
    title: string;
    slug: string;
    clicks: number;
    views: number;
  }[];
};

const noClicks = { zalo: 0, phone: 0, facebook: 0, tiktok: 0 };

describe('contact click statistics (disposable PostgreSQL)', () => {
  jest.setTimeout(110_000);
  let database: Awaited<ReturnType<typeof startAlbumPostgres>>;
  let db: PrismaClient;
  let app: INestApplication;
  const session = verifiedSession(randomUUID());

  async function boot(throttled = false) {
    const module = await Test.createTestingModule({
      imports: [
        AlbumsModule,
        StatsModule,
        ...(throttled
          ? [ThrottlerModule.forRoot([{ ttl: 60000, limit: 120 }])]
          : []),
      ],
      providers: throttled
        ? [{ provide: APP_GUARD, useClass: ApiThrottlerGuard }]
        : [],
    })
      .overrideProvider(PrismaService)
      .useValue(db)
      .overrideProvider(ConfigService)
      .useValue(
        new ConfigService({
          NODE_ENV: 'test',
          ALBUM_AI_ENABLED: 'false',
          ALBUM_AI_AUTO_SCAN_ENABLED: 'false',
          IMAGE_DELIVERY_MODE: 'imgproxy',
          IMGPROXY_BASE_URL: 'https://thumbs.example.test',
          IMGPROXY_KEY: '11'.repeat(32),
          IMGPROXY_SALT: '22'.repeat(32),
          CLOUDFLARE_R2_BUCKET_NAME: 'fixture',
        }),
      )
      .overrideProvider(StorageService)
      .useValue({})
      .overrideProvider(IMAGE_UPLOAD_CONTROLLER_RUNTIME)
      .useValue({ mode: 'disabled', presignEnabled: false })
      .overrideProvider(JWT_VERIFIER)
      .useValue(session.verifier)
      .compile();
    const created = module.createNestApplication();
    created.useLogger(false);
    created.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        transformOptions: { enableImplicitConversion: true },
      }),
    );
    // Left to itself, supertest closes the server after the first of several
    // simultaneous requests and resets the others.
    await created.listen(0, '127.0.0.1');
    return created;
  }

  const http = (target = app) => request(target.getHttpServer() as Server);
  const click = (body: object, target = app) =>
    http(target).post('/stats/contact-clicks').send(body);
  const read = (query = '?days=7', role = 'admin') =>
    http()
      .get('/stats/contact' + query)
      .set('Authorization', session.authorization(role));
  const report = async (days = 7) =>
    (await read('?days=' + days).expect(200)).body as Report;

  // Only Date is faked: the database driver and HTTP server keep real timers.
  function at(instant: string) {
    jest.useFakeTimers({
      now: new Date(instant),
      doNotFake: [
        'hrtime',
        'nextTick',
        'performance',
        'queueMicrotask',
        'setImmediate',
        'clearImmediate',
        'setInterval',
        'clearInterval',
        'setTimeout',
        'clearTimeout',
      ],
    });
  }

  function album(
    title = 'Ảnh cưới',
    status = 'published',
    deleteStatus = 'active',
  ) {
    const id = randomUUID();
    return db.album.create({
      data: { id, title, slug: id, status, deleteStatus },
    });
  }

  function stat(
    day: string,
    action: string,
    count: number,
    albumId: string | null = null,
  ) {
    return db.$executeRaw`
      INSERT INTO "DailyStat" (day, action, "albumId", count)
      VALUES (${day}::date, ${action}, ${albumId}, ${count})`;
  }

  const rows = () =>
    db.$queryRaw<
      {
        day: string;
        action: string;
        albumId: string | null;
        count: number;
      }[]
    >`SELECT day::text, action, "albumId", count FROM "DailyStat" ORDER BY day, action, "albumId"`;

  beforeAll(async () => {
    database = await startAlbumPostgres();
    database.deploy();
    db = new PrismaClient({ datasourceUrl: database.url });
    await db.$connect();
    app = await boot();
  });

  beforeEach(async () => {
    await db.$executeRaw`DELETE FROM "DailyStat"`;
    await db.album.deleteMany();
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  afterAll(async () => {
    try {
      await app?.close();
      await db?.$disconnect();
    } finally {
      await database?.container.stop();
    }
  });

  it('counts every one of 20 simultaneous clicks, with and without an album', async () => {
    at('2026-12-24T03:00:00Z');
    const a = await album();
    const responses = await Promise.all([
      ...Array.from({ length: 20 }, () =>
        click({ channel: 'zalo', albumSlug: a.slug }),
      ),
      ...Array.from({ length: 20 }, () => click({ channel: 'zalo' })),
    ]);
    expect(responses.map(({ status }) => status)).toEqual(Array(40).fill(204));
    expect(await rows()).toEqual([
      { day: '2026-12-24', action: 'zalo', albumId: a.id, count: 20 },
      { day: '2026-12-24', action: 'zalo', albumId: null, count: 20 },
    ]);
  });

  it('splits days at Vietnam midnight', async () => {
    at('2026-12-24T16:30:00Z'); // 23:30 on the 24th in Vietnam
    await click({ channel: 'phone' }).expect(204);
    at('2026-12-24T17:30:00Z'); // 00:30 on the 25th
    await click({ channel: 'phone' }).expect(204);
    expect(await rows()).toEqual([
      { day: '2026-12-24', action: 'phone', albumId: null, count: 1 },
      { day: '2026-12-25', action: 'phone', albumId: null, count: 1 },
    ]);
  });

  it('answers unknown, draft and deleted slugs like a public one and keeps them unattached', async () => {
    const visible = await album();
    const draft = await album('Nháp', 'draft');
    const deleted = await album('Đã xoá', 'published', 'deleted');
    const answers = [];
    for (const albumSlug of [
      visible.slug,
      draft.slug,
      deleted.slug,
      'khong-co',
    ]) {
      const { status, text } = await click({ channel: 'tiktok', albumSlug });
      answers.push({ status, text });
    }
    expect(answers).toEqual(Array(4).fill({ status: 204, text: '' }));
    expect(
      (await rows()).map(({ albumId, count }) => [albumId, count]),
    ).toEqual([
      [visible.id, 1],
      [null, 3],
    ]);
  });

  it('accepts a form-encoded body', async () => {
    const a = await album();
    await http()
      .post('/stats/contact-clicks')
      .type('form')
      .send(`channel=facebook&albumSlug=${a.slug}`)
      .expect(204);
    expect(await rows()).toMatchObject([
      { action: 'facebook', albumId: a.id, count: 1 },
    ]);
  });

  it('rejects other channels and unknown fields without counting', async () => {
    for (const body of [
      {},
      { channel: 'view' },
      { channel: 'instagram' },
      { channel: 'zalo', phone: '0900000000' },
      { channel: 'zalo', albumSlug: 'a\u0000b' },
    ]) {
      await click(body).expect(400);
    }
    expect(await rows()).toEqual([]);
  });

  it('shows the numbers to administrators only and only for 7, 30 or 90 days', async () => {
    await http().get('/stats/contact?days=7').expect(401);
    await read('?days=7', 'staff').expect(403);
    await read().expect(200).expect('Cache-Control', 'no-store').expect({
      days: 7,
      since: null,
      channels: noClicks,
      albums: [],
    });
    for (const query of ['', '?days=1', '?days=abc', '?days=7&days=30']) {
      await read(query).expect(400);
    }
  });

  it('reports the Vietnam date range, including today', async () => {
    at('2026-12-24T17:30:00Z'); // already the 25th in Vietnam
    await stat('2026-09-26', 'zalo', 1000); // 91st day back
    await stat('2026-09-27', 'zalo', 100); // 90th
    await stat('2026-11-26', 'zalo', 20); // 30th
    await stat('2026-12-18', 'zalo', 3); // 8th
    await stat('2026-12-19', 'zalo', 2); // 7th
    await stat('2026-12-25', 'zalo', 1);
    await stat('2026-12-25', 'view', 50);
    for (const [days, zalo] of [
      [7, 3],
      [30, 26],
      [90, 126],
    ]) {
      expect(await report(days)).toEqual({
        days,
        since: '2026-09-26',
        channels: { ...noClicks, zalo },
        albums: [],
      });
    }
  });

  it('ranks the ten most clicked albums that still exist', async () => {
    at('2026-12-24T03:00:00Z');
    const today = '2026-12-24';
    const listed: Awaited<ReturnType<typeof album>>[] = [];
    for (let i = 1; i <= 11; i++) {
      const a = await album('Bộ ' + i);
      await stat(today, 'zalo', i, a.id);
      listed.push(a);
    }
    const top = listed[10];
    await stat('2026-12-23', 'phone', 4, top.id);
    await stat(today, 'view', 30, top.id);
    await stat('2026-12-01', 'view', 500, top.id); // outside the range
    const viewedOnly = await album('Chỉ xem');
    await stat(today, 'view', 900, viewedOnly.id);
    const deleted = await album('Đã xoá', 'published', 'deleted');
    await stat(today, 'facebook', 99, deleted.id);
    await stat(today, 'tiktok', 5);

    const result = await report();

    expect(result.channels).toEqual({
      zalo: 66,
      phone: 4,
      facebook: 99,
      tiktok: 5,
    });
    expect(result.albums[0]).toEqual({
      id: top.id,
      title: 'Bộ 11',
      slug: top.slug,
      clicks: 15,
      views: 30,
    });
    expect(result.albums.map(({ title }) => title)).toEqual(
      [11, 10, 9, 8, 7, 6, 5, 4, 3, 2].map((i) => 'Bộ ' + i),
    );
    expect(result.albums[1]).toMatchObject({ clicks: 10, views: 0 });
  });

  it('counts a public album view per day beside the running total', async () => {
    at('2026-12-24T03:00:00Z');
    const a = await album();
    const draft = await album('Nháp', 'draft');
    await http().post(`/albums/${a.slug}/view`).expect(201);
    await http().post(`/albums/${a.slug}/view`).expect(201);
    await http().post(`/albums/${draft.slug}/view`).expect(201);
    expect(await rows()).toEqual([
      { day: '2026-12-24', action: 'view', albumId: a.id, count: 2 },
    ]);
    expect(
      (await db.album.findUniqueOrThrow({ where: { id: a.id } })).viewCount,
    ).toBe(2);
  });

  it('still records the view when the daily count cannot be written', async () => {
    const a = await album();
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    await db.$executeRaw`ALTER TABLE "DailyStat" RENAME TO "DailyStatAway"`;
    try {
      await http().post(`/albums/${a.slug}/view`).expect(201);
    } finally {
      await db.$executeRaw`ALTER TABLE "DailyStatAway" RENAME TO "DailyStat"`;
    }
    expect(
      (await db.album.findUniqueOrThrow({ where: { id: a.id } })).viewCount,
    ).toBe(1);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(warn.mock.calls)).not.toContain(a.slug);
  });

  it('allows 30 clicks a minute from one address', async () => {
    const limited = await boot(true);
    try {
      for (let i = 0; i < 30; i++) {
        await click({ channel: 'zalo' }, limited).expect(204);
      }
      await click({ channel: 'zalo' }, limited).expect(429);
      expect(await rows()).toMatchObject([{ count: 30 }]);
    } finally {
      await limited.close();
    }
  });
});
