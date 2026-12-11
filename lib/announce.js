import { CATEGORIES, SHOP } from './catalog.js';
import { sendMessage } from './discord.js';
import { redis } from './redis.js';

// Umum item baharu ke channel #new-release (English dahulu, kemudian Bahasa Melayu).
// Hanya gambar pratonton dilampirkan. Fail item TIDAK PERNAH dihantar.
// Env: NEW_RELEASE_CHANNEL_ID (wajib), NEW_RELEASE_ROLE_ID (pilihan, untuk ping role), SITE_URL (pilihan)

function path(item) {
  const c = CATEGORIES.find((x) => x.id === item.cat);
  const s = c?.subs.find((x) => x.id === item.sub);
  const s2 = s?.subs.find((x) => x.id === item.sub2);
  return [c?.name, s?.name, s2?.name].filter(Boolean).join(' / ');
}

export async function announceRelease(item, origin) {
  const channel = process.env.NEW_RELEASE_CHANNEL_ID;
  if (!channel) throw new Error('NEW_RELEASE_CHANNEL_ID belum ditetapkan');
  const site = process.env.SITE_URL || origin || '';
  const role = process.env.NEW_RELEASE_ROLE_ID;
  const price = `RM${Number(item.price).toFixed(2)}`;
  const desc = String(item.desc || '').trim().slice(0, 400);

  const lines = [
    `**English**`,
    `We are pleased to announce a new release at ${SHOP.name}: **${item.name}**.`,
    `It is now available for purchase on our website, and will be delivered directly to your Discord DMs.`,
    ``,
    `**Bahasa Melayu**`,
    `Kami dengan sukacitanya mengumumkan keluaran baharu di ${SHOP.name}: **${item.name}**.`,
    `Item ini kini boleh dibeli melalui laman web kami dan akan dihantar terus ke DM Discord anda.`,
  ];

  const fields = [
    { name: 'Category / Kategori', value: path(item) || '-', inline: true },
    { name: 'Price / Harga', value: price, inline: true },
  ];
  if (desc) fields.push({ name: 'Details / Butiran', value: desc });
  if (site) fields.push({ name: 'Purchase / Beli', value: `[${site.replace(/^https?:\/\//, '')}](${site})` });

  const files = [];
  const embed = {
    title: '🆕 New Release · Keluaran Baharu',
    description: lines.join('\n'),
    color: 0xffffff,
    fields,
    footer: { text: SHOP.name },
    timestamp: new Date().toISOString(),
  };

  if (item.hasImage) {
    const m = /^data:image\/(jpeg|png|webp);base64,(.+)$/.exec((await redis('GET', `itemimg:${item.id}`)) || '');
    if (m) {
      const name = `release.${m[1] === 'jpeg' ? 'jpg' : m[1]}`;
      files.push({ name, data: Buffer.from(m[2], 'base64'), type: `image/${m[1]}` });
      embed.image = { url: `attachment://${name}` };
    }
  }

  await sendMessage(
    channel,
    {
      content: role ? `<@&${role}>` : undefined,
      allowed_mentions: role ? { roles: [role] } : { parse: [] },
      embeds: [embed],
    },
    files,
  );
}
