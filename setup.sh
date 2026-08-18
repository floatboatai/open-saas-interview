#!/bin/bash

# ============================================================================
# AI Content Platform - Setup and Permission Fix Script
# Automatically sets up the development environment and fixes permissions
# ============================================================================

set -e  # Exit on error

# Colors for output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m' # No Color

# Configuration
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="$SCRIPT_DIR/template/app"

# ============================================================================
# Helper Functions
# ============================================================================

print_header() {
  echo -e "${BLUE}╔════════════════════════════════════════════════════════════╗${NC}"
  echo -e "${BLUE}║     AI Content Platform - Setup Script                     ║${NC}"
  echo -e "${BLUE}╚════════════════════════════════════════════════════════════╝${NC}"
  echo ""
}

print_success() {
  echo -e "${GREEN}✓${NC} $1"
}

print_error() {
  echo -e "${RED}✗${NC} $1"
}

print_info() {
  echo -e "${YELLOW}ℹ${NC} $1"
}

print_step() {
  echo -e "${BLUE}▶${NC} $1"
}

# ============================================================================
# Setup Functions
# ============================================================================

check_prerequisites() {
  print_step "检查先决条件..."

  # Check Node.js
  if ! command -v node &> /dev/null; then
    print_error "Node.js 未安装"
    echo "请安装 Node.js 18+: https://nodejs.org/"
    exit 1
  fi

  NODE_VERSION=$(node --version | cut -d'v' -f2 | cut -d'.' -f1)
  if [ "$NODE_VERSION" -lt 18 ]; then
    print_error "Node.js 版本过低 ($(node --version))，需要 18+"
    exit 1
  fi
  print_success "Node.js $(node --version)"

  # Check npm
  if ! command -v npm &> /dev/null; then
    print_error "npm 未安装"
    exit 1
  fi
  print_success "npm $(npm --version)"

  # Check Git
  if ! command -v git &> /dev/null; then
    print_error "Git 未安装"
    echo "请安装 Git: https://git-scm.com/"
    exit 1
  fi
  print_success "Git $(git --version)"

  # Check Wasp
  if ! command -v wasp &> /dev/null; then
    print_error "Wasp CLI 未安装"
    echo "安装命令: npm install -g @wasp.sh/wasp-cli@0.25.0"
    exit 1
  fi

  WASP_VERSION=$(wasp version 2>&1 | grep -oE '[0-9]+\.[0-9]+\.[0-9]+' | head -1)
  if [ "$WASP_VERSION" != "0.25.0" ]; then
    print_error "Wasp 版本不正确 ($WASP_VERSION)，需要 0.25.0"
    echo "安装命令: npm install -g @wasp.sh/wasp-cli@0.25.0"
    exit 1
  fi
  print_success "Wasp $WASP_VERSION"

  echo ""
}

fix_git_permissions() {
  print_step "配置 Git 权限..."

  # Add safe directory
  git config --global --add safe.directory "$SCRIPT_DIR" 2>/dev/null || true
  git config --add safe.directory "$SCRIPT_DIR" 2>/dev/null || true

  print_success "Git 安全目录已配置"
  echo ""
}

fix_directory_permissions() {
  print_step "修复目录权限..."

  # Set ownership (if running as root or sudo)
  if [ "$EUID" -eq 0 ]; then
    chown -R "$SUDO_USER:$SUDO_USER" "$SCRIPT_DIR" 2>/dev/null || true
  fi

  # Set directory permissions
  find "$SCRIPT_DIR" -type d -exec chmod 755 {} \; 2>/dev/null || true

  # Set file permissions
  find "$SCRIPT_DIR" -type f -name "*.sh" -exec chmod +x {} \; 2>/dev/null || true

  # Ensure node_modules is readable
  if [ -d "$APP_DIR/node_modules" ]; then
    chmod -R 755 "$APP_DIR/node_modules" 2>/dev/null || true
  fi

  # Ensure .wasp directory is readable
  if [ -d "$APP_DIR/.wasp" ]; then
    chmod -R 755 "$APP_DIR/.wasp" 2>/dev/null || true
  fi

  print_success "目录权限已修复"
  echo ""
}

install_dependencies() {
  print_step "安装依赖..."

  cd "$APP_DIR"

  # Install npm dependencies
  if [ ! -d "node_modules" ]; then
    print_info "安装 npm 依赖..."
    npm install
  else
    print_success "npm 依赖已存在"
  fi

  # Approve npm scripts
  print_info "审批 npm 安装脚本..."
  npm approve-scripts @prisma/client @prisma/engines esbuild prisma protobufjs 2>/dev/null || true

  print_success "依赖安装完成"
  echo ""
}

install_wasp_dependencies() {
  print_step "安装 Wasp 依赖..."

  cd "$APP_DIR"

  # Fix wasp platform package if needed
  if ! wasp version &> /dev/null; then
    print_info "修复 Wasp 平台包..."
    cd /usr/lib/node_modules/@wasp.sh/wasp-cli
    npm install @wasp.sh/wasp-cli-linux-x64-glibc@0.25.0 2>/dev/null || true
    cd "$APP_DIR"
  fi

  # Run wasp install
  print_info "运行 wasp install..."
  wasp install

  print_success "Wasp 依赖安装完成"
  echo ""
}

setup_database() {
  print_step "配置数据库..."

  cd "$APP_DIR"

  # Check if DATABASE_URL is set
  if ! grep -q "^DATABASE_URL=" .env.server 2>/dev/null; then
    print_info "配置远程数据库..."
    echo "DATABASE_URL=postgresql://root:123456@192.168.0.105:5433/demo" >> .env.server
    print_success "数据库 URL 已配置"
  else
    print_success "数据库已配置"
  fi

  # Test database connection
  print_info "测试数据库连接..."
  if command -v psql &> /dev/null; then
    if psql -h 192.168.0.105 -p 5433 -U root -d demo -c "SELECT 1;" &> /dev/null; then
      print_success "数据库连接成功"
    else
      print_error "数据库连接失败"
      echo "请检查:"
      echo "  1. 数据库服务器是否可访问"
      echo "  2. 防火墙设置"
      echo "  3. 数据库凭据"
    fi
  else
    print_info "psql 未安装，跳过连接测试"
  fi

  echo ""
}

run_migrations() {
  print_step "运行数据库迁移..."

  cd "$APP_DIR"

  print_info "运行 wasp db migrate-dev..."
  if wasp db migrate-dev; then
    print_success "数据库迁移完成"
  else
    print_error "数据库迁移失败"
    echo "请检查数据库配置和连接"
  fi

  echo ""
}

verify_setup() {
  print_step "验证设置..."

  cd "$APP_DIR"

  # Check if wasp can compile
  print_info "检查 Wasp 编译..."
  if timeout 30 wasp start 2>&1 | grep -q "Compilation of wasp project failed"; then
    print_error "Wasp 编译失败"
    echo ""
    echo "存在编译错误，请查看 SETUP_CONFIG.md 中的修复计划"
    echo ""
    return 1
  else
    print_success "Wasp 编译检查通过"
  fi

  echo ""
  return 0
}

show_next_steps() {
  echo ""
  print_header
  echo -e "${GREEN}设置完成！${NC}"
  echo ""
  echo "下一步："
  echo ""
  echo "1. 启动开发服务器:"
  echo -e "   ${YELLOW}bash dev.sh start${NC}"
  echo ""
  echo "2. 查看状态:"
  echo -e "   ${YELLOW}bash dev.sh status${NC}"
  echo ""
  echo "3. 查看日志:"
  echo -e "   ${YELLOW}bash dev.sh logs${NC}"
  echo ""
  echo "4. 访问应用:"
  echo -e "   ${YELLOW}http://localhost:3000${NC}"
  echo ""
  echo "如有问题，请查看 SETUP_CONFIG.md 故障排除部分"
  echo ""
}

# ============================================================================
# Main Script
# ============================================================================

main() {
  print_header

  echo "这个脚本将："
  echo "  • 检查先决条件（Node.js, npm, Git, Wasp）"
  echo "  • 修复目录权限"
  echo "  • 安装依赖"
  echo "  • 配置数据库"
  echo "  • 运行迁移"
  echo ""

  read -p "继续？(y/n) " -n 1 -r
  echo ""

  if [[ ! $REPLY =~ ^[Yy]$ ]]; then
    echo "已取消"
    exit 0
  fi

  echo ""

  check_prerequisites
  fix_git_permissions
  fix_directory_permissions
  install_dependencies
  install_wasp_dependencies
  setup_database
  run_migrations

  if verify_setup; then
    show_next_steps
  else
    echo ""
    print_error "设置完成，但存在编译错误"
    echo ""
    echo "请查看 SETUP_CONFIG.md 了解如何修复编译错误"
    echo ""
  fi
}

# Run main function
main "$@"
