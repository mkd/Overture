#!/usr/bin/env bash
set -euo pipefail

REMOTE="${1:-root@debserv}"
GIT_SHA="$(git rev-parse --short HEAD 2>/dev/null || echo unknown)"

echo "==> [1/4] Preparing /opt/overture directories & syncing repository to ${REMOTE}..."
ssh "$REMOTE" 'mkdir -p /opt/overture/repo /opt/overture/pgdata /opt/overture/backups'

rsync -az --delete \
  --exclude '.git' \
  --exclude 'node_modules' \
  --exclude 'apps/*/node_modules' \
  --exclude 'packages/*/node_modules' \
  --exclude 'apps/web/dist' \
  --exclude 'deploy/.env' \
  --exclude '.env' \
  --exclude '.env.*' \
  --exclude '*.db' \
  --exclude '*.db-wal' \
  --exclude '*.db-shm' \
  --exclude '*.log' \
  ./ "${REMOTE}:/opt/overture/repo/"

echo "==> [2/4] Ensuring production deploy/.env exists on ${REMOTE}..."
ssh "$REMOTE" 'bash -s' <<'EOF'
set -euo pipefail
if [ ! -f /opt/overture/repo/deploy/.env ]; then
  PG_PASS="$(openssl rand -hex 24)"
  JWT_SEC="$(openssl rand -hex 32)"
  cat > /opt/overture/repo/deploy/.env <<ENVEOF
POSTGRES_DB=overture
POSTGRES_USER=overture
POSTGRES_PASSWORD=${PG_PASS}

PUBLIC_URL=https://cmc-growth.com/overture
ADMIN_EMAIL=claudiomkd@gmail.com
JWT_SECRET=${JWT_SEC}

APPLE_BUNDLE_ID=com.cmcgrowth.overture
APPLE_CLIENT_IDS=com.cmcgrowth.overture

GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
GOOGLE_CLIENT_IDS=

STRIPE_SECRET_KEY=
STRIPE_WEBHOOK_SECRET=
STRIPE_PRICE_PRO_MONTHLY=
STRIPE_PRICE_PRO_YEARLY=
STRIPE_PRICE_CREDITS_50=

LICHESS_API_TOKEN=
ENVEOF
  chmod 600 /opt/overture/repo/deploy/.env
  echo "    Generated fresh /opt/overture/repo/deploy/.env"
else
  echo "    Existing /opt/overture/repo/deploy/.env preserved."
fi
EOF

echo "==> [3/4] Building & starting overture-db + overture-server on ${REMOTE} (sha: ${GIT_SHA})..."
ssh "$REMOTE" "cd /opt/overture/repo/deploy && GIT_SHA=${GIT_SHA} docker compose up -d --build"

echo "==> [4/4] Installing daily PostgreSQL backup cron on ${REMOTE}..."
ssh "$REMOTE" 'bash -s' <<'EOF'
set -euo pipefail
chmod +x /opt/overture/repo/deploy/backup-postgres.sh /opt/overture/repo/deploy/deploy.sh
cat > /etc/cron.d/overture <<'CRONEOF'
# Daily 03:45 UTC: Compressed PostgreSQL 16 backup for Overture
45 3 * * * root /opt/overture/repo/deploy/backup-postgres.sh >> /var/log/overture-backup.log 2>&1
CRONEOF
chmod 644 /etc/cron.d/overture
EOF

echo "==> Deployment complete! Checking container status:"
ssh "$REMOTE" "docker ps --filter 'name=overture' --format 'table {{.Names}}\t{{.Status}}\t{{.Ports}}'"
