#!/usr/bin/env bash
set -euo pipefail
export HOME=/root
export PATH="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"
service postgresql start || true
service redis-server start || true
cd /root/projects/open-saas-interview/template/app
exec wasp start
