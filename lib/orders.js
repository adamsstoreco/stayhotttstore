import { redis } from './redis.js';

// Sejarah order (awam, nama ditutup). Disimpan dalam Redis:
//   orders:h  = hash  noOrder -> JSON rekod
//   orders:z  = zset  noOrder dengan skor = masa (ms)
//   proc:z    = zset  order sedang diproses (skor = masa tamat)
//   co:live   = zset  pelawat yang sedang buka checkout (skor = ping terakhir)
// Rekod HANYA ditulis selepas resit lulus semakan dan order masuk log, jadi tiada order palsu.

export function mask(name) {
  const s = String(name || '').trim().replace(/^@/, '');
  if (!s) return 'Pembeli';
  if (s.length <= 3) return `${s[0]}**`;
  if (s.length <= 5) return `${s.slice(0, 1)}***${s.slice(-1)}`;
  return `${s.slice(0, 2)}***${s.slice(-2)}`;
}

export async function saveOrder(rec, { overwrite = true } = {}) {
  const no = String(rec.no);
  if (!overwrite && (await redis('HEXISTS', 'orders:h', no))) return false;
  await redis('HSET', 'orders:h', no, JSON.stringify(rec));
  await redis('ZADD', 'orders:z', rec.ts, no);
  return true;
}

export async function markDone(no) {
  const raw = await redis('HGET', 'orders:h', String(no));
  if (!raw) return;
  const rec = JSON.parse(raw);
  rec.status = 'done';
  await redis('HSET', 'orders:h', String(no), JSON.stringify(rec));
}

export async function addProcessing(rec) {
  const member = JSON.stringify(rec);
  await redis('ZADD', 'proc:z', Date.now() + 90_000, member);
  return member;
}
export const removeProcessing = (member) => redis('ZREM', 'proc:z', member);

export async function ping(ip) {
  const now = Date.now();
  await redis('ZADD', 'co:live', now, ip);
  await redis('ZREMRANGEBYSCORE', 'co:live', 0, now - 120_000);
}

// Data untuk paparan awam
export async function publicFeed(limit = 20) {
  const now = Date.now();
  const [banned, ids, totalAll, checking, proc] = await Promise.all([
    redis('SMEMBERS', 'banned'),
    redis('ZREVRANGE', 'orders:z', 0, 199),
    redis('ZCARD', 'orders:z'),
    redis('ZCOUNT', 'co:live', now - 45_000, '+inf'),
    redis('ZRANGEBYSCORE', 'proc:z', now, '+inf'),
  ]);
  const ban = new Set(banned || []);
  const raws = ids?.length ? await redis('HMGET', 'orders:h', ...ids) : [];
  const all = [];
  for (const r of raws || []) {
    if (!r) continue;
    try { const o = JSON.parse(r); if (!ban.has(o.id)) all.push(o); } catch {}
  }
  const hidden = (ids?.length || 0) - all.length;
  const dayStart = new Date(now + 8 * 3600e3); dayStart.setUTCHours(0, 0, 0, 0); // hari ini ikut waktu Malaysia
  const startMs = dayStart.getTime() - 8 * 3600e3;
  const strip = (o) => ({ no: o.no, ts: o.ts, who: o.who, items: o.items, total: o.total, status: o.status });
  const processing = [];
  for (const p of proc || []) {
    try {
      const o = JSON.parse(p);
      if (!ban.has(o.id)) processing.push({ who: o.who, items: o.items, total: o.total, ts: o.ts });
    } catch {}
  }
  return {
    checking: Number(checking) || 0,
    processing,
    recent: all.slice(0, limit).map(strip),
    stats: { total: Math.max(0, Number(totalAll) - hidden), today: all.filter((o) => o.ts >= startMs).length },
  };
}
