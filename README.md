# StayHottt Store

## Apa yang baru (v2)
- Website baru: hitam/putih/kelabu, beranimasi (grid titik ikut mouse, kad terapung, teks bertukar, marquee).
- 3 kategori: **Roblox Assets** (Motor: Yamaha, Honda · Car: Hiace, Honda, PDRM, Toyota, TDM · System), **Robux**, **Discord Server Boost**.
- **Halaman admin** di `/admin.html`: tambah, edit, padam, sorok item + upload gambar. Tak perlu sentuh kod.
- Nak tambah brand/kategori baru: edit `lib/catalog.js` (satu baris).
- Butang "Beli sekarang" belum disambung ke checkout. Itu langkah seterusnya.

### Password admin
Letak Environment Variable `ADMIN_PASSWORD` di Vercel (contoh: ayat panjang yang susah diteka).
Halaman admin dilindungi password sebab URL website awam: tanpa password, sesiapa boleh ubah harga atau padam item kau.
Salah password 10 kali = IP tu disekat sejam.

---

# Sistem checkout (v1) — Bayar TNG, upload resit, bot terus DM file

## Macam mana sistem ni jalan
1. Pembeli pilih item → scan QR TNG kau → bayar.
2. Pembeli isi username Discord + Transaction ID + upload resit.
3. Server check: Transaction ID & resit belum pernah guna, pembeli ada dalam server Discord, tak kena ban.
4. Bot **terus DM file .rbxm** ke pembeli.
5. Order + gambar resit masuk channel log private kau, dengan butang **🚫 Ban**.

> Tetap buka app TNG sekali-sekala dan padankan dengan channel log. Kalau ada resit palsu, tekan Ban.

## Struktur folder
```
api/order.js         ← terima order, hantar DM
api/interactions.js  ← butang Ban/Unban dalam Discord
api/products.js      ← senarai item untuk website
lib/products.js      ← EDIT SINI: nama kedai, item, harga
products/            ← LETAK FILE .rbxm SINI (private, orang tak boleh download terus)
public/index.html    ← website
public/tng-qr.png    ← LETAK GAMBAR QR TNG KAU SINI
```

---

## Setup (sekali je)

### 1. Buat bot Discord
1. Pergi https://discord.com/developers/applications → **New Application**.
2. Tab **General Information**: salin **Application ID** dan **Public Key**.
3. Tab **Bot**: tekan **Reset Token** → salin token (JANGAN kongsi dengan sesiapa).
4. Masih dalam tab Bot: hidupkan **Server Members Intent**.
5. Invite bot ke server kau (tukar `APP_ID`):
   `https://discord.com/oauth2/authorize?client_id=APP_ID&scope=bot&permissions=52224`

### 2. Sediakan server Discord
1. Discord → Settings → Advanced → hidupkan **Developer Mode**.
2. Buat channel private contoh `#order-log` (hanya kau + bot boleh nampak).
3. Klik kanan → **Copy ID** untuk: server, channel `#order-log`, dan akaun kau sendiri.

### 3. Masukkan item kau
1. Letak file `.rbxm` dalam folder `products/` (buang 2 file contoh).
2. Edit `lib/products.js`: nama kedai, link invite Discord, nama TNG, senarai item.
3. Letak gambar QR TNG kau sebagai `public/tng-qr.png`.

### 4. Deploy ke Vercel
1. Upload folder ni ke GitHub (repo **private** sebab ada file rbxm kau).
2. Vercel → **Add New Project** → pilih repo → Deploy.
3. Dalam project Vercel → tab **Storage** → **Upstash for Redis** (free) → Connect.
   (Ini auto tambah `KV_REST_API_URL` dan `KV_REST_API_TOKEN`.)
4. **Settings → Environment Variables**, tambah:

| Nama | Isi |
|---|---|
| `DISCORD_BOT_TOKEN` | token bot (langkah 1.3) |
| `DISCORD_PUBLIC_KEY` | Public Key (langkah 1.2) |
| `DISCORD_GUILD_ID` | ID server |
| `LOG_CHANNEL_ID` | ID channel `#order-log` |
| `ADMIN_DISCORD_ID` | ID akaun Discord kau |
| `MAX_ORDERS_PER_DAY` | (pilihan) default 5 |
| `ADMIN_PASSWORD` | password halaman admin |

5. Tab **Deployments** → **Redeploy** supaya setting baru dipakai.

### 5. Sambung butang Ban
Developer Portal → **General Information** → **Interactions Endpoint URL**:
`https://NAMA-PROJEK.vercel.app/api/interactions` → Save.
(Kalau keluar error, semak `DISCORD_PUBLIC_KEY` betul dan dah redeploy.)

### 6. Test
Buka website kau, cuba beli guna akaun Discord kedua. Pastikan DM file sampai dan log keluar di `#order-log`.

---

## Benda penting
- **Jangan letak token bot dalam HTML atau GitHub public.** Simpan dalam Environment Variables Vercel je.
- Saiz file `.rbxm` maksimum **10MB** (had Discord untuk bot).
- Pembeli kena **join server** dan **buka DM** ("Allow direct messages from server members").
- Pembeli yang dah beli boleh isi form lagi untuk dapat semula file (tak perlu bayar lagi).
- Jual hanya model/script **buatan kau sendiri**. Jual barang orang lain boleh kena report.
- Tukar item/harga: edit `lib/products.js`, push ke GitHub, Vercel auto update.
