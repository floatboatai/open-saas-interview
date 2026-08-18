#!/usr/bin/env bash
set -euo pipefail
export HOME=/root
export PATH="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"

service postgresql start || true
service redis-server start || true

SRC="/mnt/d/open-saas-interview"
DEST="/root/projects/open-saas-interview"
mkdir -p /root/projects

echo "==> copy project to Linux filesystem"
rsync -a --delete \
  --exclude '.idea' \
  --exclude 'node_modules' \
  --exclude '.wasp' \
  --exclude 'template/app/node_modules' \
  --exclude 'template/app/.wasp' \
  "$SRC/" "$DEST/"

cd "$DEST/template/app"

echo "==> env files"
if [ ! -f .env.server ]; then
  cp .env.server.example .env.server
fi
if [ ! -f .env.client ]; then
  cp .env.client.example .env.client
fi

if ! grep -q '^DATABASE_URL=postgresql://' .env.server; then
  sed -i 's|^# DATABASE_URL=.*|DATABASE_URL=postgresql://wasp:wasp@127.0.0.1:5432/opensaas|' .env.server
  if ! grep -q '^DATABASE_URL=postgresql://' .env.server; then
    printf 'DATABASE_URL=postgresql://wasp:wasp@127.0.0.1:5432/opensaas\n' >> .env.server
  fi
fi
sed -i 's|^REDIS_URL=redis://localhost:6379|REDIS_URL=redis://127.0.0.1:6379|' .env.server

echo "==> wasp db migrate-dev"
wasp db migrate-dev --name add-ai-call-log
echo "==> migrate done"
