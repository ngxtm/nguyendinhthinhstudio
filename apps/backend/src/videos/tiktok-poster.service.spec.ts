import sharp from 'sharp';
import { fetchTikTokPoster, TikTokPosterService } from './tiktok-poster.service';
import { parseTikTok } from './video-catalog';

const source = 'https://www.tiktok.com/@studio/photo/7536610904654368008';
const post = parseTikTok(source);
const cover = 'https://p16-common-sign.tiktokcdn.com/cover.jpg';

function page(media: object) {
  const itemStruct = { id: post.id, ...media };
  const data = { __DEFAULT_SCOPE__: { 'webapp.video-detail': { itemInfo: { itemStruct } } } };
  return new Response('<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__" type="application/json">' +
    JSON.stringify(data) + '</script>', { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
}

function setup(exists: boolean) {
  const assets = {
    hasPoster: jest.fn(async () => exists),
    putPoster: jest.fn(async (_key: string, _data: Buffer) => undefined),
    url: jest.fn(async (key: string) => 'signed/' + key),
  };
  const service = new TikTokPosterService(assets as never);
  return { service, assets };
}

afterEach(() => jest.restoreAllMocks());

test('uses R2 without reaching TikTok on cache hit', async () => {
  const fetcher = jest.spyOn(global, 'fetch').mockRejectedValue(new Error('unexpected'));
  const { service, assets } = setup(true);
  expect(await service.resolve(source)).toEqual('signed/videos/tiktok/' + post.id + '.webp');
  expect(fetcher).not.toHaveBeenCalled();
  expect(assets.putPoster).not.toHaveBeenCalled();
});

test.each([
  { video: { cover } },
  { imagePost: { images: [{ imageURL: { urlList: [cover] } }] } },
])('converts the actual post cover once for concurrent requests', async media => {
  const bytes = await sharp({ create: { width: 80, height: 120, channels: 3, background: 'green' } }).jpeg().toBuffer();
  const fetcher = jest.spyOn(global, 'fetch').mockResolvedValueOnce(page(media))
    .mockResolvedValueOnce(new Response(new Uint8Array(bytes), { headers: { 'Content-Type': 'image/jpeg' } }));
  const { service, assets } = setup(false);
  const results = await Promise.all([service.resolve(source), service.resolve(source + '?foo=1')]);
  expect(results[0]).toBe('signed/videos/tiktok/' + post.id + '.webp');
  expect(results[1]).toBe(results[0]);
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(assets.putPoster).toHaveBeenCalledTimes(1);
  expect((await sharp(assets.putPoster.mock.calls[0][1]).metadata()).format).toBe('webp');
  await service.resolve(source);
  expect(assets.hasPoster).toHaveBeenCalledTimes(1);
});

test.each([
  { id: 'another-post', video: { cover } },
  { video: { cover: 'https://tiktokcdn.com.example.org/cover' } },
  { video: { cover: 'https://example.org/cover' } },
  { video: { cover: 'http://img.tiktokcdn.com/cover' } },
])('rejects incorrect posts and untrusted media destinations', async media => {
  const fetcher = jest.spyOn(global, 'fetch').mockResolvedValueOnce(page(media));
  await expect(fetchTikTokPoster(post)).rejects.toThrow();
  expect(fetcher).toHaveBeenCalledTimes(1);
});

test('unavailable cover does not fail the catalog or keep retrying per visitor', async () => {
  const fetcher = jest.spyOn(global, 'fetch').mockResolvedValueOnce(new Response('', { status: 404 }));
  const { service, assets } = setup(false);
  expect(await service.resolve(source)).toBeUndefined();
  expect(await service.resolve(source)).toBeUndefined();
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(assets.putPoster).not.toHaveBeenCalled();
});
