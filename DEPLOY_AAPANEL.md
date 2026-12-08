# Panduan Cepat Deploy NusaNet Ops di aaPanel (Port 3300)

Aplikasi ini sudah dikonfigurasi agar berjalan di **port `3300`** pada mode produksi (`NODE_ENV=production`), sehingga tidak bentrok dengan aplikasi lain yang memakai port `3000`.

## Persiapan Awal
- **aaPanel App Store**: Pasang **Nginx** dan **Node.js version manager** (gunakan **Node.js v20 atau v22 LTS**).
- Pastikan port `3300` **tidak** perlu dibuka ke publik di Firewall VPS; cukup Nginx Reverse Proxy yang meneruskan domain HTTPS ke `127.0.0.1:3300`.

## Opsi A — Instalasi 1 Perintah (Disarankan)
Masuk ke folder proyek di terminal aaPanel (misalnya `/www/wwwroot/nusanet-ops`), lalu jalankan:

```bash
npm run deploy:aapanel
```

Skrip `deploy-aapanel.sh` otomatis akan:
1. Membuat/memperbarui `.env` dengan `NODE_ENV="production"` dan `PORT="3300"`.
2. Menjalankan `npm install`.
3. Mem-build aplikasi ke folder `dist/`.
4. Menyiapkan folder sesi WhatsApp Bot `.wa_auth_session`.

Setelah itu, daftarkan di **aaPanel → Website → Node Project → Add Node Project**:
- **Project Path**: `/www/wwwroot/nusanet-ops`
- **Run opt**: `start` (`npm run start`)
- **Port**: `3300`
- **Run User**: `www`
- **Mapping**: centang dan masukkan domain/subdomain Anda (contoh `isp.domainanda.com`).

## Opsi B — Menggunakan PM2 Manager di aaPanel
File `ecosystem.config.cjs` sudah tersedia (1 instance agar sesi QR WhatsApp Bot tidak bentrok):

```bash
pm2 start ecosystem.config.cjs --env production
pm2 save
```

Lalu buat situs baru di **Website → Add site** (PHP Static) dan tambahkan **Reverse Proxy** ke `http://127.0.0.1:3300`, atau tempel blok berikut pada **Site Config → Nginx**:

```nginx
location / {
    proxy_pass http://127.0.0.1:3300;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_read_timeout 120s;
}
```

## Verifikasi & SSL
1. Aktifkan **SSL → Let's Encrypt** + **Force HTTPS** di aaPanel.
2. Uji endpoint kesehatan server dari terminal VPS:
   ```bash
   curl http://127.0.0.1:3300/api/health
   ```
3. Jika memakai **Login Google (Firebase)**, tambahkan domain Anda ke **Firebase Console → Authentication → Settings → Authorized domains**.
4. Jika memakai **Google Maps API Key** berbatas domain, tambahkan `https://domain-anda.com/*` di Google Cloud Console, lalu isi `VITE_GOOGLE_MAPS_API_KEY` di `.env` dan jalankan ulang `npm run build`.
