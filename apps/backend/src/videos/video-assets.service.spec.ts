import { S3Client } from '@aws-sdk/client-s3';
import { BadRequestException, PayloadTooLargeException } from '@nestjs/common';
import { execFileSync, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { MAX_VIDEO_BYTES, VideoAssetsService } from './video-assets.service';

const ffmpegTest =
  spawnSync('ffmpeg', ['-version'], { windowsHide: true }).status === 0
    ? test
    : test.skip;

describe('VideoAssetsService', () => {
  const imageUrls = { getSignedUrl: jest.fn(() => 'poster-url') };
  const config = {
    getOrThrow: (key: string) =>
      key === 'R2_S3_ENDPOINT' ? 'https://example.invalid' : 'fixture',
  };
  const assets = new VideoAssetsService(config as any, imageUrls as any);
  const send = jest
    .spyOn(S3Client.prototype, 'send')
    .mockImplementation(async () => ({}));
  const temp = () => join(tmpdir(), 'ndt-video-test-' + randomUUID());
  const stored = () =>
    send.mock.calls[0][0].input as { Body: Buffer; ContentType: string };
  beforeEach(() => jest.clearAllMocks());
  afterAll(() => send.mockRestore());

  test('only signs video keys', async () => {
    for (const key of [
      'albums/private.mp4',
      'videos/../fake.webp',
      'videos/not-a-uuid.mp4',
      'videos/tiktok/123456789.webp',
      'videos/tiktok/1234567890123456789012345.webp',
      'videos/tiktok/1234567890.mp4',
    ]) {
      await expect(assets.url(key)).rejects.toThrow(BadRequestException);
      await expect(assets.hasPoster(key)).rejects.toThrow(BadRequestException);
      await expect(assets.putPoster(key, Buffer.alloc(0))).rejects.toThrow(
        BadRequestException,
      );
    }
  });

  test('HEAD distinguishes an absent TikTok poster from unavailable R2', async () => {
    const key = 'videos/tiktok/1234567890123456789.webp';
    expect(await assets.url(key)).toBe('poster-url');
    expect(await assets.hasPoster(key)).toBe(true);
    send.mockImplementationOnce(async () => {
      throw { name: 'NotFound', $metadata: { httpStatusCode: 404 } };
    });
    expect(await assets.hasPoster(key)).toBe(false);
    for (const err of [
      { name: 'NoSuchBucket', $metadata: { httpStatusCode: 404 } },
      { name: 'AccessDenied', $metadata: { httpStatusCode: 403 } },
      new Error('Timeout'),
    ]) {
      send.mockImplementationOnce(async () => {
        throw err;
      });
      await expect(assets.hasPoster(key)).rejects.toBe(err);
    }
  });

  test('poster writes are create-only and suppress only a race against another writer', async () => {
    const key = 'videos/tiktok/1234567890123456789.webp';
    const bytes = await sharp({
      create: { width: 10, height: 10, channels: 3, background: 'red' },
    })
      .webp()
      .toBuffer();
    await expect(assets.putPoster(key, Buffer.from('invalid'))).rejects.toThrow(
      BadRequestException,
    );
    send.mockImplementationOnce(async () => {
      throw { $metadata: { httpStatusCode: 412 } };
    });
    await expect(assets.putPoster(key, bytes)).resolves.toBeUndefined();
    expect(stored()).toMatchObject({
      Key: key,
      ContentType: 'image/webp',
      IfNoneMatch: '*',
    });
    send.mockImplementationOnce(async () => {
      throw new Error('Denied');
    });
    await expect(assets.putPoster(key, bytes)).rejects.toThrow('Denied');
  });

  test('rejects bad MIME, invalid data and oversize files without sending to R2', async () => {
    for (const [mimetype, size] of [
      ['video/mp4', 3],
      ['image/jpeg', 3],
      ['video/mp4', MAX_VIDEO_BYTES + 1],
      ['image/png', 9 * 1024 * 1024],
    ] as const) {
      const path = temp();
      await writeFile(path, 'bad');
      await expect(assets.upload({ path, size, mimetype })).rejects.toThrow(
        size > 3 ? PayloadTooLargeException : BadRequestException,
      );
      expect(existsSync(path)).toBe(false);
    }
    expect(send).not.toHaveBeenCalled();
  });

  test('re-encodes a poster and signs its 800px URL', async () => {
    const path = temp();
    const png = await sharp({
      create: { width: 20, height: 30, channels: 3, background: 'blue' },
    })
      .png()
      .toBuffer();
    await writeFile(path, png);
    const { key, url } = await assets.upload({
      path,
      size: png.length,
      mimetype: 'image/png',
    });
    expect(url).toBe('poster-url');
    expect(imageUrls.getSignedUrl).toHaveBeenCalledWith(key, 800, 800);
    expect((await sharp(stored().Body).metadata()).format).toBe('webp');
    expect(existsSync(path)).toBe(false);
  });

  ffmpegTest(
    'transcodes a real MP4 as H264 faststart and signs a private GET',
    async () => {
      const path = temp();
      execFileSync(
        'ffmpeg',
        [
          '-nostdin',
          '-v',
          'error',
          '-f',
          'lavfi',
          '-i',
          'color=size=72x128:duration=0.3',
          '-c:v',
          'mpeg4',
          '-f',
          'mp4',
          path,
        ],
        { windowsHide: true },
      );
      const { url, key, autoPosterUrl } = await assets.upload({
        path,
        size: 2000,
        mimetype: 'video/mp4',
      });
      expect(key).toMatch(/^videos\/.+\.mp4$/);
      expect(new URL(url).searchParams.get('X-Amz-Expires')).toBe('21600');
      const { Body, ContentType } = stored();
      expect(ContentType).toBe('video/mp4');
      expect(Body.includes('avc1')).toBe(true);
      expect(Body.indexOf('moov')).toBeGreaterThan(0);
      expect(Body.indexOf('moov')).toBeLessThan(Body.indexOf('mdat'));
      expect(autoPosterUrl).toBe('poster-url');
      const derived = send.mock.calls[1][0].input as {
        Body: Buffer;
        Key: string;
      };
      expect(derived.Key).toBe(key.replace(/\.mp4$/, '.webp'));
      expect(await sharp(derived.Body).metadata()).toMatchObject({
        format: 'webp',
        width: 72,
        height: 128,
      });
      expect(existsSync(path)).toBe(false);
      expect(existsSync(path + '.mp4')).toBe(false);
    },
    15000,
  );

  ffmpegTest(
    'skips a black intro when generating a poster',
    async () => {
      const path = temp();
      execFileSync(
        'ffmpeg',
        [
          '-nostdin',
          '-v',
          'error',
          '-f',
          'lavfi',
          '-i',
          'color=black:size=72x128:duration=1[b];color=red:size=72x128:duration=0.3[r];[b][r]concat=n=2:v=1:a=0',
          '-c:v',
          'mpeg4',
          '-f',
          'mp4',
          path,
        ],
        { windowsHide: true },
      );
      await assets.upload({ path, size: 4000, mimetype: 'video/mp4' });
      const derived = send.mock.calls[1][0].input as { Body: Buffer };
      const stats = await sharp(derived.Body).stats();
      expect(stats.channels[0].mean).toBeGreaterThan(200);
      expect(stats.channels[1].mean).toBeLessThan(30);
    },
    15000,
  );
});
