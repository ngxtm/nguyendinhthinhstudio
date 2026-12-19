import { ConfigService } from '@nestjs/config';
import { randomBytes } from 'node:crypto';
import { ImageUrlService } from '../images/image-url.service';
import { HomeImagesController } from './home-images.controller';

it('signs only four hero and six collection objects with their WebP dimensions', () => {
  const config = new ConfigService({
    IMGPROXY_KEY: randomBytes(32).toString('hex'),
    IMGPROXY_SALT: randomBytes(32).toString('hex'),
    IMGPROXY_BASE_URL: 'https://img.example.test',
    CLOUDFLARE_R2_BUCKET_NAME: 'test-bucket',
  });
  const urls = new ImageUrlService(config);
  const images = new HomeImagesController(urls).list();
  expect(Object.keys(images)).toHaveLength(10);
  for (const group of ['hero', 'collection']) {
    const count = group === 'hero' ? 4 : 6;
    for (let i = 1; i <= count; i++) {
      const name = `${group}-0${i}.webp`;
      expect(images[name]).toEqual({
        width: group === 'hero' ? 2560 : i === 5 ? 1708 : 1707,
        height: group === 'collection' ? 2560 : i === 2 ? 1707 : 1440,
        ...urls.getVariantUrls(`home/${group}/${name}`),
      });
    }
  }
});
