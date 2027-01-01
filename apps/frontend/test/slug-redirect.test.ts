import test from 'node:test'
import assert from 'node:assert/strict'

process.env.NEXT_PUBLIC_API_URL = 'https://api.example.test'

type Reply = { status: number; body?: unknown }

// Returns what Next would do (the digest it throws) and what was asked of the API.
async function open(type: 'album' | 'tag' | 'category', slug: string, reply: Reply | 'offline', search = '') {
  const { redirectOldSlugOrNotFound } = await import('../src/lib/server/slug-redirect')
  const asked: string[] = []
  const realFetch = globalThis.fetch
  globalThis.fetch = async input => {
    asked.push(String(input))
    if (reply === 'offline') throw new TypeError('fetch failed')
    return Response.json(reply.body ?? {}, { status: reply.status })
  }
  try {
    await redirectOldSlugOrNotFound(type, slug, search)
  } catch (error) {
    return { digest: String((error as { digest?: string }).digest), asked }
  } finally {
    globalThis.fetch = realFetch
  }
  assert.fail('a missing page must redirect or be not found')
}

const notFound = /;404$/

test('an old album, tag or category address moves permanently to the current one', async () => {
  const cases = [
    ['album', '/thu-vien/moi'],
    ['tag', '/thu-vien/tag/moi'],
    ['category', '/thu-vien/danh-muc/moi']
  ] as const
  for (const [type, target] of cases) {
    const { digest, asked } = await open(type, 'cu', { status: 200, body: { slug: 'moi' } })
    assert.equal(digest, `NEXT_REDIRECT;replace;${target};308;`)
    assert.deepEqual(asked, [`https://api.example.test/slug-redirects?type=${type}&slug=cu`])
  }
})

test('the page number survives the move and odd addresses are encoded', async () => {
  const { digest } = await open('category', 'cu', { status: 200, body: { slug: 'ảnh cưới/x' } }, '?page=2')
  assert.equal(digest, 'NEXT_REDIRECT;replace;/thu-vien/danh-muc/%E1%BA%A3nh%20c%C6%B0%E1%BB%9Bi%2Fx?page=2;308;')
})

test('an unknown address, or a failed question, stays not found', async () => {
  for (const reply of [{ status: 404 }, { status: 500 }, 'offline'] as const) {
    assert.match((await open('album', 'khong-co', reply)).digest, notFound)
  }
})
