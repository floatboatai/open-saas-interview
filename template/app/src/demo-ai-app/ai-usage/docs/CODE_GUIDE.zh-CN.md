# AI 用量控制模块代码阅读指南

## 1. 文档范围

本文解释本次 PR 中 AI 排期、额度、成本与滥用控制相关代码，不解释
Open SaaS 模板的支付、博客、文件上传等其他模块。

TypeScript 与 Java 的组织方式不同，阅读时可以按下面的方式类比：

| TypeScript/Wasp   | Java 中的近似概念              |
| ----------------- | ------------------------------ |
| 目录              | package                        |
| 一个 `.ts` 文件   | 一个类或一组高内聚类           |
| `type`            | DTO、值类型或联合类型          |
| `interface`       | 接口、SPI                      |
| 导出的纯函数      | Domain Service 的无状态方法    |
| Wasp Action/Query | Controller + RPC Endpoint      |
| Prisma Client     | Mapper/Repository 的数据库实现 |
| React Component   | 页面或组件类                   |

这个模块不是严格的教科书 DDD，而是 DDD-lite：

- `domain/` 保存纯业务规则；
- `application/` 编排一次业务用例并声明端口；
- `infrastructure/` 实现 PostgreSQL、OpenAI 和日志适配；
- Wasp Action、Job 和页面负责组装与展示。

## 2. 项目解决的问题

原来的排期接口先调用 OpenAI，之后才检查并扣减用户积分。它存在几个问题：

1. 零积分用户也可能先产生 OpenAI 成本，再收到 402。
2. 并发请求读取同一份旧积分，可能同时通过检查。
3. 双击、网络重试可能重复调用 OpenAI。
4. OpenAI 超时不代表请求没有被处理，不能一律退款重试。
5. 没有平台成本预算、调用账本、过期任务恢复和管理查询。

新流程把一次 AI 请求拆成五个阶段：

1. `prepare`：准备 Prompt、模型、Token 上限和成本报价，不调用 OpenAI。
2. `admit`：在数据库事务里完成幂等、限流、并发、积分和预算准入。
3. `claimProviderStart`：由一个稳定的 attempt ID 抢占 Provider 调用权。
4. `execute`：在数据库事务外调用 OpenAI。
5. `settle`：原子结算调用状态、平台成本、产品积分和业务结果。

## 3. 总体调用关系

```mermaid
flowchart LR
  UI["DemoAppPage"] --> Action["generateGptResponse"]
  Action --> App["generateSchedule"]
  App --> Policy["domain policies"]
  App --> StorePort["AiUsageStore"]
  App --> ProviderPort["ScheduleProvider"]
  App --> TelemetryPort["AiTelemetry"]
  StorePort --> PrismaStore["PrismaAiUsageStore"]
  ProviderPort --> OpenAIAdapter["OpenAiScheduleProvider"]
  TelemetryPort --> LogAdapter["structuredAiTelemetry"]
  PrismaStore --> DB[("PostgreSQL")]
  OpenAIAdapter --> OpenAI["OpenAI Chat Completions"]
  Job["recoverStaleAiCallsJob"] --> PrismaStore
  Admin["AI Usage Dashboard"] --> AdminQuery["getAdminAiUsage"]
  AdminQuery --> DB
```

依赖方向的关键点：

- `generateSchedule` 只依赖接口，不直接依赖 Prisma 或 OpenAI SDK。
- `domain/` 不依赖 Wasp、Prisma、OpenAI、React。
- OpenAI 网络请求不放进数据库事务。
- Admin 页面只读账本，不允许修改积分或结算结果。

## 4. 目录结构

```text
src/demo-ai-app/
├── operations.ts                         Wasp 业务入口与依赖组装
├── recoverStaleAiCalls.ts                定时恢复入口
├── schedule.ts                           AI 返回结果 Schema 与业务校验
├── DemoAppPage.tsx                       用户排期页面
├── demo-ai-app.wasp.ts                   Route/Action/Query/Job 声明
└── ai-usage/
    ├── adminOperations.ts                Admin 只读查询
    ├── adminTypes.ts                     Admin DTO
    ├── application/
    │   ├── ports.ts                      应用层端口
    │   └── generateSchedule.ts           核心用例编排
    ├── domain/
    │   ├── aiCall.ts                     状态与结算规则
    │   ├── aiUsagePolicy.ts              限制、校验、哈希、计价
    │   └── clientRequestPolicy.ts         浏览器 requestId 保留规则
    ├── infrastructure/
    │   ├── openAiScheduleProvider.ts      OpenAI 适配器
    │   ├── openAiScheduleProvider.server.ts OpenAI SDK 实例
    │   ├── prismaAiUsageStore.ts          PostgreSQL 事务实现
    │   ├── structuredAiTelemetry.ts       结构化日志实现
    │   └── testDatabaseSafety.ts          集成测试数据库保护
    └── docs/                              架构、决策、测试和运维文档

src/admin/dashboards/ai-usage/
├── AiUsageDashboardPage.tsx              Admin 页面容器
├── AiUsageSummary.tsx                    汇总指标
├── AiCallTable.tsx                       调用列表
├── AiCallDetailSheet.tsx                 调用详情
└── formatters.ts                         展示格式化函数
```

## 5. domain 包

### 5.1 `domain/aiUsagePolicy.ts`

纯业务策略模块，不读数据库，不调用网络。

#### 常量

| 常量                             | 用途                                 |
| -------------------------------- | ------------------------------------ |
| `AI_OPERATION_GENERATE_SCHEDULE` | 业务操作名，用于幂等、限流和统计分区 |
| `AI_RATE_LIMIT`                  | 一个时间窗口最多允许的准入次数       |
| `AI_RATE_WINDOW_MS`              | 滚动限流窗口长度                     |
| `AI_MAX_CONCURRENT_CALLS`        | 同一用户、同一操作允许的活跃调用数   |
| `AI_RESERVATION_LEASE_MS`        | 准入后、调用 Provider 前的租约       |
| `AI_PROVIDER_TIMEOUT_MS`         | OpenAI 请求超时                      |
| `AI_PROVIDER_LEASE_MS`           | Provider 已开始后的租约              |
| `AI_DAILY_BUDGET_MICROS`         | 每用户 UTC 日成本预算，单位为微美元  |
| `AI_MAX_TASKS_PER_REQUEST`       | 单次排期最大任务数                   |
| `AI_MAX_TASK_DESCRIPTION_LENGTH` | 任务描述长度上限                     |
| `AI_MAX_TASK_TIME_LENGTH`        | 任务耗时字符串长度上限               |
| `AI_MIN_OUTPUT_TOKENS`           | 最小输出 Token 配额                  |
| `AI_OUTPUT_TOKENS_PER_TASK`      | 每增加一个任务追加的输出 Token       |
| `AI_OUTPUT_TOKEN_OVERHEAD`       | 固定输出 Token 余量                  |
| `AI_MAX_OUTPUT_TOKENS`           | 单次输出 Token 上限                  |
| `AI_MAX_PROMPT_TOKENS`           | Prompt 估算上限                      |
| `AI_TRANSACTION_RETRIES`         | Serializable 事务冲突重试次数        |
| `AI_SETTLEMENT_RETRIES`          | 结算操作重试次数                     |

#### 类型与函数

| 名称                           | 作用                                               |
| ------------------------------ | -------------------------------------------------- |
| `ScheduleRequestTask`          | 应用层接收的任务快照                               |
| `ModelPricing`                 | 一个模型版本的输入、缓存输入和输出价格             |
| `validateScheduleRequest`      | 校验工作时长、任务数、描述、耗时和重复任务名       |
| `hashScheduleRequest`          | 排序任务后生成 SHA-256，请求顺序变化不影响幂等哈希 |
| `calculateCostMicros`          | 用 BigInt 和向上取整计算微美元成本，避免浮点误差   |
| `outputTokenLimitForTaskCount` | 根据任务数动态计算最大输出 Token                   |
| `startOfUtcDay`                | 计算 UTC 日预算周期起点                            |
| `secondsUntil`                 | 计算 Retry-After 秒数                              |
| `isRetryableTransactionError`  | 识别 Prisma 并发冲突和唯一键竞争                   |
| `isCreditExemptSubscription`   | 判断订阅用户是否免产品积分                         |

### 5.2 `domain/aiCall.ts`

AI 调用状态机和记账决策，相当于无状态 Domain Service。

| 名称                          | 作用                                            |
| ----------------------------- | ----------------------------------------------- |
| `AiCallStatus`                | `RESERVED`、`PROVIDER_STARTED` 和三个终态       |
| `AiRecoveryDecision`          | 租约过期后的状态、退款和成本决定                |
| `AiUsageErrorCode`            | 对客户端稳定暴露的业务错误码                    |
| `AiUsageError`                | 携带 HTTP 状态、业务码和 Retry-After 的业务异常 |
| `AiUsageInvariantError`       | 账本状态或金额不可能成立时抛出的内部异常        |
| `AiSettlementAccountingInput` | 成功、安全失败、已计费失败、未知结果四类输入    |
| `AiSettlementAccounting`      | 结算后的终态、成本、退款和错误码                |
| `accountingForSettlement`     | 将 Provider 结果翻译成产品积分和平台成本        |
| `assertMoneyAmount`           | 保证金额是非负、安全且能写入 PostgreSQL Int     |
| `recoveryDecisionFor`         | 区分 Provider 前过期和 Provider 后过期          |

结算语义：

| 结果                        | 调用状态          | 平台成本                  | 产品积分 |
| --------------------------- | ----------------- | ------------------------- | -------- |
| 成功                        | `SUCCEEDED`       | 实际 Token 成本或保守估算 | 扣除     |
| Provider 明确未处理         | `FAILED`          | 0                         | 退回     |
| Provider 已计费但结果不可用 | `FAILED`          | 实际成本                  | 退回     |
| 无法确认 Provider 结果      | `OUTCOME_UNKNOWN` | 预占成本                  | 不退     |

### 5.3 `domain/clientRequestPolicy.ts`

浏览器端 request ID 生命周期规则。

- `shouldRetainAiRequestId`：遇到 `REQUEST_IN_PROGRESS`、
  `SETTLEMENT_UNCERTAIN` 或 `OUTCOME_UNKNOWN` 时保留原 request ID。
- 这样刷新、重试或丢失 HTTP 响应时不会自动生成第二个逻辑请求。

### 5.4 domain 测试

- `aiUsagePolicy.server.test.ts`：哈希、校验、金额、UTC、恢复和结算规则。
- `clientRequestPolicy.server.test.ts`：哪些错误必须保留 request ID。

## 6. application 包

### 6.1 `application/ports.ts`

应用层接口定义。Java 中可以理解为 SPI、DTO 和异常契约。

#### Provider 相关

| 名称                         | 作用                                        |
| ---------------------------- | ------------------------------------------- |
| `ScheduleProviderUsage`      | Prompt、缓存、Completion 和总 Token         |
| `ScheduleProviderMetadata`   | Token + 模型 + Provider 请求/响应 ID + 延迟 |
| `ScheduleProviderResult`     | 结构化排期结果和 Metadata                   |
| `ScheduleProviderQuote`      | 调用前的模型、价格、Token 和预占成本        |
| `PreparedScheduleCall`       | 报价与延迟执行函数 `execute()`              |
| `ScheduleProvider`           | Provider SPI，只声明 `prepare()`            |
| `ProviderFailureDisposition` | 退款、按已报告用量收费、结果未知            |
| `ScheduleProviderErrorCode`  | Provider 层稳定错误码                       |
| `ScheduleProviderError`      | Provider 错误及其成本处理语义               |

`prepare()` 与 `execute()` 被刻意拆开：先得到报价并完成数据库准入，
准入成功后才能执行网络请求。

#### Store 相关

| 名称               | 作用                                                           |
| ------------------ | -------------------------------------------------------------- |
| `AiCallAdmission`  | 新准入或成功结果重放                                           |
| `AiCallSettlement` | 四种结算命令                                                   |
| `AiRecoveryResult` | 过期调用恢复结果                                               |
| `AiUsageStore`     | `admit`、`claimProviderStart`、`settle`、`recoverExpiredBatch` |

#### 遥测相关

| 名称               | 作用                         |
| ------------------ | ---------------------------- |
| `AiTelemetryLevel` | info、warn、error            |
| `AiTelemetryEvent` | 生命周期事件及允许记录的字段 |
| `AiTelemetry`      | 遥测输出接口                 |

### 6.2 `application/generateSchedule.ts`

核心 Application Service，负责顺序，不负责 SQL 和 OpenAI SDK 细节。

#### 主方法

- `generateSchedule`
  1. 校验并哈希请求；
  2. 调用 Provider `prepare` 获取报价；
  3. 调用 Store `admit`；
  4. 命中 replay 时直接返回；
  5. 生成稳定 attempt ID；
  6. 抢占 Provider 调用权；
  7. 调用并校验 Provider；
  8. 计算实际成本；
  9. 重试结算；
  10. 输出遥测并返回结果。

#### 内部函数

| 函数                             | 作用                                          |
| -------------------------------- | --------------------------------------------- |
| `executeAndValidateProviderCall` | 调 Provider、计算延迟、执行 Schema 和业务校验 |
| `settlementForProviderError`     | 将 Provider 失败语义转换为结算命令            |
| `actualCostFor`                  | 优先按 Token 计算，数据缺失时使用预占成本     |
| `settleWithRetry`                | 有限重试数据库结算                            |
| `retryOperation`                 | 通用短退避重试                                |
| `normalizeProviderError`         | 未知异常统一转换成结果未知                    |
| `toUsageError`                   | Provider 错误映射为客户端业务错误             |
| `settlementUncertainError`       | 构造结算无法确认的错误                        |
| `recordSettlementUncertain`      | 输出高优先级结算异常事件                      |
| `recordSafely`                   | 隔离日志故障，日志失败不影响业务结果          |
| `telemetryMetadata`              | 从 Provider Metadata 中挑选允许记录的字段     |
| `defaultSleep`                   | 默认重试等待实现                              |

### 6.3 application 测试

`generateSchedule.server.test.ts` 使用 Fake Store、Fake Provider 和 Fake
Telemetry 验证完整编排，不连接数据库或 OpenAI。

重点覆盖：

- replay 不调用 Provider；
- 失败退款与已计费失败；
- 缓存 Token 计价；
- Token 信息缺失时保守估算；
- 超时进入 `OUTCOME_UNKNOWN`；
- 结算重试不会再次调用 Provider；
- 日志失败不改变业务结果。

## 7. infrastructure 包

### 7.1 `openAiScheduleProvider.server.ts`

服务器端 Composition Adapter：

- 使用 `env.OPENAI_API_KEY` 创建 OpenAI SDK；
- 关闭 SDK 自动重试，避免一次账本准入对应多次隐式调用；
- 设置 Provider 超时；
- 导出可注入应用层的 `openAiScheduleProvider`。

文件名带 `.server.ts`，避免 OpenAI Key 和服务端 SDK 被打包到浏览器。

### 7.2 `openAiScheduleProvider.ts`

OpenAI Chat Completions 的具体适配器。

| 名称                           | 作用                                                     |
| ------------------------------ | -------------------------------------------------------- |
| `OPENAI_SCHEDULE_MODEL`        | 固定模型版本，避免模型别名漂移                           |
| `OPENAI_SCHEDULE_PRICING`      | 与模型版本对应的价格快照                                 |
| `OpenAiClientLike`             | SDK 的最小接口，方便测试注入 Fake Client                 |
| `createOpenAiScheduleProvider` | 创建符合 `ScheduleProvider` 的适配器                     |
| `buildMessages`                | 构造 System/User Prompt                                  |
| `buildTools`                   | 构造强制的 `parseTodaysSchedule` Function Calling Schema |
| `metadataFrom`                 | 提取 Token、模型、请求 ID、响应 ID                       |
| `normalizeOpenAiError`         | 将 SDK 异常归类为退款、收费或未知                        |
| `isTimeoutError`               | 识别连接超时                                             |
| `isSafeProviderRejection`      | 判断 Provider 是否明确未处理请求                         |
| `metadataFromError`            | 从错误中提取安全的关联信息                               |
| `providerStatus`               | 读取 Provider HTTP 状态                                  |
| `providerRetryAfterSeconds`    | 解析 Retry-After                                         |
| `numericHeader`、`headerValue` | 安全读取响应头                                           |
| `stringProperty`、`isRecord`   | 对未知 SDK 错误做类型保护                                |

真正的 OpenAI 调用发生在：

```ts
client.chat.completions.create(...)
```

返回结果必须包含 `parseTodaysSchedule` 的工具调用参数，之后再由 Zod
解析。没有工具结果或 JSON 不合法时，按“Provider 已产生用量但结果不可用”
结算。

### 7.3 `prismaAiUsageStore.ts`

唯一有状态的核心类：

```ts
class PrismaAiUsageStore implements AiUsageStore
```

可以理解为 Repository + Unit of Work + 事务并发策略。

#### 公共方法

| 方法                  | 作用                                                             |
| --------------------- | ---------------------------------------------------------------- |
| 构造函数              | 注入 PrismaClient                                                |
| `admit`               | 在 Serializable 事务中完成恢复、幂等、限流、并发、积分和预算预占 |
| `claimProviderStart`  | 条件更新 `RESERVED -> PROVIDER_STARTED`，绑定 attempt ID         |
| `settle`              | 原子更新调用、预算、积分和成功响应；支持相同结算重试             |
| `recoverExpiredBatch` | 批量扫描并恢复过期活跃调用                                       |
| `runSerializable`     | 执行 Serializable 事务并重试可恢复冲突                           |

#### `admit` 的事务内容

1. 使用数据库时间。
2. 恢复同用户、同操作的过期调用。
3. 查询 `(userId, operation, requestId)`。
4. 相同 Hash 的成功记录直接 replay。
5. 不同 Hash 抛幂等冲突。
6. 校验用户、限流和活跃调用。
7. 创建或更新当天 `AiBudget`。
8. 检查 `spent + reserved + quote <= limit`。
9. 非订阅用户使用条件更新预扣积分。
10. 增加预算预占并创建 `RESERVED` 调用。

#### 内部函数

| 函数                             | 作用                                             |
| -------------------------------- | ------------------------------------------------ |
| `enforceRateLimit`               | 统计滚动窗口内已准入调用并返回 Retry-After       |
| `enforceConcurrencyLimit`        | 拒绝未过期的并发活跃调用                         |
| `recoverExpiredForUser`          | 新请求准入前就地恢复过期调用                     |
| `recoverCall`                    | 根据状态执行退款或保守收费                       |
| `replayOrConflict`               | 决定重放、执行中、失败、未知或幂等冲突           |
| `providerMetadata`               | 将结算 Metadata 映射到数据库字段                 |
| `isTerminalStatus`               | 判断是否已经终态                                 |
| `isEquivalentTerminalSettlement` | 判断重复结算是否完全等价                         |
| `databaseNow`                    | 使用 PostgreSQL `CURRENT_TIMESTAMP` 作为统一时钟 |

这里使用 Serializable 不是数据库全局设置，而是只针对这些关键事务。
网络调用不在事务内。

### 7.4 `structuredAiTelemetry.ts`

结构化日志适配器：

- `structuredAiTelemetry.record`：输出 JSON 日志；
- 用调用 ID 作为 `traceId`；
- 对用户 ID 做 SHA-256 截断哈希；
- 不记录 Prompt、任务正文或 API Key；
- 根据事件级别调用 `console.info/warn/error`；
- `recordRecoveryTelemetry`：为恢复任务补充事件名和级别。

这里的 `traceId` 是日志关联 ID，不是 OpenTelemetry 分布式 Trace。

### 7.5 `testDatabaseSafety.ts`

只用于集成测试：

- 数据库名必须是 `test` 或以 `_test`、`-test` 结尾；
- 必须设置显式的 reset 确认变量；
- 防止测试误清开发、预发或生产数据库。

### 7.6 infrastructure 测试

| 文件                                            | 验证内容                                           |
| ----------------------------------------------- | -------------------------------------------------- |
| `openAiScheduleProvider.server.test.ts`         | 报价、Function Calling、Metadata 和错误归类        |
| `prismaAiUsageStore.integration.server.test.ts` | 真实 PostgreSQL 事务、竞态、预算、积分、幂等和恢复 |
| `structuredAiTelemetry.server.test.ts`          | 日志关联、隐私脱敏和事件级别                       |
| `testDatabaseSafety.server.test.ts`             | 测试库命名和 reset 确认保护                        |

## 8. ai-usage 根目录

### 8.1 `adminTypes.ts`

Admin 查询的共享 DTO：

| 名称                                 | 作用                                  |
| ------------------------------------ | ------------------------------------- |
| `AI_USAGE_PERIODS` / `AiUsagePeriod` | Today、7 天、30 天                    |
| `AI_CALL_STATUSES` / `AiCallStatus`  | 前后端共享状态集合                    |
| `AdminAiUsageInput`                  | 分页、周期、状态、操作和搜索条件      |
| `AdminAiUsageSummary`                | 调用数、成功率、Token、延迟和预算汇总 |
| `AdminAiCallRow`                     | 一行账本详情，排除 Prompt 和响应正文  |
| `AdminAiUsageOutput`                 | 汇总、调用列表、操作列表和分页信息    |

### 8.2 `adminOperations.ts`

Admin Query 的服务端实现。

- `getAdminAiUsage`：Wasp Query 入口，先验证登录和管理员权限。
- `loadAdminAiUsage`：并行执行状态聚合、Token/延迟聚合、预算聚合、
  分页查询、总数和操作列表查询。
- `periodStart`：按 UTC 计算 Today、7 天、30 天起点。
- `containsInsensitive`：构造 Prisma 大小写不敏感搜索条件。
- `toAdminCallRow`：将 Date 转 ISO 字符串并限制输出字段。

汇总使用整个时间范围，表格筛选只影响列表，因此搜索某个用户不会改变顶部
全局汇总。

### 8.3 文档文件

| 文件                       | 作用                                                |
| -------------------------- | --------------------------------------------------- |
| `README.md`                | 模块入口、边界和权威信息来源                        |
| `AGENTS.md`                | AI 工具修改代码时的上下文与交接约束                 |
| `docs/CONTEXT.md`          | 当前范围、不变量、限制和后续事项                    |
| `docs/ARCHITECTURE.md`     | 调用链、状态机、事务和记账语义                      |
| `docs/DECISIONS.md`        | 为什么选 PostgreSQL、同步 Provider、DDD-lite 等 ADR |
| `docs/RUNBOOK.md`          | 日志事件、SQL 排查和事故处理                        |
| `docs/TESTING.md`          | 测试分层、数据库安全和验证命令                      |
| `docs/CODE_GUIDE.zh-CN.md` | 当前这份逐文件中文阅读指南                          |

`documentation.server.test.ts` 会检查关键状态、事件和文档索引是否同步，
避免代码修改后文档静默过期。

## 9. Wasp 入口与业务接入

### 9.1 `operations.ts`

Wasp Action/Query，相当于 Controller 和 Composition Root。

#### AI 入口

- `generateGptResponse`
  - 检查登录；
  - 校验 `hours` 和 UUID `requestId`；
  - 只读取有限数量的任务字段；
  - 注入 `PrismaAiUsageStore`、OpenAI Provider 和 Telemetry；
  - 调用 `generateSchedule`；
  - 将 `AiUsageError` 映射为 Wasp `HttpError`。

#### 原有任务 CRUD

- `createTask`：新增当前用户任务；
- `updateTask`：更新完成状态和预计耗时；
- `deleteTask`：删除当前用户任务；
- `getAllTasksByUser`：查询当前用户任务；
- `getGptResponses`：查询当前用户历史排期结果。

`operations.server.test.ts` 验证认证、任务读取边界和 HTTP 错误 Metadata。

### 9.2 `schedule.ts`

AI 输出的领域 Schema：

| 名称                                            | 作用                                             |
| ----------------------------------------------- | ------------------------------------------------ |
| `TaskPriority` / `taskPrioritySchema`           | low、medium、high                                |
| `Task` / `taskSchema`                           | 排期主任务名称和优先级                           |
| `TaskItem` / `taskItemSchema`                   | 子任务名称、耗时和所属任务                       |
| `GeneratedSchedule` / `generatedScheduleSchema` | 完整结构化排期                                   |
| `validateScheduleAgainstRequest`                | 校验任务集合、引用、每任务至少三个子任务和总时长 |
| `normalizeTaskName`                             | 比较任务名称时统一大小写和空格                   |

Zod 只保证 JSON 形状，`validateScheduleAgainstRequest` 负责跨字段业务规则。

### 9.3 `recoverStaleAiCalls.ts`

PgBoss 定时任务入口：

- 每批最多恢复 100 条过期调用；
- 调用与在线准入相同的 Store 恢复逻辑；
- 每条恢复结果输出结构化事件；
- Provider 后过期使用 error，Provider 前过期使用 warn。

### 9.4 `demo-ai-app.wasp.ts`

Wasp 模块声明：

- 注册 `/demo-app`；
- 注册任务和历史结果 Query；
- 注册 `generateGptResponse` Action；
- 注册 `getAdminAiUsage` Query；
- 声明 Action 可访问的实体；
- 使用 PgBoss 每分钟运行一次恢复 Job。

### 9.5 `DemoAppPage.tsx`

用户排期页面。

- `DemoAppPage`：页面外壳。
- `NewTaskForm`：任务录入、工作时长和生成按钮的主要状态容器。
- `handleGeneratePlan`：生成或复用 request ID，调用 Action，处理 402/409/429
  和 Provider 错误。
- `getHttpErrorDetails`：从 Wasp HTTP 错误中提取状态、业务码和 Retry-After。
- `Todo`：任务勾选、耗时编辑和删除。
- `Schedule`、`TaskCard`、`TaskCardItem`：渲染结构化排期。

request ID 存在 `sessionStorage` 中。成功或明确终态失败后清理；执行中、结算
不确定和 Provider 结果未知时继续保留。

## 10. Admin 页面

### 10.1 `AiUsageDashboardPage.tsx`

页面容器：

- 保存周期、状态、操作、搜索、分页和选中调用；
- 搜索输入使用 300ms debounce；
- 调用 `getAdminAiUsage`；
- 渲染汇总、预算、筛选、表格和详情抽屉；
- `CompactMetric` 显示紧凑指标；
- `BudgetBar` 显示预算使用比例；
- `EMPTY_SUMMARY` 保证加载期间布局稳定。

### 10.2 `AiUsageSummary.tsx`

展示五个汇总指标：

- 已准入调用；
- 终态成功率；
- Provider 已花费成本；
- 仍在预占的成本；
- 结果未知数量。

### 10.3 `AiCallTable.tsx`

展示分页账本：

- 时间和调用 ID；
- 用户；
- 状态和错误码；
- 操作和模型；
- 实际/估算成本；
- Token、延迟；
- 上一页、下一页和详情按钮。

### 10.4 `AiCallDetailSheet.tsx`

右侧详情抽屉：

- `AiCallDetailSheet`：控制打开和关闭；
- `AiCallDetails`：组装生命周期、记账、Provider 和关联信息；
- `DetailSection`：详情分组；
- `DetailGrid`：键值网格；
- `CopyValue`：复制 Call/Request/Attempt/Provider ID；
- `StatusBadge`：统一状态颜色和标签。

页面显示的是根据数据库时间字段推导的生命周期，不是完整 Trace。

### 10.5 `formatters.ts`

纯展示工具：

- `STATUS_LABELS`：状态文案；
- `formatUsdMicros`：微美元转 USD；
- `formatNumber`：整数格式化；
- `formatPercent`：百分比；
- `formatDuration`：毫秒/秒；
- `formatDateTime`：时间；
- `shortId`：缩短长 ID。

### 10.6 Admin 路由接入

- `admin/admin.wasp.ts`：注册 `/admin/ai-usage`。
- `admin/layout/Sidebar.tsx`：在 Admin 菜单增加 AI Usage 入口。

## 11. 数据库模型

### 11.1 `AiCall`

一次逻辑 AI 调用的账本。

| 字段组   | 字段                                                 | 含义                         |
| -------- | ---------------------------------------------------- | ---------------------------- |
| 所有权   | `userId`、`operation`、`requestId`、`requestHash`    | 用户、业务、幂等键和输入摘要 |
| 状态     | `status`、`providerAttemptId`、时间字段              | 生命周期和执行权             |
| 产品积分 | `creditReserved`、`creditCharged`                    | 是否预占、最终是否消费       |
| 预算     | `budgetId`、`reservedCostMicros`、`actualCostMicros` | 预估和实际平台成本           |
| 价格快照 | 三种 Token 单价、`pricingVersion`                    | 保证历史成本可解释           |
| Provider | 模型、请求/响应 ID、Token、延迟                      | 关联与成本证据               |
| 异常     | `errorCode`、`costEstimated`、`costOverrunMicros`    | 失败和估算状态               |

唯一键 `(userId, operation, requestId)` 是幂等最终防线。

### 11.2 `AiBudget`

用户一个 UTC 日的 Provider 成本桶：

- `limitMicros`：预算上限；
- `reservedMicros`：活跃请求预占；
- `spentMicros`：终态调用实际或保守成本；
- 唯一键 `(userId, periodStart)`。

### 11.3 `GptResponse`

增加可选唯一 `aiCallId`，成功结算时将业务结果与调用账本一对一关联。
因此相同请求可以从数据库重放原结果。

### 11.4 `User`

增加 `aiCalls` 和 `aiBudgets` 关系；原有 `credits` 继续作为产品积分。

### 11.5 迁移与派生应用

- `schema.prisma` 是模板 Schema。
- `opensaas-sh/app_diff/migrations/.../migration.sql.diff` 将等价迁移应用到
  派生的 opensaas.sh 应用。
- `opensaas-sh/app_diff/package*.diff` 同步测试脚本和依赖差异。

## 12. 状态机

```text
RESERVED
  ├─ 抢占成功 ───────────────> PROVIDER_STARTED
  └─ Provider 前租约过期 ────> FAILED

PROVIDER_STARTED
  ├─ 有效结果 ───────────────> SUCCEEDED
  ├─ 明确失败/非法结果 ──────> FAILED
  └─ 超时/租约过期/结果不明 ─> OUTCOME_UNKNOWN
```

三个终态都不能再次变更：

- `SUCCEEDED`：可以重放业务结果；
- `FAILED`：必须使用新 request ID 才能重新发起逻辑请求；
- `OUTCOME_UNKNOWN`：禁止自动重试，先人工核对 Provider。

## 13. 测试文件总表

| 测试文件                                                       | 层级          | 主要证明                       |
| -------------------------------------------------------------- | ------------- | ------------------------------ |
| `domain/aiUsagePolicy.server.test.ts`                          | Domain        | 哈希、金额、UTC、结算和恢复    |
| `domain/clientRequestPolicy.server.test.ts`                    | Client policy | request ID 生命周期            |
| `application/generateSchedule.server.test.ts`                  | Application   | 完整编排和错误窗口             |
| `infrastructure/openAiScheduleProvider.server.test.ts`         | Provider      | OpenAI 请求和错误归类          |
| `infrastructure/prismaAiUsageStore.integration.server.test.ts` | Persistence   | 真实 PostgreSQL 并发和原子性   |
| `infrastructure/structuredAiTelemetry.server.test.ts`          | Telemetry     | 脱敏和事件级别                 |
| `infrastructure/testDatabaseSafety.server.test.ts`             | Test safety   | 禁止误清非测试库               |
| `adminOperations.server.test.ts`                               | Admin Query   | 权限、聚合、分页和隐私字段     |
| `../operations.server.test.ts`                                 | Wasp boundary | 认证、任务边界和 HTTP Metadata |
| `documentation.server.test.ts`                                 | Documentation | 状态、事件和文档契约           |

`vitest.server.config.ts`：

- 只运行 `src/**/*.server.test.ts`；
- 使用 Node 环境；
- 禁止文件并行，避免真实数据库测试互相清表。

## 14. 推荐阅读顺序

### 第一遍：理解业务主链路

1. `operations.ts` 的 `generateGptResponse`
2. `application/generateSchedule.ts`
3. `application/ports.ts`
4. `domain/aiCall.ts`
5. `domain/aiUsagePolicy.ts`

目标：能口述一次请求从浏览器到结算的完整过程。

### 第二遍：理解并发与故障

1. `schema.prisma` 的 `AiCall`、`AiBudget`
2. `infrastructure/prismaAiUsageStore.ts`
3. `prismaAiUsageStore.integration.server.test.ts`
4. `recoverStaleAiCalls.ts`

目标：能解释 Serializable、条件更新、租约和幂等结算。

### 第三遍：理解 OpenAI 与成本

1. `openAiScheduleProvider.server.ts`
2. `openAiScheduleProvider.ts`
3. `schedule.ts`
4. Provider 测试

目标：能解释报价为何先于调用、为什么关闭 SDK 重试、为什么超时不能自动退款。

### 第四遍：理解展示与运维

1. `adminOperations.ts`
2. Admin 页面五个文件
3. `structuredAiTelemetry.ts`
4. `RUNBOOK.md`

目标：知道系统能看见什么、看不见什么，以及出现未知结果时如何排查。

## 15. 面试时必须能回答的问题

1. 为什么不直接在 OpenAI 成功后扣积分？
2. 为什么不把 OpenAI 请求放进 Serializable 事务？
3. 为什么不用 Redis 做第一版限流？
4. request ID、request Hash、call ID、attempt ID 分别解决什么问题？
5. 为什么 `RESERVED` 和 `PROVIDER_STARTED` 必须是两个状态？
6. 为什么 Provider 超时不能一律退款？
7. 为什么产品积分和 Provider 美元成本要分开记账？
8. Serializable 冲突为什么必须重试整个事务？
9. 为什么成功响应要和账本在同一个事务中落库？
10. 当前日志为什么不算真正的分布式 Trace？
11. 什么时候才值得改成 Redis、MQ 或异步 Worker？
12. 当前方案还缺少哪些生产能力？

最后一个问题的答案应包括：

- 全局 Provider 预算和熔断；
- `OUTCOME_UNKNOWN` 自动对账；
- Metrics、告警和 OpenTelemetry；
- 可审计的人工调整账本；
- 真实 Provider E2E；
- 更高流量下的限流与存储扩展方案。
