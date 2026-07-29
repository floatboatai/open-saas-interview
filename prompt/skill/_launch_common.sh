#!/usr/bin/env bash
# 会话启动公共逻辑：被 new_*_session.sh source。
# 约定：调用方先定义 RUNTIME（如 claude / codex）与 build_cmd()（把 PROMPT 组装成 CMD 数组），再调用 launch_session "$@"。
set -euo pipefail

# 纯 bash JSON 字符串转义（无 python3/jq 依赖）：转义 \ " 与全部 JSON 控制字符（U+0001–U+001F；
# \t\r\n 用短形式，其余 \u00XX，B-08 采纳收紧），输出带引号的合法 JSON 字符串。bash 变量无法含 NUL，U+0000 天然不可达。
json_escape() {
  local s="$1" i c u
  s="${s//\\/\\\\}"
  s="${s//\"/\\\"}"
  s="${s//$'\t'/\\t}"
  s="${s//$'\r'/\\r}"
  s="${s//$'\n'/\\n}"
  for i in 1 2 3 4 5 6 7 8 11 12 14 15 16 17 18 19 20 21 22 23 24 25 26 27 28 29 30 31; do
    printf -v c "\\x$(printf '%02x' "$i")"
    printf -v u '\\u%04x' "$i"
    s="${s//$c/$u}"
  done
  printf '"%s"' "$s"
}

launch_session() {
  local dry_run=0
  if [ "${1:-}" = "--dry-run" ]; then
    dry_run=1
    shift
  fi
  local PROMPT="${1:?usage: $(basename "$0") [--dry-run] \"<prompt>\"}"

  local ROOT
  ROOT="$(cd "$(dirname "${BASH_SOURCE[1]}")/../.." && pwd)"

  local CMD=()
  build_cmd "$PROMPT"

  local TS SLUG_TAG LOG SESS_DIR
  TS="$(date +%Y%m%d-%H%M%S)"
  # 从 prompt 中提取 slug 便于日志定位（形如 prompt/<slug>.md）；提取失败回退 adhoc
  SLUG_TAG="$(printf '%s' "$PROMPT" | sed -n 's/.*prompt\/\([a-z0-9-]*\)\.md.*/\1/p')"
  SESS_DIR="$ROOT/prompt/output/sessions"
  LOG="$SESS_DIR/$RUNTIME-${SLUG_TAG:-adhoc}-$TS.log"

  # 闸门次序（唯一定义于设计文档 C-09）：
  #   ① --dry-run 短路（先于一切校验，无条件返回 0）
  #   ② kill switch 拒绝（C-03/C-10）
  #   ③ runtime 可执行文件校验（C-02）
  #   ④ 后台拉起

  # ① --dry-run：纯打印分支，不拉起、不追加台账、不受 kill switch 与 runtime 校验影响。
  if [ "$dry_run" = 1 ]; then
    echo "DRY-RUN: (cd $ROOT && nohup ${CMD[*]} >$LOG 2>&1 &)"
    return 0
  fi

  # ② kill switch：SCHEDULE.json 的 autorun 不为 true（缺失/不可读/非 true）时拒绝拉起任何新会话。
  # 这是循环唯一的手动刹车——协议本身的终止靠轮次预算与审计判定。
  if ! grep -Eq '"autorun"[[:space:]]*:[[:space:]]*true' "$ROOT/SCHEDULE.json" 2>/dev/null; then
    echo "REFUSED: $ROOT/SCHEDULE.json autorun != true（kill switch 已拉下，不启动新会话）" >&2
    exit 1
  fi

  # ③ runtime 校验：可执行文件不存在时拒绝式失败，不追加台账、不输出 LAUNCHED（避免虚假成功）。
  if ! command -v "$RUNTIME" >/dev/null 2>&1; then
    echo "MISSING-CLI: $RUNTIME 未找到（未安装或不在 PATH）；不启动新会话" >&2
    exit 1
  fi

  # ④ 后台拉起，启动即返回
  mkdir -p "$SESS_DIR"
  cd "$ROOT"
  nohup "${CMD[@]}" >"$LOG" 2>&1 &
  local PID=$!
  disown "$PID" 2>/dev/null || true

  # 启动台账：append-only，记录谁在什么时候拉起了什么会话（prompt 经纯 bash 转义为合法 JSON 字符串）
  printf '{"ts":"%s","runtime":"%s","pid":%d,"log":"%s","prompt":%s}\n' \
    "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$RUNTIME" "$PID" "${LOG#"$ROOT"/}" \
    "$(json_escape "$PROMPT")" \
    >> "$SESS_DIR/launches.jsonl"

  echo "LAUNCHED: $RUNTIME session pid=$PID log=${LOG#"$ROOT"/}"
}
