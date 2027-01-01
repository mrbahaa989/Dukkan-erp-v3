#!/usr/bin/env bash
set -euo pipefail

# Safe daily backup of verified atomic snapshots (never raw-tar a live WAL SQLite file).
# Works both for Docker named-volume deployments (default) and standalone local DATA_DIR installs.
APP_DIR="${APP_DIR:-$(cd "$(dirname "$0")/.." && pwd)}"
ENV_FILE="${ENV_FILE:-$APP_DIR/deploy/.env.vps}"

# Auto-load deploy/.env.vps for cron runs without overriding explicit environment variables.
if [ -f "$ENV_FILE" ]; then
  while IFS='=' read -r k v; do
    k="${k#"${k%%[![:space:]]*}"}"
    [ -z "$k" ] || [ "${k#\#}" != "$k" ] && continue
    case "$k" in
      BACKUP_RCLONE_REMOTE|BACKUP_ENCRYPTION_KEY|MONITOR_ALERT_WEBHOOK_URL|SQL_DB_NAME|SQL_USER|SQL_PASSWORD|SQL_HOST|SQL_PORT|SQL_ADMIN_USER|SQL_ADMIN_PASSWORD)
        if [ -z "${!k:-}" ]; then
          v="${v%$'\r'}"
          v="${v#\"}"; v="${v%\"}"
          v="${v#\'}"; v="${v%\'}"
          export "$k=$v"
        fi
        ;;
    esac
  done < "$ENV_FILE"
fi

BACKUP_DIR="${BACKUP_DIR:-$APP_DIR/backups}"
CONTAINER_NAME="${CONTAINER_NAME:-dukkan-erp}"
PG_CONTAINER_NAME="${PG_CONTAINER_NAME:-dukkan-postgres}"
KEEP_DAYS="${KEEP_DAYS:-14}"
REMOTE_DEST="${BACKUP_RCLONE_REMOTE:-}"

mkdir -p "$BACKUP_DIR"
STAMP="$(date -u +%Y-%m-%d_%H-%M-%S)"
ARCHIVE="$BACKUP_DIR/dukkan-backup-$STAMP.tar.gz"

notify_fail() {
  local event="$1"
  local target="$2"
  if [ -n "${MONITOR_ALERT_WEBHOOK_URL:-}" ]; then
    ALERT_EVENT="$event" ALERT_ARCHIVE="$target" APP_DIR_VAL="$APP_DIR" \
      node -e "import(process.env.APP_DIR_VAL + '/src/backups-helper.js').then(m => m.sendMonitoringAlert({ url: process.env.MONITOR_ALERT_WEBHOOK_URL, event: process.env.ALERT_EVENT, payload: { archive: process.env.ALERT_ARCHIVE } })).catch(() => {})" || true
  fi
}

if command -v docker >/dev/null 2>&1 && docker ps --format '{{.Names}}' | grep -qx "$CONTAINER_NAME"; then
  # Copy atomic, SHA-256-verified snapshots written inside /app/data/backups by the running server.
  TMP_STAGE="$(mktemp -d)"
  trap 'rm -rf "$TMP_STAGE"' EXIT
  docker cp "$CONTAINER_NAME:/app/data/backups/." "$TMP_STAGE/" 2>/dev/null || true
  if [ -z "$(ls -A "$TMP_STAGE" 2>/dev/null)" ]; then
    echo "[backup] No in-app snapshots found yet; running short-pause consistent backup..."
    docker stop "$CONTAINER_NAME" >/dev/null
    trap 'docker start "$CONTAINER_NAME" >/dev/null || true; rm -rf "$TMP_STAGE"' EXIT
    docker compose -f "$APP_DIR/deploy/docker-compose.yml" --env-file "$ENV_FILE" run --rm --no-deps \
      -e DATA_DIR=/app/data -e BACKUP_DIR=/app/backups dukkan node scripts/scheduled-backup.mjs
    docker start "$CONTAINER_NAME" >/dev/null
    trap 'rm -rf "$TMP_STAGE"' EXIT
    docker cp "$CONTAINER_NAME:/app/backups/." "$TMP_STAGE/" 2>/dev/null || true
  fi
  echo "[backup] Archiving verified snapshots to: $ARCHIVE"
  tar -czf "$ARCHIVE" -C "$TMP_STAGE" .
  chmod 600 "$ARCHIVE"
else
  # Standalone (non-Docker) offline consistent backup
  echo "[backup] Running standalone verified backup..."
  DATA_DIR="${DATA_DIR:-$APP_DIR/data}" BACKUP_DIR="$BACKUP_DIR" \
    BACKUP_ENCRYPTION_KEY="${BACKUP_ENCRYPTION_KEY:-}" \
    MONITOR_ALERT_WEBHOOK_URL="${MONITOR_ALERT_WEBHOOK_URL:-}" \
    node "$APP_DIR/scripts/scheduled-backup.mjs" --json > "$BACKUP_DIR/last-backup.json"
  BACKUP_PREFIX="$(node -e "const fs=require('fs'); try { const r=JSON.parse(fs.readFileSync(process.argv[1],'utf8')); process.stdout.write(r.prefix||''); } catch {}" "$BACKUP_DIR/last-backup.json")"
  if [ -n "$BACKUP_PREFIX" ]; then
    TMP_STAGE="$(mktemp -d)"
    trap 'rm -rf "$TMP_STAGE"' EXIT
    for ext in json json.enc db sha256; do
      if [ -f "$BACKUP_DIR/$BACKUP_PREFIX.$ext" ]; then cp "$BACKUP_DIR/$BACKUP_PREFIX.$ext" "$TMP_STAGE/"; fi
    done
    tar -czf "$ARCHIVE" -C "$TMP_STAGE" .
    chmod 600 "$ARCHIVE"
  else
    echo "[backup] ERROR: standalone backup did not return a valid backup prefix."
    notify_fail "backup.standalone_failed" "$ARCHIVE"
    exit 1
  fi
fi

# PostgreSQL backup: prefers running Docker postgres container, falls back to host pg_dump when SQL_HOST is set
PG_DUMP_FILE="$BACKUP_DIR/dukkan-pg-$STAMP.sql.gz"
if command -v docker >/dev/null 2>&1 && docker ps --format '{{.Names}}' | grep -qx "$PG_CONTAINER_NAME"; then
  echo "[backup] Running Docker PostgreSQL backup to: $PG_DUMP_FILE"
  docker exec -e PGPASSWORD="${SQL_ADMIN_PASSWORD:-${SQL_PASSWORD:-}}" "$PG_CONTAINER_NAME" \
    pg_dump --username="${SQL_ADMIN_USER:-${SQL_USER:-dukkan}}" --dbname="${SQL_DB_NAME:-dukkan}" \
    --no-owner --no-privileges | gzip -c > "$PG_DUMP_FILE"
  chmod 600 "$PG_DUMP_FILE"
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$PG_DUMP_FILE" > "$PG_DUMP_FILE.sha256"
    chmod 600 "$PG_DUMP_FILE.sha256"
  fi
  find "$BACKUP_DIR" -name 'dukkan-pg-*.sql.gz*' -type f -mtime +"$KEEP_DAYS" -delete
elif [ -n "${SQL_HOST:-}" ] && [ -n "${SQL_DB_NAME:-}" ]; then
  if command -v pg_dump >/dev/null 2>&1; then
    echo "[backup] Running PostgreSQL backup to: $PG_DUMP_FILE"
    PGPASSWORD="${SQL_ADMIN_PASSWORD:-${SQL_PASSWORD:-}}" pg_dump \
      --host="${SQL_HOST}" \
      --port="${SQL_PORT:-5432}" \
      --username="${SQL_ADMIN_USER:-${SQL_USER:-postgres}}" \
      --dbname="${SQL_DB_NAME}" \
      --no-owner --no-privileges | gzip -c > "$PG_DUMP_FILE"
    chmod 600 "$PG_DUMP_FILE"
    if command -v sha256sum >/dev/null 2>&1; then
      sha256sum "$PG_DUMP_FILE" > "$PG_DUMP_FILE.sha256"
      chmod 600 "$PG_DUMP_FILE.sha256"
    fi
    find "$BACKUP_DIR" -name 'dukkan-pg-*.sql.gz*' -type f -mtime +"$KEEP_DAYS" -delete
  else
    echo "[backup] WARNING: SQL_HOST is set but pg_dump is not installed."
  fi
fi

# Prune local archives older than KEEP_DAYS
find "$BACKUP_DIR" -name 'dukkan-backup-*.tar.gz' -type f -mtime +"$KEEP_DAYS" -delete

if [ -n "$REMOTE_DEST" ] && [ -f "$ARCHIVE" ]; then
  if command -v rclone >/dev/null 2>&1; then
    echo "[backup] Uploading off-machine copy to $REMOTE_DEST"
    if ! rclone copy "$ARCHIVE" "$REMOTE_DEST"; then
      notify_fail "backup.offsite_failed" "$ARCHIVE"
      exit 1
    fi
    if [ -f "$PG_DUMP_FILE" ]; then
      if ! rclone copy "$PG_DUMP_FILE" "$REMOTE_DEST"; then
        notify_fail "backup.offsite_pg_failed" "$PG_DUMP_FILE"
        exit 1
      fi
    fi
  else
    echo "[backup] ERROR: BACKUP_RCLONE_REMOTE is set but rclone is not installed."
    notify_fail "backup.rclone_missing" "$ARCHIVE"
    exit 1
  fi
fi

echo "[backup] Done."
