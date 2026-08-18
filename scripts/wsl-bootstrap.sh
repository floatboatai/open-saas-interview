#!/usr/bin/env bash
set -euo pipefail

export DEBIAN_FRONTEND=noninteractive
# 避免 Windows PATH 污染 Linux 工具查找。
export PATH="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"

echo "==> system"
id
ls /home || true
. /etc/os-release
echo "OS=$PRETTY_NAME"

echo "==> apt packages"
apt-get update -y
apt-get install -y curl ca-certificates git build-essential unzip

echo "==> nvm + Node 24"
export NVM_DIR="${HOME}/.nvm"
if [ ! -s "${NVM_DIR}/nvm.sh" ]; then
  curl -fsSL https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.3/install.sh | bash
fi
# shellcheck disable=SC1090
. "${NVM_DIR}/nvm.sh"
nvm install 24
nvm alias default 24
node -v
npm -v

echo "==> wasp"
npm i -g @wasp.sh/wasp-cli@latest
wasp version

echo "==> docker engine"
if ! command -v docker >/dev/null 2>&1; then
  curl -fsSL https://get.docker.com | sh
fi
service docker start || true
docker --version

echo "==> redis via docker"
docker rm -f redis-ai-usage >/dev/null 2>&1 || true
docker run -d --name redis-ai-usage --restart unless-stopped -p 6379:6379 redis:7-alpine
docker ps

echo "==> bootstrap done"
node -v
npm -v
wasp version
docker --version
docker exec redis-ai-usage redis-cli ping
