import { redis } from '../lib/redis.js';
import { sendMessage } from '../lib/discord.js';
import { feedbackTokenOk } from '../lib/feedback.js';

// Env: FEEDBACK_CHANNEL_ID (wajib). Pembeli hantar feedback sekali sahaja bagi setiap order.
const reply = (status, message, extra = {}) =>
  new Response(JSON.stringify({ ok: status === 200, message, ...extra }), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });

const COLORS = { 1: 0xef4444, 2: 0xf97316, 3: 0xeab308, 4: 0x84cc16, 5: 0x22c55e };

export async function POST(request) {
  try {
    const channel = process.env.FEEDBACK_CHANNEL_ID;
    if (!channel) {
      console.error('FEEDBACK_CHANNEL_ID belum ditetapkan');
      return reply(500, 'Sistem feedback belum sedia. Sila hubungi pentadbir di Discord.');
    }

    const body = await request.json().catch(() => null);
    if (!body) return reply(400, 'Data tidak sah.');

    const no = Number(body.order);
    const rating = Math.round(Number(body.rating));
    const text = String(body.message || '').trim().slice(0, 500);
    if (!Number.isInteger(no) || no < 1 || !String(body.token || '')) return reply(400, 'Pautan feedback tidak sah.');
    if (!(rating >= 1 && rating <= 5)) return reply(400, 'Sila pilih penilaian bintang (1 hingga 5).');
    if (!feedbackTokenOk(no, body.token)) return reply(403, 'Pautan feedback tidak sah atau telah tamat.');

    // Had per IP (anti-spam)
    const ip = (request.headers.get('x-forwarded-for') || 'x').split(',')[0].trim();
    const n = await redis('INCR', `rl:fb:${ip}`);
    if (n === 1) await redis('EXPIRE', `rl:fb:${ip}`, 3600);
    if (n > 20) return reply(429, 'Terlalu banyak percubaan. Sila cuba lagi kemudian.');

    // Satu feedback bagi satu order
    if (!(await redis('SET', `fb:${no}`, '1', 'NX'))) return reply(409, 'Feedback untuk order ini sudah dihantar. Terima kasih!');

    let order = null;
    try { const raw = await redis('HGET', 'orders:h', String(no)); order = raw ? JSON.parse(raw) : null; } catch {}

    const fields = [{ name: 'Penilaian / Rating', value: `${'★'.repeat(rating)}${'☆'.repeat(5 - rating)}  (${rating}/5)`, inline: true }];
    if (order?.who) fields.push({ name: 'Pembeli / Buyer', value: order.who, inline: true });
    if (order?.items?.length) {
      fields.push({ name: 'Item', value: order.items.map((i) => `• ${i.n}`).join('\n').slice(0, 1000) });
    }

    try {
      await sendMessage(channel, {
        allowed_mentions: { parse: [] }, // elak @everyone / @role daripada pembeli
        embeds: [{
          title: `⭐ Feedback · Order #${no}`,
          description: text || '_Tiada komen / No comment_',
          color: COLORS[rating],
          fields,
          footer: { text: 'StayHottt Store' },
          timestamp: new Date().toISOString(),
        }],
      });
    } catch (e) {
      console.error('Hantar feedback gagal:', e.message);
      await redis('DEL', `fb:${no}`); // bagi peluang cuba semula
      return reply(500, 'Feedback tidak dapat dihantar. Sila cuba lagi sebentar lagi.');
    }

    try { await redis('HSET', 'feedback', String(no), JSON.stringify({ no, rating, text, ts: Date.now() })); } catch {}
    return reply(200, 'Terima kasih atas feedback anda!');
  } catch (e) {
    console.error(e);
    return reply(500, 'Ralat pada server. Sila cuba lagi.');
  }
}
