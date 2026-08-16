#!/bin/bash
set -e

echo "=========================================="
echo "  合并安全修复到主仓库"
echo "=========================================="

WORKTREES="/opt/damoxing/xiangmu/open-saas-interview/.claude/worktrees"
MAIN="/opt/damoxing/xiangmu/open-saas-interview/template/app"

# 1. IDOR fix
echo "1. 合并 IDOR 修复..."
cp "$WORKTREES/agent-aaea841c9d35260a2/template/app/src/ai-content/video-converter/operations.ts" \
   "$MAIN/src/ai-content/video-converter/operations.ts"
echo "   ✓ video-converter/operations.ts"

# 2. TOCTOU checkAndDecrementCredits
echo "2. 合并 TOCTOU checkAndDecrementCredits 修复..."
cp "$WORKTREES/agent-a3190084bf85981f0/template/app/src/ai-content/shared/utils.ts" \
   "$MAIN/src/ai-content/shared/utils.ts"
echo "   ✓ shared/utils.ts"

# 3. HTML sanitization (with new dependencies)
echo "3. 合并 HTML 消毒修复..."
cp "$WORKTREES/agent-ab55a47843c4c7bf0/template/app/src/ai-content/animation-generator/validation.ts" \
   "$MAIN/src/ai-content/animation-generator/validation.ts"
echo "   ✓ animation-generator/validation.ts"

# 4. Worker retry
echo "4. 合并 Worker 重试修复..."
cp "$WORKTREES/agent-a5191862531118822/template/app/src/ai-content/video-converter/workers.ts" \
   "$MAIN/src/ai-content/video-converter/workers.ts"
echo "   ✓ video-converter/workers.ts"

# 5. Test string mismatch
echo "5. 合并测试字符串修复..."
cp "$WORKTREES/agent-aba654b84b1086f5a/template/app/src/ai-content/animation-generator/validation.test.ts" \
   "$MAIN/src/ai-content/animation-generator/validation.test.ts"
echo "   ✓ animation-generator/validation.test.ts"

# 6. TOCTOU checkVideoTaskLimit (already merged with #2 in utils.ts)
echo "6. TOCTOU checkVideoTaskLimit 已包含在 utils.ts 中"

# 7. Update package.json with new dependencies
echo "7. 更新 package.json..."
cp "$WORKTREES/agent-ab55a47843c4c7bf0/template/app/package.json" \
   "$MAIN/package.json"
echo "   ✓ package.json (DOMPurify + jsdom)"

echo ""
echo "=========================================="
echo "  所有修复已合并到主仓库！"
echo "=========================================="
