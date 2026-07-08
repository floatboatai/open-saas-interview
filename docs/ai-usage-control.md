# AI Usage Control Notes / AI 成本与滥用控制说明

## Scope / 范围

### English

This document explains the implementation boundary for the AI cost and abuse-control work. The implementation is focused on the existing AI Day Scheduler flow. It does not try to turn the project into a full AI usage-management platform.

### 中文

本文说明本次 AI 成本与滥用控制的实现边界。本次实现聚焦在现有 AI Day Scheduler 流程，不把项目扩展成完整的 AI 用量管理平台。

## What Was Reused / 复用的原项目能力

### English

The implementation reuses the existing project structure and business semantics first:

- Wasp module pattern: `main.wasp.ts` imports feature-level `.wasp.ts` files to register actions, queries, jobs, pages, and entities.
- Existing demo AI flow: `demo-ai-app` already has `generateGptResponse`, `Task`, `GptResponse`, and the schedule-generation UI.
- Existing quota model: `User.credits` remains the user-facing quota source of truth.
- Existing subscription semantics: active and cancel-at-period-end users do not spend free credits; free users spend credits.
- Existing infrastructure: Prisma transactions, Wasp server operations, PgBoss jobs, and the OpenAI SDK call path.
- Existing admin authorization style: admin-only data access is guarded by `context.user.isAdmin`.

### 中文

本次实现优先复用原项目已有结构和业务语义：

- Wasp 模块模式：`main.wasp.ts` 通过导入各业务模块的 `.wasp.ts` 文件注册 action、query、job、page 和 entity。
- 现有 demo AI 流程：`demo-ai-app` 已经包含 `generateGptResponse`、`Task`、`GptResponse` 和日程生成页面。
- 现有额度模型：继续以 `User.credits` 作为用户可见的额度来源。
- 现有订阅语义：订阅有效或取消后仍在周期内的用户不消耗免费额度，免费用户消耗 credits。
- 现有基础设施：继续使用 Prisma transaction、Wasp server operations、PgBoss jobs 和 OpenAI SDK 调用路径。
- 现有管理员鉴权风格：管理员数据访问沿用 `context.user.isAdmin` 进行保护。

## Existing Source Modified / 修改的原有源码

### English

These changes connect the existing one-shot AI provider call to a quota and abuse-control flow:

- `template/app/main.wasp.ts`: registers the new AI usage module.
- `template/app/schema.prisma`: adds `AiCallLedger` and links successful calls to `GptResponse`.
- `template/app/package.json`: aligns `react-router` with the Wasp `^0.25.0` compiler requirement.
- `template/app/src/env.ts` and `template/app/src/demo-ai-app/env.ts`: include AI usage-control environment configuration.
- `template/app/src/demo-ai-app/demo-ai-app.wasp.ts`: updates the `generateGptResponse` action signature and entity dependencies.
- `template/app/src/demo-ai-app/operations.ts`: changes the flow from "call provider, then decrement credit" to "reserve quota, call provider, record success/failure, refund on provider failure".
- `template/app/src/demo-ai-app/DemoAppPage.tsx`: sends an idempotency key and shows clearer `402`, `409`, and `429` user feedback.
- `template/app/.env.server.example`: documents optional AI usage-control and OpenAI-compatible provider configuration.
- `opensaas-sh/app_diff/*`: keeps the derived app patch workflow aligned with the template changes.

### 中文

这些修改把原来的单次 AI 调用接入了额度和防滥用链路：

- `template/app/main.wasp.ts`：注册新的 AI usage 模块。
- `template/app/schema.prisma`：新增 `AiCallLedger`，并把成功调用关联到 `GptResponse`。
- `template/app/package.json`：将 `react-router` 对齐到 Wasp `^0.25.0` 编译器要求的版本。
- `template/app/src/env.ts` 和 `template/app/src/demo-ai-app/env.ts`：接入 AI usage-control 相关环境变量配置。
- `template/app/src/demo-ai-app/demo-ai-app.wasp.ts`：更新 `generateGptResponse` 的 action 签名和 entity 依赖。
- `template/app/src/demo-ai-app/operations.ts`：把流程从“先调用 provider，再扣 credit”改为“先预占额度，再调用 provider，最后记录成功或失败，并在 provider 失败时退款”。
- `template/app/src/demo-ai-app/DemoAppPage.tsx`：前端发送幂等 key，并对 `402`、`409`、`429` 给出更清晰的用户提示。
- `template/app/.env.server.example`：说明可选的 AI usage-control 和 OpenAI-compatible provider 配置。
- `opensaas-sh/app_diff/*`：让派生应用的 patch 工作流与 template 改动保持一致。

## New Source Added / 新增源码

### English

The new source is isolated under `template/app/src/ai-usage/` so it can be reviewed as one feature module:

- `ai-usage.wasp.ts`: Wasp declarations for the admin summary query and pending-call cleanup job.
- `usageLedger.ts`: credit reservation, idempotency handling, duplicate pending-request checks, ledger writes, failure refunds, and stale pending lookup.
- `usagePolicy.ts`: status constants, rate-limit policy, retry-after calculation, subscription checks, request hashing, and provider-cost observability helpers.
- `usageUpdates.ts`: success ledger update builder.
- `openAiClient.ts`: OpenAI-compatible client creation from environment configuration.
- `adminOperations.ts` and `usageSummary.ts`: privacy-aware aggregate usage summary for admins.
- `jobs.ts`: bounded cleanup for stale pending AI calls.
- `*.test.ts`: focused unit and wiring tests for policy, ledger, cleanup, admin summary, and OpenAI-compatible client configuration.
- `template/app/vitest.config.ts`: Vitest configuration for the new module tests.
- `template/e2e-tests/tests/aiUsageControlTests.spec.ts`: focused Playwright coverage for duplicate-request and rate-limit user feedback.

### 中文

新增源码集中在 `template/app/src/ai-usage/` 下，便于按一个独立功能模块审阅：

- `ai-usage.wasp.ts`：声明管理员用量汇总 query 和 pending 调用清理 job。
- `usageLedger.ts`：处理额度预占、幂等、重复 pending 请求检查、账本写入、失败退款和过期 pending 查询。
- `usagePolicy.ts`：定义状态常量、限流策略、retry-after 计算、订阅判断、request hash 和 provider 成本观测工具。
- `usageUpdates.ts`：构建成功调用时的 ledger 更新内容。
- `openAiClient.ts`：根据环境变量创建 OpenAI-compatible client。
- `adminOperations.ts` 和 `usageSummary.ts`：为管理员提供不暴露原始 prompt/response 的聚合用量汇总。
- `jobs.ts`：批量受限地清理过期 pending AI 调用。
- `*.test.ts`：覆盖策略、账本、清理任务、管理员汇总和 OpenAI-compatible client 配置的单元测试和 wiring 测试。
- `template/app/vitest.config.ts`：新增模块测试使用的 Vitest 配置。
- `template/e2e-tests/tests/aiUsageControlTests.spec.ts`：用 Playwright 覆盖重复请求和限流时的前端反馈。

## Design / 设计思路

### English

The goal is to turn one AI button click into an auditable business transaction:

1. Normalize the business input and compute a request hash.
2. Reserve quota before calling the AI provider.
3. Write a pending ledger row.
4. Call the OpenAI-compatible provider.
5. On success, save the `GptResponse` and mark the ledger as succeeded.
6. On provider failure, mark the ledger as failed and refund only the credit that was actually reserved.

Key decisions:

- Credit remains the product-facing quota. Token usage and estimated provider cost are observability fields only.
- `reservedCreditAmount` and `creditRefunded` are persisted so refunds are based on database state, not runtime-only variables.
- `idempotencyKey` protects safe retries of the same request. Reusing a key with different business input returns `409`.
- `requestHash` protects against duplicate pending submissions of the same business input across tabs or devices.
- Rate limiting is database-backed for this version and records `rate_limited` attempts in the ledger.
- The cleanup job is batch-limited and reuses the same refund path as normal provider failures.
- Admin summary avoids raw prompt/response content. It provides aggregate usage and cost visibility without creating a prompt-inspection surface.

### 中文

核心目标是把一次 AI 按钮点击变成一笔可审计的业务交易：

1. 标准化业务输入，并计算 request hash。
2. 在调用 AI provider 前预占额度。
3. 写入一条 pending 状态的账本记录。
4. 调用 OpenAI-compatible provider。
5. 成功时保存 `GptResponse`，并把账本记录标记为 succeeded。
6. provider 调用失败时，把账本记录标记为 failed，并且只退还实际预占过的 credit。

关键设计取舍：

- Credit 仍然是产品侧展示给用户的额度。Token 使用量和预估 provider 成本只作为观测字段，不参与当前计费。
- `reservedCreditAmount` 和 `creditRefunded` 落库保存，退款判断基于数据库状态，而不是运行时临时变量。
- `idempotencyKey` 用于保护同一请求的安全重试。如果同一个 key 被用于不同业务输入，则返回 `409`。
- `requestHash` 用于防止同一用户在多个标签页或多端提交完全相同的 pending 业务请求。
- 当前限流采用数据库窗口统计，并把 `rate_limited` 尝试也写入 ledger。
- cleanup job 做批量上限控制，并复用普通 provider 失败时的退款路径。
- 管理员汇总不展示原始 prompt/response，只提供聚合用量和成本视图，避免引入 prompt 审查界面。

## What Is Intentionally Not Included / 本次刻意不做

### English

These items are useful but outside the focused challenge scope:

- Full admin usage dashboard, per-user table, CSV export, or manual compensation UI.
- Token-based billing or token-to-credit conversion.
- Redis or gateway-level distributed rate limiter.
- Organization/team/project-level budgets.
- Provider invoice reconciliation.
- Provider-specific upstream `429` and `Retry-After` cooldown scheduling.
- Prompt/response inspection UI.
- Broad dependency upgrades, unrelated UI redesign, or expansion into other challenge directions such as Prompt Optimizer, Blog SEO, CMS, or HTML animation.

### 中文

这些能力有价值，但超出了本次聚焦的面试题范围：

- 完整管理员用量面板、用户明细表、CSV 导出或手工补偿 UI。
- 基于 token 的计费，或 token 到 credit 的换算。
- Redis 或网关级分布式限流。
- 组织、团队或项目级预算。
- provider 账单对账。
- provider-specific upstream `429` 和 `Retry-After` 的统一冷却调度。
- prompt/response 原文审查 UI。
- 大范围依赖升级、无关 UI 重构，或扩展到 Prompt Optimizer、Blog SEO、CMS、HTML animation 等其他题目方向。

## Verification / 验证方式

### English

Recommended checks:

```bash
cd template/app
npm exec -- vitest run src/ai-usage --config vitest.config.ts
DATABASE_URL=postgresql://user:pass@localhost:5432/opensaas npm exec -- prisma validate --schema schema.prisma
npm exec -- tsc --noEmit --project tsconfig.src.json
```

Focused e2e check:

```bash
cd template/e2e-tests
npm exec -- playwright test tests/aiUsageControlTests.spec.ts --project=chromium
```

Repository hygiene:

```bash
git diff --check
```

Local note: Wasp `^0.25.0` requires a compatible `react-router` version. The app package was aligned to `^8.0.1` so the Wasp compiler can start the local app consistently.

### 中文

建议执行以下检查：

```bash
cd template/app
npm exec -- vitest run src/ai-usage --config vitest.config.ts
DATABASE_URL=postgresql://user:pass@localhost:5432/opensaas npm exec -- prisma validate --schema schema.prisma
npm exec -- tsc --noEmit --project tsconfig.src.json
```

聚焦的 E2E 检查：

```bash
cd template/e2e-tests
npm exec -- playwright test tests/aiUsageControlTests.spec.ts --project=chromium
```

仓库卫生检查：

```bash
git diff --check
```

本地说明：Wasp `^0.25.0` 对 `react-router` 有版本要求。本次把主应用依赖对齐到 `^8.0.1`，避免本地启动时被 Wasp 编译器拦截。

## Follow-Up Plan / 后续规划

### English

Potential follow-up work after this focused implementation:

- Add a small admin dashboard page on top of `getAiUsageSummary`.
- Add provider-specific pricing rules and provider invoice reconciliation if product billing starts depending on provider cost.
- Move rate limiting to Redis or a shared gateway if the app runs across multiple instances.
- Add upstream provider `429` classification and shared cooldown handling.
- Reuse the same ledger/quota pattern for future AI operations after those operations exist.

### 中文

在本次聚焦实现之后，可以继续补充以下能力：

- 基于 `getAiUsageSummary` 增加一个轻量管理员用量面板。
- 如果产品计费开始依赖 provider 成本，再补 provider-specific pricing rules 和账单对账。
- 如果应用部署为多实例，再把限流迁移到 Redis 或共享网关。
- 增加 upstream provider `429` 分类和共享冷却处理。
- 未来出现更多 AI operation 后，复用同一套 ledger/quota 模式。
