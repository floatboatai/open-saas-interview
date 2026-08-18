#!/usr/bin/env bash
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive
export HOME=/root
export PATH="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"

echo "==> install postgresql + redis"
apt-get update -y
apt-get install -y postgresql postgresql-contrib redis-server

echo "==> start services"
service postgresql start
service redis-server start

echo "==> configure postgres"
sudo -u postgres psql -c "DO \$\$ BEGIN IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'wasp') THEN CREATE ROLE wasp LOGIN PASSWORD 'wasp'; END IF; END \$\$;"
sudo -u postgres psql -tc "SELECT 1 FROM pg_database WHERE datname = 'opensaas'" | grep -q 1 \
  || sudo -u postgres createdb -O wasp opensaas

echo "==> health"
pg_isready
redis-cli ping
echo "==> db/redis done"
