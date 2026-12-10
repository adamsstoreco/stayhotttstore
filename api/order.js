import { createHash } from 'node:crypto';
import { CATEGORIES } from '../lib/catalog.js';
import { getItem } from '../lib/items.js';
import { redis } from '../lib/redis.js';
import { findMember, sendDM, sendMessage } from '../lib/discord.js';

const GUILD_ID = process.env.DISCORD_GUILD_ID;
const LOG_CHANNEL_ID = process.env.LOG_CHANNEL_ID;
const MAX_PER_DAY = Number(process.env.MAX_ORDERS_PER_DAY || 5);
const MAX_RECEIPT_BYTES = 3 * 1024 * 1024;

const reply = (status, message, extra = {}) =>
  new Response(JSON.stringify({ ok: status === 200, message, ...extra }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

function isImage(buf) {
  const jpg = buf[0] === 0xff && buf[1] === 0xd8;
  const png = buf.subarray(0, 4).toString('hex') === '89504e47';
  const webp = buf.subarray(0, 4).toString() === 'RIFF' && buf.subarray(8, 12).toString() === 'WEBP';
  return jpg || png || webp;
}

function pathName(item) {
  const c = CATEGORIES.find((x) => x.id === item.cat);
  const s = c?.subs.find((x) => x.id === item.sub);
  const s2 = s?.subs.find((x) => x.id === item.sub2);
  return [c?.name, s?.name, s2?.name].filter(Boolean).join(' / ');
}

export async function POST(request) {
  try {
    return await handleOrder(request);
  } catch (e) {
    console.error(e);
    return reply(500, 'Ralat server. Cuba lagi atau hubungi admin di Discord.');
  }
}

async function handleOrder(request) {
  if (!GUILD_ID || !LOG_CHANNEL_ID || !process.env.DISCORD_BOT_TOKEN) {
    console.error('Env Discord belum lengkap (DISCORD_BOT_TOKEN / DISCORD_GUILD_ID / LOG_CHANNEL_ID)');
    return reply(500, 'Checkout belum siap disetup. Hubungi admin di Discord.');
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return reply(400, 'Data tak sah.');
  }

  // ---------- 1. Semak input ----------
  const item = await getItem(String(body.item || ''));
  if (!item || item.active === false) return reply(400, 'Item tak wujud atau dah tak dijual.');
  const isRobux = item.cat === 'robux';

  const discordInput = String(body.discord || '').trim();
  if (!discordInput || discordInput.length > 40) return reply(400, 'Masukkan username atau ID Discord.');

  let roblox = '';
  if (isRobux) {
    roblox = String(body.roblox || '').trim();
    if (!/^[A-Za-z0-9_]{3,20}$/.test(roblox)) return reply(400, 'Username Roblox tak sah (3-20 huruf/nombor/underscore).');
    if (body.agree !== true) return reply(400, 'Sila tanda pengesahan akaun 18+ / parent account.');
  }

  const txn = String(body.txn || '').toUpperCase().replace(/[\s-]/g, '');
  if (!/^[A-Z0-9]{6,40}$/.test(txn)) return reply(400, 'Transaction ID tak sah. Salin dari resit TNG.');

  const m = /^data:image\/(jpeg|png|webp);base64,(.+)$/.exec(String(body.receipt || ''));
  if (!m) return reply(400, 'Sila upload gambar resit.');
  const receipt = Buffer.from(m[2], 'base64');
  if (receipt.length > MAX_RECEIPT_BYTES) return reply(400, 'Gambar resit terlalu besar.');
  if (!isImage(receipt)) return reply(400, 'File resit bukan gambar.');
  const receiptExt = m[1] === 'jpeg' ? 'jpg' : m[1];

  // ---------- 2. Had per IP (anti-spam) ----------
  const ip = (request.headers.get('x-forwarded-for') || 'x').split(',')[0].trim();
  const ipCount = await redis('INCR', `rl:ip:${ip}`);
  if (ipCount === 1) await redis('EXPIRE', `rl:ip:${ip}`, 3600);
  if (ipCount > 15) return reply(429, 'Terlalu banyak cubaan. Cuba lagi sejam lagi.');

  // ---------- 3. Cari pembeli dalam server Discord ----------
  const member = await findMember(GUILD_ID, discordInput);
  if (!member) {
    return reply(404, 'Akaun Discord tak jumpa dalam server kami. Join server dulu, dan pastikan username betul.');
  }
  const user = member.user;

  if (await redis('SISMEMBER', 'banned', user.id)) {
    return reply(403, 'Akaun ini disekat dari membeli.');
  }

  const today = new Date().toISOString().slice(0, 10);
  const dayKey = `day:${user.id}:${today}`;
  if (Number((await redis('GET', dayKey)) || 0) >= MAX_PER_DAY) {
    return reply(429, 'Had pembelian hari ini dah penuh. Cuba esok.');
  }

  // ---------- 4. Transaction ID & resit hanya boleh guna sekali ----------
  const hash = createHash('sha256').update(receipt).digest('hex');
  const txnKey = `txn:${txn}`;
  const hashKey = `img:${hash}`;
  if (!(await redis('SET', txnKey, user.id, 'NX'))) {
    return reply(409, 'Transaction ID ini sudah digunakan.');
  }
  if (!(await redis('SET', hashKey, user.id, 'NX'))) {
    await redis('DEL', txnKey);
    return reply(409, 'Resit ini sudah digunakan.');
  }

  // ---------- 5. Hantar order ke channel log kau (kalau gagal, order dibatalkan) ----------
  const orderNo = await redis('INCR', 'orderseq');
  const receiptName = `resit-${orderNo}.${receiptExt}`;
  const fields = [
    { name: 'Item', value: item.name, inline: true },
    { name: 'Harga', value: `RM${Number(item.price).toFixed(2)}`, inline: true },
    { name: 'Kategori', value: pathName(item) || '-', inline: true },
    { name: 'Pembeli Discord', value: `<@${user.id}> (${user.username})`, inline: true },
  ];
  if (isRobux) fields.push({ name: '🎮 Username Roblox', value: `\`${roblox}\``, inline: true });
  fields.push(
    { name: 'Transaction ID', value: `\`${txn}\`` },
    { name: 'IP', value: `||${ip}||`, inline: true },
  );

  try {
    await sendMessage(
      LOG_CHANNEL_ID,
      {
        embeds: [{
          title: `🛒 Order #${orderNo}${isRobux ? ' · ROBUX' : ''}`,
          color: isRobux ? 0xf59e0b : 0x22c55e,
          fields,
          image: { url: `attachment://${receiptName}` },
          footer: { text: 'Semak app TNG dulu, pastikan duit masuk. Lepas hantar, tekan butang Dah hantar.' },
          timestamp: new Date().toISOString(),
        }],
        components: [{
          type: 1,
          components: [
            { type: 2, style: 3, label: 'Dah hantar', emoji: { name: '✅' }, custom_id: `done:${orderNo}:${user.id}` },
            { type: 2, style: 4, label: 'Ban pembeli ni', emoji: { name: '🚫' }, custom_id: `ban:${user.id}` },
          ],
        }],
      },
      [{ name: receiptName, data: receipt, type: `image/${m[1]}` }],
    );
  } catch (e) {
    console.error('Gagal hantar order ke channel log:', e);
    await redis('DEL', txnKey, hashKey); // bagi peluang cuba lagi
    return reply(500, 'Order tak dapat dihantar. Cuba lagi sebentar atau hubungi admin di Discord.');
  }

  await redis('INCR', dayKey);
  await redis('EXPIRE', dayKey, 172800);

  // ---------- 6. DM pengesahan ke pembeli (kalau DM tertutup, tak apa) ----------
  try {
    await sendDM(user.id, {
      content: `🧾 Order **#${orderNo}** diterima: **${item.name}**.\nAdmin akan semak bayaran dan hantar tak lama lagi. Kalau lambat, tag admin di server.`,
    });
  } catch (e) {
    console.error('DM pengesahan gagal:', e.message);
  }

  return reply(200, `Order #${orderNo} diterima! Admin akan semak dan hantar tak lama lagi.`, { order: orderNo });
}
