# 集成指南

如何把 `prompt-optimizer` 接入本仓库里现有的 AI 相关脚本。

## 当前已有的集成：`scripts/generate-llm-files.mjs`

`generate-llm-files.mjs` 会生成两个大文本文件，帮助 LLM agents 高效消费
Open SaaS 的文档。这个脚本**自己并不调用任何 LLM**——它只是读取 markdown
并拼接。但脚本本身在用一段写死的 summary 字符串，而这段字符串未来有可能
会被 LLM 调用取代。所以我们加了一个 opt-in 的 `optimizeSummary` 辅助，
在写盘之前先用 optimizer 给这段 summary 跑一遍打分 + 改写。

这个集成**默认关闭**，避免影响现有 build。打开方式：设环境变量
`PROMPT_OPTIMIZE=1`：

```bash
PROMPT_OPTIMIZE=1 npm run generate-llm-files
```

开启后脚本会做：

1. 先给那段写死的 summary 算一次 baseline prompt score。
2. 跑 `optimizePrompt()`，把改写后的文本写到 `public/llms.txt`。
3. 把 before/after 分数打到日志里，方便观察。

这样既不动现有流水线，又能证明 optimizer 真的接到了真实工作流里。

## 接入新的流水线

optimizer 作为普通的 Node ESM 模块暴露在 `./scripts/prompt-optimizer/src/index.ts`。
从 `.mjs` 脚本里调用它需要一个 TypeScript loader（我们用的是 `tsx`）：

```js
// scripts/your-script.mjs
import { register } from "node:module";
import { pathToFileURL } from "node:url";

// 注册 tsx，使 .ts 文件在运行时能被加载。
// 在 package.json scripts 里已经自动启用：
//   node --import tsx scripts/your-script.mjs
```

然后：

```js
import { optimizePrompt } from "./prompt-optimizer/src/index.js";

const raw = process.env.SYSTEM_PROMPT ?? "";
const result = optimizePrompt(raw);
console.log(`prompt score: ${result.before.overall} -> ${result.after.overall}`);
await callLLM(result.optimized);
```

## 哪些地方不要用

optimizer 是一个**本地**工具。不要在热请求路径里调它——就算它很快，它
也不是为运行时 prompt 增强设计的（你应该在写 prompt 的那一刻就改好，而不是
每次请求时再去改）。

更合适的用法：

1. 作者先写一版粗的 prompt。
2. 跑 `npm run prompt:optimize -- "粗 prompt"` 拿到改写版。
3. 把改写版 commit 进仓库，作为"权威" prompt。
4. 应用代码按字面读取这个权威 prompt。

## 后续可考虑的方向（不在本 PR 范围内）

- **`scripts/generate-llms-txt.mjs`**（Wasp 应用一侧）—— 可以同样把
  LLM 端消费文档用的 system prompt 也走一遍 optimizer。
- **Astro 组件** —— 在 `astro check` 阶段对每篇 MDX frontmatter 跑一次
  `scorePrompt()`，如果某篇博客的 "summary" prompt 低于阈值就提醒作者。
- **Pre-commit hook** —— 对新加入的 prompt 类字符串打分，overall < 0.6
  时拒绝 commit。

这些方向有意延后做，让本 PR 保持聚焦、好 review。