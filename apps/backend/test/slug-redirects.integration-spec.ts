import { INestApplication, ValidationPipe } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { ThrottlerModule } from '@nestjs/throttler';
import { PrismaClient } from '@prisma/client';
import type { Server } from 'node:http';
import request from 'supertest';
import { startAlbumPostgres } from './album-postgres';
import { PrismaService } from '../src/prisma/prisma.service';
import { SlugRedirectsModule } from '../src/slug-redirects/slug-redirects.module';
import { ApiThrottlerGuard } from '../src/throttling/api-throttler.guard';

describe('old public addresses (disposable PostgreSQL)', () => {
  jest.setTimeout(110_000);
  let database: Awaited<ReturnType<typeof startAlbumPostgres>>;
  let db: PrismaClient;
  let app: INestApplication;

  beforeAll(async () => {
    database = await startAlbumPostgres();
    database.deploy();
    db = new PrismaClient({ datasourceUrl: database.url });
    const module = await Test.createTestingModule({
      imports: [
        SlugRedirectsModule,
        // Far below the number of lookups made here: the web server asks from
        // one address for every visitor, so lookups must not be counted.
        ThrottlerModule.forRoot([{ ttl: 60000, limit: 2 }]),
      ],
      providers: [{ provide: APP_GUARD, useClass: ApiThrottlerGuard }],
    })
      .overrideProvider(PrismaService)
      .useValue(db)
      .compile();
    app = module.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.listen(0, '127.0.0.1');
  });

  afterAll(async () => {
    try {
      await app?.close();
      await db?.$disconnect();
    } finally {
      await database?.container.stop();
    }
  });

  const lookup = (type: string, slug: string) =>
    request(app.getHttpServer() as Server)
      .get('/slug-redirects')
      .query({ type, slug });

  async function expectCurrent(type: string, old: string, current: string) {
    const response = await lookup(type, old);
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ slug: current });
  }

  async function expectNothing(type: string, slug: string) {
    expect((await lookup(type, slug)).status).toBe(404);
  }

  const published = (slug: string) =>
    db.album.create({
      data: { title: slug, slug, status: 'published' },
    });
  const rename = (id: string, slug: string) =>
    db.album.update({ where: { id }, data: { slug } });

  it('sends every former album address straight to the current one', async () => {
    const album = await published('he-2026');
    await expectNothing('album', 'he-2026');
    await rename(album.id, 'mua-he');
    await rename(album.id, 'mua-he-nha-trang');

    await expectCurrent('album', 'he-2026', 'mua-he-nha-trang');
    await expectCurrent('album', 'mua-he', 'mua-he-nha-trang');
  });

  it('does not loop when an address is taken back', async () => {
    const album = await published('bien-xanh');
    await rename(album.id, 'bien-dem');
    await rename(album.id, 'bien-xanh');

    await expectNothing('album', 'bien-xanh');
    await expectCurrent('album', 'bien-dem', 'bien-xanh');
  });

  it('keeps drafts and removed albums private', async () => {
    const album = await published('co-dau');
    await rename(album.id, 'co-dau-moi');

    await db.album.update({
      where: { id: album.id },
      data: { status: 'draft' },
    });
    await expectNothing('album', 'co-dau');

    await db.album.update({
      where: { id: album.id },
      data: { status: 'published', deleteStatus: 'deleted' },
    });
    await expectNothing('album', 'co-dau');
  });

  it('gives an old address back to the record that takes it', async () => {
    const album = await published('gia-dinh');
    await rename(album.id, 'gia-dinh-2025');
    await db.album.create({ data: { title: 'draft', slug: 'gia-dinh' } });

    await expectNothing('album', 'gia-dinh');
  });

  it('remembers tag and category addresses, per type', async () => {
    const tag = await db.tag.create({ data: { name: 'Mưa', slug: 'mua' } });
    const category = await db.category.create({
      data: { name: 'Cưới', slug: 'cuoi' },
    });
    await db.tag.update({ where: { id: tag.id }, data: { slug: 'ngay-mua' } });
    await db.category.update({
      where: { id: category.id },
      data: { slug: 'anh-cuoi' },
    });

    await expectCurrent('tag', 'mua', 'ngay-mua');
    await expectCurrent('category', 'cuoi', 'anh-cuoi');
    await expectNothing('category', 'mua');
    await expectNothing('album', 'cuoi');

    await db.tag.delete({ where: { id: tag.id } });
    await expectNothing('tag', 'mua');
  });

  it('refuses a request it cannot answer', async () => {
    expect((await lookup('image', 'mua')).status).toBe(400);
    expect((await lookup('album', '')).status).toBe(400);
    await expectNothing('album', 'chua-tung-co');
  });
});
