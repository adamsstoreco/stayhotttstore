import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { validPath } from '../lib/catalog.js';
import { listItems, getItem, saveItem, deleteItem } from '../lib/items.js';
import { redis } from '../lib/redis.js';
import { del as delBlob } from '@vercel/blob';

const MAX_IMG = 700 * 1024; // gambar dah dikecilkan dalam browser

const reply = (status, data) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });

function passwordOk(given) {
  const real = process.env.ADMIN_PASSWORD;
  if (!real || !given) return false;
  const a = createHash('sha256').update(String(given)).digest();
  const b = createHash('sha256').update(real).digest();
  return timingSafeEqual(a, b);
}

function slug(text) {
  const base = String(text).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'item';
  return `${base}-${randomBytes(3).toString('hex')}`;
}

export async function POST(request) {
  try {
    // Had cubaan login: 10 kali salah sejam per IP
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

    const body = await request.json().catch(() => ({}));

    if (body.action === 'login') return reply(200, { ok: true });

    if (body.action === 'list') return reply(200, { ok: true, items: await listItems() });

    if (body.action === 'delete') {
      const old = await getItem(String(body.id));
      if (old?.fileUrl) { try { await delBlob(old.fileUrl); } catch (e) { console.error('Padam fail gagal:', e.message); } }
      await deleteItem(String(body.id));
      return reply(200, { ok: true, message: 'Item dipadam.' });
    }

    if (body.action === 'save') {
      const d = body.item || {};
      const name = String(d.name || '').trim().slice(0, 80);
      const price = Math.round(Number(d.price) * 100) / 100;
      const desc = String(d.desc || '').trim().slice(0, 600);
      const cat = String(d.cat || '');
      const sub = d.sub ? String(d.sub) : '';
      const sub2 = d.sub2 ? String(d.sub2) : '';

      if (!name) return reply(400, { ok: false, message: 'Nama item wajib diisi.' });
      if (!(price >= 0) || price > 100000) return reply(400, { ok: false, message: 'Harga tak sah.' });
      if (!validPath(cat, sub, sub2)) return reply(400, { ok: false, message: 'Kategori tak lengkap.' });

      const existing = d.id ? await getItem(String(d.id)) : null;
      const item = {
        id: existing ? existing.id : slug(name),
        name, price, desc, cat, sub, sub2,
        active: d.active !== false,
        hasImage: existing?.hasImage || false,
        imgVer: existing?.imgVer || 0,
        file: existing?.file || '',
        fileUrl: existing?.fileUrl || '',
        fileName: existing?.fileName || '',
        fileSize: existing?.fileSize || 0,
        createdAt: existing?.createdAt || Date.now(),
        updatedAt: Date.now(),
      };

      if (d.image === null) {
        await redis('DEL', `itemimg:${item.id}`);
        item.hasImage = false;
      } else if (d.image) {
        if (!/^data:image\/(jpeg|png|webp);base64,/.test(d.image) || d.image.length > MAX_IMG * 1.4) {
          return reply(400, { ok: false, message: 'Gambar tak sah atau terlalu besar.' });
        }
        await redis('SET', `itemimg:${item.id}`, d.image);
        item.hasImage = true;
        item.imgVer = Date.now();
      }

      if (d.removeFile && item.fileUrl) {
        try { await delBlob(item.fileUrl); } catch (e) { console.error('Padam fail gagal:', e.message); }
        Object.assign(item, { file: '', fileUrl: '', fileName: '', fileSize: 0 });
      }

      await saveItem(item);
      return reply(200, { ok: true, message: existing ? 'Item dikemas kini.' : 'Item ditambah.', item });
    }

    return reply(400, { ok: false, message: 'Arahan tak dikenali.' });
  } catch (e) {
    console.error(e);
    return reply(500, { ok: false, message: 'Ralat server: ' + e.message });
  }
}
