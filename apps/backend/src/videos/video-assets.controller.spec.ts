import { type ExecutionContext, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { unlink } from 'node:fs/promises';
import { AuditService } from '../audit/audit.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { VideoAssetsController } from './video-assets.controller';
import { VideoAssetsService } from './video-assets.service';

describe('video upload access', () => {
  let app: INestApplication;
  const upload = jest.fn(async (file: Express.Multer.File) => {
    await unlink(file.path);
    return { key: 'fixture', url: 'preview' };
  });

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [VideoAssetsController],
      providers: [
        { provide: VideoAssetsService, useValue: { upload } },
        { provide: AuditService, useValue: { emit: jest.fn() } },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate(context: ExecutionContext) {
          const req = context.switchToHttp().getRequest();
          req.user = { role: req.headers['x-test-role'] };
          return true;
        },
      })
      .compile();
    app = module.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('denies non-admin users before processing multipart content', async () => {
    await request(app.getHttpServer())
      .post('/videos/admin/assets')
      .set('x-test-role', 'editor')
      .attach('file', Buffer.from('sample'), 'test.mp4')
      .expect(403);
    expect(upload).not.toHaveBeenCalled();
  });

  it('passes a single disk-backed file to the encoder for an administrator', async () => {
    await request(app.getHttpServer())
      .post('/videos/admin/assets')
      .set('x-test-role', 'admin')
      .attach('file', Buffer.from('sample'), 'test.mp4')
      .expect(201, { key: 'fixture', url: 'preview' });
    expect(upload).toHaveBeenCalledWith(
      expect.objectContaining({
        path: expect.any(String),
        mimetype: 'video/mp4',
        size: 6,
      }),
    );
  });
});
