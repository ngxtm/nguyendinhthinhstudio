import { Controller, HttpCode, Post } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { Throttle, ThrottlerModule } from '@nestjs/throttler';
import request from 'supertest';
import { Public } from '../auth/decorators/public.decorator';
import { ApiThrottlerGuard } from './api-throttler.guard';

const LIMIT = 2;

@Controller()
class CounterController {
  @Post('count')
  @Public()
  @HttpCode(204)
  @Throttle({ default: { limit: LIMIT, ttl: 60_000 } })
  count(): void {}
}

const CLOUDFLARE_IPV4 = '172.68.1.1';
const CLOUDFLARE_IPV6 = '2400:cb00::1';
const OUTSIDE_CLOUDFLARE = '198.51.100.7';

describe('rate limit per visitor', () => {
  let app: NestExpressApplication;

  beforeEach(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [ThrottlerModule.forRoot([{ ttl: 60_000, limit: 120 }])],
      controllers: [CounterController],
      providers: [{ provide: APP_GUARD, useClass: ApiThrottlerGuard }],
    }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>();
    // The test client plays the reverse proxy, which connects from loopback.
    app.set('trust proxy', ['127.0.0.1/32', '::1/128']);
    // One open server, so requests in a test do not each start their own.
    await app.listen(0, '127.0.0.1');
  });

  afterEach(() => app.close());

  /** `peer` is who connected to the proxy; the proxy puts it in X-Forwarded-For. */
  async function send(peer: string, visitor?: string): Promise<number> {
    const call = request(app.getHttpServer())
      .post('/count')
      .set('X-Forwarded-For', peer);
    if (visitor !== undefined) void call.set('CF-Connecting-IP', visitor);
    return (await call).status;
  }

  async function useUpLimit(peer: string, visitor?: string): Promise<void> {
    for (let i = 0; i < LIMIT; i += 1) {
      expect(await send(peer, visitor)).toBe(204);
    }
    expect(await send(peer, visitor)).toBe(429);
  }

  it.each([CLOUDFLARE_IPV4, CLOUDFLARE_IPV6])(
    'counts two visitors behind Cloudflare address %s separately',
    async (edge) => {
      await useUpLimit(edge, '203.0.113.10');
      expect(await send(edge, '203.0.113.20')).toBe(204);
    },
  );

  it('keeps counting a visitor who reaches another Cloudflare address', async () => {
    await useUpLimit(CLOUDFLARE_IPV4, '203.0.113.10');
    expect(await send('104.16.0.9', '203.0.113.10')).toBe(429);
  });

  it('ignores CF-Connecting-IP when the request did not come from Cloudflare', async () => {
    await useUpLimit(OUTSIDE_CLOUDFLARE, '203.0.113.10');
    expect(await send(OUTSIDE_CLOUDFLARE, '203.0.113.20')).toBe(429);
    // The real visitor with that address is not affected.
    expect(await send(CLOUDFLARE_IPV4, '203.0.113.10')).toBe(204);
  });

  it.each([undefined, 'not-an-ip', '203.0.113.10, 203.0.113.20'])(
    'falls back to the Cloudflare address when the visitor header is %s',
    async (header) => {
      await useUpLimit(CLOUDFLARE_IPV4, header);
      expect(await send('104.16.0.9', header)).toBe(204);
    },
  );

  it('counts one IPv6 /64 network as one visitor', async () => {
    await useUpLimit(CLOUDFLARE_IPV4, '2001:db8:1:2::9');
    expect(await send(CLOUDFLARE_IPV4, '2001:db8:1:2:aaaa:bbbb:cccc:1')).toBe(
      429,
    );
    expect(await send(CLOUDFLARE_IPV4, '2001:db8:1:3::9')).toBe(204);
  });
});
