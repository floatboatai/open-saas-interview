# Prompt 优化器 — Spec

## 背景

在 Open SaaS 面试仓库的 Wasp 应用中，新增独立功能 **Prompt 优化器**：用户提交原始 Prompt，系统改写并多维度评分，展示优化前后对比。

本功能**不**嵌入现有 AI Day Scheduler（`/demo-app`）流程，也**不**在优化后继续调用模型做内容生成。

领域词表见根目录 [`CONTEXT.md`](../../CONTEXT.md)。

## 目标

- 提供独立页面与顶部入口，完成一次「优化」动作。
- 交付物：优化 Prompt + 原始/优化两侧评分对比（含维度评语与综合分）。
- 鉴权与额度规则与 AI Scheduler 对齐。
- **改写正文语言与原文一致**（中文进 → 中文出；禁止偷偷翻译成英文）。

## 非目标

- 不落库、不提供历史列表。
- 不把优化结果自动送入日程生成或其他下游生成。
- 不替换 AI Scheduler 的内部写死 Prompt。
- 不做游客访问。

## 入口与路由

| 项 | 值 |
|----|-----|
| 产品名称 | Prompt 优化器 |
| 路由 | `/prompt-optimizer` |
| 路由名 | `PromptOptimizerRoute` |
| 鉴权 | `authRequired: true` |
| 顶部菜单 | demo 导航中增加「Prompt 优化器」（与 AI Scheduler、File Upload 同级） |

## 用户流程

1. 已登录用户打开 `/prompt-optimizer`（或点顶部「Prompt 优化器」）。
2. 在文本框输入**原始 Prompt**，点击「优化 Prompt」。
3. 系统执行**优化**：改写得到**优化 Prompt**，并对原始与优化两侧按同一套维度**评分**（每维含**维度评语**），得到**优化结果**。
4. 页面展示：综合分横幅 → 优化前/后文本对比 → 维度评分表。
5. 流程结束；刷新后当次结果可丢；可点「清除结果」。

## 语言规则（强制）

- **改写**输出语言必须与**原始 Prompt** 主语言一致，不得整段翻译。
- 服务端根据原文粗略判定主语言（CJK vs Latin），在 system / user 消息中注入 `LANGUAGE RULE`：
  - 判定为中文：要求 `optimizedPrompt` 为中文，禁止英文化。
  - 判定为英文：要求 `optimizedPrompt` 为英文，禁止中文化。
  - 其它：要求与原文主语言一致。
- 维度**评语**仍使用中文短句（与产品 UI 一致）。
- Zod 字段说明中亦标注「同语言、禁止翻译」。

## 评分模型

刻度：每维与综合分为 **1–10 整数**。

| 维度 | 英文键 | 含义 |
|------|--------|------|
| 清晰度 | `clarity` | 表述是否清楚、歧义是否少 |
| 具体性 | `specificity` | 目标、对象、范围是否具体 |
| 约束完整性 | `constraints` | 格式、边界、禁止项、成功标准等是否齐全 |
| 可执行性 | `actionability` | 模型能否据此直接行动 |
| 综合分 | `overall` | 汇总分，便于一眼对比 |

规则：

- **原始 Prompt** 与 **优化 Prompt** 两侧都评分。
- 每个维度必须有 **分数 + 一句短维度评语**（评语中文，建议 ≤40 字）。

## UI 布局

页面结构自上而下：

1. **页头**：标题「Prompt 优化器」+ 一句说明（含同语言约定）。
2. **输入区**（独立卡片）：原始 Prompt 多行输入、「优化 Prompt」按钮、有结果时「清除结果」。
3. **结果区**（优化成功后出现，与输入区分开）：
   - **综合分横幅**：`before → after` + 分差徽章。
   - **文本对比**：两列（小屏堆叠）「优化前 / 优化后」；优化后支持**一键复制**。
   - **维度评分表**：表头为「维度 | 优化前 | 优化后 | 变化」；每格含分数与短评语。

不把输入与结果塞进同一张大卡片里滚动，避免对比难扫读。

## 鉴权与额度

- 必须登录。
- 无有效订阅时：余额 ≤ 0 则拒绝（HTTP 402）；每次**成功**优化扣 **1 credit**。
- 有有效订阅（`active` / `cancel_at_period_end`）：不扣 credit。
- 规则对齐现有 `generateGptResponse`（AI Scheduler）。

## 技术落点（实现约束）

- 模块目录：`template/app/src/prompt-optimizer/`
- Wasp：`prompt-optimizer.wasp.ts` 注册 route + `optimizePrompt` action；`entities: ["User"]`
- 挂入：`main.wasp.ts` 的 `promptOptimizerSpec`
- 菜单：`src/client/components/NavBar/constants.ts` → `demoNavigationitems`
- 模型调用：OpenAI 兼容客户端（`OPENAI_API_KEY` / 可选 `OPENAI_BASE_URL` / `OPENAI_MODEL`）
- 结构化输出：function calling + Zod；DeepSeek V4 使用 `tool_choice: "auto"`（不可强制 tool）
- 语言约束：`operations.ts` 内 `buildLanguageConstraint`
- **不**新增 Prisma 实体；优化结果仅返回客户端

## 验收标准

1. 未登录访问 `/prompt-optimizer` 会进入登录流。
2. 顶部 demo 导航可见并可跳转到「Prompt 优化器」。
3. 提交非空原始 Prompt 后，页面按「综合分横幅 → 文本双栏 → 维度表」展示对比。
4. 优化后 Prompt 可一键复制。
5. 无订阅且 credits = 0 时，优化失败并提示去定价页（与 Scheduler 同类体验）。
6. 无订阅且 credits > 0 时，成功一次后 credits 减 1。
7. 刷新页面后，当次优化结果不再保留（不落库）。
8. **中文原始 Prompt 的优化正文仍为中文**（不得整段英文化）。
9. 英文原始 Prompt 的优化正文仍为英文。

## 参考实现文件

- `template/app/src/prompt-optimizer/prompt-optimizer.wasp.ts`
- `template/app/src/prompt-optimizer/operations.ts`
- `template/app/src/prompt-optimizer/optimization.ts`
- `template/app/src/prompt-optimizer/PromptOptimizerPage.tsx`
- `template/app/src/server/openaiClient.ts`
- `template/app/main.wasp.ts`
- `template/app/src/client/components/NavBar/constants.ts`
- `CONTEXT.md`
- `本地开发指南.md`（本地启动方式）
- 相关：`.scratch/openai-base-url/spec.md`
