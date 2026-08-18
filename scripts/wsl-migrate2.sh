#!/usr/bin/env bash
set -euo pipefail
export HOME=/root
export PATH="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"

SRC="/mnt/d/open-saas-interview/template/app/src/ai-usage/api.ts"
DEST="/root/projects/open-saas-interview/template/app/src/ai-usage/api.ts"
cp "$SRC" "$DEST"
sed -i 's/\r$//' "$DEST"

cd /root/projects/open-saas-interview/template/app
service postgresql start || true
service redis-server start || true
wasp db migrate-dev --name add-ai-call-log
echo "==> migrate done"
