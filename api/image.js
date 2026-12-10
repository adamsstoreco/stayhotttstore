import { redis } from '../lib/redis.js';

// Paparkan gambar item: /api/image?id=xxx
export async function GET(request) {
  const id = new URL(request.url).searchParams.get('id') || '';
  if (!/^[a-z0-9-]{1,60}$/.test(id)) return new Response('Not found', { status: 404 });
  const data = await redis('GET', `itemimg:${id}`);
  const m = /^data:(image\/(?:jpeg|png|webp));base64,(.+)$/.exec(data || '');
  if (!m) return new Response('Not found', { status: 404 });
  return new Response(Buffer.from(m[2], 'base64'), {
    headers: { 'Content-Type': m[1], 'Cache-Control': 'public, max-age=60, s-maxage=86400' },
  });
}
