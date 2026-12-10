// Upload fail item (.rbxm dll) dari panel admin ke Vercel Blob (private)
import { createHash, timingSafeEqual } from 'node:crypto';
import { put, del } from '@vercel/blob';
import { getItem, saveItem } from '../lib/items.js';
import { redis } from '../lib/redis.js';

const MAX_BYTES = 4 * 1024 * 1024; // had badan request Vercel ~4.5MB
const ALLOWED = /\.(rbxm|rbxmx|rbxl|rbxlx)$/i;

const reply = (status, data) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });

function passwordOk(given) {
  const real = process.env.ADMIN_PASSWORD;
  if (!real || !given) return false;
  const a = createHash('sha256').update(String(given)).digest();
  const b = createHash('sha256').update(real).digest();
  return timingSafeEqual(a, b);
}

export async function POST(request) {
  try {
    const ip = (request.headers.get('x-forwarded-for') || 'x').split(',')[0].trim();
    const failKey = `adminfail:${ip}`;
    if (Number((await redis('GET', failKey)) || 0) >= 10) {
      return reply(429, { ok: false, message: 'Terlalu banyak cubaan salah. Cuba sejam lagi.' });
    }
    if (!passwordOk(request.headers.get('x-admin-password'))) {
      const n = await redis('INCR', failKey);
      if (n === 1) await redis('EXPIRE', failKey, 3600);
      return reply(401, { ok: false, message: 'Password salah.' });
    }

    const item = await getItem(String(request.headers.get('x-item-id') || ''));
    if (!item) return reply(404, { ok: false, message: 'Item tak wujud.' });

    let name = '';
    try { name = decodeURIComponent(request.headers.get('x-file-name') || ''); } catch {}
    name = name.split(/[\\/]/).pop().replace(/[^A-Za-z0-9._-]+/g, '-').slice(0, 80);
    if (!ALLOWED.test(name)) return reply(400, { ok: false, message: 'Hanya fail .rbxm, .rbxmx, .rbxl atau .rbxlx dibenarkan.' });

    const data = Buffer.from(await request.arrayBuffer());
    if (!data.length) return reply(400, { ok: false, message: 'Fail kosong.' });
    if (data.length > MAX_BYTES) return reply(400, { ok: false, message: 'Fail terlalu besar (maksimum 4MB).' });

    const blob = await put(`items/${item.id}/${name}`, data, {
      access: 'private',
      addRandomSuffix: true,
      contentType: 'application/octet-stream',
    });

    if (item.fileUrl) { try { await del(item.fileUrl); } catch (e) { console.error('Padam fail lama gagal:', e.message); } }

    item.file = blob.pathname;
    item.fileUrl = blob.url;
    item.fileName = name;
    item.fileSize = data.length;
    item.updatedAt = Date.now();
    await saveItem(item);
    return reply(200, { ok: true, message: `Fail ${name} dimuat naik.`, item });
  } catch (e) {
    console.error(e);
    return reply(500, { ok: false, message: 'Upload gagal: ' + e.message });
  }
}
