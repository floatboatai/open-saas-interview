#!/usr/bin/env bash
set -euo pipefail

export DEBIAN_FRONTEND=noninteractive
export HOME=/root
export PATH="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"
cd /root

echo "==> Node 24 from npmmirror"
NODE_VERSION="v24.14.1"
if ! command -v node >/dev/null 2>&1 || ! node -v | grep -q '^v24'; then
  curl -fL --retry 3 --retry-delay 2 \
    "https://npmmirror.com/mirrors/node/${NODE_VERSION}/node-${NODE_VERSION}-linux-x64.tar.xz" \
    -o "/tmp/node-${NODE_VERSION}-linux-x64.tar.xz"
  tar -xJf "/tmp/node-${NODE_VERSION}-linux-x64.tar.xz" -C /usr/local --strip-components=1
fi
node -v
npm -v

echo "==> npm registry (npmmirror)"
npm config set registry https://registry.npmmirror.com

echo "==> wasp-cli"
npm i -g @wasp.sh/wasp-cli@latest
hash -r
wasp version

echo "==> docker"
if ! command -v docker >/dev/null 2>&1; then
  curl -fsSL https://get.docker.com | sh
fi
service docker start || true
usermod -aG docker root || true
docker --version

echo "==> redis"
docker rm -f redis-ai-usage >/dev/null 2>&1 || true
docker run -d --name redis-ai-usage --restart unless-stopped -p 6379:6379 redis:7-alpine
sleep 2
docker exec redis-ai-usage redis-cli ping

echo "==> bootstrap done"
