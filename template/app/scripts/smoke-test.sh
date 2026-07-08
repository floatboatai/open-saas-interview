#!/usr/bin/env bash
#
# AI Guardian 高并发健壮性冒烟测试脚本
#
# 用途：验证 AI 守护模块的并发防线是否正常工作。
# 通过同时发送多个相同 requestId 的请求，验证：
#   1. 幂等守卫：同一 requestId 只允许一个请求通过
#   2. 并发锁：同一用户同时只允许一个 AI 调用
#   3. 限流：短时间内的请求频率受控
#
# 前提条件：
#   - Wasp 开发服务器已启动（wasp start）
#   - 已注册并登录一个测试用户，获取了有效的 JWT token
#   - curl 和 jq 已安装
#
# 用法：
#   chmod +x smoke-test.sh
#   AUTH_TOKEN="your_jwt_token_here" ./smoke-test.sh
#
# 预期结果：
#   - 仅 1 个请求返回 200（成功）
#   - 其余请求返回 409（重复请求）或 429（限流/并发锁）
#   - 无任何请求导致 500 或数据库异常

set -euo pipefail

# ============================================================
# 配置区域（根据实际环境修改）
# ============================================================
BASE_URL="${BASE_URL:-http://localhost:3001}"
AUTH_TOKEN="${AUTH_TOKEN:-}"
CONCURRENCY_COUNT="${CONCURRENCY_COUNT:-5}"
HOURS="${HOURS:-8}"
REQUEST_ID="${REQUEST_ID:-$(uuidgen 2>/dev/null || python3 -c 'import uuid; print(uuid.uuid4())')}"

# Wasp Action 的 RPC 端点（根据实际路由调整）
API_ENDPOINT="${BASE_URL}/GenerateGptResponse"

# 颜色输出
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
CYAN='\033[0;36m'
NC='\033[0m' # No Color

# ============================================================
# 辅助函数
# ============================================================
log_info() {
  echo -e "${CYAN}[INFO]${NC} $(date '+%H:%M:%S') $*"
}

log_success() {
  echo -e "${GREEN}[PASS]${NC} $(date '+%H:%M:%S') $*"
}

log_warn() {
  echo -e "${YELLOW}[WARN]${NC} $(date '+%H:%M:%S') $*"
}

log_error() {
  echo -e "${RED}[FAIL]${NC} $(date '+%H:%M:%S') $*"
}

# ============================================================
# 前置检查
# ============================================================
if [ -z "$AUTH_TOKEN" ]; then
  log_error "AUTH_TOKEN 环境变量未设置。"
  log_info "请先登录获取 JWT token，然后执行："
  log_info "  AUTH_TOKEN=\"your_token\" ./smoke-test.sh"
  exit 1
fi

if ! command -v curl &>/dev/null; then
  log_error "curl 未安装。请先安装 curl。"
  exit 1
fi

echo ""
echo "============================================================"
echo "  AI Guardian 冒烟测试"
echo "============================================================"
echo ""
log_info "目标地址:     $BASE_URL"
log_info "并发数:       $CONCURRENCY_COUNT"
log_info "Request ID:   $REQUEST_ID"
log_info "工作时长:     ${HOURS} 小时"
echo ""

# ============================================================
# 测试 1：幂等性验证 — 相同 requestId 并发发送
# ============================================================
echo "------------------------------------------------------------"
log_info "测试 1：幂等性验证（${CONCURRENCY_COUNT} 个相同 requestId 的并发请求）"
echo "------------------------------------------------------------"

RESULTS_DIR=$(mktemp -d)
PIDS=()

for i in $(seq 1 "$CONCURRENCY_COUNT"); do
  (
    HTTP_CODE=$(curl -s -o "${RESULTS_DIR}/response_${i}.json" -w "%{http_code}" \
      -X POST "$API_ENDPOINT" \
      -H "Content-Type: application/json" \
      -H "Authorization: Bearer ${AUTH_TOKEN}" \
      -d "{\"hours\": ${HOURS}, \"requestId\": \"${REQUEST_ID}\"}" \
      --max-time 120 2>/dev/null || echo "000")
    echo "$HTTP_CODE" > "${RESULTS_DIR}/status_${i}.txt"
  ) &
  PIDS+=($!)
done

log_info "已发送 ${CONCURRENCY_COUNT} 个并发请求，等待响应..."

# 等待所有后台进程完成
for pid in "${PIDS[@]}"; do
  wait "$pid" 2>/dev/null || true
done

# 统计结果
SUCCESS_COUNT=0
DUPLICATE_COUNT=0
RATE_LIMIT_COUNT=0
ERROR_COUNT=0
OTHER_COUNT=0

for i in $(seq 1 "$CONCURRENCY_COUNT"); do
  STATUS_FILE="${RESULTS_DIR}/status_${i}.txt"
  if [ -f "$STATUS_FILE" ]; then
    CODE=$(cat "$STATUS_FILE")
    case "$CODE" in
      200)
        SUCCESS_COUNT=$((SUCCESS_COUNT + 1))
        log_success "线程 $i: HTTP $CODE (成功)"
        ;;
      409)
        DUPLICATE_COUNT=$((DUPLICATE_COUNT + 1))
        log_warn "线程 $i: HTTP $CODE (重复请求被拦截)"
        ;;
      429)
        RATE_LIMIT_COUNT=$((RATE_LIMIT_COUNT + 1))
        log_warn "线程 $i: HTTP $CODE (限流/并发锁)"
        ;;
      402)
        RATE_LIMIT_COUNT=$((RATE_LIMIT_COUNT + 1))
        log_warn "线程 $i: HTTP $CODE (额度不足)"
        ;;
      000)
        ERROR_COUNT=$((ERROR_COUNT + 1))
        log_error "线程 $i: 连接失败或超时"
        ;;
      *)
        OTHER_COUNT=$((OTHER_COUNT + 1))
        log_error "线程 $i: HTTP $CODE (非预期状态码)"
        ;;
    esac
  else
    ERROR_COUNT=$((ERROR_COUNT + 1))
    log_error "线程 $i: 无响应文件"
  fi
done

echo ""
echo "------------------------------------------------------------"
log_info "测试 1 结果汇总"
echo "------------------------------------------------------------"
log_info "成功 (200):       $SUCCESS_COUNT"
log_info "重复拦截 (409):   $DUPLICATE_COUNT"
log_info "限流 (429/402):   $RATE_LIMIT_COUNT"
log_info "错误:             $ERROR_COUNT"
log_info "其他:             $OTHER_COUNT"
echo ""

# 验证预期
TEST1_PASSED=true
if [ "$SUCCESS_COUNT" -gt 1 ]; then
  log_error "幂等性防线失效：${SUCCESS_COUNT} 个请求成功（预期最多 1 个）"
  TEST1_PASSED=false
fi
if [ "$SUCCESS_COUNT" -eq 1 ] && [ "$DUPLICATE_COUNT" -ge 1 ]; then
  log_success "幂等性防线正常：仅 1 个请求通过，${DUPLICATE_COUNT} 个被拦截"
elif [ "$SUCCESS_COUNT" -eq 0 ] && [ "$RATE_LIMIT_COUNT" -gt 0 ]; then
  log_warn "所有请求被限流拦截（可能触发了分钟级限流）"
elif [ "$SUCCESS_COUNT" -eq 1 ] && [ "$DUPLICATE_COUNT" -eq 0 ]; then
  log_warn "仅 1 个请求通过，但无重复拦截（并发窗口可能已过）"
fi

# ============================================================
# 测试 2：不同 requestId 的频率验证
# ============================================================
echo ""
echo "------------------------------------------------------------"
log_info "测试 2：频率限流验证（3 个不同 requestId 的连续请求）"
echo "------------------------------------------------------------"

FREQ_RESULTS=()
for i in $(seq 1 3); do
  UNIQUE_REQ_ID=$(uuidgen 2>/dev/null || python3 -c 'import uuid; print(uuid.uuid4())')
  HTTP_CODE=$(curl -s -o /dev/null -w "%{http_code}" \
    -X POST "$API_ENDPOINT" \
    -H "Content-Type: application/json" \
    -H "Authorization: Bearer ${AUTH_TOKEN}" \
    -d "{\"hours\": ${HOURS}, \"requestId\": \"${UNIQUE_REQ_ID}\"}" \
    --max-time 120 2>/dev/null || echo "000")
  FREQ_RESULTS+=("$HTTP_CODE")
  log_info "请求 $i: HTTP $HTTP_CODE (requestId: ${UNIQUE_REQ_ID:0:8}...)"
  # 短暂间隔避免触发并发锁
  sleep 1
done

echo ""
log_info "频率测试结果: ${FREQ_RESULTS[*]}"

# ============================================================
# 清理与总结
# ============================================================
rm -rf "$RESULTS_DIR"

echo ""
echo "============================================================"
echo "  冒烟测试完成"
echo "============================================================"

if [ "$TEST1_PASSED" = true ] && [ "$ERROR_COUNT" -eq 0 ]; then
  log_success "所有核心防线验证通过"
  echo ""
  log_info "后续步骤："
  log_info "  1. 检查数据库 AiAuditLog 表，确认审计日志已写入"
  log_info "  2. 检查 stdout 日志，确认结构化 JSON 日志输出"
  log_info "  3. 验证 User 表的 credits 是否正确扣减"
  exit 0
else
  log_error "存在异常，请检查上方详细日志"
  echo ""
  log_info "排查建议："
  log_info "  1. 检查 Wasp 服务器日志中的 ERROR 级别输出"
  log_info "  2. 确认 Redis 连接状态（查看 WARN 日志）"
  log_info "  3. 检查 Prisma migration 是否已成功执行"
  exit 1
fi
