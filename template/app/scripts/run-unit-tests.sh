#!/usr/bin/env bash
#
# AI Guardian 单元测试运行脚本
#
# 用途：一键运行 AI Guardian 模块的所有 Vitest 单元测试。
# 确保所有外部依赖（Redis、Prisma、Wasp runtime）被正确 Mock。
#
# 用法：
#   chmod +x run-unit-tests.sh
#   ./run-unit-tests.sh              # 运行全部测试
#   ./run-unit-tests.sh --watch      # 监听模式（开发时使用）
#   ./run-unit-tests.sh --coverage   # 带覆盖率报告

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="$(dirname "$SCRIPT_DIR")"

# 颜色输出
RED='\033[0;31m'
GREEN='\033[0;32m'
CYAN='\033[0;36m'
NC='\033[0m'

log_info() {
  echo -e "${CYAN}[INFO]${NC} $*"
}

log_success() {
  echo -e "${GREEN}[PASS]${NC} $*"
}

log_error() {
  echo -e "${RED}[FAIL]${NC} $*"
}

echo ""
echo "============================================================"
echo "  AI Guardian 单元测试"
echo "============================================================"
echo ""

cd "$APP_DIR"

# 检查 vitest 是否可用
if ! npx vitest --version &>/dev/null 2>&1; then
  log_error "vitest 未安装。请先运行 npm install。"
  exit 1
fi

log_info "工作目录: $APP_DIR"
log_info "测试文件: src/ai-guardian/**/*.test.ts"

NODE_MAJOR=$(node -p "process.versions.node.split('.')[0]" 2>/dev/null || echo "0")
if [ "$NODE_MAJOR" -lt 20 ]; then
  log_error "Vitest 4 需要 Node.js >= 20，当前: $(node -v 2>/dev/null || echo unknown)"
  exit 1
fi

echo ""

# 运行测试
VITEST_ARGS="run src/ai-guardian/ --reporter=verbose"

# 处理命令行参数
if [ "${1:-}" = "--watch" ]; then
  VITEST_ARGS="src/ai-guardian/ --reporter=verbose"
  log_info "监听模式启动..."
elif [ "${1:-}" = "--coverage" ]; then
  VITEST_ARGS="run src/ai-guardian/ --reporter=verbose --coverage"
  log_info "覆盖率模式启动..."
fi

if npx vitest $VITEST_ARGS; then
  echo ""
  log_success "所有测试通过"
  exit 0
else
  echo ""
  log_error "存在失败的测试"
  exit 1
fi
