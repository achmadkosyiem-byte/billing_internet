#!/usr/bin/env bash
set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$APP_DIR"

PORT_VALUE="3300"
DOMAIN_VALUE=""
MAPS_KEY_VALUE=""
INTERACTIVE=false
USE_PM2="auto"

GREEN='\033[0;32m'
YELLOW='\033[1;33m'
RED='\033[0;31m'
CYAN='\033[0;36m'
NC='\033[0m'

print_help() {
  cat <<'EOF'
IQO MEDIA - Pemasang Otomatis aaPanel

Pemakaian:
  bash deploy-aapanel.sh [opsi]

Opsi:
  --port=3300            Port server Node.js produksi (default: 3300)
  --domain=DOMAIN        Domain/subdomain untuk APP_URL & template Nginx
  --maps-key=API_KEY     Isi VITE_GOOGLE_MAPS_API_KEY sebelum Vite build
  --pm2                  Otomatis jalankan/reload lewat PM2 & simpan startup
  --no-pm2               Lewati PM2 (jika memakai aaPanel Website -> Node Project)
  -i, --interactive      Mode tanya-jawab interaktif
  -h, --help             Tampilkan bantuan ini
EOF
}

for arg in "$@"; do
  case "$arg" in
    --port=*)
      PORT_VALUE="${arg#*=}"
      ;;
    --domain=*)
      DOMAIN_VALUE="${arg#*=}"
      ;;
    --maps-key=*)
      MAPS_KEY_VALUE="${arg#*=}"
      ;;
    --pm2)
      USE_PM2="yes"
      ;;
    --no-pm2)
      USE_PM2="no"
      ;;
    -i|--interactive)
      INTERACTIVE=true
      ;;
    -h|--help)
      print_help
      exit 0
      ;;
    *)
      echo -e "${RED}Opsi tidak dikenal: $arg${NC}"
      print_help
      exit 1
      ;;
  esac
done

# Auto-detect Node.js installed by aaPanel under /www/server/nodejs if not in PATH
if ! command -v node >/dev/null 2>&1; then
  if [ -d "/www/server/nodejs" ]; then
    AAPANEL_NODE_BIN="$(find /www/server/nodejs -maxdepth 2 -type d -name bin 2>/dev/null | sort -V | tail -n 1 || true)"
    if [ -n "$AAPANEL_NODE_BIN" ] && [ -x "$AAPANEL_NODE_BIN/node" ]; then
      export PATH="$AAPANEL_NODE_BIN:$PATH"
    fi
  fi
fi

echo -e "${CYAN}========================================================${NC}"
echo -e "${CYAN}  IQO MEDIA - Pemasangan Mudah di aaPanel (Port ${PORT_VALUE})${NC}"
echo -e "${CYAN}========================================================${NC}"

if ! command -v node >/dev/null 2>&1; then
  echo -e "${RED}Error: Node.js belum ditemukan.${NC}"
  echo "Pasang Node.js v20 atau v22 LTS dari aaPanel -> App Store -> Node.js version manager."
  exit 1
fi

NODE_VER="$(node -v)"
NODE_MAJOR="$(echo "$NODE_VER" | sed -E 's/^v([0-9]+).*/\1/')"
if [ "${NODE_MAJOR:-0}" -lt 18 ]; then
  echo -e "${RED}Error: Versi Node.js ($NODE_VER) terlalu lama. Minimal Node.js v18+ (disarankan v20/v22 LTS).${NC}"
  exit 1
fi

if [ "$INTERACTIVE" = true ]; then
  read -r -p "Port server aplikasi [${PORT_VALUE}]: " INPUT_PORT
  if [ -n "$INPUT_PORT" ]; then
    PORT_VALUE="$INPUT_PORT"
  fi
  read -r -p "Domain/Subdomain (opsional, contoh isp.domain.com): " INPUT_DOMAIN
  if [ -n "$INPUT_DOMAIN" ]; then
    DOMAIN_VALUE="$INPUT_DOMAIN"
  fi
  read -r -p "Google Maps API Key (opsional, Enter jika sudah ada/nanti): " INPUT_MAPS
  if [ -n "$INPUT_MAPS" ]; then
    MAPS_KEY_VALUE="$INPUT_MAPS"
  fi
  if command -v pm2 >/dev/null 2>&1; then
    read -r -p "Jalankan otomatis lewat PM2 sekarang? (y/N): " INPUT_PM2
    case "$INPUT_PM2" in
      y|Y|yes|YES) USE_PM2="yes" ;;
      *) USE_PM2="no" ;;
    esac
  fi
fi

if ! [[ "$PORT_VALUE" =~ ^[0-9]+$ ]] || [ "$PORT_VALUE" -lt 1 ] || [ "$PORT_VALUE" -gt 65535 ]; then
  echo -e "${RED}Error: Port tidak valid ($PORT_VALUE). Gunakan angka 1-65535.${NC}"
  exit 1
fi

upsert_env() {
  local key="$1"
  local value="$2"
  local file=".env"
  local escaped
  escaped="$(printf '%s' "$value" | sed 's/\\/\\\\/g; s/"/\\"/g')"
  if grep -qE "^${key}=" "$file"; then
    awk -v k="$key" -v v="\"${escaped}\"" '
      $0 ~ "^" k "=" { print k "=" v; next }
      { print }
    ' "$file" > "${file}.tmp" && mv "${file}.tmp" "$file"
  else
    echo "${key}=\"${escaped}\"" >> "$file"
  fi
}

echo -e "${CYAN}[1/6] Memeriksa Node.js (${NODE_VER}) & menyiapkan .env ...${NC}"
if [ ! -f ".env" ]; then
  if [ -f ".env.example" ]; then
    cp .env.example .env
  else
    cat <<EOF > .env
NODE_ENV="production"
PORT="${PORT_VALUE}"
VITE_GOOGLE_MAPS_API_KEY=""
EOF
  fi
fi

upsert_env "NODE_ENV" "production"
upsert_env "PORT" "$PORT_VALUE"

if [ -n "$DOMAIN_VALUE" ]; then
  CLEAN_DOMAIN="${DOMAIN_VALUE#http://}"
  CLEAN_DOMAIN="${CLEAN_DOMAIN#https://}"
  CLEAN_DOMAIN="${CLEAN_DOMAIN%%/*}"
  upsert_env "APP_URL" "https://${CLEAN_DOMAIN}"
else
  CLEAN_DOMAIN=""
fi

if [ -n "$MAPS_KEY_VALUE" ]; then
  upsert_env "VITE_GOOGLE_MAPS_API_KEY" "$MAPS_KEY_VALUE"
fi

echo -e "${CYAN}[2/6] Memasang dependensi npm (termasuk Vite & tsx) ...${NC}"
if [ -f "package-lock.json" ]; then
  npm ci --include=dev --no-audit --no-fund || npm install --include=dev --no-audit --no-fund
else
  npm install --include=dev --no-audit --no-fund
fi

echo -e "${CYAN}[3/6] Mem-build frontend produksi (dist/) ...${NC}"
npm run build
if [ ! -f "dist/index.html" ]; then
  echo -e "${RED}Error: Build gagal karena dist/index.html tidak ditemukan.${NC}"
  exit 1
fi

echo -e "${CYAN}[4/6] Menyiapkan direktori sesi WhatsApp & hak akses aaPanel ...${NC}"
mkdir -p .wa_auth_session
if [ "$(id -u)" -eq 0 ] && id -u www >/dev/null 2>&1; then
  chown -R www:www "$APP_DIR"
  echo -e "${GREEN}Hak akses folder disesuaikan untuk user 'www' aaPanel.${NC}"
fi

echo -e "${CYAN}[5/6] Membuat template Nginx Reverse Proxy (aapanel-nginx.conf) ...${NC}"
NGINX_SERVER_NAME="${CLEAN_DOMAIN:-isp.domainanda.com}"
cat <<EOF > aapanel-nginx.conf
# Tempelkan blok location di bawah ke aaPanel -> Website -> Site Config
# Domain contoh: ${NGINX_SERVER_NAME} -> Upstream: http://127.0.0.1:${PORT_VALUE}

location / {
    proxy_pass http://127.0.0.1:${PORT_VALUE};
    proxy_http_version 1.1;
    proxy_set_header Host \$host;
    proxy_set_header X-Real-IP \$remote_addr;
    proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto \$scheme;
    proxy_set_header Upgrade \$http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_read_timeout 120s;
    proxy_send_timeout 120s;
    proxy_buffering off;
}
EOF

echo -e "${CYAN}[6/6] Memeriksa layanan PM2 & kesehatan server ...${NC}"
PM2_STARTED=false
if command -v pm2 >/dev/null 2>&1; then
  if [ "$USE_PM2" = "yes" ] || { [ "$USE_PM2" = "auto" ] && { pm2 describe iqomedia-ops >/dev/null 2>&1 || pm2 describe nusanet-ops >/dev/null 2>&1; }; }; then
    PORT="$PORT_VALUE" NODE_ENV="production" pm2 startOrReload ecosystem.config.cjs --env production --update-env
    pm2 save >/dev/null 2>&1 || true
    PM2_STARTED=true
    sleep 2
    if command -v curl >/dev/null 2>&1 && curl -fsS "http://127.0.0.1:${PORT_VALUE}/api/health" >/dev/null 2>&1; then
      echo -e "${GREEN}Server IQO MEDIA aktif di http://127.0.0.1:${PORT_VALUE} (healthcheck OK).${NC}"
    else
      echo -e "${YELLOW}PM2 berjalan. Cek log dengan: pm2 logs iqomedia-ops${NC}"
    fi
  fi
fi

echo ""
echo -e "${GREEN}========================================================${NC}"
echo -e "${GREEN}  Pemasangan Selesai!${NC}"
echo -e "${GREEN}========================================================${NC}"
echo "Folder Proyek : $APP_DIR"
echo "Port Produksi : $PORT_VALUE"
if [ "$PM2_STARTED" = true ]; then
  echo "Mode Proses   : PM2 aktif (iqomedia-ops)"
  echo "Langkah Nginx : Di aaPanel -> Website -> Add site (Static), aktifkan"
  echo "                Reverse Proxy ke http://127.0.0.1:${PORT_VALUE} atau"
  echo "                salin isi file aapanel-nginx.conf."
else
  echo "Langkah aaPanel Node Project:"
  echo "  1. Website -> Node Project -> Add Node Project"
  echo "  2. Project Path : $APP_DIR"
  echo "  3. Run opt      : start (npm run start)"
  echo "  4. Port         : $PORT_VALUE (1 instance / fork)"
  echo "  5. Run User     : www"
  echo "  6. Mapping      : isi domain Anda (${NGINX_SERVER_NAME}) & aktifkan SSL Let's Encrypt"
fi
echo ""
echo "Uji kesehatan server: curl http://127.0.0.1:${PORT_VALUE}/api/health"
if [ -n "$CLEAN_DOMAIN" ]; then
  echo "Jika memakai Login Google (Firebase), tambahkan '${CLEAN_DOMAIN}' ke"
  echo "Firebase Console -> Authentication -> Settings -> Authorized domains."
fi
