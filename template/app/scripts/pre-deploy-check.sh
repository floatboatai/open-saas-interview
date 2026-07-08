#!/usr/bin/env bash
#
# AI Guardian 部署前自动化检查脚本
#
# 用途：在部署到 Staging/Production 前自动验证所有前置条件是否满足。
# 此脚本应在 CI/CD 流水线中或手动部署前执行。
#
# 用法：
#   chmod +x pre-deploy-check.sh
#   ./pre-deploy-check.sh

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="$(dirname "$SCRIPT_DIR")"

RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
CYAN='\033[0;36m'
NC='\033[0m'

PASS_COUNT=0
WARN_COUNT=0
FAIL_COUNT=0

pass() {
  echo -e "  ${GREEN}✓${NC} $*"
  PASS_COUNT=$((PASS_COUNT + 1))
}

warn() {
  echo -e "  ${YELLOW}⚠${NC} $*"
  WARN_COUNT=$((WARN_COUNT + 1))
}

fail() {
  echo -e "  ${RED}✗${NC} $*"
  FAIL_COUNT=$((FAIL_COUNT + 1))
}

info() {
  echo -e "${CYAN}[CHECK]${NC} $*"
}

echo ""
echo "============================================================"
echo "  AI Guardian 部署前检查"
echo "============================================================"
echo ""

cd "$APP_DIR"

# ============================================================
# 1. 文件完整性检查
# ============================================================
info "1/6 检查模块文件完整性..."

REQUIRED_FILES=(
  "src/ai-guardian/types.ts"
  "src/ai-guardian/env.ts"
  "src/ai-guardian/constants.ts"
  "src/ai-guardian/errors.ts"
  "src/ai-guardian/redis-client.ts"
  "src/ai-guardian/distributed-lock.ts"
  "src/ai-guardian/rate-limiter.ts"
  "src/ai-guardian/idempotency-guard.ts"
  "src/ai-guardian/quota-service.ts"
  "src/ai-guardian/call-logger.ts"
  "src/ai-guardian/stale-recovery.ts"
  "src/ai-guardian/transaction.ts"
  "src/ai-guardian/guardian.ts"
  "src/ai-guardian/schemas.ts"
  "src/ai-guardian/operations.ts"
  "src/ai-guardian/ai-guardian.wasp.ts"
  "src/ai-guardian/guardian.test.ts"
  "src/demo-ai-app/ai-client.ts"
)

ALL_FILES_EXIST=true
for file in "${REQUIRED_FILES[@]}"; do
  if [ ! -f "$file" ]; then
    fail "缺失文件: $file"
    ALL_FILES_EXIST=false
  fi
done
if [ "$ALL_FILES_EXIST" = true ]; then
  pass "全部 ${#REQUIRED_FILES[@]} 个模块文件存在"
fi

# ============================================================
# 2. Schema 变更检查
# ============================================================
info "2/6 检查 Prisma Schema 变更..."

if grep -q "model AiAuditLog" schema.prisma 2>/dev/null; then
  pass "AiAuditLog model 已定义"
else
  fail "AiAuditLog model 未在 schema.prisma 中定义"
fi

if grep -q "creditsVersion" schema.prisma 2>/dev/null; then
  pass "User.creditsVersion 乐观锁字段已添加"
else
  fail "User.creditsVersion 字段缺失"
fi

if grep -q "aiDailyCallCount" schema.prisma 2>/dev/null; then
  pass "User.aiDailyCallCount 字段已添加"
else
  fail "User.aiDailyCallCount 字段缺失"
fi

# ============================================================
# 3. 依赖检查
# ============================================================
info "3/6 检查 package.json 依赖..."

if grep -q '"ioredis"' package.json 2>/dev/null; then
  pass "ioredis 依赖已声明"
else
  fail "ioredis 依赖未在 package.json 中声明"
fi

if grep -q '"vitest"' package.json 2>/dev/null; then
  pass "vitest 开发依赖已声明"
else
  warn "vitest 未在 devDependencies 中声明"
fi

# ============================================================
# 4. 环境变量检查
# ============================================================
info "4/6 检查环境变量配置..."

ENV_VARS=(
  "AI_GUARDIAN_REDIS_URL"
  "AI_GUARDIAN_RATE_LIMIT_PER_MINUTE"
  "AI_GUARDIAN_RATE_LIMIT_PER_HOUR"
  "AI_GUARDIAN_DAILY_LIMIT_FREE"
  "AI_GUARDIAN_DAILY_LIMIT_PAID"
  "AI_GUARDIAN_MONTHLY_LIMIT_FREE"
  "AI_GUARDIAN_MONTHLY_LIMIT_PAID"
  "AI_GUARDIAN_COST_PER_1K_PROMPT_TOKENS"
  "AI_GUARDIAN_COST_PER_1K_COMPLETION_TOKENS"
  "AI_GUARDIAN_LOCK_TTL_MS"
)

ENV_FILE=".env.server.example"
if [ -f "$ENV_FILE" ]; then
  ALL_ENV_EXIST=true
  for var in "${ENV_VARS[@]}"; do
    if ! grep -q "$var" "$ENV_FILE" 2>/dev/null; then
      fail "环境变量 $var 未在 $ENV_FILE 中定义"
      ALL_ENV_EXIST=false
    fi
  done
  if [ "$ALL_ENV_EXIST" = true ]; then
    pass "全部 ${#ENV_VARS[@]} 个关键环境变量已在 $ENV_FILE 中定义"
  fi
else
  fail "$ENV_FILE 文件不存在"
fi

# ============================================================
# 5. Wasp 集成检查
# ============================================================
info "5/6 检查 Wasp 集成配置..."

if grep -q "aiGuardianSpec" main.wasp.ts 2>/dev/null; then
  pass "aiGuardianSpec 已在 main.wasp.ts 中注册"
else
  fail "aiGuardianSpec 未在 main.wasp.ts 中导入和注册"
fi

if grep -q "aiGuardianEnvSchema" src/env.ts 2>/dev/null; then
  pass "aiGuardianEnvSchema 已在 src/env.ts 中注入"
else
  fail "aiGuardianEnvSchema 未在 src/env.ts 中注入"
fi

if grep -q "AiAuditLog" src/demo-ai-app/demo-ai-app.wasp.ts 2>/dev/null; then
  pass "AiAuditLog 实体已在 demo-ai-app.wasp.ts 中注册"
else
  fail "AiAuditLog 实体未在 demo-ai-app.wasp.ts 中注册"
fi

# ============================================================
# 6. 代码质量检查
# ============================================================
info "6/6 检查代码质量..."

# 检查是否存在 TODO 占位符
TODO_COUNT=$(grep -r "TODO\|FIXME\|HACK" src/ai-guardian/ 2>/dev/null | wc -l || echo "0")
if [ "$TODO_COUNT" -eq 0 ]; then
  pass "无 TODO/FIXME 占位符"
else
  warn "发现 $TODO_COUNT 处 TODO/FIXME 占位符"
fi

# 检查是否存在 any 类型（排除已知 Wasp delegate 类型转换）
ANY_COUNT=$(grep -rn ": any" src/ai-guardian/ 2>/dev/null | grep -v "node_modules" | wc -l || echo "0")
if [ "$ANY_COUNT" -eq 0 ]; then
  pass "无 any 类型使用"
else
  warn "发现 $ANY_COUNT 处 any 类型使用（请检查是否可替换为具体类型）"
fi

# 检查测试文件是否存在
if [ -f "src/ai-guardian/guardian.test.ts" ]; then
  TEST_COUNT=$(grep -c "it(" src/ai-guardian/guardian.test.ts 2>/dev/null || echo "0")
  pass "单元测试文件存在，包含 $TEST_COUNT 个测试用例"
else
  fail "单元测试文件不存在"
fi

# ============================================================
# 总结
# ============================================================
echo ""
echo "============================================================"
echo "  检查结果"
echo "============================================================"
echo ""
echo -e "  ${GREEN}通过: $PASS_COUNT${NC}"
echo -e "  ${YELLOW}警告: $WARN_COUNT${NC}"
echo -e "  ${RED}失败: $FAIL_COUNT${NC}"
echo ""

if [ "$FAIL_COUNT" -gt 0 ]; then
  echo -e "${RED}部署前检查未通过，请先修复上述失败项。${NC}"
  exit 1
elif [ "$WARN_COUNT" -gt 0 ]; then
  echo -e "${YELLOW}存在警告项，建议处理后再部署。${NC}"
  exit 0
else
  echo -e "${GREEN}所有检查通过，可以安全部署。${NC}"
  exit 0
fi
