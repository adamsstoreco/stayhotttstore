// Discord menghantar permintaan ke sini apabila butang 🚫 Sekat ditekan dalam channel log
import { createPublicKey, verify } from 'node:crypto';
import { redis } from '../lib/redis.js';
import { sendDM } from '../lib/discord.js';
import { markDone } from '../lib/orders.js';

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

// identity = ID Discord, atau "rbx:<username>" untuk pembeli Robux tanpa Discord
const mention = (id) => (id.startsWith('rbx:') ? `Roblox \`${id.slice(4)}\`` : `<@${id}>`);

const button = (action, userId) => ({
  type: 1,
  components: [
    action === 'ban'
      ? { type: 2, style: 4, label: 'Sekat pembeli ini', emoji: { name: '🚫' }, custom_id: `ban:${userId}` }
      : { type: 2, style: 2, label: 'Nyahsekat', emoji: { name: '↩️' }, custom_id: `unban:${userId}` },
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
      return json({ type: 4, data: { content: 'Hanya pentadbir dibenarkan menggunakan butang ini.', flags: 64 } });
    }

    const parts = String(i.data.custom_id).split(':');
    const action = parts[0];
    const target = parts[1];
    const extra = parts.slice(2).join(':'); // done:<orderNo>:<identity>

    if (action === 'done') {
      try { await markDone(target); } catch (e) { console.error('Kemas kini sejarah gagal:', e.message); }
      if (/^\d{17,20}$/.test(extra)) { // DM hanya kalau ada akaun Discord
        try {
          await sendDM(extra, { content: `✅ Order **#${target}** anda telah dihantar. Terima kasih kerana membeli di StayHottt Store.` });
        } catch (e) { console.error('DM siap gagal:', e.message); }
      }
      return json({ type: 7, data: { content: `✅ Order #${target} ditandakan sebagai telah dihantar.`, components: [button('ban', extra)] } });
    }

    const who = parts.slice(1).join(':'); // ban:<identity>
    if (action === 'ban') {
      await redis('SADD', 'banned', who);
      return json({ type: 7, data: { content: `🚫 ${mention(who)} telah disekat.`, components: [button('unban', who)] } });
    }
    if (action === 'unban') {
      await redis('SREM', 'banned', who);
      return json({ type: 7, data: { content: `✅ ${mention(who)} telah dinyahsekat.`, components: [button('ban', who)] } });
    }
  }

  return json({ type: 4, data: { content: 'Arahan tidak dikenali.', flags: 64 } });
}
