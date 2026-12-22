// A compressed or chunked response can exceed its declared length after decoding.
export async function readLimited(response: Response, limit: number) {
  const stream = response.body;
  if (!stream || Number(response.headers.get('content-length')) > limit) {
    await stream?.cancel();
    throw new Error('Invalid response length');
  }
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      throw new Error('Response too large');
    }
    chunks.push(value);
  }
  if (!size) throw new Error('Empty response');
  return Buffer.concat(chunks, size);
}
