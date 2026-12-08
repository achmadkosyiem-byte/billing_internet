#!/usr/bin/env bash
set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$APP_DIR"

echo "=========================================="
echo "  NusaNet Ops - aaPanel Installer (Port 3300)"
echo "=========================================="

if ! command -v node >/dev/null 2>&1; then
  echo "Error: Node.js belum terpasang. Pasang Node.js 20/22 via aaPanel App Store."
  exit 1
fi

echo "[1/4] Menyiapkan file konfigurasi .env ..."
if [ ! -f ".env" ]; then
  if [ -f ".env.example" ]; then
    cp .env.example .env
  else
    cat <<'EOF' > .env
NODE_ENV="production"
PORT="3300"
VITE_GOOGLE_MAPS_API_KEY=""
EOF
  fi
  echo "File .env dibuat dengan PORT=3300 dan NODE_ENV=production."
else
  if grep -q '^PORT=' .env; then
    sed -i 's/^PORT=.*/PORT="3300"/' .env
  else
    echo 'PORT="3300"' >> .env
  fi
  if grep -q '^NODE_ENV=' .env; then
    sed -i 's/^NODE_ENV=.*/NODE_ENV="production"/' .env
  else
    echo 'NODE_ENV="production"' >> .env
  fi
  echo "File .env diperbarui ke PORT=3300 dan NODE_ENV=production."
fi

echo "[2/4] Memasang dependensi npm ..."
npm install --no-audit --no-fund

echo "[3/4] Mem-build frontend produksi (dist/) ..."
npm run build

echo "[4/4] Menyiapkan direktori sesi WhatsApp Bot ..."
mkdir -p .wa_auth_session

echo ""
echo "Selesai! Langkah selanjutnya di aaPanel:"
echo "1. Buka Website -> Node Project -> Add Node Project"
echo "2. Project Path : $APP_DIR"
echo "3. Run opt      : npm run start (atau pakai ecosystem.config.cjs via PM2 Manager)"
echo "4. Port         : 3300 (1 instance / non-cluster)"
echo "5. Centang Mapping domain Anda lalu aktifkan SSL Let's Encrypt."
echo "6. Cek status API: curl http://127.0.0.1:3300/api/health"
