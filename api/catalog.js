import { SHOP, CATEGORIES } from '../lib/catalog.js';
import { listItems } from '../lib/items.js';

// Data untuk website: setting kedai, kategori, item aktif
export async function GET() {
  let items = [];
  try {
    items = (await listItems()).filter((i) => i.active !== false);
  } catch (e) {
    console.error(e);
  }
  return new Response(JSON.stringify({ shop: SHOP, categories: CATEGORIES, items }), {
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}
