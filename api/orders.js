import { createHash } from 'node:crypto';
import { publicFeed, ping } from '../lib/orders.js';

const reply = (data, status = 200, cache = 'no-store') =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': cache } });

// GET  -> sejarah order awam + berapa orang sedang checkout / diproses (nama ditutup)
export async function GET() {
  try {
    return reply(await publicFeed(20), 200, 'public, s-maxage=5, stale-while-revalidate=10');
  } catch (e) {
    console.error(e);
    return reply({ checking: 0, processing: [], recent: [], stats: { total: 0, today: 0 } });
  }
}

// POST -> denyut dari checkout yang sedang dibuka. Satu IP = satu pelawat, tamat sendiri selepas ~45s.
export async function POST(request) {
  try {
    const ip = (request.headers.get('x-forwarded-for') || 'x').split(',')[0].trim();
    await ping(createHash('sha256').update(ip).digest('hex').slice(0, 16));
  } catch (e) { console.error(e); }
  return reply({ ok: true });
}
