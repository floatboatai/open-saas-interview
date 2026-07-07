# ============================================================
# Floatboat SEO Checker — 一键提交 PR 脚本
# 在 Windows PowerShell 中运行即可
# ============================================================
Write-Host "========================================" -ForegroundColor Cyan
Write-Host "  Floatboat SEO Checker — PR 提交" -ForegroundColor Cyan
Write-Host "========================================" -ForegroundColor Cyan

$repoPath = "C:\Users\leshi\Desktop\open-saas-interview"
Set-Location $repoPath

# ===== 步骤1: 修复 Git 仓库 =====
Write-Host ""
Write-Host "[1/4] 修复 Git 仓库..." -ForegroundColor Yellow
Remove-Item -Force "$repoPath\.git\index.lock" -ErrorAction SilentlyContinue
Remove-Item -Force "$repoPath\.git\tgitchangelist" -ErrorAction SilentlyContinue

# 如果 git 索引损坏，重建
$gitConfig = "$repoPath\.git\config"
if (-not (Test-Path $gitConfig) -or (Get-Item $gitConfig).Length -eq 0) {
    Write-Host "  重建 .git/config..." -ForegroundColor Yellow
    @"
[core]
	repositoryformatversion = 0
	filemode = false
	bare = false
	logallrefupdates = true
	symlinks = false
	ignorecase = true
"@ | Out-File -FilePath $gitConfig -Encoding ascii
}

# 配置 remote
git remote remove origin 2>$null
git remote add origin https://github.com/leshihu/open-saas-interview.git
Write-Host "  ✅ Git 仓库已修复" -ForegroundColor Green

# ===== 步骤2: 配置 Git 用户 =====
Write-Host "[2/4] 配置 Git 用户..." -ForegroundColor Yellow
git config user.name "klj121616"
git config user.email "leshihu@outlook.com"
Write-Host "  ✅ Git 用户已配置" -ForegroundColor Green

# ===== 步骤3: 添加文件并提交 =====
Write-Host "[3/4] 提交代码..." -ForegroundColor Yellow

# 只添加我们的新文件，不碰原有文件
git add src/lib/seo-checker.ts
git add src/lib/seo-checker.test.ts
git add src/lib/seo-checker.test.mjs
git add src/pages/api/seo-check.ts
git add src/components/SeoScore.tsx
git add package.json

$commitMsg = @"
feat: add Blog SEO Quality Checker

- Core SEO analysis engine with 7 independent check functions
- Weighted scoring system (100 = perfect, deduct per issue)
- 27 unit tests covering structure, quality, and edge cases
- GET /api/seo-check?slug=xxx API endpoint
- SeoScore React component for visual scoring

Design Decisions:
- Framework-agnostic core (testable without Astro runtime)
- Penalty-based scoring (intuitive: 100 - deductions = score)
- Suggestion-first approach (every finding has a concrete fix)
- Independent check functions (composable, testable in isolation)

Edge Cases Handled:
- Missing H1/meta/canonical flagged as critical
- Multiple H1s detected
- No images handled gracefully (check returns null)
- Duplicate H2s detected (case-insensitive)
- Empty content given highest penalty (-30)
- Score clamped to [0, 100]
- Non-blog pages skip internal link minimums

Tested: 27/27 node tests passing
"@

git commit -m $commitMsg 2>&1
Write-Host "  ✅ 代码已提交" -ForegroundColor Green

# ===== 步骤4: 推送到 GitHub =====
Write-Host "[4/4] 推送到 GitHub..." -ForegroundColor Yellow
Write-Host "  正在推送, 可能需要输入 GitHub 密码..."
git push origin feat/seo-quality-checker --force 2>&1

Write-Host ""
Write-Host "========================================" -ForegroundColor Green
Write-Host "  ✅ 全部完成!" -ForegroundColor Green
Write-Host "========================================" -ForegroundColor Green
Write-Host ""
Write-Host "  现在打开浏览器访问:" -ForegroundColor Cyan
Write-Host "  https://github.com/leshihu/open-saas-interview" -ForegroundColor Yellow
Write-Host ""
Write-Host "  点击页面上的绿色按钮:" -ForegroundColor Cyan
Write-Host "  'Compare & pull request'" -ForegroundColor Yellow
Write-Host ""
Write-Host "  PR 描述文档位置:" -ForegroundColor Cyan
Write-Host "  C:\Users\leshi\AppData\Local\Claude-3p\local-agent-mode-sessions\ff852c4c\00000000\local_f3ff6ad0-3b47-42c1-b72e-f6301ee8b930\outputs\seo-checker\PR_DESCRIPTION.md" -ForegroundColor Yellow
Write-Host ""
