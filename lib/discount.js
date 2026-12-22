// Kod diskaun. Tukar kod atau tier di sini (dan salinan dalam public/index.html).
export const CODE = 'CHRISM4ST';
const TIERS = [[50, 6], [40, 4], [20, 3], [10, 2], [6, 1]]; // [bayaran minimum RM, diskaun RM]

export function discountFor(total, code) {
  if (String(code || '').trim().toUpperCase() !== CODE) return 0;
  return TIERS.find(([min]) => total >= min)?.[1] || 0;
}
