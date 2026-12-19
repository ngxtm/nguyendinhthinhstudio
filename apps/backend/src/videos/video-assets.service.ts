import {
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import {
  BadRequestException,
  Injectable,
  PayloadTooLargeException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { open, readFile, stat, unlink } from 'node:fs/promises';
import { promisify } from 'node:util';
import sharp from 'sharp';
import { ImageUrlService } from '../images/image-url.service';

export const MAX_VIDEO_BYTES = 80 * 1024 * 1024;
const MAX_POSTER_BYTES = 8 * 1024 * 1024;
const assetKey =
  /^videos\/[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}\.(mp4|webp)$/;
const run = promisify(execFile);
const tiktokKey = /^videos\/tiktok\/\d{10,24}\.webp$/;

function assertPosterKey(key: string) {
  if (!tiktokKey.test(key) && !(assetKey.test(key) && key.endsWith('.webp'))) {
    throw new BadRequestException('Invalid video poster key');
  }
}

async function extractPoster(path: string): Promise<Buffer> {
  // Scan a bounded opening segment, skipping near-black frames. A one-frame
  // clip or an all-dark intro still gets a poster without seeking beyond EOF.
  const scale =
    "scale='min(1600,iw)':'min(1600,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2";
  for (const filter of [
    'blackframe=amount=0:threshold=36,metadata=mode=select:key=lavfi.blackframe.pblack:value=96:function=less,thumbnail=8,',
    '',
  ]) {
    const { stdout } = await run(
      'ffmpeg',
      [
        '-nostdin',
        '-v',
        'error',
        '-protocol_whitelist',
        'file',
        '-threads',
        '2',
        '-t',
        '8',
        '-i',
        path,
        '-an',
        '-vf',
        filter + scale,
        '-frames:v',
        '1',
        '-threads',
        '2',
        '-f',
        'image2pipe',
        '-c:v',
        'png',
        'pipe:1',
      ],
      {
        encoding: 'buffer',
        maxBuffer: 12 * 1024 * 1024,
        timeout: 12_000,
        killSignal: 'SIGKILL',
        windowsHide: true,
      },
    );
    if (stdout.length) return sharp(stdout).webp({ quality: 85 }).toBuffer();
  }
  throw new BadRequestException('Video has no decodable frame');
}

async function poster(path: string, mime: string) {
  try {
    const image = sharp(path, { limitInputPixels: 48_000_000 });
    const { format, pages } = await image.metadata();
    if (
      !['jpeg', 'png', 'webp'].includes(format) ||
      mime !== 'image/' + format ||
      pages > 1
    ) {
      throw new Error('Unsupported poster');
    }
    return await image
      .rotate()
      .resize(1600, 1600, {
        fit: 'inside',
        withoutEnlargement: true,
      })
      .webp({ quality: 85 })
      .toBuffer();
  } catch {
    throw new BadRequestException('Invalid JPEG, PNG or WebP poster');
  }
}

async function transcode(input: string) {
  const file = await open(input, 'r');
  const header = Buffer.alloc(12);
  try {
    await file.read(header, 0, header.length, 0);
  } finally {
    await file.close();
  }
  if (header.toString('ascii', 4, 8) !== 'ftyp') {
    throw new BadRequestException('Expected an MP4 file');
  }

  const output = input + '.mp4';
  try {
    // Restrict demuxing to local QuickTime/MP4, strip metadata and move moov to the front.
    await run(
      'ffmpeg',
      [
        '-nostdin',
        '-v',
        'error',
        '-xerror',
        '-protocol_whitelist',
        'file',
        '-f',
        'mov',
        '-threads',
        '2',
        '-i',
        input,
        '-map',
        '0:V:0',
        '-map',
        '0:a:0?',
        '-map_metadata',
        '-1',
        '-map_chapters',
        '-1',
        '-vf',
        "scale='min(1920,iw)':'min(1920,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2",
        '-c:v',
        'libx264',
        '-threads',
        '2',
        '-preset',
        'veryfast',
        '-crf',
        '23',
        '-pix_fmt',
        'yuv420p',
        '-fpsmax',
        '30',
        '-c:a',
        'aac',
        '-b:a',
        '128k',
        '-movflags',
        '+faststart',
        '-fs',
        String(MAX_VIDEO_BYTES + 1024 * 1024),
        output,
      ],
      { timeout: 75_000, killSignal: 'SIGKILL', windowsHide: true },
    );
    const { size } = await stat(output);
    if (size > MAX_VIDEO_BYTES) throw new PayloadTooLargeException();
    if (!size) throw new Error('Empty stream');
    return {
      bytes: await readFile(output),
      frame: await extractPoster(output),
    };
  } catch (error) {
    if (error instanceof PayloadTooLargeException) throw error;
    if (error.code === 'ENOENT' || error.killed) {
      throw new ServiceUnavailableException(
        'Video encoder unavailable or timed out',
      );
    }
    throw new BadRequestException('Unable to decode MP4 video');
  } finally {
    await unlink(output).catch(() => undefined);
  }
}

@Injectable()
export class VideoAssetsService {
  private readonly s3: S3Client;
  private readonly bucket: string;
  private encoding = false;

  constructor(
    config: ConfigService,
    private readonly images: ImageUrlService,
  ) {
    this.bucket = config.getOrThrow('CLOUDFLARE_R2_BUCKET_NAME');
    this.s3 = new S3Client({
      region: 'auto',
      endpoint: config.getOrThrow<string>('R2_S3_ENDPOINT'),
      credentials: {
        accessKeyId: config.getOrThrow<string>('R2_ACCESS_KEY_ID'),
        secretAccessKey: config.getOrThrow<string>('R2_SECRET_ACCESS_KEY'),
      },
    });
  }

  async url(key: string): Promise<string> {
    if (!assetKey.test(key) && !tiktokKey.test(key))
      throw new BadRequestException('Invalid video asset key');
    if (key.endsWith('.webp')) return this.images.getSignedUrl(key, 800, 800);
    return getSignedUrl(
      this.s3,
      new GetObjectCommand({
        Bucket: this.bucket,
        Key: key,
      }),
      { expiresIn: 6 * 3600 },
    );
  }

  async hasPoster(key: string): Promise<boolean> {
    assertPosterKey(key);
    try {
      await this.s3.send(
        new HeadObjectCommand({ Bucket: this.bucket, Key: key }),
        { abortSignal: AbortSignal.timeout(5000) },
      );
      return true;
    } catch (error) {
      if (
        error.$metadata?.httpStatusCode === 404 &&
        ['NotFound', 'NoSuchKey'].includes(error.name)
      )
        return false;
      throw error;
    }
  }

  async putPoster(key: string, bytes: Buffer): Promise<void> {
    assertPosterKey(key);
    if (bytes.length > MAX_POSTER_BYTES) throw new PayloadTooLargeException();
    if (
      bytes.toString('ascii', 0, 4) !== 'RIFF' ||
      bytes.toString('ascii', 8, 12) !== 'WEBP'
    ) {
      throw new BadRequestException('Expected a WebP poster');
    }
    try {
      await this.s3.send(
        new PutObjectCommand({
          Bucket: this.bucket,
          Key: key,
          Body: bytes,
          ContentType: 'image/webp',
          ContentDisposition: 'inline',
          IfNoneMatch: '*',
        }),
        { abortSignal: AbortSignal.timeout(10000) },
      );
    } catch (error) {
      if (error.$metadata?.httpStatusCode !== 412) throw error;
    }
  }

  async upload(file?: Pick<Express.Multer.File, 'path' | 'size' | 'mimetype'>) {
    if (!file?.path) throw new BadRequestException('Missing file');
    try {
      const video = file.mimetype === 'video/mp4';
      if (file.size > (video ? MAX_VIDEO_BYTES : MAX_POSTER_BYTES)) {
        throw new PayloadTooLargeException();
      }
      if (this.encoding)
        throw new ServiceUnavailableException('Encoder busy, retry later');
      this.encoding = true;
      try {
        const { bytes, frame } = video
          ? await transcode(file.path)
          : { bytes: await poster(file.path, file.mimetype), frame: undefined };
        const key = 'videos/' + randomUUID() + (video ? '.mp4' : '.webp');
        const url = await this.url(key);
        await this.s3.send(
          new PutObjectCommand({
            Bucket: this.bucket,
            Key: key,
            Body: bytes,
            ContentType: video ? 'video/mp4' : 'image/webp',
            ContentDisposition: 'inline',
            IfNoneMatch: '*',
          }),
          { abortSignal: AbortSignal.timeout(30_000) },
        );
        if (!frame) return { key, url };
        const posterKey = key.replace(/\.mp4$/, '.webp');
        await this.putPoster(posterKey, frame);
        return { key, url, autoPosterUrl: await this.url(posterKey) };
      } finally {
        this.encoding = false;
      }
    } finally {
      await unlink(file.path).catch(() => undefined);
    }
  }
}
