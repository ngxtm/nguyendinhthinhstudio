import { NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaService } from '../prisma/prisma.service';
import { AlbumsService } from './albums.service';

describe('album public/admin read contracts', () => {
  const album = {
    findMany: jest.fn(),
    findUnique: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn(),
  };
  const published = {
    id: 'a',
    title: 'A',
    slug: 'a',
    status: 'published',
    deleteStatus: 'active',
    tags: [],
    categories: [],
    images: [],
    _count: { images: 0 },
  };
  const draft = {
    ...published,
    status: 'draft',
    slug: 'testing-223',
    googleDriveLink: 'private',
  };
  let service: AlbumsService;

  beforeEach(async () => {
    jest.resetAllMocks();
    const module = await Test.createTestingModule({
      providers: [
        AlbumsService,
        { provide: PrismaService, useValue: { album } },
      ],
    })
      .useMocker(() => ({}))
      .compile();
    service = module.get(AlbumsService);
  });

  it('public list rejects privileged status and always queries published active albums', async () => {
    album.findMany.mockResolvedValue([]);
    await expect(service.findAll({ status: 'draft' })).rejects.toThrow();
    expect(album.findMany).not.toHaveBeenCalled();
    await service.findAll({ status: 'published' });
    expect(album.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { status: 'published', deleteStatus: 'active' },
      }),
    );
  });

  it('public detail queries only published active albums and strips private fields', async () => {
    album.findUnique.mockResolvedValue({
      ...published,
      googleDriveLink: 'private',
      scheduledPublishAt: null,
      deleteStartedAt: null,
      metaTitle: null,
      metaDescription: null,
    });
    const result = await service.findBySlug('a');
    expect(album.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { slug: 'a', status: 'published', deleteStatus: 'active' },
      }),
    );
    expect(result).not.toHaveProperty('googleDriveLink');
    expect(result).not.toHaveProperty('scheduledPublishAt');
    expect(result).not.toHaveProperty('deleteStatus');
    expect(result).not.toHaveProperty('deleteStartedAt');
    expect(result).not.toHaveProperty('classificationVersion');
    expect(result).not.toHaveProperty('_count');
    expect(result.imageCount).toBe(0);
  });

  it('public detail throws when the album is missing', async () => {
    album.findUnique.mockResolvedValue(null);
    await expect(service.findBySlug('missing')).rejects.toThrow(
      NotFoundException,
    );
  });

  it('public detail does not increment view count (delegated to the view endpoint)', async () => {
    album.findUnique.mockResolvedValue(published);
    await service.findBySlug('a');
    expect(album.update).not.toHaveBeenCalled();
    expect(album.updateMany).not.toHaveBeenCalled();
  });

  it('provides an admin album read path without view increment', async () => {
    album.findUnique.mockResolvedValue(draft);
    const result = await service.findAdminById('a');
    expect(result.googleDriveLink).toBe('private');
    expect(result.classificationVersion).toMatch(/^[a-f0-9]{64}$/);
    expect(album.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'a' } }),
    );
    expect(album.update).not.toHaveBeenCalled();
    expect(album.updateMany).not.toHaveBeenCalled();
  });

  it('provides an admin slug read path for draft albums', async () => {
    album.findUnique.mockResolvedValue(draft);
    const result = await service.findAdminBySlug('testing-223');
    expect(result.status).toBe('draft');
    expect(result.googleDriveLink).toBe('private');
    expect(result.classificationVersion).toMatch(/^[a-f0-9]{64}$/);
    expect(album.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { slug: 'testing-223' } }),
    );
  });
});
