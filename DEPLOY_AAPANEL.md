# Panduan Cepat Deploy NusaNet Ops di aaPanel (Port 3300)

Aplikasi ini dirancang agar bisa dipasang langsung lewat **aaPanel → Website → Node Project → Upload Kode**, dan langsung menampilkan **Wizard Koneksi Database** saat alamat website pertama kali dibuka.

---

## Cara Termudah: Tambah Proyek NodeJS & Upload Kode (Tanpa Terminal)

1. **Buat Database di aaPanel**:
   - Buka menu **Databases** di aaPanel (MySQL / MariaDB atau PostgreSQL).
   - Klik **Add DB**, lalu catat **Database Name**, **Username**, dan **Password**.
2. **Pasang Node.js & Nginx**:
   - Dari **aaPanel App Store**, pastikan **Nginx** dan **Node.js version manager** (**v20 atau v22 LTS**) sudah terpasang.
3. **Tambah Proyek NodeJS & Upload Kode**:
   - Buka **Website → Node Project → Add Node Project**.
   - Unggah / ekstrak file proyek ke folder (misalnya `/www/wwwroot/nusanet-ops`).
   - **Run opt**: pilih `start` (`npm run start`).
   - **Port**: `3300` (1 instance / fork).
   - **Run User**: `www`.
   - Centang **Mapping**, isi domain/subdomain Anda, lalu aktifkan **SSL → Let's Encrypt** + **Force HTTPS**.
   - *Catatan*: Saat proyek pertama kali dijalankan (`npm run start`), server otomatis mem-build aset frontend (`dist/`) bila belum ada dan langsung aktif di port `3300`.
4. **Buka Alamat Website Anda**:
   - Saat pertama kali membuka domain Anda, halaman **Setup Awal Server & Koneksi Database** akan muncul otomatis.
   - Pilih **MySQL / MariaDB**, **PostgreSQL**, atau **Firebase Firestore**, masukkan detail database yang sudah dibuat, buat password admin Anda, klik **Uji Koneksi**, lalu klik **Hubungkan & Simpan Database**. Tabel aplikasi akan dibuat otomatis!

---

## Alternatif via Terminal 1-Perintah (`deploy-aapanel.sh`)

Jika Anda ingin meng-install atau update lewat terminal aaPanel di folder proyek (`/www/wwwroot/nusanet-ops`), jalankan:

```bash
npm run deploy:aapanel
```

Atau mode interaktif / parameter:
```bash
bash deploy-aapanel.sh --port=3300 --domain=isp.domainanda.com --pm2
```

Skrip `deploy-aapanel.sh` otomatis akan:
1. Mendeteksi Node.js aaPanel (`/www/server/nodejs/...`) dan memverifikasi versi >= v18.
2. Membuat/memperbarui `.env` (`NODE_ENV="production"`, `PORT="3300"`, `APP_URL`) tanpa menimpa key Anda yang sudah ada.
3. Memasang seluruh dependensi (`npm install`) dan mem-build `dist/`.
4. Menyiapkan folder sesi WhatsApp `.wa_auth_session` dan kepemilikan user `www`.
5. Menghasilkan file `aapanel-nginx.conf` siap tempel sesuai domain & port Anda.

---

## Verifikasi & Catatan Tambahan
1. Uji healthcheck dari terminal VPS:
   ```bash
   curl http://127.0.0.1:3300/api/health
   ```
2. Jika memakai **Login Google (Firebase)**, tambahkan domain Anda di **Firebase Console → Authentication → Settings → Authorized domains**.
3. Pengaturan koneksi database dan generator konfigurasi aaPanel juga selalu tersedia di dalam aplikasi pada menu **Backup & Update → Koneksi Database** dan **Deploy aaPanel (Port 3300)**.
