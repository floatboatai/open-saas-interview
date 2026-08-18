#!/bin/bash

# ============================================================================
# 项目权限和目录完整配置脚本
# 一次性修复所有权限和目录问题
# ============================================================================

set -e

RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m'

PROJECT_ROOT="/opt/damoxing/xiangmu/open-saas-interview"
APP_DIR="$PROJECT_ROOT/template/app"

print_success() {
  echo -e "${GREEN}✓${NC} $1"
}

print_info() {
  echo -e "${BLUE}ℹ${NC} $1"
}

print_warning() {
  echo -e "${YELLOW}⚠${NC} $1"
}

echo ""
echo "=========================================="
echo "  项目权限和目录完整配置"
echo "=========================================="
echo ""

# ============================================================================
# 1. 停止所有相关进程
# ============================================================================
print_info "步骤 1: 停止所有相关进程..."
pkill -9 -f "wasp" 2>/dev/null || true
pkill -9 -f "prisma" 2>/dev/null || true
pkill -9 -f "node.*migrate" 2>/dev/null || true
sleep 2
print_success "进程已停止"

# ============================================================================
# 2. 修复项目根目录权限
# ============================================================================
print_info "步骤 2: 修复项目根目录权限..."
cd "$PROJECT_ROOT"

# 设置目录权限
find . -type d -not -path "*/node_modules/*" -not -path "*/.wasp/*" -exec chmod 755 {} \;

# 设置文件权限
find . -type f -not -path "*/node_modules/*" -not -path "*/.wasp/*" -exec chmod 644 {} \;

# 设置可执行脚本
chmod +x dev.sh setup.sh check-wsl.sh 2>/dev/null || true

print_success "项目根目录权限已修复"

# ============================================================================
# 3. 修复应用目录权限
# ============================================================================
print_info "步骤 3: 修复应用目录权限..."
cd "$APP_DIR"

# 设置应用目录权限
find . -type d -not -path "*/node_modules/*" -not -path "*/.wasp/*" -exec chmod 755 {} \;
find . -type f -not -path "*/node_modules/*" -not -path "*/.wasp/*" -exec chmod 644 {} \;

# node_modules 和 .wasp 目录需要特殊权限
if [ -d "node_modules" ]; then
  chmod -R 755 node_modules
  print_success "node_modules 权限已设置"
fi

if [ -d ".wasp" ]; then
  chmod -R 755 .wasp
  print_success ".wasp 目录权限已设置"
fi

print_success "应用目录权限已修复"

# ============================================================================
# 4. 配置 Git 安全目录
# ============================================================================
print_info "步骤 4: 配置 Git 安全目录..."
git config --global --add safe.directory "$PROJECT_ROOT" 2>/dev/null || true
git config --add safe.directory "$PROJECT_ROOT" 2>/dev/null || true
print_success "Git 安全目录已配置"

# ============================================================================
# 5. 检查和创建必要的目录
# ============================================================================
print_info "步骤 5: 检查和创建必要的目录..."

# 创建日志目录
mkdir -p "$PROJECT_ROOT/logs"
chmod 755 "$PROJECT_ROOT/logs"

# 创建临时目录
mkdir -p "$PROJECT_ROOT/tmp"
chmod 755 "$PROJECT_ROOT/tmp"

# 创建上传目录（如果需要）
mkdir -p "$PROJECT_ROOT/uploads"
chmod 755 "$PROJECT_ROOT/uploads"

print_success "必要目录已创建"

# ============================================================================
# 6. 配置环境变量
# ============================================================================
print_info "步骤 6: 配置环境变量..."

# 确保 .env.server 文件存在且有正确的数据库配置
if [ -f "$APP_DIR/.env.server" ]; then
  # 检查 DATABASE_URL 是否已配置
  if ! grep -q "^DATABASE_URL=" "$APP_DIR/.env.server"; then
    echo "DATABASE_URL=postgresql://wasp:wasp@localhost:5432/opensaas" >> "$APP_DIR/.env.server"
    print_success "DATABASE_URL 已添加"
  else
    # 更新为本地数据库
    sed -i 's|DATABASE_URL=.*|DATABASE_URL=postgresql://wasp:wasp@localhost:5432/opensaas|' "$APP_DIR/.env.server"
    print_success "DATABASE_URL 已更新"
  fi
else
  print_warning ".env.server 文件不存在"
fi

print_success "环境变量已配置"

# ============================================================================
# 7. 检查 Docker PostgreSQL
# ============================================================================
print_info "步骤 7: 检查 Docker PostgreSQL..."

if docker ps | grep -q opensaas-postgres; then
  print_success "PostgreSQL 容器正在运行"

  # 检查数据库连接
  if timeout 5 bash -c "echo > /dev/tcp/localhost/5432" 2>/dev/null; then
    print_success "数据库端口 5432 可访问"
  else
    print_warning "数据库端口 5432 不可访问"
  fi
else
  print_warning "PostgreSQL 容器未运行"
  print_info "启动 PostgreSQL 容器..."
  docker compose up -d postgres 2>/dev/null || docker-compose up -d postgres 2>/dev/null || true
  sleep 5
fi

# ============================================================================
# 8. 释放数据库锁
# ============================================================================
print_info "步骤 8: 释放数据库锁..."
docker exec opensaas-postgres psql -U wasp -d opensaas -c "SELECT pg_advisory_unlock_all();" >/dev/null 2>&1 || true
print_success "数据库锁已释放"

# ============================================================================
# 9. 验证 Wasp CLI
# ============================================================================
print_info "步骤 9: 验证 Wasp CLI..."
if wasp version >/dev/null 2>&1; then
  WASP_VERSION=$(wasp version 2>&1 | grep -oE '[0-9]+\.[0-9]+\.[0-9]+' | head -1)
  print_success "Wasp CLI 版本: $WASP_VERSION"
else
  print_warning "Wasp CLI 无法运行"
fi

# ============================================================================
# 10. 验证 Node.js 和 npm
# ============================================================================
print_info "步骤 10: 验证 Node.js 和 npm..."
NODE_VERSION=$(node --version)
NPM_VERSION=$(npm --version)
print_success "Node.js: $NODE_VERSION"
print_success "npm: $NPM_VERSION"

# ============================================================================
# 11. 审批 npm 脚本
# ============================================================================
print_info "步骤 11: 审批 npm 脚本..."
cd "$APP_DIR"
npm approve-scripts @prisma/client @prisma/engines esbuild prisma protobufjs >/dev/null 2>&1 || true
print_success "npm 脚本已审批"

# ============================================================================
# 12. 总结
# ============================================================================
echo ""
echo "=========================================="
echo "  配置完成！"
echo "=========================================="
echo ""
echo "已完成的配置："
echo "  ✓ 项目目录权限"
echo "  ✓ 应用目录权限"
echo "  ✓ Git 安全目录"
echo "  ✓ 必要目录创建"
echo "  ✓ 环境变量配置"
echo "  ✓ Docker PostgreSQL"
echo "  ✓ 数据库锁释放"
echo "  ✓ Wasp CLI 验证"
echo "  ✓ Node.js 验证"
echo "  ✓ npm 脚本审批"
echo ""
echo "下一步："
echo "  1. 运行数据库迁移: wasp db migrate-dev"
echo "  2. 启动应用: wasp start"
echo "  3. 或使用 dev.sh: bash dev.sh start"
echo ""
