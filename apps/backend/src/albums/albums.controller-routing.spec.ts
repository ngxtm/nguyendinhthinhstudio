import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AlbumsController } from './albums.controller';
import { AlbumsService } from './albums.service';
import { RecommendationService } from './recommendation.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';

describe('AlbumsController route ordering', () => {
  let app: INestApplication;
  const albumsService = {
    findBySlug: jest.fn(),
    findAdminAll: jest.fn(),
    getGalleryFilters: jest.fn().mockResolvedValue({ source: 'filters' }),
    findAdminBySlug: jest.fn(),
    moveImages: jest.fn(),
    incrementView: jest.fn().mockResolvedValue(undefined),
  };

  beforeEach(async () => {
    albumsService.findBySlug.mockResolvedValue({ source: 'public' });
    albumsService.findAdminAll.mockResolvedValue({ source: 'admin' });
    albumsService.findAdminBySlug.mockResolvedValue({ source: 'admin-slug' });
    albumsService.moveImages.mockResolvedValue({ source: 'moved' });

    const moduleRef = await Test.createTestingModule({
      controllers: [AlbumsController],
      providers: [
        { provide: AlbumsService, useValue: albumsService },
        { provide: RecommendationService, useValue: {} },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true })
      .compile();

    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterEach(async () => {
    await app.close();
    jest.clearAllMocks();
  });

  it('dispatches the static admin collection route before the public slug route', async () => {
    await request(app.getHttpServer())
      .get('/albums/admin')
      .expect(200)
      .expect({ source: 'admin' });

    expect(albumsService.findAdminAll).toHaveBeenCalledTimes(1);
    expect(albumsService.findBySlug).not.toHaveBeenCalled();
  });

  it('counts filters instead of looking for an album named filters', async () => {
    await request(app.getHttpServer())
      .get('/albums/filters?tag=studio')
      .expect(200)
      .expect({ source: 'filters' });

    expect(albumsService.findBySlug).not.toHaveBeenCalled();
  });

  it('dispatches the authenticated admin slug route', async () => {
    await request(app.getHttpServer())
      .get('/albums/admin/slug/testing-223')
      .expect(200)
      .expect({ source: 'admin-slug' });

    expect(albumsService.findAdminBySlug).toHaveBeenCalledWith('testing-223');
  });

  it('dispatches the authenticated album image move route', async () => {
    await request(app.getHttpServer())
      .post('/albums/source-album/images/move')
      .send({
        imageIds: ['image-1'],
        targetAlbumId: 'target-album',
      })
      .expect(201)
      .expect({ source: 'moved' });

    expect(albumsService.moveImages).toHaveBeenCalledWith('source-album', {
      imageIds: ['image-1'],
      targetAlbumId: 'target-album',
    });
  });
});
