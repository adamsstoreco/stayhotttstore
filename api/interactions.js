// Discord hantar ke sini bila kau tekan butang 🚫 Ban dalam channel log
import { createPublicKey, verify } from 'node:crypto';
import { redis } from '../lib/redis.js';
import { sendDM } from '../lib/discord.js';

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });

function verifySignature(rawBody, signature, timestamp) {
  try {
    const key = createPublicKey({
      key: Buffer.concat([
        Buffer.from('302a300506032b6570032100', 'hex'), // header DER untuk kunci Ed25519
        Buffer.from(process.env.DISCORD_PUBLIC_KEY, 'hex'),
      ]),
      format: 'der',
      type: 'spki',
    });
    return verify(null, Buffer.from(timestamp + rawBody), key, Buffer.from(signature, 'hex'));
  } catch {
    return false;
  }
}

const button = (action, userId) => ({
  type: 1,
  components: [
    action === 'ban'
      ? { type: 2, style: 4, label: 'Ban pembeli ni', emoji: { name: '🚫' }, custom_id: `ban:${userId}` }
      : { type: 2, style: 2, label: 'Unban', emoji: { name: '↩️' }, custom_id: `unban:${userId}` },
  ],
});

export async function POST(request) {
  const signature = request.headers.get('x-signature-ed25519');
  const timestamp = request.headers.get('x-signature-timestamp');
  const rawBody = await request.text();

  if (!signature || !timestamp || !verifySignature(rawBody, signature, timestamp)) {
    return new Response('Invalid signature', { status: 401 });
  }

  const i = JSON.parse(rawBody);

  if (i.type === 1) return json({ type: 1 }); // PING dari Discord

  if (i.type === 3) { // butang ditekan
    const clicker = i.member?.user?.id || i.user?.id;
    if (clicker !== process.env.ADMIN_DISCORD_ID) {
      return json({ type: 4, data: { content: 'Hanya admin boleh guna butang ni.', flags: 64 } });
    }

    const [action, target, extra] = String(i.data.custom_id).split(':');

    if (action === 'done') { // done:<orderNo>:<userId>
      try {
        await sendDM(extra, { content: `✅ Order **#${target}** kau dah dihantar. Terima kasih sebab beli di StayHottt Store!` });
      } catch (e) { console.error('DM siap gagal:', e.message); }
      return json({ type: 7, data: { content: `✅ Order #${target} ditanda dah dihantar.`, components: [button('ban', extra)] } });
    }

    if (action === 'ban') {
      await redis('SADD', 'banned', target);
      return json({ type: 7, data: { content: `🚫 <@${target}> telah dibanned.`, components: [button('unban', target)] } });
    }
    if (action === 'unban') {
      await redis('SREM', 'banned', target);
      return json({ type: 7, data: { content: `✅ <@${target}> telah di-unban.`, components: [button('ban', target)] } });
    }
  }

  return json({ type: 4, data: { content: 'Tak faham arahan ni.', flags: 64 } });
}
