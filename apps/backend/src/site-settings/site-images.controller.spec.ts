import { NotFoundException } from '@nestjs/common';
import { ImageUrlService } from '../images/image-url.service';
import { SiteImagesController } from './site-images.controller';

describe('SiteImagesController', () => {
  const getVariantUrls = jest.fn((key: string) => ({ smallUrl: key }));
  const controller = new SiteImagesController({
    getVariantUrls,
  } as unknown as ImageUrlService);

  it('signs all 34 site photos, reusing shared about and contact photos on services', () => {
    const keys = new Set<string>();
    for (const [group, count] of Object.entries({
      about: 2,
      contact: 3,
      pricing: 4,
      process: 16,
      services: 13,
    })) {
      const images = controller.list(group);
      expect(Object.keys(images)).toHaveLength(count);
      for (const [key, photo] of Object.entries(images)) {
        expect(photo.smallUrl).toBe(key);
        expect(Math.max(photo.width, photo.height)).toBeLessThanOrEqual(2560);
        keys.add(key);
      }
    }
    expect(keys.size).toBe(34);
    const services = controller.list('services');
    expect(services['about/gioi-thieu-1.webp']).toBeDefined();
    expect(services['contact/seemore3.webp']).toBeDefined();
  });

  it('does not sign arbitrary paths', () => {
    getVariantUrls.mockClear();
    expect(() => controller.list('albums')).toThrow(NotFoundException);
    expect(() => controller.list('about/../private')).toThrow(
      NotFoundException,
    );
    expect(getVariantUrls).not.toHaveBeenCalled();
  });
});
