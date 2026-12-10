import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { PRODUCTS } from '../lib/products.js';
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

export async function POST(request) {
  try {
    return await handleOrder(request);
  } catch (e) {
    console.error(e);
    return reply(500, 'Ralat server. Cuba lagi atau hubungi admin di Discord.');
  }
}

async function handleOrder(request) {
  let body;
  try {
    body = await request.json();
  } catch {
    return reply(400, 'Data tak sah.');
  }

  // ---------- 1. Semak input ----------
  const product = PRODUCTS.find((p) => p.id === body.product);
  if (!product) return reply(400, 'Item tak wujud.');

  const discordInput = String(body.discord || '').trim();
  if (!discordInput || discordInput.length > 40) return reply(400, 'Masukkan username atau ID Discord.');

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

  const fileData = await readFile(path.join(process.cwd(), 'products', product.file));
  const dmFile = [{ name: product.file, data: fileData }];

  // Dah pernah beli item ni? Hantar semula je, tak payah guna resit baru.
  if (await redis('SISMEMBER', `bought:${user.id}`, product.id)) {
    try {
      await sendDM(user.id, { content: `🔁 Ini file **${product.name}** yang kau dah beli sebelum ni.` }, dmFile);
    } catch (e) {
      if (e.code === 50007) return reply(400, 'Bot tak dapat DM kau. Buka DM dari ahli server dan cuba lagi.');
      throw e;
    }
    return reply(200, `Kau dah beli item ni. Kami hantar semula file ke DM ${user.username}.`);
  }

  const today = new Date().toISOString().slice(0, 10);
  const dayKey = `day:${user.id}:${today}`;
  if (Number(await redis('GET', dayKey) || 0) >= MAX_PER_DAY) {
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

  // ---------- 5. Hantar file ke DM pembeli ----------
  try {
    await sendDM(
      user.id,
      { content: `🎉 Terima kasih beli **${product.name}**! File kau ada di bawah.\nTransaction ID: \`${txn}\`` },
      dmFile,
    );
  } catch (e) {
    await redis('DEL', txnKey, hashKey); // bagi peluang cuba lagi
    if (e.code === 50007) return reply(400, 'Bot tak dapat DM kau. Buka DM dari ahli server dan cuba lagi.');
    throw e;
  }

  await redis('SADD', `bought:${user.id}`, product.id);
  await redis('INCR', dayKey);
  await redis('EXPIRE', dayKey, 172800);

  // ---------- 6. Log ke channel private kau ----------
  try {
    const receiptName = `resit.${receiptExt}`;
    await sendMessage(
      LOG_CHANNEL_ID,
      {
        embeds: [{
          title: `🛒 Order baru: ${product.name}`,
          color: 0x22c55e,
          fields: [
            { name: 'Pembeli', value: `<@${user.id}> (${user.username})`, inline: true },
            { name: 'Harga', value: `RM${product.price}`, inline: true },
            { name: 'Transaction ID', value: `\`${txn}\`` },
            { name: 'IP', value: `||${ip}||`, inline: true },
          ],
          image: { url: `attachment://${receiptName}` },
          footer: { text: 'File dah dihantar. Semak app TNG untuk pastikan duit masuk.' },
          timestamp: new Date().toISOString(),
        }],
        components: [{
          type: 1,
          components: [{ type: 2, style: 4, label: 'Ban pembeli ni', emoji: { name: '🚫' }, custom_id: `ban:${user.id}` }],
        }],
      },
      [{ name: receiptName, data: receipt, type: `image/${m[1]}` }],
    );
  } catch (e) {
    console.error('Gagal log ke Discord:', e); // order tetap berjaya
  }

  return reply(200, `Berjaya! File dah dihantar ke DM Discord ${user.username}. 🎉`);
}
