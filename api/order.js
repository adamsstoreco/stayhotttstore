import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { CATEGORIES, SHOP } from '../lib/catalog.js';
import { ocrConfigured, readReceipt, checkReceipt } from '../lib/receipt.js';
import { CODE, discountFor } from '../lib/discount.js';
import { getItem } from '../lib/items.js';
import { get as getBlob } from '@vercel/blob';
import { redis } from '../lib/redis.js';
import { findMember, sendDM, sendMessage } from '../lib/discord.js';
import { mask, saveOrder, addProcessing, removeProcessing } from '../lib/orders.js';
import { feedbackToken } from '../lib/feedback.js';

const GUILD_ID = process.env.DISCORD_GUILD_ID;
const LOG_CHANNEL_ID = process.env.LOG_CHANNEL_ID;
const MAX_PER_DAY = Number(process.env.MAX_ORDERS_PER_DAY || 5);
const MAX_RECEIPT_BYTES = 3 * 1024 * 1024;
const MAX_ITEMS = 10; // had item dalam satu order (troli)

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
  const ctx = {};
  try {
    return await handleOrder(request, ctx);
  } catch (e) {
    console.error(e);
    return reply(500, 'Ralat pada server. Sila cuba lagi atau hubungi pentadbir di Discord.');
  } finally {
    // order tak lagi "sedang diproses" (siap atau gagal)
    if (ctx.proc) await removeProcessing(ctx.proc).catch(() => {});
  }
}

async function handleOrder(request, ctx) {
  if (!GUILD_ID || !LOG_CHANNEL_ID || !process.env.DISCORD_BOT_TOKEN) {
    console.error('Env Discord belum lengkap (DISCORD_BOT_TOKEN / DISCORD_GUILD_ID / LOG_CHANNEL_ID)');
    return reply(500, 'Sistem checkout belum sedia. Sila hubungi pentadbir di Discord.');
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return reply(400, 'Data tidak sah.');
  }

  // ---------- 1. Semak input ----------
  // Terima senarai item (troli). `item` tunggal masih disokong.
  const rawIds = Array.isArray(body.items) ? body.items : [body.item];
  const ids = [...new Set(rawIds.map((x) => String(x || '')).filter(Boolean))];
  if (!ids.length) return reply(400, 'Tiada item dipilih.');
  if (ids.length > MAX_ITEMS) return reply(400, `Maksimum ${MAX_ITEMS} item bagi satu order.`);

  const items = [];
  for (const id of ids) {
    const it = await getItem(id);
    if (!it || it.active === false) return reply(400, 'Salah satu item tidak wujud atau tidak lagi dijual. Sila muat semula halaman.');
    items.push(it);
  }
  const subtotal = items.reduce((t, i) => t + Math.round(Number(i.price) * 100), 0) / 100;
  const code = String(body.code || '').trim().toUpperCase();
  if (code && code !== CODE) return reply(400, 'Kod diskaun tidak sah.');
  const discount = discountFor(subtotal, code);
  const total = Math.round((subtotal - discount) * 100) / 100; // jumlah yang perlu dibayar
  const anyRobux = items.some((i) => i.cat === 'robux');
  const allRobux = items.every((i) => i.cat === 'robux');
  const multi = items.length > 1;

  const discordInput = String(body.discord || '').trim();
  // Discord: wajib kecuali semua item Robux (pilihan)
  if (discordInput.length > 40 || (!allRobux && !discordInput)) return reply(400, 'Sila masukkan username atau ID Discord anda.');

  // Username Roblox wajib untuk semua item. Pengesahan 18+ hanya jika ada Robux dalam order.
  const roblox = String(body.roblox || '').trim();
  if (!/^[A-Za-z0-9_]{3,20}$/.test(roblox)) return reply(400, 'Username Roblox tidak sah (3 hingga 20 aksara: huruf, nombor atau underscore).');
  if (anyRobux && body.agree !== true) return reply(400, 'Sila tandakan pengesahan akaun 18+ / akaun ibu bapa.');

  // Transaction ID pilihan: kalau diisi mesti nampak sah
  const txnInput = String(body.txn || '').toUpperCase().replace(/[\s-]/g, '');
  if (txnInput && !/^[A-Z0-9]{6,40}$/.test(txnInput)) return reply(400, 'Transaction ID tidak sah. Biarkan kosong jika tiada pada resit.');

  const m = /^data:image\/(jpeg|png|webp);base64,(.+)$/.exec(String(body.receipt || ''));
  if (!m) return reply(400, 'Sila muat naik gambar resit.');
  const receipt = Buffer.from(m[2], 'base64');
  if (receipt.length > MAX_RECEIPT_BYTES) return reply(400, 'Saiz gambar resit terlalu besar.');
  if (!isImage(receipt)) return reply(400, 'Fail resit bukan gambar yang sah.');
  const receiptExt = m[1] === 'jpeg' ? 'jpg' : m[1];

  // ---------- 2. Had per IP (anti-spam) ----------
  const ip = (request.headers.get('x-forwarded-for') || 'x').split(',')[0].trim();
  const ipCount = await redis('INCR', `rl:ip:${ip}`);
  if (ipCount === 1) await redis('EXPIRE', `rl:ip:${ip}`, 3600);
  if (ipCount > 15) return reply(429, 'Terlalu banyak percubaan. Sila cuba lagi selepas satu jam.');

  // ---------- 3. Cari pembeli dalam server Discord ----------
  let user = null;
  if (discordInput) {
    const member = await findMember(GUILD_ID, discordInput);
    if (!member && !allRobux) {
      return reply(404, 'Akaun Discord tidak ditemui dalam server kami. Sila sertai server terlebih dahulu dan pastikan username anda betul.');
    }
    user = member?.user || null; // semua Robux: kalau tak jumpa, teruskan tanpa Discord
  }

  // identiti pembeli: ID Discord kalau ada, kalau tak (semua Robux) guna username Roblox
  const rbxId = anyRobux ? `rbx:${roblox.toLowerCase()}` : null;
  const identity = user ? user.id : rbxId;

  if ((await redis('SISMEMBER', 'banned', identity)) || (rbxId && (await redis('SISMEMBER', 'banned', rbxId)))) {
    return reply(403, 'Akaun ini telah disekat daripada membuat pembelian.');
  }

  const today = new Date().toISOString().slice(0, 10);
  const dayKey = `day:${identity}:${today}`;
  if (Number((await redis('GET', dayKey)) || 0) >= MAX_PER_DAY) {
    return reply(429, 'Had pembelian harian telah dicapai. Sila cuba lagi esok.');
  }

  // ---------- 3b. Semak resit guna AI (jumlah keseluruhan, Transaction ID, masa, penerima) ----------
  if (!ocrConfigured()) {
    console.error('GEMINI_API_KEY / GROQ_API_KEY / ANTHROPIC_API_KEY belum ditetapkan, semakan resit tidak boleh dijalankan');
    return reply(500, 'Sistem semakan resit belum sedia. Sila hubungi pentadbir di Discord.');
  }
  let check;
  try {
    check = checkReceipt(await readReceipt(receipt, m[1]), { price: total, txn: txnInput, tngName: SHOP.tngName });
  } catch (e) {
    console.error('Semakan resit gagal:', e.message);
    return reply(503, 'Sistem semakan resit sedang sibuk. Sila cuba lagi sebentar lagi.');
  }
  if (!check.ok) return reply(400, check.message);
  const txn = check.key; // ID resit, atau cap jari jumlah+masa kalau resit tiada ID

  // ---------- 4. Transaction ID & resit hanya boleh guna sekali ----------
  const hash = createHash('sha256').update(receipt).digest('hex');
  const txnKey = `txn:${txn}`;
  const hashKey = `img:${hash}`;
  if (!(await redis('SET', txnKey, identity, 'NX'))) {
    return reply(409, 'Transaction ID ini telah digunakan.');
  }
  if (!(await redis('SET', hashKey, identity, 'NX'))) {
    await redis('DEL', txnKey);
    return reply(409, 'Resit ini telah digunakan.');
  }

  // Resit sudah lulus semakan: paparkan sebagai "sedang diproses" di website (hilang sendiri bila siap)
  const who = mask(user?.username || discordInput || roblox);
  const pubItems = items.map((i) => ({ n: i.name, p: Number(i.price), c: i.cat }));
  try {
    ctx.proc = await addProcessing({ id: identity, who, items: pubItems, total, ts: Date.now() });
  } catch (e) { console.error('Papar proses gagal:', e.message); }

  // ---------- 5. Auto-hantar file ke DM pembeli (item biasa yang ada fail, bukan Robux) ----------
  // Fail dari panel admin disimpan dalam Vercel Blob (items/...). Item lama masih boleh guna folder products/.
  const autoItems = items.filter((i) => i.cat !== 'robux' && i.file);
  const manualItems = items.filter((i) => !autoItems.includes(i));
  const deliveredItems = [];
  let dmBlocked = false;
  for (const it of autoItems) {
    const fileName = it.fileName || path.basename(String(it.file));
    try {
      let fileData;
      if (String(it.file).startsWith('items/')) {
        const b = await getBlob(it.file, { access: 'private' });
        if (b?.statusCode !== 200) throw new Error('Fail item tidak ditemui dalam Blob');
        fileData = Buffer.from(await new Response(b.stream).arrayBuffer());
      } else {
        fileData = await readFile(path.join(process.cwd(), 'products', path.basename(String(it.file))));
      }
      await sendDM(
        user.id,
        { content: `✅ Terima kasih kerana membeli **${it.name}** di StayHottt Store. Fail anda dilampirkan di bawah.` },
        [{ name: fileName, data: fileData }],
      );
      deliveredItems.push(it);
    } catch (e) {
      console.error(`Auto-hantar file gagal (${it.name}):`, e.message);
      if (e.code === 50007) {
        dmBlocked = true;
        break; // DM ditutup: item lain pun akan gagal
      }
    }
  }
  const failedItems = autoItems.filter((i) => !deliveredItems.includes(i));

  // Tiada satu pun fail sampai: lepaskan kunci supaya pembeli boleh cuba semula
  if (autoItems.length && !deliveredItems.length) {
    await redis('DEL', txnKey, hashKey);
    if (dmBlocked) {
      return reply(400, 'Bot tidak dapat menghantar DM kepada anda. Sila aktifkan DM (Server Settings → Privacy → Allow direct messages) dan cuba semula.');
    }
    return reply(500, 'Fail tidak dapat dihantar. Sila cuba lagi sebentar lagi atau hubungi pentadbir di Discord.');
  }

  const manualRemaining = [...manualItems, ...failedItems]; // perlu dihantar oleh admin
  const fullyDone = manualRemaining.length === 0;

  // ---------- 6. Log order ke channel log (fail sudah dihantar, jadi kegagalan log tidak membatalkan order) ----------
  const orderNo = await redis('INCR', 'orderseq');
  const receiptName = `resit-${orderNo}.${receiptExt}`;
  const clip = (t, n = 1000) => (t.length > n ? `${t.slice(0, n - 1)}…` : t);
  const names = (list) => list.map((i) => i.name).join(', ');
  const paths = [...new Set(items.map(pathName).filter(Boolean))];

  const statusLines = [];
  if (deliveredItems.length) statusLines.push(`✅ Dihantar automatik ke DM: ${names(deliveredItems)}`);
  if (manualItems.length) statusLines.push(`⏳ Hantaran manual${manualItems.every((i) => i.cat === 'discord-boost') ? ' (boost server, 10 min – 5 jam)' : ''}: ${names(manualItems)}`);
  if (failedItems.length) statusLines.push(`⚠️ Gagal auto-hantar (sila hantar manual): ${names(failedItems)}`);

  const fields = [
    { name: multi ? `Item (${items.length})` : 'Item', value: clip(items.map((i) => `• ${i.name} (RM${Number(i.price).toFixed(2)})`).join('\n')) },
    { name: multi ? 'Jumlah' : 'Harga', value: `RM${total.toFixed(2)}`, inline: true },
    ...(discount ? [{ name: 'Diskaun', value: `${CODE}: -RM${discount.toFixed(2)} (asal RM${subtotal.toFixed(2)})`, inline: true }] : []),
    { name: 'Kategori', value: clip(paths.join('\n')) || '-', inline: true },
    {
      name: 'Pembeli Discord',
      value: user ? `<@${user.id}> (${user.username})` : discordInput ? `❓ \`${discordInput}\` (tidak ditemui dalam server)` : '— tidak diisi (pilihan)',
      inline: true,
    },
    { name: '🎮 Username Roblox', value: `\`${roblox}\``, inline: true },
    { name: 'Status', value: clip(statusLines.join('\n')) },
    {
      name: 'Semakan resit (AI)',
      value: `✅ ${check.summary}${check.suspicion !== 'low' ? `\n⚠️ ${check.suspicion === 'high' ? 'MENCURIGAKAN' : 'Sedikit mencurigakan'}: ${check.suspicionReason || 'semak gambar'}` : ''}`,
    },
    { name: 'Transaction ID', value: `\`${txn}\`` },
    { name: 'IP', value: `||${ip}||`, inline: true },
  ];

  try {
    await sendMessage(
      LOG_CHANNEL_ID,
      {
        embeds: [{
          title: `🛒 Order #${orderNo}${anyRobux ? ' · ROBUX' : ''}${multi ? ` · ${items.length} item` : ''}`,
          color: anyRobux ? 0xf59e0b : fullyDone ? 0x22c55e : 0x3b82f6,
          fields,
          image: { url: `attachment://${receiptName}` },
          footer: { text: fullyDone ? 'Fail telah dihantar secara automatik. Semak aplikasi TNG dan tekan Sekat jika resit palsu.' : 'Semak aplikasi TNG dan pastikan bayaran diterima. Selepas dihantar, tekan butang Telah dihantar.' },
          timestamp: new Date().toISOString(),
        }],
        components: [{
          type: 1,
          components: [
            ...(fullyDone ? [] : [{ type: 2, style: 3, label: 'Telah dihantar', emoji: { name: '✅' }, custom_id: `done:${orderNo}:${identity}` }]),
            { type: 2, style: 4, label: 'Sekat pembeli ini', emoji: { name: '🚫' }, custom_id: `ban:${identity}` },
          ],
        }],
      },
      [{ name: receiptName, data: receipt, type: `image/${m[1]}` }],
    );
  } catch (e) {
    console.error('Gagal hantar order ke channel log:', e);
    if (!deliveredItems.length) {
      await redis('DEL', txnKey, hashKey); // bagi peluang cuba lagi
      return reply(500, 'Order tidak dapat diproses. Sila cuba lagi sebentar lagi atau hubungi pentadbir di Discord.');
    }
  }

  await redis('INCR', dayKey);
  await redis('EXPIRE', dayKey, 172800);

  // Simpan dalam sejarah order awam (nama ditutup). Gagal simpan tidak membatalkan order.
  try {
    await saveOrder({ no: orderNo, ts: Date.now(), id: identity, who, items: pubItems, total, status: fullyDone ? 'done' : 'wait' });
  } catch (e) { console.error('Simpan sejarah order gagal:', e.message); }

  // ---------- 7. DM pengesahan (untuk item yang dihantar manual, contoh Robux) ----------
  if (manualRemaining.length && user) {
    try {
      const boosts = manualRemaining.filter((i) => i.cat === 'discord-boost');
      const others = manualRemaining.filter((i) => i.cat !== 'discord-boost');
      const parts = [`🧾 Order **#${orderNo}** diterima / received.`];
      if (boosts.length) {
        parts.push(
          `🚀 **${names(boosts)}**\n` +
          `**English:** Our admin will boost your server within **10 minutes to 5 hours** once your payment has been verified. Please share your server invite link with our admin if you have not done so.\n` +
          `**Bahasa Melayu:** Admin kami akan membuat boost pada server anda dalam masa **10 minit hingga 5 jam** selepas pembayaran anda disahkan. Sila kongsikan pautan jemputan (invite link) server anda kepada admin jika belum berbuat demikian.`,
        );
      }
      if (others.length) {
        parts.push(`Item berikut akan dihantar oleh pentadbir selepas semakan pembayaran: **${names(others)}**.`);
      }
      parts.push('Terima kasih kerana membeli di StayHottt Store. Sekiranya terdapat kelewatan, sila hubungi pentadbir di server kami.\nThank you for shopping with StayHottt Store. If there is any delay, please contact an administrator in our server.');
      await sendDM(user.id, { content: parts.join('\n\n') });
    } catch (e) {
      console.error('DM pengesahan gagal:', e.message);
    }
  }

  let message;
  if (fullyDone) {
    message = multi
      ? `Order #${orderNo} berjaya! Semua fail telah dihantar ke DM Discord.`
      : `Order #${orderNo} berjaya! Fail anda telah dihantar ke DM Discord.`;
  } else if (deliveredItems.length) {
    message = `Order #${orderNo} diterima! Sebahagian fail telah dihantar ke DM Discord dan selebihnya akan dihantar oleh pentadbir tidak lama lagi.`;
  } else if (manualRemaining.every((i) => i.cat === 'discord-boost')) {
    message = `Order #${orderNo} diterima! Admin akan boost server anda dalam masa 10 minit hingga 5 jam selepas pembayaran disahkan.`;
  } else {
    message = `Order #${orderNo} diterima! Pentadbir akan menyemak dan menghantar item anda tidak lama lagi.`;
  }
  return reply(200, message, { order: orderNo, fb: feedbackToken(orderNo) });
}
