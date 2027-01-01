#!/usr/bin/env bash
# One command installs Dukkan ERP on a fresh Hostinger/Ubuntu/Debian VPS with HTTPS (Caddy), PostgreSQL 16 & Redis 7.
#   sudo bash deploy/install.sh                 -> free sslip.io address based on the server IP (testing only)
#   sudo bash deploy/install.sh pos.myshop.com  -> your own domain (point its A record to this VPS IP first)
# Running it again updates the code while keeping all data, backups, and secrets intact.
set -euo pipefail
cd "$(dirname "$(readlink -f "$0")")"

[ "$(id -u)" -eq 0 ] || { echo "شغّل الأمر بـ sudo / Run with sudo"; exit 1; }

if ! command -v docker >/dev/null 2>&1; then
  echo "==> تثبيت Docker"
  curl -fsSL https://get.docker.com | sh
fi
docker compose version >/dev/null 2>&1 || { echo "Docker Compose plugin is missing"; exit 1; }

domain="${1:-}"
if [ -z "$domain" ] && [ -f .env.vps ]; then
  domain="$(sed -n 's/^DOMAIN=//p' .env.vps | head -1)"
fi
if [ -z "$domain" ] || [ "$domain" = "pos.example.com" ] || [ "$domain" = "erp.example.com" ]; then
  ip="$(curl -4fsS --max-time 10 https://api.ipify.org)" || { echo "Could not detect the public IP; pass a domain."; exit 1; }
  domain="${ip//./-}.sslip.io"
fi

[ -f .env.vps ] || cp .env.vps.example .env.vps

set_var() {
  if grep -q "^$1=" .env.vps; then
    sed -i "s|^$1=.*|$1=$2|" .env.vps
  else
    echo "$1=$2" >> .env.vps
  fi
}

get_var() {
  sed -n "s/^$1=//p" .env.vps | head -1
}

rand_hex() {
  local bytes="${1:-32}"
  if command -v openssl >/dev/null 2>&1; then
    openssl rand -hex "$bytes"
  else
    head -c "$bytes" /dev/urandom | od -An -tx1 | tr -d ' \n'
  fi
}

ensure_secret() {
  local key="$1"
  local bytes="${2:-32}"
  local cur
  cur="$(get_var "$key")"
  if [ -z "$cur" ]; then
    set_var "$key" "$(rand_hex "$bytes")"
  fi
}

set_var DOMAIN "$domain"
set_var DUKKAN_DOMAIN "$domain"
set_var APP_URL "https://${domain}"
set_var TRUST_PROXY "true"
set_var ALLOW_IFRAME "0"
set_var DEMO_MODE "false"
set_var SQLITE_SYNCHRONOUS "FULL"
[ -n "$(get_var SQL_DB_NAME)" ] || set_var SQL_DB_NAME "dukkan"
[ -n "$(get_var SQL_USER)" ] || set_var SQL_USER "dukkan"
[ -n "$(get_var COOKIE_SAMESITE)" ] || set_var COOKIE_SAMESITE "lax"

# Generate URL-safe cryptographic secrets once (preserved on upgrades)
ensure_secret SETUP_TOKEN 32
ensure_secret DUKKAN_VAULT_KEY 32
ensure_secret LICENSE_INTEGRITY_SECRET 32
ensure_secret BACKUP_ENCRYPTION_KEY 32
ensure_secret PIN_LOOKUP_SECRET 32
ensure_secret SQL_PASSWORD 24
ensure_secret REDIS_PASSWORD 24

if [ "$(get_var SAAS_MODE)" = "true" ] && [ -z "$(get_var SAAS_ADMIN_KEY)" ]; then
  set_var SAAS_ADMIN_KEY "$(rand_hex 24)"
  set_var SAAS_BASE_DOMAIN "$domain"
fi

chmod 600 .env.vps

if command -v ufw >/dev/null 2>&1 && ufw status 2>/dev/null | grep -q "Status: active"; then
  echo "==> التحقق من جدار الحماية (UFW): تأكد من فتح المنافذ 22 و 80 و 443"
  ufw allow 80/tcp >/dev/null 2>&1 || true
  ufw allow 443/tcp >/dev/null 2>&1 || true
fi

token="$(get_var SETUP_TOKEN)"

echo "==> بناء وتشغيل الحاويات (PostgreSQL + Redis + Dukkan ERP + Caddy HTTPS)"
docker compose --env-file .env.vps up -d --build

echo "==> انتظار جاهزية النظام (/health/ready)"
for _ in $(seq 1 60); do
  if docker compose --env-file .env.vps exec -T dukkan wget -qO- http://127.0.0.1:3000/health/ready >/dev/null 2>&1; then
    printf '\nتم التركيب والتشغيل بنجاح ✅\n'
    printf 'افتح هذا الرابط لإنشاء حساب المالك (سري — لا تشاركه):\nhttps://%s/#setup=%s\n\n' "$domain" "$token"
    printf 'الخطوات الموصى بها بعد أول دخول:\n'
    printf '1) فحص الجاهزية العام: node scripts/post-deploy-smoke.mjs https://%s\n' "$domain"
    printf '2) تفعيل النسخ الاحتياطي اليومي: chmod +x %s/backup-offsite.sh\n' "$(pwd)"
    printf '   ثم أضفه في crontab -e:\n   0 3 * * * %s/backup-offsite.sh >> /var/log/dukkan-backup.log 2>&1\n' "$(pwd)"
    exit 0
  fi
  sleep 2
done

echo "النظام لم يصبح جاهزًا في الوقت المتوقع. راجع السجل:"
echo "  docker compose --env-file deploy/.env.vps logs --tail=100 dukkan"
exit 1
