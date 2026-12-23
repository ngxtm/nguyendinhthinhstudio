import { NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { PrismaService } from '../prisma/prisma.service';
import { CategoriesService } from './categories.service';
import type { RecommendationService } from '../albums/recommendation.service';

describe('CategoriesService public gallery navigation', () => {
  const category = {
    findMany: jest.fn(),
    findUnique: jest.fn(),
  };
  const prisma = { category } as unknown as PrismaService;
  let service: CategoriesService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new CategoriesService(prisma, new ConfigService(), {
      clearCache: jest.fn(),
    } as unknown as RecommendationService);
  });

  it('returns an ordered public navigation tree backed by published active albums', async () => {
    category.findMany.mockResolvedValue([
      {
        id: 'nu',
        name: 'Nữ',
        slug: 'nu',
        description: null,
        parentId: null,
        navigationOrder: 10,
        updatedAt: new Date('2026-07-28T00:00:00.000Z'),
        _count: { albums: 2 },
      },
      {
        id: 'beauty',
        name: 'Beauty',
        slug: 'beauty',
        description: 'Album beauty',
        parentId: 'nu',
        navigationOrder: 20,
        updatedAt: new Date('2026-07-28T00:00:00.000Z'),
        _count: { albums: 1 },
      },
    ]);

    await expect((service as any).findPublicNavigation()).resolves.toEqual([
      expect.objectContaining({
        id: 'nu',
        slug: 'nu',
        hasAlbums: true,
        children: [
          expect.objectContaining({
            id: 'beauty',
            slug: 'beauty',
            hasAlbums: true,
            children: [],
          }),
        ],
      }),
    ]);

    expect(category.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          showInNavigation: true,
          albums: {
            some: {
              album: { status: 'published', deleteStatus: 'active' },
            },
          },
        }),
      }),
    );
  });

  it('tells whether a public category has albums, not how many', async () => {
    category.findUnique.mockResolvedValue({
      id: 'beauty',
      name: 'Beauty',
      slug: 'beauty',
      description: 'Album beauty',
      parentId: 'nu',
      parent: { id: 'nu', name: 'Nữ', slug: 'nu' },
      navigationOrder: 20,
      updatedAt: new Date('2026-07-28T00:00:00.000Z'),
      _count: { albums: 3 },
    });

    await expect((service as any).findPublicBySlug('beauty')).resolves.toEqual(
      expect.objectContaining({
        slug: 'beauty',
        hasAlbums: true,
        parent: { id: 'nu', name: 'Nữ', slug: 'nu' },
      }),
    );
  });

  it('throws a real 404 for an unknown category slug', async () => {
    category.findUnique.mockResolvedValue(null);

    await expect(
      (service as any).findPublicBySlug('missing'),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});
