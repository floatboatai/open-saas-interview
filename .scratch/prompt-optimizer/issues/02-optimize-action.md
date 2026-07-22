# 02 — optimizePrompt：改写、双侧评分与额度

Status: resolved
Type: task
Blocked by: 01

## 摘要

实现 **优化** 服务端动作：对**原始 Prompt** 做**改写**，并对原始/优化两侧按固定维度**评分**（含**维度评语**与**综合分**）；鉴权与 credit 规则对齐 AI Scheduler。

## 范围

- Zod 定义评分卡与模型返回结构（清晰度 / 具体性 / 约束完整性 / 可执行性 + 综合分）
- OpenAI 兼容 function calling：返回优化 Prompt + 两侧评分（DeepSeek V4 使用 `tool_choice: "auto"`）
- **语言强制**：按原文主语言注入 `LANGUAGE RULE`；中文进必须中文出，禁止整段英文化
- 维度评语用中文短句
- 未登录 → 401；无订阅且无额度 → 402（调用前拦截）；成功后无订阅则 credits−1
- **不**写入 GptResponse / 其它表

## 验收

- [x] 返回结构含 `originalPrompt`、`optimizedPrompt`、`originalScores`、`optimizedScores`
- [x] 每维含 `score`（1–10）与 `rationale`
- [x] 中文原文 → 优化正文为中文
- [x] 额度行为与 Spec 一致
- [x] 不落库

## 实现指针

- `template/app/src/prompt-optimizer/optimization.ts`
- `template/app/src/prompt-optimizer/operations.ts`（含 `buildLanguageConstraint`）
- `template/app/src/server/openaiClient.ts`
- 对照：`template/app/src/demo-ai-app/operations.ts`（额度模式）

## Comments

- 2026-07-22：已实现；模型经 `OPENAI_MODEL` 配置，复用 `OPENAI_API_KEY` / 可选 `OPENAI_BASE_URL`。
- 2026-07-22：加强中文语言约束，避免优化结果被翻译成英文。
