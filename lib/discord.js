const API = 'https://discord.com/api/v10';

async function dc(path, { method = 'GET', json, body } = {}) {
  const headers = { Authorization: `Bot ${process.env.DISCORD_BOT_TOKEN}` };
  if (json) headers['Content-Type'] = 'application/json';
  const r = await fetch(API + path, { method, headers, body: json ? JSON.stringify(json) : body });
  if (!r.ok) {
    const text = await r.text();
    let code;
    try { code = JSON.parse(text).code; } catch {}
    const e = new Error(`Discord ${r.status}: ${text}`);
    e.status = r.status;
    e.code = code;
    throw e;
  }
  return r.status === 204 ? null : r.json();
}

// Cari ahli server guna Discord ID (nombor) atau username
export async function findMember(guildId, input) {
  const q = input.trim().replace(/^@/, '');
  if (/^\d{17,20}$/.test(q)) {
    try {
      return await dc(`/guilds/${guildId}/members/${q}`);
    } catch (e) {
      if (e.status === 404) return null;
      throw e;
    }
  }
  const list = await dc(`/guilds/${guildId}/members/search?query=${encodeURIComponent(q)}&limit=10`);
  const lower = q.toLowerCase();
  return list.find((m) => m.user.username.toLowerCase() === lower) || null;
}

// Hantar mesej (dengan file kalau ada) ke channel
export async function sendMessage(channelId, payload, files = []) {
  const fd = new FormData();
  fd.append('payload_json', JSON.stringify({
    ...payload,
    attachments: files.map((f, i) => ({ id: i, filename: f.name })),
  }));
  files.forEach((f, i) => {
    fd.append(`files[${i}]`, new Blob([f.data], { type: f.type || 'application/octet-stream' }), f.name);
  });
  return dc(`/channels/${channelId}/messages`, { method: 'POST', body: fd });
}

// Hantar DM ke user
export async function sendDM(userId, payload, files = []) {
  const ch = await dc('/users/@me/channels', { method: 'POST', json: { recipient_id: userId } });
  return sendMessage(ch.id, payload, files);
}

// Baca mesej channel (untuk pulihkan sejarah order dari channel log). Perlu kebenaran "Read Message History".
export async function listMessages(channelId, before) {
  const q = `limit=100${before ? `&before=${before}` : ''}`;
  return dc(`/channels/${channelId}/messages?${q}`);
}
