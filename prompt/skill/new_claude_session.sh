#!/usr/bin/env bash
# 用 Claude Code CLI 拉起一个新的自治会话（后台、无头、启动即返回）。
# 用法: bash prompt/skill/new_claude_session.sh [--dry-run] "Please execute prompt/<slug>.md Task 1 additional task 2."
# 可用 LOOP_CLAUDE_FLAGS 覆盖默认权限模式。
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/_launch_common.sh"

RUNTIME="claude"

build_cmd() {
  # shellcheck disable=SC2206
  CMD=(claude -p "$1" ${LOOP_CLAUDE_FLAGS:---dangerously-skip-permissions})
}

launch_session "$@"
