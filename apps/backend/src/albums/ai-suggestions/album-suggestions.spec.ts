import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import type { Server } from 'node:http';
import request from 'supertest';
import sharp from 'sharp';
import { AuditService } from '../../audit/audit.service';
import { JWT_VERIFIER } from '../../auth/jwt-verifier.provider';
import { IMAGE_UPLOAD_CONTROLLER_RUNTIME } from '../../images/images.controller';
import { StorageService } from '../../images/storage.service';
import { PrismaService } from '../../prisma/prisma.service';
import { AlbumsModule } from '../albums.module';

const albumId = '00000000-0000-4000-8000-000000000001';
const tag = {
  id: '00000000-0000-4000-8000-000000000002',
  name: 'Hoa sen',
  slug: 'hoa-sen',
};
const category = {
  id: '00000000-0000-4000-8000-000000000003',
  name: 'Cưới',
  slug: 'cuoi',
};
const preview = '/albums/admin/' + albumId + '/ai-suggestions';
const candidates = '/albums/admin/ai-suggestions/candidates';
const lunaUrl = 'http://omniroute:20128/v1/responses';

function requestBody(init: RequestInit) {
  if (typeof init.body !== 'string')
    throw new Error('Expected a JSON request body');
  return init.body;
}

function luna(scores: unknown) {
  return Response.json({
    status: 'completed',
    output: [
      {
        type: 'message',
        content: [{ type: 'output_text', text: JSON.stringify(scores) }],
      },
    ],
  });
}

function workers(t0 = 0.91, c0 = 0.35) {
  return Response.json({
    success: true,
    result: {
      model: 'clef-flash',
      answers: {
        t0: { type: 'noul', noul: t0 },
        c0: { type: 'noul', noul: c0 },
      },
    },
  });
}

describe('admin album suggestions', () => {
  const countMatching = ({ where }: { where: { OR: unknown[] } }) =>
    Promise.resolve(where.OR.length);
  const db = {
    $transaction: (operation: (client: unknown) => Promise<unknown>) =>
      operation(db),
    album: { findUnique: jest.fn(), findMany: jest.fn() },
    image: { findMany: jest.fn() },
    $queryRaw: jest.fn(),
    tag: { findUnique: jest.fn(), findMany: jest.fn(), count: countMatching },
    category: {
      findUnique: jest.fn(),
      findMany: jest.fn(),
      count: countMatching,
    },
  };
  const config: Record<string, string> = {
    NODE_ENV: 'production',
    IMAGE_DELIVERY_MODE: 'imgproxy',
    IMGPROXY_BASE_URL: 'https://thumbs.example.test',
    IMGPROXY_KEY: '11'.repeat(32),
    IMGPROXY_SALT: '22'.repeat(32),
    CLOUDFLARE_R2_BUCKET_NAME: 'fixture-bucket',
    OMNIROUTE_BASE_URL: 'http://omniroute:20128/v1',
    OMNIROUTE_API_KEY: 'fixture-omni',
    CLOUDFLARE_AI_ACCOUNT_ID: 'a'.repeat(32),
    CLOUDFLARE_AI_API_TOKEN: 'fixture-workers',
  };
  const album = {
    id: albumId,
    title: 'Hoa sen - Private name',
    status: 'published',
    deleteStatus: 'active',
    tags: [],
    categories: [],
    coverImage: {
      albumId,
      uploadStatus: 'completed',
      r2ObjectKey: 'albums/fixture/cover.webp',
    },
  };
  let app: INestApplication;
  let server: Server;
  let api: ReturnType<typeof request.agent>;
  let http: jest.SpiedFunction<typeof fetch>;
  let role: string;
  let thumbnail: Uint8Array<ArrayBuffer>;

  beforeAll(async () => {
    thumbnail = Uint8Array.from(
      await sharp({
        create: { width: 8, height: 8, channels: 3, background: '#abc' },
      })
        .webp()
        .toBuffer(),
    );
    const module = await Test.createTestingModule({
      imports: [AlbumsModule],
    })
      .overrideProvider(PrismaService)
      .useValue(db)
      .overrideProvider(ConfigService)
      .useValue(new ConfigService(config))
      .overrideProvider(StorageService)
      .useValue({})
      .overrideProvider(IMAGE_UPLOAD_CONTROLLER_RUNTIME)
      .useValue({ mode: 'disabled', presignEnabled: false })
      .overrideProvider(AuditService)
      .useValue({ emit: jest.fn() })
      .overrideProvider(JWT_VERIFIER)
      .useValue({ verify: () => Promise.resolve({ role }) })
      .compile();
    app = module.createNestApplication();
    app.useLogger(false);
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        transformOptions: { enableImplicitConversion: true },
      }),
    );
    await app.init();
    server = app.getHttpServer() as Server;
    api = request.agent(server).set('Authorization', 'Bearer fixture-session');
  });

  beforeEach(() => {
    role = 'admin';
    config.ALBUM_AI_ENABLED = 'true';
    db.album.findUnique.mockResolvedValue(album);
    db.image.findMany.mockResolvedValue([]);
    db.tag.findUnique.mockResolvedValue(tag);
    db.category.findUnique.mockResolvedValue(category);
    db.tag.findMany.mockResolvedValue([tag]);
    db.category.findMany.mockResolvedValue([category]);
    http = jest
      .spyOn(globalThis, 'fetch')
      .mockRejectedValue(new Error('Unexpected HTTP'));
    http.mockResolvedValueOnce(
      new Response(thumbnail, {
        headers: { 'Content-Type': 'image/webp' },
      }),
    );
  });

  afterEach(() => {
    http.mockRestore();
    jest.clearAllMocks();
  });

  afterAll(async () => {
    await app?.close();
  });

  it('falls back directly to Clef Flash on exhausted Luna quota, with the same cover and separate credentials', async () => {
    http
      .mockResolvedValueOnce(
        Response.json({ error: 'quota exceeded' }, { status: 429 }),
      )
      .mockResolvedValueOnce(workers());
    await api
      .post(preview)
      .send({})
      .expect(200)
      .expect(({ body }) => {
        expect(body).toMatchObject({
          albumId,
          provider: 'cloudflare',
          model: '@cf/cloudflare/clef-flash',
          fallbackReason: 'quota',
          reviewRequired: true,
          tags: [{ ...tag, score: 0.91 }],
          categories: [],
        });
      });
    const [url, init] = http.mock.calls[2];
    expect(url).toBe(
      'https://api.cloudflare.com/client/v4/accounts/' +
        'a'.repeat(32) +
        '/ai/run/@cf/cloudflare/clef-flash',
    );
    expect(init).toMatchObject({
      method: 'POST',
      redirect: 'error',
      headers: { Authorization: 'Bearer fixture-workers' },
    });
    const cf = JSON.parse(requestBody(init)) as {
      images: string[];
      questions: Record<string, { instructions: string }>;
    };
    expect(cf).toMatchObject({
      model: 'clef-flash',
      questions: {
        t0: { type: 'noul' },
        c0: { type: 'noul' },
      },
    });
    expect(cf.questions.t0.instructions).toContain('Hoa sen');
    expect(cf.questions.c0.instructions).toContain('Cưới');
    expect(cf.images).toHaveLength(1);
    expect(requestBody(http.mock.calls[1][1])).toContain(cf.images[0]);
    expect(requestBody(init)).not.toMatch(
      /fixture-omni|Private name|albums\/fixture|thumbs\.example/,
    );
  });

  it.each([
    ['network', () => Promise.reject(new TypeError('gateway unreachable'))],
    [
      'timeout',
      () => Promise.reject(new DOMException('aborted', 'TimeoutError')),
    ],
    ['timeout', () => Promise.resolve(new Response(null, { status: 408 }))],
    ['upstream', () => Promise.resolve(new Response(null, { status: 503 }))],
    ['quota', () => Promise.resolve(new Response(null, { status: 402 }))],
    [
      'quota',
      () =>
        Promise.resolve(
          Response.json({
            status: 'failed',
            error: { code: 'insufficient_quota' },
          }),
        ),
    ],
  ] as const)(
    'uses Workers AI once on %s and can still suggest a category',
    async (reason, fail) => {
      http
        .mockImplementationOnce(fail)
        .mockResolvedValueOnce(workers(0.1, 0.94));
      await api
        .post(preview)
        .send({})
        .expect(200)
        .expect(({ body }) => {
          expect(body).toMatchObject({
            provider: 'cloudflare',
            fallbackReason: reason,
            reviewRequired: true,
            tags: [],
            categories: [{ ...category, score: 0.94 }],
          });
        });
      expect(http.mock.calls).toHaveLength(3);
    },
  );

  it.each([
    [
      'quota',
      () =>
        Promise.resolve(
          Response.json({ errors: ['sensitive details'] }, { status: 429 }),
        ),
    ],
    ['network', () => Promise.reject(new TypeError('sensitive details'))],
    [
      'timeout',
      () =>
        Promise.reject(new DOMException('sensitive details', 'TimeoutError')),
    ],
    ['rejected', () => Promise.resolve(new Response(null, { status: 403 }))],
  ] as const)(
    'fails safely when the backup also fails (%s)',
    async (backup, fail) => {
      http
        .mockResolvedValueOnce(new Response(null, { status: 502 }))
        .mockImplementationOnce(fail);
      await api
        .post(preview)
        .send({})
        .expect(503)
        .expect(({ body, text }) => {
          expect(body).toMatchObject({
            code: 'album_ai_unavailable',
            primary: 'upstream',
            backup,
          });
          expect(text).not.toMatch(
            /sensitive|fixture-|Private name|image\/webp|https?:/,
          );
        });
      expect(http.mock.calls).toHaveLength(3);
    },
  );

  it.each([
    ['unknown label', { t0: 0.98, c0: 0.9, invented: 1 }],
    ['missing score', { c0: 0.9 }],
    ['invalid range', { t0: -0.1, c0: 1.1 }],
    ['numeric string', { t0: '0.9', c0: 0.9 }],
    ['invalid JSON', null],
  ] as const)('never returns partial Luna data for %s', async (_, payload) => {
    http
      .mockResolvedValueOnce(payload ? luna(payload) : new Response('broken'))
      .mockResolvedValueOnce(workers(0.1, 0.1));
    await api
      .post(preview)
      .send({})
      .expect(200)
      .expect(({ body }) => {
        expect(body).toMatchObject({
          provider: 'cloudflare',
          fallbackReason: 'invalid_response',
          tags: [],
          categories: [],
        });
      });
  });

  it.each([
    ['unsuccessful reply', false, { type: 'noul', noul: 0.99 }],
    ['wrong answer type', true, { type: 'choice', noul: 0.99 }],
    ['out of range', true, { type: 'noul', noul: 1.05 }],
    ['missing probability', true, { type: 'noul' }],
  ] as const)(
    'rejects invalid Workers AI output (%s)',
    async (_, success, t0) => {
      http
        .mockRejectedValueOnce(new TypeError('offline'))
        .mockResolvedValueOnce(
          Response.json({
            success,
            result: { answers: { t0, c0: { type: 'noul', noul: 0.97 } } },
          }),
        );
      await api
        .post(preview)
        .send({})
        .expect(503)
        .expect(({ body }) => {
          expect(body).toMatchObject({
            code: 'album_ai_unavailable',
            backup: 'invalid_response',
          });
        });
    },
  );

  it.each([
    ['policy', 403, { error: { code: 'content_policy_violation' } }, true],
    ['access denied', 403, { error: { type: 'permission_denied' } }, false],
    ['ambiguous', 403, { message: 'content_policy_violation' }, false],
    [
      'mixed',
      403,
      { error: { type: 'permission_error', code: 'content_filter' } },
      false,
    ],
    ['authentication', 401, { error: { code: 'content_filter' } }, false],
    [
      'oversized',
      403,
      { error: { code: 'content_filter' }, extra: 'x'.repeat(256 * 1024) },
      false,
    ],
  ] as const)(
    'distinguishes a %s response on HTTP %i without fallback',
    async (_, status, payload, refused) => {
      http.mockResolvedValueOnce(Response.json(payload, { status }));
      await api
        .post(preview)
        .send({})
        .expect(503)
        .expect(({ body }) => {
          expect(body).toEqual({
            code: 'album_ai_unavailable',
            primary: 'rejected',
            ...(refused && { contentRefused: true }),
          });
        });
      expect(http).toHaveBeenCalledTimes(2);
    },
  );

  it.each([
    ['gateway authentication', () => new Response(null, { status: 401 })],
    ['gateway denied access', () => new Response(null, { status: 403 })],
    [
      'a wrapped authentication failure',
      () =>
        Response.json({ error: { code: 'invalid_api_key' } }, { status: 502 }),
    ],
    [
      'a wrapped policy error',
      () =>
        Response.json(
          { error: { type: 'content_policy_violation' } },
          { status: 502 },
        ),
    ],
    [
      'a refusal wrapped in a rate limit',
      () =>
        Response.json(
          { output: [{ type: 'message', content: [{ type: 'refusal' }] }] },
          { status: 429 },
        ),
    ],
    [
      'a content filter during an upstream outage',
      () =>
        Response.json(
          { incomplete_details: { reason: 'content_filter' } },
          { status: 503 },
        ),
    ],
    [
      'a rejected key in the response body',
      () =>
        Response.json({ status: 'failed', error: { code: 'invalid_api_key' } }),
    ],
    [
      'a policy error in the response body',
      () =>
        Response.json({
          status: 'failed',
          error: { code: 'content_policy_violation' },
        }),
    ],
    [
      'explicit refusal',
      () =>
        Response.json({
          status: 'completed',
          output: [{ type: 'message', content: [{ type: 'refusal' }] }],
        }),
    ],
    [
      'content filtering',
      () =>
        Response.json({
          status: 'incomplete',
          incomplete_details: { reason: 'content_filter' },
        }),
    ],
  ] as const)(
    'does not send the image to another service on %s',
    async (_, response) => {
      http.mockResolvedValueOnce(response()).mockResolvedValueOnce(workers());
      await api
        .post(preview)
        .send({})
        .expect(503)
        .expect(({ body }) => {
          expect(body).toMatchObject({
            code: 'album_ai_unavailable',
            primary: 'rejected',
          });
          expect(body).not.toHaveProperty('backup');
        });
      expect(http.mock.calls).toHaveLength(2);
    },
  );

  it('does not call any provider or fetch a cover when every candidate is already assigned', async () => {
    db.tag.findMany.mockResolvedValueOnce([]);
    db.category.findMany.mockResolvedValueOnce([]);
    await api
      .post(preview)
      .send({})
      .expect(200)
      .expect(({ body }) => {
        expect(body).toMatchObject({
          provider: null,
          reason: 'no_candidates',
          tags: [],
          categories: [],
        });
      });
    expect(http).not.toHaveBeenCalled();
  });

  it.each([
    {
      filter: { tagId: tag.id },
      answer: { t0: 0.93 },
      tags: [{ ...tag, score: 0.93 }],
      categories: [],
    },
    {
      filter: { categoryId: category.id },
      answer: { c0: 0.98 },
      tags: [],
      categories: [{ ...category, score: 0.98 }],
    },
  ])(
    'reviews only the new label $filter on a published album',
    async ({ filter, answer, tags, categories }) => {
      http.mockResolvedValueOnce(luna(answer));
      await api
        .post(preview)
        .send(filter)
        .expect(200)
        .expect(({ body }) => {
          expect(body).toMatchObject({
            tags,
            categories,
            provider: 'omniroute',
            nextPage: null,
          });
        });
      const lookup = 'tagId' in filter ? db.tag : db.category;
      expect(lookup.findMany.mock.calls).toMatchObject([
        [
          {
            where: {
              id: filter.tagId ?? filter.categoryId,
              albums: { none: { albumId } },
            },
          },
        ],
      ]);
    },
  );

  it('pages through unassigned tags and categories without exceeding the 64-question limit', async () => {
    db.tag.findMany.mockResolvedValueOnce(
      Array.from({ length: 33 }, (_, n) => ({
        id: 'tag-' + n,
        name: 'Tag ' + n,
        slug: 'tag-' + n,
      })),
    );
    db.category.findMany.mockResolvedValueOnce(
      Array.from({ length: 33 }, (_, n) => ({
        id: 'cat-' + n,
        name: 'Category ' + n,
        slug: 'cat-' + n,
      })),
    );
    const answers: Record<string, number> = {};
    for (let i = 0; i < 32; i++) {
      answers['t' + i] = 0.1;
      answers['c' + i] = 0.2;
    }
    http.mockResolvedValueOnce(luna(answers));
    await api
      .post(preview)
      .send({ page: 2 })
      .expect(200)
      .expect(({ body }) => {
        expect(body).toMatchObject({
          provider: 'omniroute',
          nextPage: 3,
          tags: [],
          categories: [],
        });
      });
    expect(requestBody(http.mock.calls[1][1])).not.toMatch(
      /Tag 32|Category 32/,
    );
    for (const table of [db.tag, db.category]) {
      expect(table.findMany.mock.calls).toMatchObject([
        [
          {
            where: { albums: { none: { albumId } } },
            skip: 32,
            take: 33,
            orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
          },
        ],
      ]);
    }
  });

  it.each([{ tagId: tag.id }, { categoryId: category.id }])(
    'lists older published albums missing %o without sending images',
    async (query) => {
      const older = {
        id: '00000000-0000-4000-8000-000000000010',
        title: 'Album 2024',
      };
      db.$queryRaw.mockResolvedValueOnce([older, { ...older, id: 'next' }]);
      await api
        .get(candidates)
        .query({ ...query, cursor: albumId, limit: 1 })
        .expect(200)
        .expect('Cache-Control', 'no-store')
        .expect({ items: [older], nextCursor: older.id });
      expect(db.$queryRaw).toHaveBeenCalledTimes(1);
      expect(db.$queryRaw).toHaveBeenCalledWith(
        expect.any(Array),
        expect.objectContaining({
          // A tag is also looked up among the exclusions.
          values: [
            ...Object.values(query),
            ...('tagId' in query ? [query.tagId] : []),
            albumId,
          ],
        }),
        2,
      );
      expect(http).not.toHaveBeenCalled();
    },
  );

  it.each([
    { tagId: tag.id, categoryId: category.id },
    { tagId: tag.id, page: 2 },
    { page: 0 },
    { tagId: null },
    { page: true },
    { page: 10001 },
    { page: 1.25 },
    { tagId: [tag.id] },
    { url: 'https://external.example.test' },
    { tagId: 'not-a-uuid' },
  ])(
    'rejects ambiguous or unsafe preview options %o before requesting data',
    async (payload) => {
      await api.post(preview).send(payload).expect(400);
      expect(http).not.toHaveBeenCalled();
      expect(db.album.findUnique).not.toHaveBeenCalled();
    },
  );

  describe('drafting what a label means', () => {
    const route = '/albums/admin/ai-suggestions/meaning';
    const label = { kind: 'tag', name: 'Hoa sen', tagId: tag.id };
    beforeEach(() => {
      db.tag.findMany.mockResolvedValue([{ name: 'Hoa mai' }]);
      db.album.findMany.mockResolvedValue([album]);
    });

    it('shows Luna the covers and other names, and returns text without saving', async () => {
      http.mockResolvedValueOnce(luna({ meaning: ' Có hoa sen\nthật ' }));
      await api
        .post(route)
        .send(label)
        .expect(200)
        .expect('Cache-Control', 'no-store')
        .expect({ meaning: 'Có hoa sen thật', covers: 1 });
      expect(http).toHaveBeenCalledTimes(2);
      const [url, init] = http.mock.calls[1];
      expect(url).toBe(lunaUrl);
      const sent = JSON.parse(requestBody(init)) as {
        input: { content: { type: string; text?: string }[] }[];
      };
      const [text, ...images] = sent.input[0].content;
      expect(JSON.parse(text.text)).toEqual({
        kind: 'tag',
        name: 'Hoa sen',
        otherLabels: ['Hoa mai'],
      });
      expect(images).toHaveLength(1);
      expect(requestBody(init)).not.toMatch(
        /Private name|albums\/fixture|thumbs\.example/,
      );
    });

    it.each([
      ['a gateway error', () => new Response(null, { status: 503 })],
      ['an exhausted quota', () => new Response(null, { status: 429 })],
      ['an empty answer', () => luna({ meaning: ' ' })],
      ['a missing answer', () => luna(null)],
      ['an overlong answer', () => luna({ meaning: 'a'.repeat(501) })],
    ])('reports %s without asking the scoring backup', async (_, reply) => {
      http.mockResolvedValueOnce(reply());
      await api
        .post(route)
        .send(label)
        .expect(503)
        .expect(({ body }) =>
          expect(body).toMatchObject({ code: 'album_ai_unavailable' }),
        );
      expect(http).toHaveBeenCalledTimes(2);
    });

    it('does not claim that no album has the label when its covers fail to load', async () => {
      http.mockReset().mockRejectedValue(new Error('storage down'));
      await api.post(route).send(label).expect(503);
      expect(http).toHaveBeenCalledTimes(1);
    });

    it('works from the name alone for a new label', async () => {
      http.mockReset().mockResolvedValueOnce(luna({ meaning: 'Có hoa' }));
      await api
        .post(route)
        .send({ kind: 'category', name: 'Hoa' })
        .expect(200)
        .expect({ meaning: 'Có hoa', covers: 0 });
      expect(db.album.findMany).not.toHaveBeenCalled();
    });

    it('rejects bad input, visitors and use while AI is off before calling out', async () => {
      for (const body of [
        { kind: 'tag', name: '' },
        { kind: 'tag', name: 'a'.repeat(101) },
        { kind: 'album', name: 'Hoa' },
        { ...label, kind: 'category' },
        { ...label, tagId: 'x' },
      ]) {
        await api.post(route).send(body).expect(400);
      }
      await request(server).post(route).send(label).expect(401);
      role = 'user';
      await api.post(route).send(label).expect(403);
      role = 'admin';
      config.ALBUM_AI_ENABLED = 'false';
      await api.post(route).send(label).expect(503);
      expect(http).not.toHaveBeenCalled();
    });
  });

  it('protects both routes with the application JWT guard', async () => {
    await request(server).get(candidates).query({ tagId: tag.id }).expect(401);
    await request(server).post(preview).send({}).expect(401);
    expect(db.album.findUnique).not.toHaveBeenCalled();
    expect(db.$queryRaw).not.toHaveBeenCalled();
    expect(http).not.toHaveBeenCalled();
  });

  it('denies both endpoints to a signed-in non-admin before any database or AI work', async () => {
    role = 'staff';
    await api.get(candidates).query({ tagId: tag.id }).expect(403);
    await api.post(preview).send({}).expect(403);
    expect(db.album.findUnique).not.toHaveBeenCalled();
    expect(db.$queryRaw).not.toHaveBeenCalled();
    expect(http).not.toHaveBeenCalled();
  });

  it.each([
    {},
    { tagId: tag.id, categoryId: category.id },
    { tagId: tag.id, limit: 51 },
    { tagId: tag.id, cursor: 'bad' },
  ])('does not scan the library for invalid filters %o', async (query) => {
    await api.get(candidates).query(query).expect(400);
    expect(db.$queryRaw).not.toHaveBeenCalled();
    expect(http).not.toHaveBeenCalled();
  });

  it('does not scan the library for a deleted tag', async () => {
    db.tag.findUnique.mockResolvedValueOnce(null);
    await api.get(candidates).query({ tagId: tag.id }).expect(404);
    expect(db.$queryRaw).not.toHaveBeenCalled();
    expect(http).not.toHaveBeenCalled();
  });

  it('does not expose draft, deleted or missing albums to a provider', async () => {
    db.album.findUnique.mockResolvedValueOnce(null);
    await api.post(preview).send({}).expect(404);
    expect(db.album.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: albumId, status: 'published', deleteStatus: 'active' },
      }),
    );
    expect(http).not.toHaveBeenCalled();
  });

  it.each([
    null,
    { ...album.coverImage, uploadStatus: 'pending' },
    { ...album.coverImage, albumId: 'other' },
    { ...album.coverImage, r2ObjectKey: 'staging/cover' },
  ])(
    'rejects absent, pending, unrelated or unapproved covers (%#)',
    async (coverImage) => {
      db.album.findUnique.mockResolvedValueOnce({ ...album, coverImage });
      await api.post(preview).send({}).expect(422);
      expect(http).not.toHaveBeenCalled();
    },
  );

  it('starts with outbound AI off unless explicitly enabled', async () => {
    config.ALBUM_AI_ENABLED = '';
    await api
      .post(preview)
      .send({})
      .expect(503)
      .expect(({ body }) => {
        expect(body).toMatchObject({ code: 'album_ai_disabled' });
      });
    expect(db.album.findUnique).not.toHaveBeenCalled();
    expect(http).not.toHaveBeenCalled();
  });

  it.each([
    ['transport failure', () => Promise.reject(new Error('private path'))],
    ['wrong type', () => Promise.resolve(Response.json({}))],
    [
      'empty body',
      () =>
        Promise.resolve(
          new Response('', { headers: { 'Content-Type': 'image/webp' } }),
        ),
    ],
    [
      'oversized body without a length header',
      () =>
        Promise.resolve(
          new Response(new Uint8Array(1024 * 1024 + 1), {
            headers: { 'Content-Type': 'image/webp' },
          }),
        ),
    ],
    [
      'invalid image',
      () =>
        Promise.resolve(
          new Response('pretend bytes', {
            headers: { 'Content-Type': 'image/webp' },
          }),
        ),
    ],
    [
      'a PNG labelled as WebP',
      async () =>
        new Response(Uint8Array.from(await sharp(thumbnail).png().toBuffer()), {
          headers: { 'Content-Type': 'image/webp' },
        }),
    ],
    [
      'a cover exceeding the requested size',
      async () =>
        new Response(
          Uint8Array.from(
            await sharp(thumbnail).resize(1000, 10).webp().toBuffer(),
          ),
          { headers: { 'Content-Type': 'image/webp' } },
        ),
    ],
  ] as const)('does not forward an unusable cover (%s)', async (_, load) => {
    http
      .mockReset()
      .mockImplementationOnce(load)
      .mockResolvedValueOnce(luna({ t0: 0.95, c0: 0.45 }));
    await api
      .post(preview)
      .send({})
      .expect(503)
      .expect(({ body, text }) => {
        expect(body).toMatchObject({ code: 'album_cover_unavailable' });
        expect(text).not.toMatch(
          /private path|albums\/fixture|thumbs\.example/,
        );
      });
    expect(http.mock.calls).toHaveLength(1);
  });

  it('shows both AI services the cover first, then the other photos that load', async () => {
    db.image.findMany.mockResolvedValue(
      ['a', 'b', 'broken', 'c', 'd', 'e'].map((name) => ({
        r2ObjectKey: 'albums/fixture/' + name + '.webp',
      })),
    );
    const colors = { cover: '#f00', d: '#00f' };
    http.mockReset().mockImplementation(async (url, init) => {
      if (url === lunaUrl) return new Response(null, { status: 503 });
      if ((url as string).startsWith('https://api.cloudflare.com/'))
        return workers();
      expect(init).toMatchObject({ redirect: 'error' });
      const source = Buffer.from(
        (url as string).split('/').pop(),
        'base64url',
      ).toString();
      const name = /fixture\/(\w+)\.webp/.exec(source)[1];
      if (!(name in colors)) return new Response(null, { status: 500 });
      const pixels = await sharp({
        create: {
          width: 8,
          height: 8,
          channels: 3,
          background: colors[name as keyof typeof colors],
        },
      })
        .webp({ lossless: true })
        .toBuffer();
      return new Response(Uint8Array.from(pixels), {
        headers: { 'Content-Type': 'image/webp' },
      });
    });
    await api.post(preview).send({}).expect(200);
    const sent = http.mock.calls.filter(([, init]) => init.method === 'POST');
    const primary = JSON.parse(requestBody(sent[0][1])) as {
      input: { content: { image_url?: string }[] }[];
    };
    const backup = JSON.parse(requestBody(sent[1][1])) as { images: string[] };
    const seen = primary.input[0].content.slice(1).map((c) => c.image_url);
    expect(backup.images).toEqual(seen);
    const dominant = await Promise.all(
      seen.map(async (image) => {
        const { channels } = await sharp(
          Buffer.from(image.split(',')[1], 'base64'),
        ).stats();
        return channels[0].mean > 128 ? 'cover' : 'd';
      }),
    );
    expect(dominant).toEqual(['cover', 'd']);
  });

  it('preserves orientation while removing image metadata before sending the thumbnail', async () => {
    const source = await sharp(thumbnail)
      .resize(12, 8)
      .withMetadata({ orientation: 6 })
      .webp()
      .toBuffer();
    expect((await sharp(source).metadata()).exif).toBeDefined();
    http
      .mockReset()
      .mockResolvedValueOnce(
        new Response(Uint8Array.from(source), {
          headers: { 'Content-Type': 'image/webp' },
        }),
      )
      .mockResolvedValueOnce(luna({ t0: 0.95, c0: 0.45 }));
    await api.post(preview).send({}).expect(200);
    const body = JSON.parse(requestBody(http.mock.calls[1][1])) as {
      input: { content: { image_url?: string }[] }[];
    };
    const image = body.input[0].content[1].image_url;
    const output = await sharp(
      Buffer.from(image.split(',')[1], 'base64'),
    ).metadata();
    expect(output).toMatchObject({ format: 'webp', width: 8, height: 12 });
    expect(output.exif).toBeUndefined();
    expect(output.icc).toBeUndefined();
  });

  it('discards an oversized model response even without Content-Length, then makes one fallback request', async () => {
    const huge = luna({ t0: 0.99, c0: 0.92 });
    const response = new Response(' '.repeat(256 * 1024) + (await huge.text()));
    http.mockResolvedValueOnce(response).mockResolvedValueOnce(workers());
    await api
      .post(preview)
      .send({})
      .expect(200)
      .expect(({ body }) => {
        expect(body).toMatchObject({
          provider: 'cloudflare',
          fallbackReason: 'invalid_response',
        });
      });
  });

  it.each([
    ['OMNIROUTE_API_KEY', '  '],
    ['OMNIROUTE_API_KEY', 'broken\nheader'],
    ['OMNIROUTE_BASE_URL', 'https://unexpected.example.test/v1'],
    ['OMNIROUTE_BASE_URL', 'http://localhost:20128/v1'],
    ['OMNIROUTE_BASE_URL', 'http://localhost:23128/v1'],
  ] as const)(
    'keeps data local if %s is missing or points to another gateway',
    async (key, value) => {
      const previous = config[key];
      config[key] = value;
      try {
        await api
          .post(preview)
          .send({})
          .expect(503)
          .expect(({ body }) => {
            expect(body).toMatchObject({
              code: 'album_ai_unavailable',
              primary: 'configuration',
            });
          });
        expect(http).not.toHaveBeenCalled();
      } finally {
        config[key] = previous;
      }
    },
  );

  it.each([
    ['CLOUDFLARE_AI_ACCOUNT_ID', '../other'],
    ['CLOUDFLARE_AI_ACCOUNT_ID', 'x'.repeat(32)],
    ['CLOUDFLARE_AI_ACCOUNT_ID', 'b'.repeat(31)],
    ['CLOUDFLARE_AI_API_TOKEN', ''],
    ['CLOUDFLARE_AI_API_TOKEN', '  '],
    ['CLOUDFLARE_AI_API_TOKEN', 'broken\nheader'],
  ] as const)(
    'does not make a backup request when %s is invalid',
    async (key, value) => {
      const before = config[key];
      config[key] = value;
      try {
        http
          .mockResolvedValueOnce(new Response(null, { status: 429 }))
          .mockResolvedValueOnce(workers());
        await api
          .post(preview)
          .send({})
          .expect(503)
          .expect(({ body }) => {
            expect(body).toMatchObject({
              code: 'album_ai_unavailable',
              primary: 'quota',
              backup: 'configuration',
            });
          });
        expect(http.mock.calls).toHaveLength(2);
      } finally {
        config[key] = before;
      }
    },
  );

  it('bounds simultaneous previews, blocks duplicate albums and frees the slot after an upstream error', async () => {
    const secondId = '00000000-0000-4000-8000-000000000004';
    const thirdId = '00000000-0000-4000-8000-000000000005';
    const path = (id: string) => '/albums/admin/' + id + '/ai-suggestions';
    const cover = () =>
      new Response(thumbnail, { headers: { 'Content-Type': 'image/webp' } });
    db.album.findUnique.mockImplementation(
      ({ where }: { where: { id: string } }) =>
        Promise.resolve({
          ...album,
          id: where.id,
          coverImage: { ...album.coverImage, albumId: where.id },
        }),
    );
    http.mockReset().mockRejectedValue(new Error('No extra requests'));
    const hold = async (id: string) => {
      let reached: () => void;
      let finish: (response: Response) => void;
      const started = new Promise<void>((resolve) => {
        reached = resolve;
      });
      const response = new Promise<Response>((resolve) => {
        finish = resolve;
      });
      http.mockResolvedValueOnce(cover()).mockImplementationOnce(() => {
        reached();
        return response;
      });
      const done = api
        .post(path(id))
        .send({})
        .then((result) => result.status);
      await started;
      return { done, finish };
    };
    const first = await hold(albumId);
    const second = await hold(secondId);
    try {
      await api
        .post(path(thirdId))
        .send({})
        .expect(429)
        .expect({ code: 'album_ai_busy' });
      expect(http.mock.calls).toHaveLength(4);
      second.finish(new Response(null, { status: 403 }));
      expect(await second.done).toBe(503);
      await api.post(preview).send({}).expect(429);
      expect(http.mock.calls).toHaveLength(4);
      http
        .mockResolvedValueOnce(cover())
        .mockResolvedValueOnce(luna({ t0: 0.84, c0: 0.1 }));
      await api.post(path(thirdId)).send({}).expect(200);
    } finally {
      first.finish(luna({ t0: 0.84, c0: 0.1 }));
      second.finish(new Response(null, { status: 403 }));
      await Promise.all([first.done, second.done]);
    }
  });

  it('allows the studio tunnel in development and needs no fallback token for a healthy Luna response', async () => {
    const previous = { ...config };
    config.NODE_ENV = 'development';
    config.OMNIROUTE_BASE_URL = 'http://localhost:23128/v1/';
    config.CLOUDFLARE_AI_API_TOKEN = '';
    try {
      http.mockResolvedValueOnce(luna({ t0: 0.8, c0: 0.799 }));
      await api
        .post(preview)
        .send({})
        .expect(200)
        .expect(({ body }) => {
          expect(body).toMatchObject({
            provider: 'omniroute',
            fallbackReason: null,
            tags: [{ ...tag, score: 0.8 }],
            categories: [],
          });
        });
      expect(http.mock.calls).toHaveLength(2);
      expect(http.mock.calls[1][0]).toBe('http://localhost:23128/v1/responses');
    } finally {
      Object.assign(config, previous);
    }
  });

  it('can list albums while AI is off, then send only the selected new tag to the fallback', async () => {
    config.ALBUM_AI_ENABLED = 'false';
    const item = { id: albumId, title: album.title };
    db.$queryRaw.mockResolvedValueOnce([item]);
    await api
      .get(candidates)
      .query({ tagId: tag.id })
      .expect(200)
      .expect({ items: [item], nextCursor: null });
    expect(http).not.toHaveBeenCalled();
    config.ALBUM_AI_ENABLED = 'true';
    http
      .mockResolvedValueOnce(new Response(null, { status: 429 }))
      .mockResolvedValueOnce(
        Response.json({
          success: true,
          result: {
            model: 'clef-flash',
            answers: { t0: { type: 'noul', noul: 0.9 } },
          },
        }),
      );
    await api
      .post(preview)
      .send({ tagId: tag.id })
      .expect(200)
      .expect({
        albumId,
        provider: 'cloudflare',
        model: '@cf/cloudflare/clef-flash',
        fallbackReason: 'quota',
        reviewRequired: true,
        nextPage: null,
        tags: [{ ...tag, score: 0.9 }],
        categories: [],
      });
    expect(db.category.findMany).not.toHaveBeenCalled();
    for (const [, init] of http.mock.calls.slice(1)) {
      expect(requestBody(init)).toContain(tag.name);
      expect(requestBody(init)).not.toContain(category.name);
      expect(requestBody(init)).not.toContain(album.title);
    }
    db.tag.findMany.mockResolvedValueOnce([]);
    await api
      .post(preview)
      .send({ tagId: tag.id })
      .expect(200)
      .expect(({ body }) => {
        expect(body).toMatchObject({
          reason: 'no_candidates',
          reviewRequired: false,
        });
      });
    expect(http.mock.calls).toHaveLength(3);
  });

  it('previews a matching tag with Luna and leaves the uncertain category for review', async () => {
    http.mockResolvedValueOnce(luna({ t0: 0.97, c0: 0.52 }));
    await api
      .post(preview)
      .send({})
      .expect(200)
      .expect('Cache-Control', 'no-store')
      .expect(({ body }) => {
        expect(body).toMatchObject({
          albumId,
          provider: 'omniroute',
          model: 'cx/gpt-6-luna',
          reviewRequired: true,
          tags: [{ ...tag, score: 0.97 }],
          categories: [],
        });
      });
    expect(http.mock.calls.map(([url]) => url)).toEqual([
      expect.stringMatching(/^https:\/\/thumbs\.example\.test\//),
      lunaUrl,
    ]);
    const init = http.mock.calls[1][1];
    expect(init).toMatchObject({
      method: 'POST',
      redirect: 'error',
      headers: { Authorization: 'Bearer fixture-omni' },
    });
    expect(JSON.parse(requestBody(init))).toMatchObject({
      model: 'cx/gpt-6-luna',
      store: false,
      text: { format: { type: 'json_schema', strict: true } },
    });
    expect(requestBody(init)).toContain('data:image/webp;base64,');
    expect(requestBody(init)).not.toMatch(
      /Private name|albums\/fixture|thumbs\.example|fixture-workers/,
    );
  });
});
