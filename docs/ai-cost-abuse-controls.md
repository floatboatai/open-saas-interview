# AI 成本与滥用控制：阶段 1 架构与风险清单

## 文档定位

本文记录阶段 1 的仓库梳理结果，包括项目结构、AI 调用链、credits/subscription
数据流、测试与贡献流程，以及改造前风险。

除非单独注明，本文的“当前实现”和代码行引用都固定到调查基线提交：

```text
22c2013 Create public Open SaaS interview starter
```

后续阶段已经修改工作区代码，因此不能使用未提交工作区的当前行号反向解释本
文。最终实现请参考
[实施与验证证据](./ai-cost-abuse-implementation-evidence.md)。

## 文档索引

- 本文：阶段 1 静态架构与风险清单；
- [运行与复现证据](./ai-cost-abuse-runtime-evidence.md)：阶段 2/2.1；
- [产品与技术决策](./ai-cost-abuse-design.md)：阶段 3；
- [开发与测试计划](./ai-cost-abuse-development-plan.md)：阶段 4；
- [实施与验证证据](./ai-cost-abuse-implementation-evidence.md)：阶段 5–9；
- [中文 PR 草稿](./ai-cost-abuse-pr-description.md)。

## 1. 调查范围与证据标签

阶段 1 只梳理事实，不选择限流、幂等、日志和事务方案，也不修改应用代码、
schema、migration、测试、配置或依赖。

证据标签：

- **基线代码证据**：来自提交 `22c2013` 的代码、schema、配置和脚本；
- **仓库文档证据**：来自 README、CONTRIBUTING、PR 模板和目录说明；
- **官方文档证据**：按 `template/app/AGENTS.md` 要求核对的 Open SaaS/Wasp
  官方资料；
- **尚无运行证据**：阶段 1 没有启动数据库、Wasp、浏览器或 provider。

阶段 1 调查时：

- 分支为 `codex/ai-cost-abuse-controls`；
- HEAD 为 `22c2013`；
- 初始工作区无业务代码改动；
- 仓库没有根目录 `AGENTS.md`；
- `template/app/AGENTS.md` 是应用目录适用规则；
- 没有配置或调用真实 OpenAI。

## 2. 仓库结构

| 目录                   | 职责                                                                      | 与本题关系                 |
| ---------------------- | ------------------------------------------------------------------------- | -------------------------- |
| `template/app`         | Wasp 全栈 SaaS 模板，含 React、Node.js operations、Prisma、支付和 AI demo | 核心实现范围               |
| `template/e2e-tests`   | 独立 Playwright E2E 项目                                                  | 需要评估是否增加回归测试   |
| `template/blog`        | 随模板分发的 Astro/Starlight 博客骨架                                     | 通常不属于核心改动         |
| `opensaas-sh/blog`     | 官方站点文档与博客                                                        | 用户可见契约变化时评估     |
| `opensaas-sh/app_diff` | 官方演示应用相对 `template/app` 的版本化差异                              | schema/spec 改动后必须验证 |
| `tools`                | Wasp wrapper 与 diff/patch 工具                                           | 支撑派生应用同步           |
| `.github`              | PR 模板和被禁用的 workflow                                                | 不能假定远端 CI 自动执行   |

### 技术栈澄清

主 SaaS 应用不是 Astro：

- `template/app`：Wasp 0.25、React 19、Node.js、Prisma 5.19.1、
  PostgreSQL、OpenAI SDK；
- `template/blog` 与 `opensaas-sh/blog`：Astro + Starlight；
- `opensaas-sh/app_diff`：差异文件，不是独立运行应用。

考题描述中的 landing、pricing、blog、CMS 和 SEO 横跨 Wasp 应用与 Astro
站点；AI 调用、credits 和订阅逻辑位于 `template/app`。

## 3. `app_diff` 同步机制

1. `opensaas-sh/tools/patch.sh` 从 `template/app` 生成派生应用；
2. `tools/dope.sh ... patch` 复制基础文件并应用 `.diff`；
3. 修改派生应用后，`opensaas-sh/tools/diff.sh` 重建 `app_diff`；
4. 文本保存为 unified diff，二进制保存为 `.copy`；
5. 修改模板时必须评估 E2E、docs 和 demo app 的同步义务。

基线中 AI operation/page 没有派生 diff，因此默认继承模板；但
`schema.prisma` 和 `main.wasp.ts` 已存在派生差异，改 schema/spec 后不能只
依赖静态推断。

## 4. 应用架构

`template/app/main.wasp.ts` 是 Wasp spec 入口，组合：

- auth；
- routes/pages；
- queries/actions；
- jobs；
- Prisma entities；
- server middleware。

业务调用关系：

```mermaid
flowchart LR
    Browser["React 页面"] --> Action["Wasp Action"]
    Action --> Auth["认证上下文"]
    Action --> Prisma["Prisma / PostgreSQL"]
    Action --> OpenAI["OpenAI SDK"]
    Prisma --> User["User / credits / subscriptionStatus"]
    Prisma --> Task["Task"]
    Prisma --> Response["GptResponse"]
```

Wasp Action 通过认证上下文取得用户；Prisma/PostgreSQL 保存用户、任务、订阅
字段和生成结果。OpenAI key 由服务端环境变量读取，不应进入客户端。

## 5. 基线 AI Scheduler 调用链

基线页面 `DemoAppPage.tsx`：

1. 查询用户 Tasks；
2. 用户选择 hours；
3. 点击生成；
4. 调用 `generateGptResponse({ hours })`；
5. loading 期间禁用按钮；
6. 成功后展示生成日程。

基线 Action `operations.ts`：

1. 检查认证；
2. 查询用户 Tasks；
3. 直接调用 OpenAI；
4. 解析返回结果；
5. 判断订阅状态；
6. 非订阅用户检查 credits；
7. 在事务内创建 `GptResponse` 并扣减 1 credit。

```mermaid
sequenceDiagram
    participant UI as React UI
    participant A as Wasp Action
    participant DB as PostgreSQL
    participant P as OpenAI
    UI->>A: generateGptResponse(hours)
    A->>DB: 查询 Tasks
    A->>P: 请求生成日程
    P-->>A: 返回结果
    A->>DB: 查询订阅/额度
    A->>DB: 保存结果并扣额度
    A-->>UI: 返回日程
```

关键问题是 provider 调用发生在额度判断之前。页面 loading 只能防止单页面正常
操作中的再次点击，不能阻止并发 HTTP、多标签页、客户端重试或恶意调用。

## 6. Credits 与订阅数据流

credits 生命周期：

- 注册流程给予初始免费 credits；
- 购买或订阅流程更新用户支付/订阅字段；
- 基线 AI Action 对非订阅用户成功调用扣减 1 credit；
- 账户页和 demo 页展示剩余额度；
- E2E 预期免费用户前三次成功、第四次失败。

订阅状态：

- `active` 与 `cancel_at_period_end` 被视为可用订阅；
- 订阅用户基线中不扣 credits；
- 但基线没有为订阅用户提供独立 RPM 或并发限制。

```mermaid
flowchart TD
    Signup["注册"] --> FreeCredits["初始 credits"]
    Checkout["支付/订阅"] --> Subscription["subscriptionStatus"]
    FreeCredits --> AiAction["AI Action"]
    Subscription --> AiAction
    AiAction --> GptResponse["成功结果"]
    AiAction --> Account["账户页展示"]
```

## 7. 基线数据模型

与本题直接相关：

- `User`
  - `credits`
  - `subscriptionStatus`
  - 支付 provider 标识
  - Tasks、GptResponses 等关系
- `Task`
  - 用户任务输入
- `GptResponse`
  - 成功生成的结果

基线缺少：

- AI 调用独立生命周期；
- 幂等键和请求摘要；
- 准入状态和过期时间；
- provider 启动标记；
- token、耗时、request ID；
- 拒绝、失败、退款和恢复审计；
- 支持限流/并发查询的索引。

`GptResponse` 只适合成功业务结果，不适合作为完整调用控制记录。

## 8. 测试与贡献流程

仓库贡献要求：

1. 先让 `template/app` 能运行；
2. 从 `main` 创建功能分支；
3. 修改模板时评估 `template/e2e-tests`；
4. 验证 `opensaas-sh/app_diff`；
5. 用户可见文档变化时评估 Astro docs；
6. PR base 为 `main`；
7. PR 说明分别交代 E2E、demo app 和 docs。

测试现状（基线）：

- 主要现成测试是 Playwright E2E；
- 没有足以证明数据库并发正确性的服务端测试 harness；
- 根目录提供 lint/format；
- workflow 位于 `.github/workflows-disabled`；
- 本地验证必须在 PR 中明确记录。

## 9. 相关文件索引

| 文件                                               | 基线职责                   |
| -------------------------------------------------- | -------------------------- |
| `template/app/src/demo-ai-app/DemoAppPage.tsx`     | AI 页面和提交入口          |
| `template/app/src/demo-ai-app/operations.ts`       | AI Action 与 provider 调用 |
| `template/app/src/demo-ai-app/demo-ai-app.wasp.ts` | operation/page/entity 声明 |
| `template/app/schema.prisma`                       | User、Task、GptResponse    |
| `template/app/src/payment`                         | 支付和订阅更新             |
| `template/app/src/user`                            | 用户账户与 credits 展示    |
| `template/e2e-tests/tests/demoAppTests.spec.ts`    | AI demo E2E                |
| `opensaas-sh/app_diff`                             | 派生应用差异               |
| `.github/pull_request_template.md`                 | 提交检查项                 |

## 10. 基线风险清单

| 风险                         | 基线证据               | 影响                               |
| ---------------------------- | ---------------------- | ---------------------------------- |
| provider 在额度判断前调用    | Action 显式顺序        | 零额度请求仍可能产生上游成本       |
| 额度检查与扣减非准入原子操作 | provider 后才进入事务  | 并发请求可能透支                   |
| 无服务端幂等键               | Action 输入只有 hours  | 双击/重试/多标签页重复调用         |
| 无并发上限                   | 无活跃调用记录         | 订阅和免费用户均可并发绕过         |
| 无 RPM 限流                  | 无时间窗口记录         | 订阅用户可无限频率调用             |
| SDK 默认重试可能放大成本     | 未显式关闭重试         | 一次 Action 产生多次 provider 请求 |
| 失败调用不持久化             | 只有成功 `GptResponse` | 缺少审计、恢复和成本排查能力       |
| 前端 loading 被误当边界      | 仅组件本地状态         | 直接 HTTP 可绕过                   |
| 结果成功而本地保存失败       | 外部 I/O 与 DB 分离    | 成本已发生但状态不确定             |
| 无日志隐私规则               | 未定义白名单           | 修复时可能误存 prompt 或 secret    |

## 11. 建议写入范围

核心范围：

- `template/app/src/demo-ai-app`；
- `template/app/schema.prisma`；
- Wasp spec 与必要 server middleware；
- 服务端单元/集成测试；
- 必要的 `opensaas-sh/app_diff`；
- 本题交付文档。

需要评估但不一定修改：

- `template/e2e-tests`；
- `opensaas-sh/blog/src/content/docs`；
- CI workflow。

明确非目标：

- landing、pricing、analytics、admin、file upload；
- 支付业务语义；
- Wasp 大版本升级；
- 真实 provider 验证；
- 生产部署。

## 12. 阶段 1 未验证边界

阶段 1 已证明：

- 仓库模块职责；
- 基线静态调用顺序；
- credits/subscription 的代码数据流；
- 缺少服务端幂等、限流、并发和调用审计；
- 贡献流程与派生应用同步义务。

阶段 1 未证明：

- 项目能够在本机完整启动；
- provider 请求确实发生；
- 并发下必然出现负额度；
- 网络重试的实际次数；
- PostgreSQL 事务竞态结果；
- 浏览器、CI、真实 provider 或生产行为。

这些运行命题由阶段 2 单独验证，不能从静态代码直接升级为事实。
