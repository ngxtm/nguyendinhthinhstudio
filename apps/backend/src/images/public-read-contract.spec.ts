import { NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { PrismaService } from '../prisma/prisma.service';
import { ImagePresenterService } from './image-presenter.service';
import { ImagesService } from './images.service';

describe('public image read contract', () => {
  it('requires a published active parent and returns an allowlisted image DTO', async () => {
    const prisma = {
      album: { findUnique: jest.fn().mockResolvedValueOnce(null) },
      image: { findMany: jest.fn() },
    };
    const module = await Test.createTestingModule({
      providers: [
        ImagesService,
        ImagePresenterService,
        { provide: PrismaService, useValue: prisma },
        {
          provide: ConfigService,
          useValue: new ConfigService({ IMAGE_DELIVERY_MODE: 'legacy' }),
        },
      ],
    })
      .useMocker(() => ({}))
      .compile();
    const service = module.get(ImagesService);

    await expect(service.findByAlbum('album')).rejects.toThrow(
      NotFoundException,
    );
    expect(prisma.album.findUnique).toHaveBeenCalledWith({
      where: { id: 'album', status: 'published', deleteStatus: 'active' },
    });
    expect(prisma.image.findMany).not.toHaveBeenCalled();

    prisma.album.findUnique.mockResolvedValueOnce({ id: 'album' });
    prisma.image.findMany.mockResolvedValueOnce([
      {
        id: 'image',
        albumId: 'album',
        uploadStatus: 'completed',
        r2ObjectKey: 'albums/album/fixture.webp',
        thumbnailUrl: '/thumbnail.webp',
      },
    ]);
    const images: unknown[] = await service.findByAlbum('album');
    expect(images).toHaveLength(1);
    const [image] = images;
    expect(image).toMatchObject({
      id: 'image',
      thumbnailUrl: '/thumbnail.webp',
    });
    expect(image).not.toHaveProperty('albumId');
    expect(image).not.toHaveProperty('uploadStatus');
    expect(image).not.toHaveProperty('r2ObjectKey');
  });
});
