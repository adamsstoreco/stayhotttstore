import { createHmac, timingSafeEqual } from 'node:crypto';

// Token feedback: hanya pembeli yang baru buat order dapat token (dihantar bersama jawapan order).
// Tanpa token yang sah, tiada siapa boleh hantar feedback palsu atas nama order orang lain.
const secret = () => process.env.FEEDBACK_SECRET || process.env.DISCORD_BOT_TOKEN || '';

export const feedbackToken = (orderNo) =>
  createHmac('sha256', secret()).update(`fb:${orderNo}`).digest('hex').slice(0, 24);

export function feedbackTokenOk(orderNo, token) {
  if (!secret() || !token) return false;
  const a = Buffer.from(feedbackToken(orderNo));
  const b = Buffer.from(String(token));
  return a.length === b.length && timingSafeEqual(a, b);
}
