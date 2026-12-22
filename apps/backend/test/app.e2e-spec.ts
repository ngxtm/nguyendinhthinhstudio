import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { Server } from 'node:http';
import { AppModule } from './../src/app.module';
import { PrismaService } from './../src/prisma/prisma.service';

describe('AppController (e2e)', () => {
  let app: INestApplication<Server>;

  beforeAll(async () => {
    jest.replaceProperty(process, 'env', {
      ...process.env,
      IMAGE_UPLOAD_PRESIGN_ENABLED: 'false',
      IMAGE_UPLOAD_INGRESS_MODE: 'disabled',
    });
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(PrismaService)
      .useValue({})
      .compile();

    app = moduleFixture.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    try {
      await app?.close();
    } finally {
      jest.restoreAllMocks();
    }
  });

  it('does not serve a public document at the API root', () => {
    return request(app.getHttpServer()).get('/').expect(404);
  });

  it('reports health without requiring a session', () => {
    return request(app.getHttpServer())
      .get('/health')
      .expect(200, { status: 'ok' });
  });

  it('disallows crawling the API host', () => {
    return request(app.getHttpServer())
      .get('/robots.txt')
      .expect('Content-Type', /^text\/plain/)
      .expect(200, 'User-agent: *\nDisallow: /\n');
  });
});
