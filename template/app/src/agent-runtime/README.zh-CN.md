# 可观测、可恢复的 HTML 动画 Agent Runtime

[English README](./README.md)

## 功能概述

本次 PR 以“AI HTML 动画生成”为业务入口，重点展示 Agent 平台后端在持久化执行、失败恢复、成本治理、安全隔离和全链路可观测方面的设计能力。

核心流程拆成三个可恢复阶段：

```text
Prompt Draft -> 可选优化 -> 用户编辑/再次优化 -> 用户确认
  -> GENERATE
  -> VALIDATE
  -> REPAIR（最多一次）
  -> FINALIZE
  -> Video Job: CAPTURING -> TRANSCODING -> UPLOADING -> SUCCEEDED
```

本次实现没有引入 Redis，也没有实现通用 DAG、多模型供应商或外部视频服务。当前使用 PostgreSQL 和 Wasp PgBoss 构建可持久化任务队列，同时通过接口隔离为后续 BullMQ/Redis 迁移保留边界。

## Human-in-the-loop Prompt 审批

HTML 生成和 Revision 都必须先创建 `PromptDraft`。页面从首次输入开始就使用同一个主编辑框承载原始 Prompt、AI 优化版本和用户编辑，顶部折叠历史用于选择任意不可变版本；切换历史只替换当前可编辑文本，不引入第二份隐藏候选状态。“优化”和“生成”始终位于该编辑框下方，用户可以重复优化，或跳过优化直接确认当前文本。只有 `approveAnimationPromptDraft` 能创建正式 Run，因此确认前生成模型调用次数为 0。

`PromptVersion` 使用不可变版本链记录 `ORIGINAL / USER_EDIT / AI_OPTIMIZED`。再次优化严格基于编辑框当前文本；用户修改 AI 版本后，旧评分在 UI 中立即标记为失效。点击优化或确认时才持久化编辑，不记录每次按键。

“再次优化”和“确认并生成”始终相邻，减少视线和鼠标移动；优化任务运行时，文本框进入只读状态，内部保持透明可读，只有边框显示柔和变化的七色发光效果，“AI 正在优化”提示位于输入框下方。这样既避免用户在异步请求期间继续修改而产生输入竞态，也不会让状态层遮挡 Prompt。用户仍可复制文本和取消任务。该效果只表达持久化 Job 的运行状态，并在 `prefers-reduced-motion` 下关闭动画。

正式 Run 分别保存原始 Prompt 和最终批准 Prompt 的加密快照，并将 `OPTIMIZE` 步骤标记为 `SKIPPED`。Worker 不再二次改写，保证“用户看到并批准的文本”与生成模型实际输入一致。Prompt Optimization Job 独立进入 PgBoss，支持 outbox 重投、45 秒超时、临时错误重试、取消、heartbeat、Invocation、预算和告警。

Prompt 优化与正式 Run 共用每日 AI 预算和“每用户最多一个活跃 AI 操作”限制，不能通过两个入口绕过并发治理。管理员列表只看元数据；解密 Draft 版本必须填写原因并写入 `AdminAuditLog`。

## 多轮调整与版本分支

当前已支持真正的动画迭代，但没有实现无限增长的聊天上下文。每次调整都会创建不可变的 `REVISE` 子 Run，并保存：

- 本轮用户调整指令。
- 直接父版本安全产物的 AES-256-GCM 加密快照。
- 表示直接父子关系的 `parentRunId`。
- 聚合同一动画全部版本和分支的 `threadId`。

用户可以从任意仍保留 Artifact 的成功版本继续调整。提交事务会校验父 Artifact 内容哈希，并在并发限制、幂等检查和预算预占的同一串行化事务内，把完整 HTML/CSS/JavaScript 快照重新加密到子 Run。因此，即使父 Artifact 在提交后被删除，已入队子 Run 仍可恢复执行。

`GENERATE` 步骤根据 `mode` 选择首次生成或调整生成。调整 Prompt 要求模型返回完整替换产物，并保持用户未明确要求修改的结构、动画时序、交互、响应式和无障碍行为。后续 `VALIDATE / REPAIR / FINALIZE`、checkpoint、费用结算和监控流程完全复用。

该方案刻意只携带“直接父产物 + 本轮反馈”，不携带完整历史对话：模型输入规模可控，恢复语义确定，同时版本树仍完整保存在数据库中。

页面不再长期展示独立分支表单。成功动画预览右上角提供 `Refine` 二级入口，点击后才打开调整 Dialog。Dialog 复用 `Create animation` 的单输入框交互：打开时不会自动调用 AI，用户可以直接编辑并审批，也可以主动点击 `Optimize`，在同一个输入框查看、修改并再次优化结果。优化期间输入框只读，复用相同的七色边框和下方状态提示。弹窗不展示 Prompt 历史，但后台仍以 `PromptDraft / PromptVersion / AiInvocation` 保存 30 天，用于恢复、成本监控和管理员审计；点击 `Review adjustment` 会批准弹窗当前文本并直接创建不可变子 Run。

## HTML 动画视频导出

成功动画可创建独立 `AnimationVideoJob`，参数限制为 3/5/10 秒、720p/1080p、固定 30fps、无音频。提交事务复制并加密安全 Artifact 快照，因此来源 Artifact 随后删除不会影响已入队任务。

真实 Worker 使用 Playwright Chromium 加载带 CSP 的完整 `srcDoc`，并拦截全部网络请求。Browser Context 录制 WebM；ffmpeg 转为 `libx264 + yuv420p + faststart` MP4。两个文件分别执行解码、大小和 SHA-256 校验，全部上传成功后才在同一事务创建两个 Asset 并进入 `SUCCEEDED`。

进度来自真实阶段并保持单调：排队 0%，录制 5-55%，转码 55-80%，上传 80-95%，Finalize 100%。Worker 每秒更新 heartbeat 和 PostgreSQL lease。取消会触发 `AbortController`、关闭 Chromium，并对 ffmpeg 先 `SIGTERM`、5 秒后 `SIGKILL`。

`VideoObjectStore` 提供 Local 和 S3 Adapter。本地使用私有目录、受约束 storage key、临时文件和原子 rename；S3 使用独立 bucket/prefix 与 10 分钟签名下载 URL。用户只能下载自己的视频，管理员监控只返回元数据。文件保留 7 天，可提前删除；任务、耗时、大小和哈希指标继续保留。

视频采用独立秒数账本：每用户最多一个活跃视频任务、每日默认 30 秒。全局并发在 PostgreSQL advisory lock 下按有效 lease 原子抢占，不依赖单实例内存计数。基础设施错误自动重试一次，人工重试创建带 `parentJobId` 的新任务。

预览右上角的 `Export video` 是视频导出的唯一入口。点击后，时长、分辨率、`Generate MP4 + WebM`、真实进度、取消、重试、双格式下载和历史记录都在同一个 Dialog 内，避免触发按钮与参数表单分散在页面不同位置。本地下载接口使用短期、绑定用户与 Asset 的签名 token；通过鉴权后使用 Node.js `pipeline(createReadStream(...), response)` 流式返回私有文件，并显式设置附件文件名。这样能够等待并捕获异步文件流错误；若响应头已经发送，则直接销毁连接，避免 Express 再输出 HTML 错误页污染视频响应。

## 演示

![Animation Agent Runtime 演示](./assets/agent-runtime-demo.gif)

演示包含以下真实页面状态：

- 用户填写动画 Prompt。
- Run 进入 PgBoss 队列并完成固定步骤工作流。
- 页面展示步骤时间线、Prompt 优化结果、安全预览和成本结算。
- 管理员页面展示成功率、P95 模型延迟、成本、重试率和运行记录。

## 架构

```mermaid
flowchart LR
  User["用户 / 管理员页面"] --> Ops["Wasp Query / Action"]
  Ops --> DB[("PostgreSQL / Prisma")]
  Ops --> Queue["AgentJobQueue"]
  Queue --> PgBoss["Wasp PgBoss Adapter"]
  PgBoss --> Worker["可恢复 Agent Worker"]
  Worker --> Provider["AiProvider"]
  Provider --> OpenAI["OpenAI / Fake Provider"]
  Worker --> Validator["HTML / CSS / JS AST 校验"]
  Worker --> DB
  Ops --> VideoQueue["AnimationVideoQueue"]
  VideoQueue --> VideoWorker["Playwright + ffmpeg Worker"]
  VideoWorker --> Store["Local / S3 Object Store"]
  VideoWorker --> DB
  Scanner["Reconciler / Alert Scanner / Retention Job"] --> DB
  Admin["管理员监控与审计解密"] --> Ops
```

PostgreSQL 同时承担以下职责：

- Agent Run、步骤、调用记录和产物的业务持久化。
- PgBoss 队列数据和多实例消费协调。
- 预算预占、结算和释放账本。
- Run 级 transactional outbox。
- 租约、心跳、告警和管理员审计。

## 数据模型

### AgentRun

记录用户、父 Run、`GENERATE / REVISE` 模式、threadId、幂等键、状态、当前步骤、deadline、heartbeat、租约、取消标记、PgBoss jobId、预算、加密 Prompt 和 revision 基线快照。

### AgentStep

记录步骤类型、顺序、状态、尝试次数、错误分类和加密 checkpoint。成功 checkpoint 会在至少一次投递或 Worker 恢复时直接复用。

### AiInvocation

记录每一次 Provider 尝试，包括模型、Provider requestId、耗时、token、成本、重试序号、Schema 校验结果和加密原始响应。

### AnimationArtifact

只保存通过服务端安全校验的 HTML、CSS、JavaScript、验证报告和内容哈希。安全产物由用户决定何时删除。

### UsageLedger

使用不可变的 `RESERVE / SETTLE / RELEASE` 流水表达预算变化，并使用唯一约束防止重复结算。

### Alert 与 AdminAuditLog

`Alert` 保存去重后的运行异常；`AdminAuditLog` 保存管理员查看敏感内容、取消、重试和确认告警等操作，不提供更新或删除接口。

### Prompt 与 Video 模型

`PromptDraft / PromptVersion / PromptOptimizationJob` 保存人工审批边界、不可变文本版本和独立优化任务。`AnimationVideoJob / AnimationVideoAsset / VideoUsageLedger` 保存视频状态、双格式对象描述和不可变秒数账本。

## 队列与恢复语义

### 为什么使用 PgBoss

- 复用项目已有 PostgreSQL，不增加 Redis 基础设施。
- 支持持久化任务、失败重试、定时任务和多实例竞争。
- 适合当前低吞吐、I/O 密集型 Agent 工作负载。
- `AgentJobQueue` 将业务工作流与具体队列实现隔离。

### 为什么采用至少一次执行

外部模型调用和本地数据库事务无法原子提交，因此不能承诺 exactly-once。模型响应成功后，如果进程在 Invocation 或 checkpoint 提交前崩溃，恢复时可能再次调用模型并产生重复费用。

当前通过以下机制缩小该窗口：

- PgBoss singleton key 使用 `runId`。
- Worker 获取应用层 Run 租约后才能执行。
- 成功步骤写入加密 checkpoint。
- 恢复时跳过已经成功的步骤。
- 未完成 Invocation 由定时扫描生成孤立调用告警。

### Transactional outbox

Run 创建、并发检查、预算检查和额度预占在同一数据库事务中完成。事务提交后立即投递 PgBoss；如果投递失败，`QUEUED` 且没有 `pgBossJobId` 的 Run 会被 reconciler 重新投递。

## 超时、重试与取消

- 单次 Provider 调用默认超时 45 秒。
- 整条 Run 默认 deadline 为 120 秒。
- 临时 Provider、限流和调用超时最多重试 2 次。
- 重试采用指数退避并加入抖动。
- 结构、安全和取消等确定性错误不会重复重试。
- 同进程取消会调用 Wasp `SubmittedJob.pgBoss.cancel()` 并触发 `AbortController`。
- 服务重启或跨实例取消依靠 `cancelRequestedAt` 和步骤边界检查。
- 自动重试保留在原 Run，人工重试创建带 `parentRunId` 的新 Run。

## 成本治理

- 每个用户同一时间最多存在一个活跃 Run。
- Prompt 优化与 Run 共用一个活跃 AI 操作限制和 AI 成本预算。
- 视频任务可与 AI Run 并行，但每用户同时最多一个视频任务。
- 每日预算和最大单 Run 预占金额通过环境变量配置。
- 提交事务先预占允许的最坏执行路径成本。
- 每次 Invocation 按输入和输出 token 计算实际成本。
- Run 进入终态时在同一事务内完成结算和余额释放。
- 账本满足 `RESERVE + SETTLE + RELEASE = actualCost`。
- 数据库 advisory transaction lock 防止并发提交绕过预算检查。

## Provider 与测试模式

`AiProvider.invokeStructured<T>()` 隔离具体模型 SDK，统一处理：

- 超时和 AbortSignal。
- Zod 结构化 Schema。
- Provider requestId。
- token usage 和成本。
- Provider 错误分类。

`AI_AGENT_PROVIDER_MODE` 支持：

- `openai`：生产和真实 smoke test 使用 OpenAI Provider。
- `fake`：CI、本地 E2E 和故障测试使用确定性 Fake Provider。

模型和 Provider 模式由服务端环境变量控制，普通用户不能在前端选择模型或测试模式。

## 安全边界

### 产物校验

- HTML 使用解析器和标签/属性 allowlist。
- CSS 使用 PostCSS AST 检测 `@import`、外部 URL 和可执行语法。
- JavaScript 使用 Acorn AST 检测网络、存储、导航、动态代码和 Worker API。
- 校验失败后只允许一次定向 REPAIR。
- REPAIR 后仍不安全的产物不会进入 `AnimationArtifact`。

### 预览隔离

- 产物必须完全自包含。
- iframe 只启用 `sandbox="allow-scripts"`。
- CSP 禁止网络、表单、对象、外部 frame、弹窗和顶层导航。
- AST 校验、sandbox 和 CSP 共同组成纵深防御，不将任何单层机制视为绝对安全。

### 敏感内容

- 原始 Prompt、优化后 Prompt、revision 基线快照、checkpoint 和模型响应使用 AES-256-GCM 应用层加密。
- 每条密文保存随机 IV、认证标签和密钥版本。
- 加密使用业务上下文作为 AAD，降低密文被跨记录替换的风险。
- 定时任务在保留期结束后清理敏感正文，但保留安全产物、哈希、指标和审计日志。

## 权限与管理员审计

- 普通用户只能查询、取消、重试自己的 Run，并删除自己的产物。
- 管理员接口在服务端校验 `isAdmin`，不能依赖前端隐藏入口。
- 管理员可以查看全局 Run、调用链、指标和告警。
- 管理员列表支持按 `GENERATE / REVISE` 和 threadId 过滤，详情显示父 Run 与版本线程。
- 管理员解密查看任意用户原始 Prompt 或模型输出前必须填写原因。
- 解密操作先写入包含管理员、目标、原因和 requestId 的审计记录。
- Run 列表和普通详情接口永不返回密文或管理员可解密的原始正文。

## 可观测性

管理员页面提供：

- 最近 24 小时 Run 总数。
- `SUCCEEDED / (SUCCEEDED + FAILED)` 成功率。
- 已完成模型调用的 P95 延迟。
- 输入/输出 token 和实际成本。
- Provider 重试率。
- 队列积压和开放告警数。
- Run -> Step -> Invocation 调用链。

即时规则和定时扫描覆盖：

- 长时间排队。
- Worker heartbeat 过期。
- 孤立 Invocation。
- 短窗口失败率过高。
- 实际成本超过预占。
- 账本与 Run 成本不一致。
- Run 失败和告警去重。

## 环境变量

完整示例见 [`.env.server.example`](../../.env.server.example)。Agent Runtime 主要配置包括：

```text
AI_AGENT_PROVIDER_MODE=openai
AI_AGENT_ENCRYPTION_KEY=<base64-encoded-32-byte-key>
AI_AGENT_ENCRYPTION_KEY_VERSION=1
AI_AGENT_OPTIMIZER_MODEL=gpt-4o-mini
AI_AGENT_GENERATOR_MODEL=gpt-4o-mini
AI_AGENT_DAILY_BUDGET_MICROS=500000
AI_AGENT_MAX_RUN_COST_MICROS=100000
AI_AGENT_MAX_OPTIMIZATION_COST_MICROS=25000
AI_AGENT_PROMPT_DRAFT_TTL_HOURS=24
AI_AGENT_PROVIDER_TIMEOUT_MS=45000
AI_AGENT_RUN_TIMEOUT_MS=120000
AI_AGENT_RETRY_LIMIT=2
AI_AGENT_RETENTION_DAYS=30
AI_VIDEO_RENDERER_MODE=playwright
AI_VIDEO_STORAGE_MODE=local
AI_VIDEO_LOCAL_STORAGE_DIR=.agent-runtime-videos
AI_VIDEO_DAILY_SECONDS=30
AI_VIDEO_GLOBAL_CONCURRENCY=1
AI_VIDEO_RETENTION_DAYS=7
```

生成加密密钥：

```bash
openssl rand -base64 32
```

## 本地运行

### 数据库迁移

全新数据库会按顺序应用 Open SaaS/Wasp Auth baseline 和 Agent Runtime 增量迁移：

```bash
npx prisma migrate deploy --schema schema.prisma
```

如果已有数据库已经包含 Open SaaS/Wasp Auth 表，但没有 Prisma migration history，需要先只标记 baseline，再部署 Agent Runtime：

```bash
npx prisma migrate resolve \
  --applied 20260713080000_baseline_open_saas \
  --schema schema.prisma
npx prisma migrate deploy --schema schema.prisma
```

不能提前把 `20260713090000_add_agent_runtime` 标记为已应用，否则 Prisma 会认为表已存在而跳过真实建表。

```bash
cd template/app

# 配置 .env.server 后创建或更新数据库结构
wasp db migrate-dev

# 启动应用和 PgBoss Worker
playwright install chromium
# 同时确认系统 ffmpeg 可用，或设置 AI_VIDEO_FFMPEG_PATH
wasp start
```

用户页面：`/animations`

管理员页面：`/admin/agent-runtime`

## 测试与验收

```bash
# 根目录
npm run lint
npm run prettier:check

# template/app
npm run typecheck
npm test

# 设置 TEST_DATABASE_URL 后运行服务端 PostgreSQL 权限与故障测试
npm run test:agent-integration

# template/e2e-tests，需要 AI_AGENT_PROVIDER_MODE=fake
npx playwright test tests/agentRuntimeTests.spec.ts --project=chromium
```

当前验证结果：

- ESLint、Prettier、TypeScript 和 Prisma Schema 校验通过。
- 单元测试 26 个通过，包含本地视频下载字节流与附件响应头回归测试。
- PostgreSQL 集成、权限与故障测试 16 个通过，覆盖迁移、Prompt/Video 资源隔离、管理员审计、Video Worker 双格式发布与秒数账本、基线损坏、取消、Provider 超时和安全修复失败。
- Playwright CLI 手测通过，覆盖 Prompt 审批、再次优化、首次生成、视频真实进度，以及 MP4/WebM 双格式下载；更新后的完整 Chromium E2E 通过，覆盖 Refine 显式优化、跳过优化分支和历史版本切换。
- 用户页、管理员页和 390px 移动端浏览器检查通过，未发现菜单、弹窗、预览或视频控件重叠。
- Fake Provider 全链路验证 Run 正常进入 `SUCCEEDED`，并完成 checkpoint、成本结算和安全预览。

## 关键设计取舍与原因

| 决策                                 | 原因                                                                                 | 代价                                         |
| ------------------------------------ | ------------------------------------------------------------------------------------ | -------------------------------------------- |
| 通过接口使用 PostgreSQL/PgBoss       | 复用项目已有持久化基础设施，并把未来 Redis/BullMQ 迁移限制在 Adapter 内。            | Worker 当前仍和 Wasp Server 共享生命周期。   |
| 固定工作流而不是通用 DAG             | 让状态转换、恢复路径和两天交付范围都可以完整测试。                                   | 用户暂时不能自定义任意 Agent 图。            |
| 至少一次执行与步骤 checkpoint        | 外部模型调用和本地事务无法原子提交；成功 checkpoint 可以避免已提交步骤被重放。       | checkpoint 落库前崩溃仍可能重复计费。        |
| 使用 Run 行实现 transactional outbox | Run 创建、并发检查和预算预占原子提交，reconciler 可恢复已提交但未投递的任务。        | 投递是最终一致，而不是严格同步。             |
| 生成前必须人工批准 Prompt            | 正式生成模型收到的文本与用户看到并确认的加密快照完全一致。                           | Prompt 优化需要独立 Job、预算和页面状态。    |
| Revision 只保存直接父产物快照        | 控制 token 和 Prompt 漂移，使重放输入确定；`parentRunId/threadId` 仍保留完整版本树。 | 当前能力是版本化调整，而不是完整聊天记录。   |
| 额度预占、结算和释放账本             | 用户级 advisory lock 与最坏路径预占共同防止并发超额。                                | 任务执行期间可能暂时占用高于实际成本的额度。 |
| AST 校验、sandbox 与 CSP             | 模型生成的 HTML/JavaScript 需要纵深防御，不能依赖单一过滤层。                        | allowlist 会主动拒绝部分正常浏览器 API。     |
| AES-GCM 与审计解密                   | 保护 Prompt、checkpoint 和原始输出，同时保留管理员排障能力。                         | 密钥管理和定时保留清理成为运维职责。         |
| Playwright + ffmpeg 与双文件原子发布 | 用真实 Chromium 捕获动画，同时提供原生 WebM 和兼容性更好的 MP4。                     | Chromium 和 ffmpeg 增加部署体积与 CPU 消耗。 |
| AI 成本和视频秒数使用独立额度        | token 与渲染容量是不同资源，分别治理更容易解释和告警。                               | 运维需要维护两套额度策略。                   |

## 实现过程中形成的决策

| 遇到的边界                                                    | 最终决策及原因                                                                                            |
| ------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Action 已投递优化任务，但 Query 尚未轮询到新 Job              | 保存 Action 返回的 Job id，在该 Job 进入终态前持续锁定编辑器和审批按钮，消除短暂的 409 竞态。             |
| Wasp 自定义 API 路径按声明值直接挂载                          | 显式声明 `/api/agent-runtime/videos/:assetId/download`，让开发代理和生产环境使用同一契约。                |
| 跨端口鉴权下载触发预检边界                                    | 由鉴权 Action 签发 60 秒、绑定用户与 Asset 的 token；下载接口验证能力凭据，不把 Wasp Session 暴露在 URL。 |
| Express `response.download()` 的异步错误发生在 handler 返回后 | 改用 `await pipeline(createReadStream(path), response)`；headers 已发送时销毁连接，避免追加 HTML 错误页。 |
| 删除 Artifact 会让视频任务失去稳定归属                        | Video Job 必须直接关联 Run，同时保留可空 Artifact 来源和加密渲染快照。                                    |
| Prisma 无法反序列化 advisory lock 的 `void` 返回值            | 使用 materialized CTE 获取事务锁并返回有类型的整数，不改变锁语义。                                        |
| Fake Renderer 测试被服务端配置依赖污染                        | 将 Renderer/Object Store 接口和 Fake 实现与 server-only 工厂分离，使默认 CI 不需要启动 Wasp Server。      |
| 已有 Open SaaS 数据库没有 Prisma migration history            | 增加 baseline 和独立 Agent Runtime 增量迁移，兼容非空数据库并避免 destructive reset。                     |
| Refine 优化态在移动端同时出现三个按钮                         | 取消按钮独占移动端一行，Optimize/Review 使用稳定两列，避免文本截断和布局重叠。                            |

## 已知边界与后续规划

- Wasp PgBoss Worker 与 Web Server 同进程，暂不支持独立 Worker 水平扩展。
- 跨实例取消依靠数据库协作，无法从持久化 jobId 重建 Wasp 的本地取消句柄。
- 模型响应成功但数据库提交前崩溃时仍存在重复计费窗口。
- 当前只实现 OpenAI Provider 和确定性 Fake Provider。
- 当前工作流固定，不支持用户自定义 DAG；多轮能力采用版本分支而非聊天消息流。
- Chromium 与 ffmpeg 增加部署体积，录屏时长受编码和调度影响只能保证允许误差内近似。
- 当前 Agent、Prompt 和 Video Worker 仍与 Wasp Server 同部署，独立扩缩容需要后续拆分。

后续可以继续实现：

- Redis/BullMQ Adapter 和独立 Worker 部署。
- 多模型供应商与 Provider fallback。
- Provider 原生幂等键和重复计费对账。
- Webhook、飞书或邮件告警。
- 动态告警阈值和模型质量评测。
- 封面、音频、任意帧率和视频编辑能力。
