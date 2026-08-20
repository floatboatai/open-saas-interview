#!/usr/bin/env node
/**
 * Blog SEO 质量检查器 (Blog SEO Audit Checker)
 *
 * 扫描 Starlight/Astro 内容集合（src/content/docs）下的所有 .md/.mdx，
 * 检查技术 SEO 关键项：标题、摘要、H1/H2 结构、图片 alt、内链，
 * 并校验全局 canonical（astro.config.mjs 的 `site`）。
 *
 * 用法：
 *   node scripts/seo-check.mjs            # 人类可读报告
 *   node scripts/seo-check.mjs --json     # 结构化 JSON（便于 CI 解析）
 *
 * 退出码：存在 error 级问题 → 1（可卡 CI）；否则 → 0。
 *
 * 设计取舍：
 * - 用 gray-matter 解析 frontmatter、正则扫描正文，零新增依赖（yaml/gray-matter 均为 Astro 既有依赖）。
 * - 检查前先剥离代码围栏（``` / ~~~），避免把示例代码里的 # 标题、图片、链接误判。
 * - Starlight 会用 frontmatter 的 title 渲染页面 H1，因此正文不应再有 H1（否则重复 H1）。
 * - canonical 依赖 astro.config 的 `site`；占位域名只给 info 级提示，不阻断（部署时再替换）。
 */

import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import matter from 'gray-matter'

const __dirname = dirname(fileURLToPath(import.meta.url))
const ROOT = join(__dirname, '..')
const DOCS_DIR = join(ROOT, 'src/content/docs')
const CONFIG_PATH = join(ROOT, 'astro.config.mjs')

/** 从 astro.config.mjs 抓取 `site` 值（轻量正则，避免加载整个 Astro 配置） */
function getSite() {
  try {
    const src = readFileSync(CONFIG_PATH, 'utf8')
    const m = src.match(/site\s*:\s*["'`]([^"'`]+)["'`]/)
    return m ? m[1] : null
  } catch {
    return null
  }
}

/** 递归收集内容文件 */
function walk(dir) {
  const out = []
  for (const entry of readdirSync(dir)) {
    const p = join(dir, entry)
    const s = statSync(p)
    if (s.isDirectory()) out.push(...walk(p))
    else if (/\.(md|mdx)$/.test(entry)) out.push(p)
  }
  return out
}

/** 去掉 fenced code block，避免误判示例代码 */
function stripCode(raw) {
  return raw.replace(/```[\s\S]*?```/g, '').replace(/~~~[\s\S]*?~~~/g, '')
}

/** 单文件检查，返回 issues 数组 */
function checkFile(absPath) {
  const raw = readFileSync(absPath, 'utf8')
  const { data, content } = matter(raw)
  const body = stripCode(content)
  const rel = relative(ROOT, absPath)
  const issues = []

  // 1) 标题
  if (!data.title || !String(data.title).trim()) {
    issues.push({
      severity: 'error',
      rule: 'title',
      msg: '缺少标题 (frontmatter `title`)',
      suggest: '在 frontmatter 添加 `title: 页面标题`',
    })
  }

  // 2) 摘要 / description
  if (!data.description || !String(data.description).trim()) {
    issues.push({
      severity: 'error',
      rule: 'description',
      msg: '缺少摘要 (frontmatter `description`)',
      suggest: '添加 `description: 一句话摘要`，用于 meta/og:description/twitter:description',
    })
  }

  // 3) H1：Starlight 用 title 当 H1，正文不应再出现 H1
  if (/^#\s+.+$/m.test(body)) {
    issues.push({
      severity: 'warn',
      rule: 'h1',
      msg: '正文含 H1，但 Starlight 会把 title 渲染为页面 H1，造成重复 H1',
      suggest: '删除正文里的 `# 标题`，小节用 `##`',
    })
  }

  // 4) H2：至少一个小节
  if (!/^##\s+.+$/m.test(body)) {
    issues.push({
      severity: 'warn',
      rule: 'h2',
      msg: '无 H2 小节标题，文档结构偏弱',
      suggest: '至少添加一个 `## 小节` 提升可读性与 SEO',
    })
  }

  // 5) 图片 alt：禁止 ![]()
  const imgRe = /!\[([^\]]*)\]\(([^)]+)\)/g
  let m
  while ((m = imgRe.exec(body))) {
    const alt = m[1].trim()
    const src = m[2].trim()
    if (!alt) {
      issues.push({
        severity: 'error',
        rule: 'img-alt',
        msg: `图片缺少 alt 文本: ![](${src})`,
        suggest: '补充描述性 alt，如 ![图表说明](url)',
      })
    }
  }

  // 6) 内链：至少一个站内相对链接
  const linkRe = /\[[^\]]*\]\(([^)]+)\)/g
  let hasInternal = false
  while ((m = linkRe.exec(body))) {
    const href = m[1].trim()
    if (
      href.startsWith('/') ||
      href.startsWith('./') ||
      href.startsWith('../') ||
      href.endsWith('.md') ||
      href.endsWith('.mdx')
    ) {
      hasInternal = true
    }
  }
  if (!hasInternal) {
    issues.push({
      severity: 'warn',
      rule: 'internal-link',
      msg: '无内链，错失站内互联的 SEO 价值',
      suggest: '添加至少一个指向站内其他页面的相对链接',
    })
  }

  return { file: rel, issues }
}

function main() {
  const asJson = process.argv.includes('--json')
  const site = getSite()

  // 全局 canonical 检查
  const globalIssues = []
  if (!site) {
    globalIssues.push({
      file: 'astro.config.mjs',
      severity: 'error',
      rule: 'canonical',
      msg: '未设置 `site`，canonical / og:url 将缺失',
      suggest: '在 astro.config.mjs 设置 `site: "https://your-domain.com"`',
    })
  } else if (site.includes('your-site.com')) {
    globalIssues.push({
      file: 'astro.config.mjs',
      severity: 'info',
      rule: 'canonical',
      msg: `site 仍为占位域名 ${site}，canonical/og 指向占位地址`,
      suggest: '部署时替换为真实域名',
    })
  }

  let results = []
  if (statSync(DOCS_DIR, { throwIfNoEntry: false })) {
    results = walk(DOCS_DIR).map(checkFile)
  }

  const allIssues = [
    ...globalIssues,
    ...results.flatMap((r) => r.issues.map((i) => ({ file: r.file, ...i }))),
  ]

  const errors = allIssues.filter((i) => i.severity === 'error')
  const warns = allIssues.filter((i) => i.severity === 'warn')
  const infos = allIssues.filter((i) => i.severity === 'info')

  if (asJson) {
    process.stdout.write(
      JSON.stringify(
        {
          summary: { errors: errors.length, warns: warns.length, infos: infos.length },
          issues: allIssues,
        },
        null,
        2,
      ) + '\n',
    )
  } else {
    process.stdout.write('\n📋 Blog SEO Audit Report\n')
    process.stdout.write('='.repeat(48) + '\n')
    if (allIssues.length === 0) {
      process.stdout.write('✅ 所有检查项通过。\n')
    } else {
      // 按文件分组
      const byFile = new Map()
      for (const i of allIssues) {
        if (!byFile.has(i.file)) byFile.set(i.file, [])
        byFile.get(i.file).push(i)
      }
      for (const [file, list] of byFile) {
        process.stdout.write(`\n📄 ${file}\n`)
        for (const i of list) {
          const tag = i.severity === 'error' ? '❌' : i.severity === 'warn' ? '⚠️ ' : 'ℹ️ '
          process.stdout.write(`  ${tag} [${i.rule}] ${i.msg}\n`)
          process.stdout.write(`     → ${i.suggest}\n`)
        }
      }
    }
    process.stdout.write('\n' + '-'.repeat(48) + '\n')
    process.stdout.write(
      `合计: ❌ ${errors.length}  error · ⚠️  ${warns.length}  warn · ℹ️  ${infos.length}  info\n`,
    )
    if (errors.length > 0) {
      process.stdout.write('存在 error 级问题，CI 应阻断。\n')
    } else {
      process.stdout.write('无 error 级问题。\n')
    }
  }

  process.exit(errors.length > 0 ? 1 : 0)
}

main()
