// ============================================================
//  SETTING KEDAI
// ============================================================
export const SHOP = {
  name: 'StayHottt Store',
  tagline: 'Roblox assets, Robux & Discord boost. Pantas, selamat, terus ke DM kau.',
  discordInvite: 'https://discord.gg/smHNrTMqey',
  tngName: 'NAMA DALAM TNG',
};

// ============================================================
//  KATEGORI — nak tambah brand baru? Tambah satu baris je.
//  id = huruf kecil, tiada space
// ============================================================
export const CATEGORIES = [
  {
    id: 'roblox-assets',
    name: 'Roblox Assets',
    en: 'Roblox Assets',
    blurb: 'Model & script siap pakai untuk game kau.',
    subs: [
      {
        id: 'motor',
        name: 'Motor',
        en: 'Motorcycle',
        subs: [
          { id: 'yamaha', name: 'Yamaha' },
          { id: 'honda', name: 'Honda' },
          { id: 'kawasaki', name: 'Kawasaki' },
        ],
      },
      {
        id: 'car',
        name: 'Kereta',
        en: 'Car',
        subs: [
          { id: 'honda', name: 'Honda' },
          { id: 'pdrm', name: 'PDRM' },
          { id: 'toyota', name: 'Toyota' },
          { id: 'tdm', name: 'TDM' },
        ],
      },
      {
        id: 'heli',
        name: 'Helikopter',
        en: 'Helicopter',
        subs: [
          { id: 'putd', name: 'PUTD' },
        ],
      },
      { id: 'system', name: 'Sistem', en: 'System', subs: [] },
    ],
  },
  {
    id: 'equipment',
    name: 'Equipment',
    blurb: 'Beret, patch & scuba diving untuk uniform kau.',
    subs: [
      {
        id: 'beret',
        name: 'Beret',
        subs: [
          { id: 'tudm', name: 'TUDM' },
          { id: 'td', name: 'TD' },
          { id: 'tldm', name: 'TLDM' },
          { id: 'kptd', name: 'KPTD' },
        ],
      },
      {
        id: 'patch',
        name: 'Patch',
        subs: [
          { id: 'tudm', name: 'TUDM' },
          { id: 'td', name: 'TD' },
          { id: 'tldm', name: 'TLDM' },
          { id: 'kptd', name: 'KPTD' },
        ],
      },
      {
        id: 'scuba',
        name: 'Scuba Diving',
        subs: [
          { id: 'set-penuh', name: 'Set Penuh', en: 'Full Set' },
          { id: 'wetsuit', name: 'Wetsuit' },
          { id: 'mask', name: 'Mask' },
          { id: 'tangki', name: 'Tangki Oksigen', en: 'Air Tank' },
          { id: 'fin', name: 'Fin' },
        ],
      },
    ],
  },
  { id: 'robux', name: 'Robux', blurb: 'Pakej Robux pada harga berpatutan.', subs: [] },
  {
    id: 'discord-boost',
    name: 'Discord Server Boost',
    blurb: 'Naikkan level server Discord kau.',
    subs: [
      { id: '1-bulan', name: '1 Bulan', en: '1 Month', subs: [] },
      { id: '3-bulan', name: '3 Bulan', en: '3 Months', subs: [] },
    ],
  },
];

// Semak kategori item sah atau tak
export function validPath(cat, sub, sub2) {
  const c = CATEGORIES.find((x) => x.id === cat);
  if (!c) return false;
  if (!c.subs.length) return !sub && !sub2;
  const s = c.subs.find((x) => x.id === sub);
  if (!s) return false;
  if (!s.subs.length) return !sub2;
  return s.subs.some((x) => x.id === sub2);
}
