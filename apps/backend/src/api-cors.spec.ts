import { ExpressAdapter } from '@nestjs/platform-express';
import request from 'supertest';
import { apiCorsOptions } from './api-cors';

describe('admin API CORS', () => {
  const origin = 'https://admin.example.test';
  const adapter = new ExpressAdapter();
  adapter.enableCors(apiCorsOptions('https://studio.example.test, ' + origin));

  function preflight(path: string, from: string) {
    return request(adapter.getInstance())
      .options(path)
      .set('Origin', from)
      .set('Access-Control-Request-Method', 'PUT')
      .set('Access-Control-Request-Headers', 'authorization,content-type');
  }

  it.each([
    '/pricing/admin/thue-studio/draft',
    '/site-settings/branding',
    '/site-settings/gallery',
  ])(
    'permits an authenticated PUT to %s from an allowed origin',
    async (path) => {
      await preflight(path, origin)
        .expect(204)
        .expect('Access-Control-Allow-Origin', origin)
        .expect('Access-Control-Allow-Headers', /Authorization,Content-Type/i)
        .expect('Access-Control-Allow-Methods', /\bPUT\b/);
    },
  );

  it('keeps other origins out of the allowlist', async () => {
    const response = await preflight(
      '/site-settings/branding',
      origin + '.other.test',
    );
    expect(response.headers['access-control-allow-origin']).toBeUndefined();
  });
});
