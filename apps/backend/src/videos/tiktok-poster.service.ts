import { Injectable, Logger } from '@nestjs/common';
import sharp from 'sharp';
import { VideoAssetsService } from './video-assets.service';
import { parseTikTok } from './video-catalog';

async function download(url: URL, max: number, mime: RegExp, signal: AbortSignal) {
  const response = await fetch(url, { redirect: 'error', signal });
  if (!response.ok || !mime.test(response.headers.get('content-type') || '') ||
      Number(response.headers.get('content-length')) > max || !response.body) {
    await response.body?.cancel();
    throw new Error('Unexpected response');
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > max) {
      await reader.cancel();
      throw new Error('Response too large');
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

// TikTok's public video-detail page also carries the first slide of photo posts.
// Never execute remote page scripts or follow arbitrary URLs from metadata.
export async function fetchTikTokPoster(post: ReturnType<typeof parseTikTok>) {
  const signal = AbortSignal.timeout(12000);
  const page = new URL('https://www.tiktok.com/@' + post.handle + '/video/' + post.id);
  const html = (await download(page, 2_000_000, /^text\/html/i, signal)).toString();
  const data = html.match(/<script[^>]*\bid=["']__UNIVERSAL_DATA_FOR_REHYDRATION__["'][^>]*>([\s\S]*?)<\/script>/i);
  if (!data) throw new Error('Missing TikTok metadata');
  const item = JSON.parse(data[1])?.__DEFAULT_SCOPE__?.['webapp.video-detail']?.itemInfo?.itemStruct;
  if (item?.id !== post.id) throw new Error('Post not available');
  const source = item.video?.cover || item.imagePost?.cover?.imageURL?.urlList?.[0] ||
    item.imagePost?.images?.[0]?.imageURL?.urlList?.[0] || item.video?.originCover;
  const cdn = new URL(source);
  if (cdn.protocol !== 'https:' || cdn.port || cdn.username || cdn.password ||
    !/^[a-z0-9.-]+\.(?:tiktokcdn|tiktokcdn-us|tiktokcdn-eu|tiktokv)\.com$/.test(cdn.hostname)) {
    throw new Error('Untrusted cover host');
  }
  const bytes = await download(cdn, 8 * 1024 * 1024, /^image\/(?:jpeg|png|webp|avif)\b/i, signal);
  const image = sharp(bytes, { limitInputPixels: 48_000_000 });
  const { format } = await image.metadata();
  if (!['jpeg', 'png', 'webp', 'heif'].includes(format)) throw new Error('Invalid cover');
  return image.rotate().resize(1600, 1600, { fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 85 }).toBuffer();
}

@Injectable()
export class TikTokPosterService {
  private readonly logger = new Logger(TikTokPosterService.name);
  private readonly cache = new Map<string, { until: number; url?: string }>();
  private readonly pending = new Map<string, Promise<string | undefined>>();
  private readonly queue: Array<() => void> = [];
  private active = 0;

  constructor(private readonly assets: VideoAssetsService) {}

  resolve(link: unknown): Promise<string | undefined> {
    const post = parseTikTok(link);
    const cached = this.cache.get(post.id);
    if (cached && cached.until > Date.now()) return Promise.resolve(cached.url);
    const pending = this.pending.get(post.id);
    if (pending) return pending;
    const task = this.load(post).finally(() => this.pending.delete(post.id));
    this.pending.set(post.id, task);
    return task;
  }

  private async load(post: ReturnType<typeof parseTikTok>) {
    if (this.active >= 4) await new Promise<void>(resume => this.queue.push(resume));
    else this.active++;
    let url: string | undefined;
    try {
      const key = 'videos/tiktok/' + post.id + '.webp';
      if (!(await this.assets.hasPoster(key))) {
        await this.assets.putPoster(key, await fetchTikTokPoster(post));
      }
      url = await this.assets.url(key);
    } catch {
      this.logger.warn('TikTok cover unavailable for post ' + post.id);
    } finally {
      const resume = this.queue.shift();
      if (resume) resume();
      else this.active--;
    }
    if (this.cache.size >= 600) this.cache.delete(this.cache.keys().next().value);
    this.cache.set(post.id, { url, until: Date.now() + (url ? 3600000 : 60000) });
    return url;
  }
}
