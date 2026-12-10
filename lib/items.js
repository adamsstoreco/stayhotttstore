import { redis } from './redis.js';

// Semua item disimpan dalam Redis hash "items" (id → JSON)
export async function listItems() {
  const flat = (await redis('HGETALL', 'items')) || [];
  const items = [];
  for (let i = 1; i < flat.length; i += 2) {
    try { items.push(JSON.parse(flat[i])); } catch {}
  }
  return items.sort((a, b) => b.createdAt - a.createdAt);
}

export async function getItem(id) {
  const raw = await redis('HGET', 'items', id);
  return raw ? JSON.parse(raw) : null;
}

export async function saveItem(item) {
  await redis('HSET', 'items', item.id, JSON.stringify(item));
}

export async function deleteItem(id) {
  await redis('HDEL', 'items', id);
  await redis('DEL', `itemimg:${id}`);
}
