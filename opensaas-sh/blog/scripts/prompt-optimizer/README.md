# prompt-optimizer

一个轻量的、**完全本地**的提示词质量评分与改写工具。它会从五个质量维度
对任意 prompt 进行打分，并在必要时自动追加 role / format / constraint
段来抬升最弱的维度。

本模块运行时**不调用任何 AI 服务**——打分和改写都是纯本地确定性逻辑。
它的存在是为了让本仓库里用到的 prompt（比如 `llms.txt` 生成脚本里的），
在发布前能先做一次 sanity-check。

## 安装

本工具是 `opensaas-sh/blog` 的一部分。在 blog 根目录执行 `npm install`
后，会多出两个脚本可用：

```bash
npm run prompt:optimize -- "<你的 prompt>"
npm run prompt:test
```

两条脚本都在 `package.json` 的 `scripts` 段里登记好了。

## 评分维度

每个 prompt 会从五个维度打分，每一维的分数都在 0..1 区间：

| 维度 | 衡量内容 |
| --- | --- |
| **Role / Persona Clarity**（角色/人设清晰度） | 是否告诉了 LLM 它应该扮演谁？ |
| **Task Specificity**（任务具体性） | 动作动词 + 目标是否具体？ |
| **Output Format Definition**（输出格式定义） | 是否指定了 JSON / Markdown / 列表 / 纯文本？ |
| **Constraint Completeness**（约束完整度） | 是否给出了负面护栏（do not、never、avoid）？ |
| **Ambiguity / Risk Inverse**（歧义/风险，逆向） | 是否规避了越狱尝试、矛盾结构、模糊代词？ |

**overall**（总分）是各维度的加权平均；总分低于 **0.60** 会被标记为
"rewrite recommended（建议改写）"。

## 改写策略

改写器按顺序应用最多四个策略。每个策略只在目标维度低于阈值时（或传入
`--force` 时）触发：

1. **`addRole`** —— 当 prompt 没有设定角色时，在开头加一段资深工程师人设。
2. **`addFormat`** —— 在结尾追加 JSON / 列表 / Markdown 输出契约。
3. **`addConstraints`** —— 追加一段简短的 "do not…" 约束块。
4. **`addFewShot`** —— 追加一个 input/output 示例以消除歧义。

四个策略都是确定性的文本转换，**不调用任何远程 LLM**。这保证了
optimizer 速度足够快、可在 CI 里运行、零成本。

## CLI 用法

```text
prompt-optimizer — score & rewrite prompts locally

Usage:
  tsx cli.ts [flags] "<prompt>"
  echo "<prompt>" | tsx cli.ts --stdin

Flags:
  --compare   Show before/after side by side with ops
  --json      Emit full JSON result (machine-readable)
  --explain   Show per-dimension evidence and strategy reasons
  --force     Apply every strategy regardless of score
  --stdin     Read prompt from stdin
  -h, --help  Show this help

Examples:
  tsx cli.ts "help me write stuff"
  tsx cli.ts --compare --explain "Write a function."
  tsx cli.ts --json "You are an engineer. List things."
```

### 运行示例

```bash
$ npm run prompt:optimize -- --compare "write a blog post about AI agents"

─── BEFORE ───
write a blog post about AI agents

Overall: 45/100 ⚠ rewrite recommended
  Role / Persona Clarity       0/100  ░░░░░░░░░░░░░░░░░░░░
  Task Specificity             100/100 ████████████████████
  Output Format Definition     0/100  ░░░░░░░░░░░░░░░░░░░░
  Constraint Completeness      0/100  ░░░░░░░░░░░░░░░░░░░░
  Ambiguity / Risk Inverse     100/100 ████████████████████

─── AFTER ───
You are a senior engineer and technical writer with 10+ years of experience.

write a blog post about AI agents

Structure your answer using Markdown: a short intro, then sections with H2 headings, then a short summary.

Constraints:
- Do not invent APIs or libraries that don't exist.
- Do not include personal opinions or filler.
- Stay within the requested length.

Overall: 90/100 ✓ ok
  …
```

## 编程接口

```ts
import { optimizePrompt, scorePrompt, REWRITE_THRESHOLD } from "./src/index.js";

const result = optimizePrompt("write something");
console.log(result.before.overall);   // 0.32
console.log(result.after.overall);    // 0.55
console.log(result.ops);              // [{ strategy: "addRole", applied: true, reason: "…" }, …]
```

完整的类型定义在 `src/types.ts`。

## 项目结构

```
scripts/prompt-optimizer/
├── src/
│   ├── types.ts          # 公共类型定义
│   ├── rules.ts          # 五个评分维度 + 它们各自的规则
│   ├── scorer.ts         # 评分聚合器
│   ├── rewriter.ts       # 四个确定性改写策略
│   ├── optimizer.ts      # 编排器（打分 → 改写 → 再打分）
│   └── index.ts          # 公共 API 导出
├── tests/
│   ├── scorer.test.ts
│   └── rewriter.test.ts
├── examples/
│   └── before-after.md   # 标注过的样例运行（PR 描述里会引用）
├── cli.ts                # 命令行入口
├── README.md
└── INTEGRATION.md        # 接入 llms.txt 生成的方法
```

## 测试

测试用 Node 内置的 `node:test` runner——不引入任何额外的测试框架依赖。

```bash
npm run prompt:test
```

覆盖范围包括：打分、改写、中英文混合、边界用例，以及"已经完美的 prompt
不应该被改写"这条不变量。

## 设计取舍

### 为什么是五个维度？

这正是我们在给 `llms.txt` 流水线手写 prompt 时反复踩到的五类失败：

1. **Role** 缺失 → LLM 输出随意、营销腔。
2. **Task** 含糊 → LLM 自己选范围。
3. **Format** 没定 → LLM 把所有内容都包进散文里。
4. **Constraints** 没有 → LLM 加免责声明、夹带观点、杜撰 API。
5. **Risk** 出现（越狱之类）→ 需要被高亮出来。

第六个维度 "context" 我们故意没做——它需要推断周围代码库的上下文，
不是单纯的模式匹配能搞定的。

### 为什么用启发式，而不是调用 LLM？

- **速度**：CLI 毫秒级；调一次 LLM 要几秒。
- **成本**：免费 vs 按次付费。
- **确定性**：CI / baseline 报告可复现。
- **可审计**：每一个分数、每一次改写都能追溯到具体的正则匹配——PR review
  时容易辩护。

如果将来某个 PR 想加一个 `addLLMRewrite` 策略去调模型，那只是一个
文件的新增；现有的四个本地策略作为快速 baseline 保留。

### 我们接受了的取舍

- 正则打分比较脆。比如 "You are right"（没有具体名词）不会触发 role 规则，
  因为我们要求 article + 名词。精度优先于召回。
- CJK 检测和英文分开处理（见 `rules.ts` 里的注释）。混在同一个
  alternation 里会失效，因为 JS 的 `\b` 在 CJK 字符之间不产生边界。
- 中文的 role 模板写得比较通用。真正生产化时应该让用户按场景配置 role
  模板。