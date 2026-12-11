import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { validPath } from '../lib/catalog.js';
import { listItems, getItem, saveItem, deleteItem } from '../lib/items.js';
import { redis } from '../lib/redis.js';
import { listMessages } from '../lib/discord.js';
import { saveOrder } from '../lib/orders.js';
import { announceRelease } from '../lib/announce.js';

const mk = (s) => { s = String(s || '').replace(/^@/, ''); return !s ? 'Pembeli' : s.length <= 3 ? `${s[0]}**` : s.length <= 5 ? `${s[0]}***${s.slice(-1)}` : `${s.slice(0, 2)}***${s.slice(-2)}`; };

// Tukar embed order dalam channel log kepada rekod sejarah
function parseOrder(msg) {
  const e = msg.embeds?.[0];
  const m = /Order #(\d+)/.exec(e?.title || '');
  if (!m) return null;
  const f = (re) => (e.fields || []).find((x) => re.test(x.name))?.value || '';
  const items = f(/^Item/).split('\n').map((l) => /^•\s*(.+?)\s*\(RM([\d.]+)\)\s*$/.exec(l.trim())).filter(Boolean).map((x) => ({ n: x[1], p: Number(x[2]), c: '' }));
  if (!items.length) return null;
  const dc = f(/^Pembeli/);
  const uid = /<@(\d+)>\s*\(([^)]*)\)/.exec(dc);
  const roblox = (/`([^`]+)`/.exec(f(/Roblox/)) || [])[1] || '';
  const status = f(/^Status/);
  const done = /ditandakan sebagai telah dihantar/.test(msg.content || '') || (/Dihantar automatik/.test(status) && !/manual/i.test(status));
  return {
    no: Number(m[1]),
    ts: Date.parse(e.timestamp || msg.timestamp),
    id: uid ? uid[1] : `rbx:${roblox.toLowerCase()}`,
    who: mk(uid ? uid[2] : roblox),
    items,
    total: items.reduce((t, i) => t + Math.round(i.p * 100), 0) / 100,
    status: done ? 'done' : 'wait',
  };
}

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

    // Pulihkan sejarah order daripada channel log Discord. Boleh dipanggil berulang (guna 'before' kalau ada lagi).
    if (body.action === 'backfill') {
      if (!process.env.LOG_CHANNEL_ID) return reply(500, { ok: false, message: 'LOG_CHANNEL_ID belum ditetapkan.' });
      let before = body.before ? String(body.before) : undefined;
      let added = 0, seen = 0, pages = 0, more = false;
      try {
        while (pages < 8) {
          const msgs = await listMessages(process.env.LOG_CHANNEL_ID, before);
          pages++;
          for (const msg of msgs) {
            const rec = parseOrder(msg);
            if (!rec || !Number.isFinite(rec.ts)) continue;
            seen++;
            if (await saveOrder(rec, { overwrite: false })) added++;
          }
          if (msgs.length < 100) { more = false; break; }
          before = msgs[msgs.length - 1].id;
          more = true;
        }
      } catch (e) {
        const hint = e.status === 403 ? ' Bot tiada kebenaran "Read Message History" pada channel log.' : '';
        return reply(500, { ok: false, message: `Gagal baca channel log.${hint} (${e.message.slice(0, 120)})` });
      }
      return reply(200, { ok: true, added, seen, more, before: more ? before : null, message: `${added} order dipulihkan (${seen} dijumpai).${more ? ' Masih ada lagi, tekan sekali lagi.' : ''}` });
    }

    if (body.action === 'list') return reply(200, { ok: true, items: await listItems() });

    if (body.action === 'delete') {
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
        ...(existing || {}), // kekalkan medan lain (contoh fail .rbxm: file, fileName, fileSize)
        id: existing ? existing.id : slug(name),
        name, price, desc, cat, sub, sub2,
        active: d.active !== false,
        hasImage: existing?.hasImage || false,
        imgVer: existing?.imgVer || 0,
        createdAt: existing?.createdAt || Date.now(),
        updatedAt: Date.now(),
      };

      // Buang fail .rbxm kalau diminta dari admin
      if (d.removeFile && existing?.file) {
        try {
          const { del } = await import('@vercel/blob');
          await del(existing.file);
        } catch (e) { console.error('Padam fail blob gagal:', e.message); }
        for (const k of Object.keys(item)) if (/^file/i.test(k)) delete item[k];
      }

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

      await saveItem(item);

      // Umum di #new-release (hanya kalau diminta dan item dipaparkan). Gagal umum tidak membatalkan simpan.
      // Hanya gambar pratonton dihantar, fail item tidak pernah dilampirkan.
      let note = '';
      if (body.announce === true && item.active) {
        try {
          await announceRelease(item, new URL(request.url).origin);
          note = ' Diumumkan di #new-release.';
        } catch (e) {
          console.error('Umum release gagal:', e.message);
          note = ' Tapi pengumuman gagal dihantar: ' + e.message.slice(0, 100);
        }
      }
      return reply(200, { ok: true, message: (existing ? 'Item dikemas kini.' : 'Item ditambah.') + note, item });
    }

    return reply(400, { ok: false, message: 'Arahan tak dikenali.' });
  } catch (e) {
    console.error(e);
    return reply(500, { ok: false, message: 'Ralat server: ' + e.message });
  }
}
