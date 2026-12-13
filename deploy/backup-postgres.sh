#!/usr/bin/env bash
set -euo pipefail

BACKUP_DIR="/opt/overture/backups"
ENV_FILE="/opt/overture/repo/deploy/.env"
RETENTION_DAYS="${RETENTION_DAYS:-14}"

mkdir -p "$BACKUP_DIR"

if [ -f "$ENV_FILE" ]; then
  set -a
  # shellcheck disable=SC1090
  . "$ENV_FILE"
  set +a
fi

PG_USER="${POSTGRES_USER:-overture}"
PG_DB="${POSTGRES_DB:-overture}"
STAMP="$(date -u +%Y%m%d-%H%M%S)"
TARGET="${BACKUP_DIR}/overture-${STAMP}.sql.gz"

docker exec overture-db pg_dump -U "$PG_USER" "$PG_DB" | gzip -9 > "${TARGET}.tmp"
mv -f "${TARGET}.tmp" "$TARGET"

find "$BACKUP_DIR" -name 'overture-*.sql.gz' -type f -mtime +"$RETENTION_DAYS" -delete
echo "[$(date -u +%Y-%m-%dT%H:%M:%SZ)] Backup written to ${TARGET} ($(stat -c%s "$TARGET" 2>/dev/null || stat -f%z "$TARGET") bytes)"
