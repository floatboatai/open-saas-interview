# AI 成本与滥用控制 PRD

- 版本：v0.5
- 状态：第三轮技术设计稿（异常恢复、数据库保护与跨节点配置合同已补齐）
- 选题：AI 成本与滥用控制（中高级）
- 目标项目：`floatboatai/open-saas-interview`
- 目标范围：现有 AI Scheduler 的 `generateGptResponse` 操作

## 1. 选题与范围

本 PR 选择以下考题方向：

> 为 AI 操作接入额度、限流与调用日志，防重复调用和并发绕过。

本次只接入仓库当前真实调用 OpenAI 的 `generateGptResponse` action，完成一条端到端治理链路。守门逻辑应设计为可复用服务，但本 PR 不同时新增其他 AI 产品功能。

本期不包含：

- HTML 动画生成；
- Prompt 优化器；
- 支付系统重构；
- Provider 最终账单结算；
- Redis 分布式限流平台；
- 通用 AI Gateway；
- OpenAI 账单同步。

## 2. 背景与现状证据

以下结论基于上游 `HEAD=22c2013`。

### 2.1 已有额度机制

用户模型已有 `credits` 字段，默认值为 3：[`schema.prisma`](../template/app/schema.prisma#L23)。

现有 E2E 将业务规则定义为前三次生成成功、第四次返回 402：[`demoAppTests.spec.ts`](../template/e2e-tests/tests/demoAppTests.spec.ts#L13)。

### 2.2 额度检查晚于 Provider 调用

当前执行顺序为：

1. 查询任务；
2. 调用 OpenAI；
3. 检查 credits；
4. 保存响应并扣额度。

OpenAI 调用发生在 [`operations.ts`](../template/app/src/demo-ai-app/operations.ts#L50)，credits 检查发生在同一文件的后续逻辑中：[`operations.ts`](../template/app/src/demo-ai-app/operations.ts#L68)。

因此，余额为 0 的请求虽然最终返回 402，但此前可能已经产生 Provider 调用成本。现有 E2E 只断言 HTTP 402，没有断言 OpenAI 未被调用。

### 2.3 并发请求可能绕过余额判断

当前额度判断使用请求开始时读取到的 `context.user.credits`。两个并发请求可能同时看到 `credits=1`，随后都调用 OpenAI 并扣减余额。

当前缺少：

- 用户级数据库串行化；
- 带 `credits > 0` 条件的原子额度预留；
- 并发额度测试；
- `credits >= 0` 数据库约束。

### 2.4 没有幂等合同

当前生成 action 的输入只有 `hours`，没有幂等键、请求指纹、重复检测、结果重放或进行中状态。

用户双击、多标签页、客户端超时重试或代理重放，都可能产生多次 Provider 调用和多次扣费。

### 2.5 没有服务端限流

前端 loading/disabled 只能约束当前浏览器组件，不能防止多标签页、直接 action 调用、脚本、多设备或网络重试。

仓库当前没有用户级或全局并发上限、短时间窗口限流、每日 Provider dispatch 上限以及紧急暂停开关。

### 2.6 调用日志不完整

当前 `GptResponse` 只记录用户、响应内容和时间，没有记录操作类型、幂等键、状态、拒绝原因、模型、Provider Request ID、token、额度变化、错误码和调用耗时。

系统无法可靠回答某个用户为什么被扣费、是否发生重复调用，以及 Provider 调用是否真的发生。

### 2.7 单次调用成本没有上界

任务描述当前只校验非空：[`operations.ts`](../template/app/src/demo-ai-app/operations.ts#L108)。生成时会读取用户的全部任务，而任务数量、单条长度、总输入长度和最大输出 token 都没有明确上限。

当前 OpenAI 请求也没有配置输出 token 上限：[`operations.ts`](../template/app/src/demo-ai-app/operations.ts#L252)。

## 3. 产品目标与证明范围

### 3.1 核心目标

- 无额度请求不得调用 OpenAI；
- 对同一用户、操作和幂等键，最多启动一次 Provider 调用；
- 相同幂等键不能用于不同请求内容；
- 并发请求不能让 credits 变成负数；
- 订阅用户仍受到用户级和全局滥用保护；
- 每个唯一 AI 调用具有状态摘要，attempt 限额内的已认证入口尝试具有逐条日志；
- 崩溃后的额度、in-flight 和调用状态能够收敛；
- 单次输入和输出成本存在明确上界。

服务端不声称能够识别使用不同幂等键提交的两个语义相同自然语言意图。不同幂等键视为不同用户意图。

### 3.2 成功指标

| 指标                                           |                                   目标 |
| ---------------------------------------------- | -------------------------------------: |
| 无额度请求产生的 Provider 调用                 |                                      0 |
| 相同用户、操作和幂等键产生的 Provider 调用     |                              最多 1 次 |
| 相同 key、不同请求内容产生的 Provider 调用     |                                      0 |
| credits 小于 0                                 |                            永远为 0 次 |
| 被限流请求产生的 Provider 调用                 |                                      0 |
| 并发准入突破配置的 dispatch 上限               |                                      0 |
| terminal status 与 credit 状态分裂             |                                      0 |
| 唯一调用状态摘要覆盖率                         |                                   100% |
| attempt 限额内且成功进入持久化边界的日志覆盖率 |                                   100% |
| attempt 超限后的逐条日志覆盖率                 |                               不做承诺 |
| 过期 RUNNING                                   | 自动转为 OUTCOME_UNKNOWN，绝不自动重调 |

## 4. 核心概念与统计口径

### 4.1 用户 credits

credits 是产品权益：

- 非订阅用户调用前预留；
- 成功后转为消费；
- Provider 明确失败、输出非法或结果未知时可以退款；
- 退款不代表 Provider 没有产生成本。

### 4.2 用户请求尝试

一次客户端或代理请求就是一次 attempt，包括：

- 首次请求；
- 幂等重试；
- 重复请求；
- 被额度、限流或暂停策略拒绝的请求。

attempt 用于分析重试和滥用行为，不等于 Provider 调用。逐条 attempt 只覆盖用户级入口限额以内、且成功进入持久化准入边界的请求。超过 attempt 限额的流量不再逐条写日志，只写入或更新有界的 suppression bucket；P0 不声称能够抵御网络层或数据库层 DDoS。

### 4.3 Provider dispatch

当服务端在数据库中提交 `RUNNING` 和 `providerDispatchStartedAt`、并准备立即发起 OpenAI 请求时，产生一次 Provider dispatch attempt。

Provider dispatch attempt 是保守的成本保护统计事实，不等同于“Provider 已收到请求”或“已产生账单”：

- `SUCCEEDED`、`FAILED` 和 `OUTCOME_UNKNOWN` 都计数；
- 用户 credit 退款不回退 dispatch 次数；
- 幂等重放、额度拒绝和限流拒绝不产生 dispatch。
- 进程可能在提交 `RUNNING` 后、真正发送网络请求前崩溃，因此 dispatch 计数允许安全高估，不允许低估已授权的外部调用。

### 4.4 幂等 payload

`idempotencyPayload` 只包含客户端在首次请求和网络重试中能够稳定重传的业务参数：

```text
operation = "generateGptResponse"
hours
```

服务端对该 payload 使用固定 canonical serializer，并计算 `idempotencyPayloadHash`。任务、Prompt、tool schema、模型、timeout 和 retry 配置不得进入该 hash，否则客户端在服务端状态变化后无法使用原 key 恢复结果。

### 4.5 不可变执行快照

仅当相同 key 的 invocation 不存在时，服务端才读取并规范化本次实际要发送给 Provider 的执行快照。

快照至少包含：

```text
operation
operationVersion
hours
按稳定规则排序后的任务列表
promptTemplateVersion
toolSchemaVersion
provider
model
temperature
maxTokens
providerTimeoutMs
providerMaxRetries
```

服务端为该快照计算 `executionSnapshotHash`。计算后，Provider 必须使用同一份内存快照，不能重新查询一份可能已变化的任务数据。

任务按 `createdAt ASC, id ASC` 排序，快照只使用显式字段并采用固定属性顺序序列化；不直接对 ORM 返回对象做 `JSON.stringify`。P0 对 canonical serializer 做 golden test，避免字段顺序或隐式字段变化导致 hash 漂移。

## 5. 功能与业务规则

### 5.1 鉴权与基础参数校验

- 只允许已登录用户调用；
- `hours` 必须为 1–24 的整数；
- idempotency key 必须是合法 UUID；
- 任务数量、description、time、总字符数和序列化字节数必须在硬上限内；
- 基础参数失败时不得创建 Provider dispatch 或扣 credit。

通过鉴权与 `hours`、idempotency key 语法校验后，先进入 attempt 级流量保护：

- 限额以内：必须先持久化 `AiInvocationAttempt` 才能继续；attempt 写入失败时整次请求失败；
- 超过限额：返回 429，不创建逐条 attempt，不读取任务、不扣 credit、不创建 invocation、不调用 Provider；
- suppression bucket 更新是可观测性增强，不是业务正确性的前置条件。

### 5.2 双 hash 幂等合同

客户端在一次新的用户意图开始时生成 UUID `idempotencyKey`。同一次意图的网络重试必须复用原 key；busy、credit、attempt/dispatch 限流、并发、operation disabled、输入超限且尚未创建 invocation 时也保留原 key。只有用户明确发起新的生成，客户端才能生成新 key。

服务端使用专用密钥分别计算：

```text
idempotencyPayloadHash = HMAC-SHA256(canonicalIdempotencyPayload)
executionSnapshotHash  = HMAC-SHA256(canonicalExecutionSnapshot)
```

配置要求：

```text
AI_REQUEST_HASH_SECRET = strict Base64, decoded length >= 32 bytes
AI_REQUEST_HASH_KEY_ID = non-empty versioned identifier
idempotencyHashVersion = 1
executionSnapshotHashVersion = 1
```

该密钥不能复用 OpenAI API Key，必须由 CSPRNG/Secret Manager 生成，不能用环境变量字符串字符数或运行时 Shannon entropy 评分替代来源要求；所有应用实例和 P0 invocation 生命周期内必须保持一致。P0 不实现在线密钥轮换，但数据模型保存 hash version 与 key ID；未来轮换必须按 version/key ID 保留旧密钥读取能力，不能直接替换后让历史 key 全部冲突。

处理顺序：

1. 校验 `hours` 和 idempotency key，生成 `idempotencyPayloadHash`；
2. 通过 attempt 级限流并写入逐条 attempt；
3. 先按 `(userId, operation, idempotencyKey)` 查询 invocation；
4. 已存在时只比较 `idempotencyPayloadHash`，直接重放、返回状态或报告冲突，不读取当前任务；
5. 不存在时才读取任务、冻结执行快照并计算 `executionSnapshotHash`；
6. 进入准入事务并取得数据库锁后再次查询同 key，关闭并发竞态窗口；
7. Provider 只能使用这次冻结的执行快照。

同一用户、操作和幂等键的处理规则：

| 已有 invocation   | payload hash | 行为                                          |
| ----------------- | ------------ | --------------------------------------------- |
| 不存在            | 任意         | 读取并冻结执行快照，继续额度和限流判断        |
| 存在              | 不同         | 409 `IDEMPOTENCY_KEY_REUSED`，不调用 Provider |
| `RUNNING`         | 相同         | 409 `AI_REQUEST_IN_PROGRESS`，返回查询信息    |
| `SUCCEEDED`       | 相同         | 返回已保存结果，不调用 Provider、不扣费       |
| `FAILED`          | 相同         | 返回原终态；新生成必须使用新 key              |
| `OUTCOME_UNKNOWN` | 相同         | 返回未知终态，绝不自动重调 Provider           |

同 key 重试期间，即使任务、Prompt、模型、timeout 或 retry 配置已经变化，也必须依据首次保存的 invocation 返回原状态或结果；这些变化只反映在下一次使用新 key 创建的 execution snapshot 中。

### 5.3 用户级并发、短窗和每日限制

初始配置：

```text
AI_MAX_IN_FLIGHT_PER_USER = 1
AI_MAX_ATTEMPTS_PER_MINUTE_PER_USER = 30
AI_MAX_DISPATCHES_PER_MINUTE_PER_USER = 3
AI_MAX_DISPATCHES_PER_UTC_DAY_PER_USER = 20
```

这些值必须配置化。

统计口径：

- in-flight 状态：`RUNNING`；
- 终态和 `OUTCOME_UNKNOWN` 不占用 in-flight；
- attempt 短窗采用滑动 60 秒窗口，统计已保存的逐条 `AiInvocationAttempt`；
- attempt 超限请求不进入 dispatch 限流、幂等查询和任务读取，只返回 429；
- dispatch 短窗采用滑动 60 秒窗口；
- 短窗和每日额度按 `providerDispatchStartedAt` 统计；
- 每日窗口使用 UTC 自然日；
- 已记录 dispatch attempt 的 `RUNNING`、`FAILED`、`SUCCEEDED`、`OUTCOME_UNKNOWN` 都计入；
- 幂等重放和被拒绝请求不递增 Provider dispatch 额度，但会消耗 attempt 限额；
- 分钟 `retryAfterMs` 使用数据库时间和窗口内最早一条仍有效记录计算；每日额度使用下一个 UTC 日界线计算；
- dispatch 限额检查、credit 预留、`RUNNING` invocation 创建和 `providerDispatchStartedAt` 写入必须在同一个准入事务内完成，不能先创建不可计数的中间状态再于事务外补记 dispatch。

### 5.4 订阅与额度

沿用当前仓库订阅语义：

- `Active`：不扣 credit；
- `CancelAtPeriodEnd`：不扣 credit；
- `PastDue`、`Deleted` 和空值：需要 credit。

所有订阅状态默认受到相同的用户级和全局速率限制。

非订阅用户的额度规则：

- Provider 调用前，使用带 `credits > 0` 条件的数据库原子更新预留 1 credit；
- 预留失败时返回 402，Provider 调用数必须为 0；
- 调用成功时额度状态转为 `CONSUMED`；
- Provider 明确失败时幂等退款；
- Provider 发送前的本地确定性失败幂等退款，但已提交的 dispatch attempt 计数不回退；
- Provider 有响应但输出无法通过业务 schema 校验时，错误码为 `PROVIDER_OUTPUT_INVALID`，退还用户 credit；这是用户体验补偿，不代表 Provider 未产生成本，dispatch 次数和可获得的 token 用量仍保留；
- Provider 结果未知时退还用户 credit，但 Provider dispatch 和每日成本保护计数不回退；
- 所有退款使用条件更新，最多成功一次。

### 5.5 全局保护与部署级启停

P0 增加：

```text
AI_OPERATIONS_ENABLED = true
AI_MAX_GLOBAL_IN_FLIGHT = 10
```

- `AI_OPERATIONS_ENABLED` 是部署级节点配置，不称为实时全局 kill switch；配置为 false 的节点拒绝新 AI 请求且不调用 Provider；
- 全局 in-flight 必须通过数据库共享状态计算，不能使用进程内计数；
- invocation admission 固定使用 `user -> global` advisory lock 顺序，所有调用路径必须一致；
- 多实例一致的数据库 `AiControlState`、运行时管理员动态暂停、全局 token 预算和金额预算放入 P1。

跨节点关键配置必须形成非敏感 `configFingerprint`。canonical tuple 至少包含 operation/Prompt/tool schema 版本、Provider/model/生成参数、输入输出上限、attempt/dispatch/in-flight 限额、timeout/retry、lease/reaper、credit policy version、`AI_REQUEST_HASH_KEY_ID` 和：

```text
secretProof = HMAC-SHA256(decodedSecret, "ai-config-secret-proof-v1")
```

fingerprint 不包含 secret 明文，且有意排除 `AI_OPERATIONS_ENABLED` 以支持 disabled canary。部署配置提供 `AI_EXPECTED_CONFIG_FINGERPRINT`；缺失或不一致时 readiness=false，节点不得进入活动流量池。内部 readiness/部署证据至少记录 build SHA、fingerprint、key ID 和 enabled 状态。除故意关闭的 canary 外，活动节点必须同 build SHA/fingerprint/key ID；配置变更必须建立新的同质流量池。每个 invocation 保存 `configFingerprint/requestHashKeyId`。

### 5.6 单次请求成本上界

P0 默认硬限制：

```text
hours: 1–24 integer
tasksPerGeneration: 1–10
maxTaskDescriptionCharacters: 500
maxTaskTimeCharacters: 32
maxTotalTaskFieldCharacters: 5,320
maxCanonicalRequestUtf8Bytes: 16,384
maxCompletionTokens: 2,000
providerTimeoutMs: 45,000
providerMaxRetries: 0
```

这些值应集中配置并有边界测试。

按当前代码的真实写入字段补充入口约束：`createTask` 只给 `description` schema 增加 `<=500`；`updateTask` 只给 `time` schema 增加 `<=32`，`isDone` 保持 boolean。未来开放 description 更新时再给对应 update schema 增加相同上限；历史超限 Task 不截断，生成时由两阶段有界预检拒绝。

生成时不能先把全部 Task 正文读入 Node 再检查。P0 在一个有 statement timeout 的 `REPEATABLE READ` 短事务内：先按 `(userId, createdAt, id)` 稳定排序，只取 `maxTasks + 1`（即 11）条 ID/时间和数据库计算的字符/字节长度；任一上限失败即返回 422；全部通过后才在同一 snapshot 按已选 ID 读取最多 10 条正文。Node 再按 Unicode code point 和 UTF-8 bytes 复检并冻结数组；后续 admission 与 Provider 调用不得重新查询 Task。

模型规则：

- P0 保持仓库现有模型，避免在成本控制 PR 中同时进行模型迁移；
- 客户端不能传入任意模型；
- 服务端只允许当前固定模型；
- system prompt 和 tool schema 固定并版本化；
- 当前 Chat Completions 模型使用 SDK 对应的输出上限字段承载 `maxCompletionTokens`，实现时由类型检查确认具体 wire 参数；
- OpenAI SDK P0 显式设置 `maxRetries: 0`，不使用 SDK 默认重试；每个 dispatch attempt 最多发起一次 HTTP 请求；
- 45 秒 timeout 是单次 HTTP 请求总超时，而不是每次重试超时；
- Provider 返回后保存实际 input、output 和 total token 用量。

`inputTokens`、`outputTokens`、`totalTokens` 和 `providerRequestId` 都允许为空。为空表示 Provider 未返回可验证数据，不得解释为 0 token 或未产生成本。若 SDK 支持响应头读取，使用响应的 `x-request-id` 填充 `providerRequestId`。

P0 不计算货币金额。精细金额估算需要 `provider`、`currency`、`pricingVersion`、`calculatedAt` 和 Decimal 金额，整体放入 P1。

### 5.7 单次状态查询

新增：

```text
getAiInvocationStatus({ invocationId })
```

权限：

- 普通用户只能查询自己的 invocation；
- 管理员可以查询全部；
- 不存在或无权访问统一返回 404，避免资源枚举。

响应结构：

```json
{
  "invocationId": "uuid",
  "idempotencyKey": "uuid",
  "status": "RUNNING",
  "retryAfterMs": 3000,
  "responseId": null,
  "errorCode": null,
  "createdAt": "ISO-8601",
  "completedAt": null
}
```

## 6. 状态机与崩溃恢复

### 6.1 Invocation 状态

```text
RUNNING
SUCCEEDED
FAILED
OUTCOME_UNKNOWN
```

额度或限流拒绝不创建 `AiInvocation`，只创建拒绝的 `AiInvocationAttempt`。因此用户在购买额度或窗口恢复后，可以使用原 idempotency key 再次尝试。

P0 不使用 `RESERVED` / `EXPIRED`。准入事务直接创建 `RUNNING` 并写入 dispatch 时间，使 dispatch 限额检查和记账原子化。事务提交后到网络发送前的崩溃，统一保守归类为 `OUTCOME_UNKNOWN`。

### 6.2 正常状态迁移

```text
RUNNING  -> SUCCEEDED
RUNNING  -> FAILED
RUNNING  -> OUTCOME_UNKNOWN
```

终态分类规则：

- 收到 Provider 明确 HTTP 失败响应时，转为 `FAILED`，错误码为 `PROVIDER_REJECTED`；
- Provider 返回成功响应但无法通过业务 schema 校验时，转为 `FAILED`，错误码为 `PROVIDER_OUTPUT_INVALID`；
- 已提交 `RUNNING` 但 Provider adapter 在网络发送前发生可证明的本地确定性错误时，转为 `FAILED`，错误码为 `LOCAL_DISPATCH_FAILED`；
- SDK timeout、连接中断、进程退出，或无法证明 Provider 未处理请求时，转为 `OUTCOME_UNKNOWN`；
- Provider 成功返回但本地结果未能原子保存时，不得标记 `FAILED` 后自动重试；保留 `RUNNING` 交由 reaper 收敛，或在数据库可用时直接 CAS 为 `OUTCOME_UNKNOWN`；
- `FAILED` 和 `OUTCOME_UNKNOWN` 都退还用户 credit，但都保留 dispatch 计数。

### 6.3 CAS 与原子 finalizer

所有终态迁移使用 CAS 条件更新：

```text
WHERE
  id = invocationId
  AND status = expectedStatus
  AND leaseVersion = expectedLeaseVersion
```

每个 finalizer 必须在一个短事务内完成状态迁移及其全部业务副作用：

- 成功：`RUNNING -> SUCCEEDED`、创建 `GptResponse`、写入 `responseId`、完成关联 attempt；仅当 `creditStatus = RESERVED` 时转为 `CONSUMED`，订阅用户保持 `NOT_REQUIRED`；
- 明确失败：`RUNNING -> FAILED`、写入稳定错误码、完成关联 attempt；仅当 `creditStatus = RESERVED` 时，原子执行 `creditStatus -> REFUNDED` 和 `User.credits + 1`；
- 结果未知或 lease 回收：`RUNNING -> OUTCOME_UNKNOWN`、完成可关联的未完成 attempt；仅当 `creditStatus = RESERVED` 时，原子执行 `creditStatus -> REFUNDED` 和 `User.credits + 1`。

Finalizer 事务先以同一状态/lease 条件执行 `SELECT ... FOR UPDATE`。只有最初未锁到 `RUNNING` 行时，才是正常竞争败方：随后重新读取 invocation 并返回数据库已保存终态，不得返回 worker 的本地 Provider 结果。若已成功锁到 `RUNNING`，同一事务内 CAS 影响行数为 0 不可能由合法竞争造成，必须作为内部不变量破坏回滚并触发 critical alert；不得静默 no-op。任何败方都不得保存响应、消费或退还 credit。不得先提交状态迁移，再在另一个事务退款。

`GptResponse` ID 由应用预先生成；成功 finalizer 在同一事务中用该 ID 创建响应并写入 invocation。即使进程在事务中途退出，PostgreSQL 也只能整体提交或整体回滚。

### 6.4 Lease 字段

```text
leaseOwner
leaseVersion
leaseExpiresAt
providerDispatchStartedAt
lastTransitionAt
```

P0 参数：

```text
Provider timeout = 45 seconds
Provider max retries = 0
Lease duration = 120 seconds
Reaper interval = 60 seconds
```

Lease 明确长于单次 Provider timeout 和安全余量，并且 P0 关闭 SDK 自动重试，因此 P0 不实现心跳续约。未来支持长时间后台 AI 任务或 Provider 重试时，必须先重新计算 lease 或增加续租。

`providerDispatchStartedAt` 是“已提交 dispatch intent”的数据库时间，不证明网络请求已经离开进程。进程在 `RUNNING` 提交后、网络发送前退出时仍进入 `OUTCOME_UNKNOWN`，这是为了避免在无法证明未调用的情况下自动重调。

### 6.5 RUNNING 过期

满足：

```text
status = RUNNING
leaseExpiresAt < databaseNow
```

回收任务调用单个原子 unknown finalizer：CAS、退款、credit 状态和 attempt 更新在同一短事务内完成。状态转为终态即通过派生查询释放用户级和全局 in-flight；Provider dispatch 和每日成本保护计数不回退；同一幂等键绝不自动重调 Provider。

### 6.6 回收任务

复用仓库已有 PgBoss job 机制，每分钟执行一次，分批扫描过期记录。单批大小建议 100，并为 `status + leaseExpiresAt` 建立索引。每条使用独立短事务和 `FOR UPDATE SKIP LOCKED`；未锁到的记录留给下一轮。锁到 `RUNNING` 后 CAS=0 是 invariant error，不是普通竞争败方。

测试直接调用回收处理函数，不等待真实 cron。

后台路径必须有明确上界：

| 路径      | row lock | statement | Prisma maxWait | transaction | DB-only retry |
| --------- | -------: | --------: | -------------: | ----------: | ------------: |
| finalizer |    2,000 |     5,000 |          2,000 |       8,000 |             2 |
| reaper    |      500 |     5,000 |          2,000 |       8,000 |             1 |
| retention |      500 |    10,000 |          2,000 |      15,000 |             1 |

单位为 ms。Finalizer 重试耗尽后保留 `RUNNING` 交给 reaper；reaper/retention 耗尽后保留原记录等待下一轮。所有重试仅允许重新执行数据库事务，绝不能重调 Provider；分别记录 timeout、数据库重试和 invariant 指标并设置告警。

### 6.7 PostgreSQL 锁合同

所有 transaction-scoped advisory lock 必须通过同一个 interactive transaction client 获取和使用：

```ts
await prisma.$transaction(async (tx) => {
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(${lockKey})`;
  // 后续检查、credit 更新和 invocation 写入全部使用 tx
});
```

禁止在事务外使用 `prisma.$queryRaw` 取得锁后，再通过 `context.entities` 或另一个 Prisma Client 执行业务读写；这种写法不能保证相同连接或相同事务。

当策略拒绝需要保留 attempt 或 suppression 结果时，interactive transaction 应返回结构化 rejection decision 并正常提交，随后在事务外转换为 `HttpError`。如果在写入日志后直接从事务回调抛出 `HttpError`，Prisma 会回滚该日志写入。

### 6.8 COMMIT 结果未知

数据库明确返回 `55P03/57014` 等 lock/statement timeout 时可按已回滚路径返回 busy；连接在 COMMIT acknowledgement 前断开时，不能假定事务回滚。

Admission 的 `leaseOwner` 在事务前生成随机 UUID并在本次请求保持不变。COMMIT 结果未知时使用新连接有界恢复：

1. 按 `(userId, operation, idempotencyKey)` 回读 invocation；
2. invocation 属于本次 `leaseOwner` 且进程明确尚未调用 Provider时，可继续冻结快照的唯一一次 dispatch；无法确认时不调用 Provider，保留 `RUNNING` 交给 reaper；
3. invocation 属于其他 leaseOwner 时，按其 payload hash/status 返回；
4. 尚未找到 invocation 时，只能以 `attemptId + invocationId IS NULL + outcome=RECEIVED` 条件更新 attempt 为 `REJECTED_ADMISSION_BUSY`，随后再次回读；条件未命中不得覆盖已提交的 ACCEPTED/关联事实；
5. 恢复查询/更新最多 2 次数据库重试，绝不重调 Provider。

Finalizer 在事务前生成并复用同一个 response ID。COMMIT 结果未知时按 invocation ID 回读：若已保存本次目标终态/response ID则返回数据库结果；若 reaper 已先保存其他终态则返回该终态；仍为 `RUNNING` 时只重试同一数据库 finalizer。最多重试 2 次，绝不再次调用 Provider；仍失败则保留 `RUNNING` 并返回可轮询状态。

## 7. 数据模型

### 7.1 AiInvocation：唯一调用状态摘要

```text
id
userId
operation
operationVersion
idempotencyKey
hours
idempotencyPayloadHash
idempotencyHashVersion
requestHashKeyId
executionSnapshotHash
executionSnapshotHashVersion
configFingerprint

status
errorCode

provider
model
promptTemplateVersion
toolSchemaVersion
temperature
maxCompletionTokens
providerTimeoutMs
providerMaxRetries
providerRequestId
providerDispatchStartedAt

taskCount
taskFieldCharacters
canonicalRequestUtf8Bytes

inputTokens
outputTokens
totalTokens

creditAmount
creditStatus

responseId

leaseOwner
leaseVersion
leaseExpiresAt
lastTransitionAt

startedAt
completedAt
createdAt
updatedAt
```

`AiInvocation` 是会更新的状态摘要，不称为 append-only 审计账本。

### 7.2 AiInvocationAttempt：每次入口尝试日志

```text
id
invocationId nullable
userId
operation
idempotencyKey
hours
idempotencyPayloadHash
idempotencyHashVersion
requestHashKeyId
executionSnapshotHash nullable
executionSnapshotHashVersion nullable

outcome
httpStatus nullable
errorCode

startedAt
completedAt
createdAt
```

通过基础鉴权、请求语法校验和 attempt 级限流的每次请求都创建一条 attempt，包括重复、重放和被后续策略拒绝的请求。attempt 初始为 `RECEIVED`，创建时已写入 `idempotencyPayloadHash`。候选 execution snapshot 先只保存在内存；只有成功创建 invocation 的准入事务才能把对应 hash 写入 attempt。若事务内发现另一请求已创建 invocation，则关联已有 invocation，并使用其已保存 hash 或保持 attempt hash 为空，绝不能把未实际执行的候选 hash 记为执行证据。如果 attempt 首次写入失败，流程必须停止。

`AiInvocationAttempt` 也是可更新的入口尝试摘要，不是 append-only 事件流。正常响应前写入 `httpStatus`、最终 `outcome` 和 `completedAt`；进程在响应前退出时允许保留 `RECEIVED` 或 `ACCEPTED` 且 `completedAt = null`，reaper 应尽力更新已关联 invocation 的未完成 attempt，但不以此作为额度收敛的前置条件。

P0 不记录 IP、User-Agent、完整 Prompt 或任务正文。

### 7.3 Attempt outcome

```text
RECEIVED
ACCEPTED
REPLAYED
IN_PROGRESS
REJECTED_INVALID_INPUT
REJECTED_INPUT_LIMIT
REJECTED_NO_CREDIT
REJECTED_RATE_LIMIT
REJECTED_ADMISSION_BUSY
REJECTED_DEPLOYMENT_DISABLED
REJECTED_IDEMPOTENCY_CONFLICT
PROVIDER_REJECTED
PROVIDER_OUTPUT_INVALID
LOCAL_DISPATCH_FAILED
OUTCOME_UNKNOWN
SUCCEEDED
```

attempt 限额之外的请求没有逐条 outcome，统一通过 suppression bucket 表示。

### 7.4 AiAttemptSuppressionBucket：过载聚合

```text
id
userId
operation
windowStartedAt
suppressedAttemptCount
firstSuppressedAt
lastSuppressedAt
createdAt
updatedAt
```

同一用户、操作和 UTC 分钟桶最多一行。超限请求在不创建逐条 attempt 的前提下 best-effort upsert 该行。该表限制日志行增长，但不能消除每个 HTTP 请求对应用和数据库造成的基础负载；网络层/WAF 限流属于 P1。

### 7.5 Credit status

```text
NOT_REQUIRED
RESERVED
CONSUMED
REFUNDED
```

### 7.6 数据库约束

必须包含：

```text
UNIQUE (userId, operation, idempotencyKey)
CHECK (User.credits >= 0)
UNIQUE (responseId) WHERE responseId IS NOT NULL
UNIQUE (AiAttemptSuppressionBucket.userId, operation, windowStartedAt)
```

Prisma/PostgreSQL 实现说明：

- `responseId` 可直接建 nullable unique；PostgreSQL 默认允许多行 `NULL`，无需为此手写 partial unique index；
- `credits >= 0` 使用 migration 中的原生 SQL `CHECK`，迁移前先检查是否已有负数余额，发现脏数据则迁移失败并报告，不静默修正；
- `AiInvocation.user`、`AiInvocationAttempt.user`、`AiAttemptSuppressionBucket.user` 均使用 `onDelete: Restrict`。用户删除必须走受控服务：取得 user lock，存在 `RUNNING` 时拒绝；否则在一个短事务中显式删除 invocation、response、attempt、suppression bucket 后删除 User。任何遗漏的直接 `User.delete` 在存在 AI 子记录时必须被数据库 FK 拒绝。P0 仍选择受控删除后的隐私优先，不保留已删除用户的运营审计。

必要索引：

```text
(userId, providerDispatchStartedAt)
(userId, status)
(status, leaseExpiresAt)
(status, createdAt, id)
(operation, createdAt, id)
(userId, createdAt, id)
(createdAt, id)
AiInvocationAttempt(userId, startedAt)
AiInvocationAttempt(invocationId, createdAt)
AiAttemptSuppressionBucket(userId, windowStartedAt)
```

### 7.7 保留期限与隐私边界

- `AiInvocationAttempt` 逐条明细保留 30 天；
- `AiAttemptSuppressionBucket` 保留 30 天；
- P0 复用 PgBoss 每日批量清理过期明细，以 `createdAt` cutoff 选取主键并分批删除，使用 `FOR UPDATE SKIP LOCKED` 和第 6.6 节 retention 上界；每批最多 1 次数据库重试，失败留待下一轮；
- `AiInvocation` 与 `GptResponse` 在账户存续期间沿用产品历史记录生命周期，不由 attempt 清理任务删除；
- 月度分区、归档存储和法务保留策略属于 P1。

调用摘要和尝试日志不保存完整 Prompt 或任务正文，只保存：

- HMAC 请求指纹；
- 任务数量；
- 输入字符统计；
- 模型和 token 用量；
- 状态与错误码。

生成结果继续保存在现有 `GptResponse`，通过 `responseId` 关联。

`executionSnapshotHash` 是执行内容的完整性标识，不是可逆快照。由于 P0 不保存任务正文，任务被修改或删除后不能仅靠 hash 重建首次 Prompt；需要可重放审计时，应在 P1 设计加密快照、访问控制和独立保留策略。

## 8. 服务端执行流程

### 8.1 首次请求

```text
鉴权和 hours / idempotency key 语法校验
        |
        v
生成 idempotencyPayloadHash
        |
        v
attempt 准入短事务：取得用户锁，检查滑动 60 秒 attempt 限额
        |-- 超限：返回 429，best-effort 更新 suppression bucket
        |-- 限额内：创建 RECEIVED AiInvocationAttempt；失败即停止
        |
        v
事务外按 key 查询 invocation
        |-- 已存在：只比较 idempotencyPayloadHash，直接重放/返回状态/冲突
        |-- 不存在：继续
        |
        v
REPEATABLE READ 两阶段读取：最多 11 条长度元数据；通过后同一 snapshot 读取最多 10 条正文
        |
        v
在内存生成候选 execution snapshot 和 executionSnapshotHash
        |
        v
准入短事务：通过同一 tx 按固定顺序取得用户锁、全局锁
        |
        v
再次检查同 key invocation，关闭竞态窗口
        |
        v
检查部署级启停、全局/用户 in-flight、短窗和每日 dispatch
        |
        v
原子预留 credit
        |
        v
在同一事务创建 RUNNING invocation，并把实际 execution hash、关联和 ACCEPTED 状态写入 attempt
        |
        v
提交事务并释放锁；此时 dispatch quota 已被原子占用
        |-- COMMIT acknowledgement 未知：按 key/leaseOwner 回读，禁止直接覆盖 attempt 或重复 dispatch
        |
        v
使用冻结快照调用 Provider（timeout 45s, maxRetries 0）
        |
        |-- 成功：原子 success finalizer
        |-- Provider 拒绝/输出非法：原子 failed finalizer
        |-- 网络结果未知：原子 unknown finalizer
        |-- 进程或数据库丢失：由 reaper 收敛
```

不得在 Provider 网络调用期间持有数据库事务或 advisory lock。

### 8.2 幂等重复请求

attempt 限额内的重复请求仍创建 `AiInvocationAttempt`，随后只使用已保存的 `idempotencyPayloadHash` 判断重放、处理中、终态或 key 冲突，不重新读取任务或重新计算 execution snapshot。重复请求不新增 Provider dispatch，也不再次扣 credit。

### 8.3 数据库时间

限流窗口、dispatch、lease 过期和 UTC 日界线统一使用 PostgreSQL 时间。权威 `dbNow` 必须在取得所需 advisory locks 后读取 `clock_timestamp()`，不能使用固定在 transaction start 的 `now()`；所有窗口、lease 和迁移字段使用 `timestamptz(3)`。测试通过可注入时钟或固定数据库时间验证边界，避免多应用节点系统时间及时区不一致。

## 9. 错误与恢复合同

| 场景                      |            HTTP | 稳定错误码/结果              | Provider 是否调用 |
| ------------------------- | --------------: | ---------------------------- | ----------------: |
| 参数非法                  |             400 | `INVALID_INPUT`              |                否 |
| 未登录                    |             401 | `UNAUTHENTICATED`            |                否 |
| attempt 短窗超限          |             429 | `AI_ATTEMPT_RATE_LIMITED`    |                否 |
| 任务快照超过硬上限        |             422 | `AI_INPUT_LIMIT_EXCEEDED`    |                否 |
| credits 不足              |             402 | `AI_CREDIT_REQUIRED`         |                否 |
| 相同 key 正在处理         |             409 | `AI_REQUEST_IN_PROGRESS`     |                否 |
| 相同 key 不同 payload     |             409 | `IDEMPOTENCY_KEY_REUSED`     |                否 |
| 用户或全局 in-flight 超限 |             429 | `AI_CONCURRENCY_LIMITED`     |                否 |
| 短窗或每日 dispatch 超限  |             429 | `AI_DISPATCH_RATE_LIMITED`   |                否 |
| admission 明确超时/繁忙   |             503 | `AI_ADMISSION_BUSY`          |                否 |
| 当前部署节点禁用 AI       |             503 | `AI_OPERATION_DISABLED`      |                否 |
| Provider 明确失败         |             502 | `PROVIDER_REJECTED`          |                是 |
| Provider 输出 schema 非法 |             502 | `PROVIDER_OUTPUT_INVALID`    |                是 |
| Provider 发送前本地失败   |             500 | `LOCAL_DISPATCH_FAILED`      |                否 |
| Provider 结果未知         |             503 | `PROVIDER_OUTCOME_UNKNOWN`   |        可能已调用 |
| 已存成功响应缺失/非法     |             500 | `AI_STORED_RESPONSE_INVALID` |                否 |
| 相同 key 已成功           | 200，返回旧结果 | `SUCCEEDED`                  |                否 |

非成功响应应包含稳定错误码；需要后续查询的响应同时包含：

```json
{
  "code": "AI_REQUEST_IN_PROGRESS",
  "invocationId": "uuid",
  "idempotencyKey": "uuid",
  "status": "RUNNING",
  "retryAfterMs": 3000
}
```

`AI_ADMISSION_BUSY` 只适用于能够明确识别的 admission timeout，或 COMMIT unknown 恢复后仍无法确定且没有可返回 invocation 的情况。若回读到 invocation，响应必须包含其 `invocationId/idempotencyKey/status`。`SUCCEEDED` 的保存响应若缺失或 schema 非法，必须报警并返回 `AI_STORED_RESPONSE_INVALID`，不得把状态改回 `RUNNING` 或重调 Provider。

## 10. 查询与运维合同

### 10.1 P0 用户查询

- 按 invocation ID 查询自己的单次状态；
- 查询自己的最近调用摘要；
- 不返回其他用户数据；
- 默认 page size 20，最大 100。

### 10.2 P0 管理员查询

- 服务端支持按用户、状态、操作和时间过滤；
- 必须验证 `isAdmin`；
- 默认 page size 50，最大 100；
- 可返回非敏感 `requestHashKeyId/configFingerprint` 以关联部署证据，不返回 secret、secret proof 或请求 hash；
- 不提供删除调用摘要或尝试日志的接口。

### 10.3 P1

- Admin Dashboard 可视化页面；
- 运行时全局暂停和恢复；
- 全局 token/金额预算；
- 价格版本和金额估算。

## 11. 验收与故障注入测试

### 11.1 额度前置

```text
余额 = 0
HTTP = 402
Provider calls = 0
credits = 0
attempt = REJECTED_NO_CREDIT
```

### 11.2 并发额度绕过

用户只有 1 credit，同时发送 10 个不同 key：

```text
Provider calls = 1
成功调用 = 1
其余请求被额度或 in-flight 策略拒绝
credits = 0
credits 从不为负
```

### 11.3 相同 key 并发

```text
10 个相同 key、相同 payload
Provider calls = 1
credit 只预留/消费 1 次
AiInvocation = 1
AiInvocationAttempt = 10
```

### 11.4 相同 key、不同 payload

```text
首次 hours = 8，重试 hours = 6
HTTP = 409 IDEMPOTENCY_KEY_REUSED
Provider calls 不增加
credits 不变化
```

### 11.5 相同 key 在任务或服务端配置变化后重试

首次请求进入 `RUNNING` 或终态后，修改任务、Prompt 版本、模型配置、timeout 或 retry 配置，再使用相同 key 和相同 hours 重试：

```text
只比较已保存的 idempotencyPayloadHash
不重新读取当前任务
返回首次 invocation 的状态或结果
executionSnapshotHash 不变化
Provider calls 不增加
```

### 11.6 成功后响应丢失

模拟本地保存成功但 HTTP 响应断开，再使用同 key 重试：

```text
返回已保存 GptResponse
Provider calls 不增加
credits 不变化
```

### 11.7 RUNNING 提交后、网络发送前退出

```text
状态停留 RUNNING
Provider HTTP calls = 0
Provider dispatch attempts = 1
lease 过期
reaper: RUNNING -> OUTCOME_UNKNOWN
credit 只退款一次
同 key 不自动重调
```

### 11.8 Provider 返回后、本地保存前退出

```text
状态停留 RUNNING
lease 过期
reaper: RUNNING -> OUTCOME_UNKNOWN
credit 只退款一次
Provider dispatch 日额度不回退
同 key 不自动重调
```

### 11.9 Reaper 与正常完成竞争

正常 worker 和 reaper 同时尝试迁移同一 invocation：

```text
reaper 遇到 worker 行锁时 SKIP，或 worker 初始未锁到 RUNNING 后回读 reaper 已保存终态
不会重复保存响应
不会重复退款或消费 credit
不会产生第二次 Provider 调用
Provider 已成功但数据库已是 OUTCOME_UNKNOWN 时，worker 返回 unknown，不返回本地生成内容
```

### 11.10 原子 finalizer 故障注入

分别在 conditional lock、CAS、`GptResponse` 创建、`responseId` 写入、credit 消费/退款之间注入异常：

```text
事务要么全部提交，要么全部回滚
不存在 terminal status 已提交但 creditStatus 仍为 RESERVED
不存在 GptResponse 已保存但 invocation 仍为 RUNNING
初始未锁到 RUNNING 时回读并返回数据库终态
已锁到 RUNNING 后强制 CAS = 0 时整笔回滚，并产生 critical invariant alert
```

### 11.10.1 Admission COMMIT acknowledgement 丢失

模拟数据库已提交 `RUNNING + attempt 关联 + credit reserve + dispatch`，但客户端连接在收到 COMMIT acknowledgement 前断开：

```text
按 key/leaseOwner 回读到本次已提交 invocation
attempt 不得被覆盖为 REJECTED_ADMISSION_BUSY
若当前进程确认 Provider 尚未调用，可继续同一 frozen snapshot；否则不 dispatch 并交给 reaper
Provider calls <= 1
```

同时覆盖 invocation 属于其他 leaseOwner、暂时回读不到 invocation、attempt 条件更新为 0 的路径。

### 11.10.2 Finalizer COMMIT acknowledgement 丢失

模拟 success finalizer 已提交，但应用未收到确认：

```text
回读到同一预生成 response ID
返回数据库已保存结果
只允许重试数据库 finalizer
Provider calls = 1
不存在第二条 GptResponse
```

若 reaper 已先保存 `OUTCOME_UNKNOWN`，worker 必须返回该终态。若仍为 `RUNNING` 且数据库重试耗尽，保留给下一轮 reaper。

### 11.10.3 后台等待上界

分别人为持有 finalizer、reaper 和 retention 需要的行锁，并触发 statement/transaction timeout：

```text
路径在约定上界内退出
只发生有界的数据库重试
Provider calls 不增加
finalizer/reaper 失败时 RUNNING 留给下一轮 reaper
retention 失败时数据留给下一批
timeout/retry 指标可观测
```

### 11.11 Dispatch 限额 TOCTOU

将 `AI_MAX_IN_FLIGHT_PER_USER` 配置为大于 1、分钟 dispatch 上限配置为 1，同时发送两个不同 key：

```text
只有一个准入事务创建 RUNNING
Provider dispatch attempts = 1
Provider HTTP calls <= 1
另一个请求返回 429
```

该测试证明正确性不依赖默认 `maxInFlightPerUser = 1`。

### 11.12 Attempt 重放洪泛

将 attempt 分钟上限配置为 3，对同一成功 key 连续发送 100 次：

```text
逐条 AiInvocationAttempt 最多新增 3 条
其余请求返回 429 AI_ATTEMPT_RATE_LIMITED
同一 UTC 分钟最多一个 suppression bucket
Provider calls 不增加
credits 不变化
窗口恢复后允许新的正常 attempt
```

不把该测试表述为网络层或数据库 DDoS 防护证明。

### 11.13 其他限流边界

- 幂等重放不占用短窗和每日 dispatch；
- 幂等重放消耗 attempt 限额；
- FAILED 和 OUTCOME_UNKNOWN 仍占用每日 Provider dispatch；
- OUTCOME_UNKNOWN 不永久占用 in-flight；
- 验证滑动 60 秒窗口边界；
- 验证 UTC 跨日边界；
- 验证 `retryAfterMs` 由实际窗口计算。
- busy、credit、限流、并发、disabled 和输入超限后，客户端同一意图保留原 key；条件恢复后不会因换 key 失去原重试身份。

### 11.14 订阅状态

- `Active` 和 `CancelAtPeriodEnd` 不扣 credit；
- `PastDue`、`Deleted` 和空值需要 credit；
- 所有状态都受到用户级和全局限流。

### 11.15 跨实例证明

至少使用两个独立 Prisma Client 和独立数据库连接进行并发测试，不共享进程内锁或缓存。

理想情况下再启动两个隔离 Node worker，证明保护来自 PostgreSQL，而不是单进程状态。

### 11.16 数据库、保留期限和授权

- 验证 `CHECK credits >= 0`；
- 验证幂等唯一约束；
- 验证必要查询索引存在；
- 验证用户不能查询其他用户调用；
- 验证管理员查询权限；
- 验证 page size 最大值为 100；
- 验证 attempt 与 suppression bucket 的 30 天清理边界；
- 验证存在任意 invocation/attempt/suppression bucket 时直接 `User.delete` 被 `Restrict` 拒绝；
- 验证受控删除在无 RUNNING 时显式清理并删除用户，存在 RUNNING 时拒绝；
- 修改 model、限额、timeout、key ID 或 hash secret 后 computed fingerprint 变化且 readiness=false。

### 11.17 Provider、错误分类与输入上界

- 模拟 SDK timeout 和连接中断，断言 `OUTCOME_UNKNOWN`、退款一次、dispatch 计数保留；
- 模拟 Provider 429/5xx 明确响应，断言 `PROVIDER_REJECTED`、退款一次、dispatch 计数保留；
- 模拟 schema 失败，断言 `PROVIDER_OUTPUT_INVALID`、用户 credit 退款、dispatch 和 token 证据保留；
- 断言 OpenAI client 的 `maxRetries = 0`，一次逻辑 dispatch 最多触发一次 mock HTTP 调用；
- 成功响应通过 `withResponse()` 或当前 SDK 等效能力保存 request ID；`APIError.requestID` 在失败时也尽力保存；
- 覆盖 0/1/10/11 个任务、description 500/501、time 32/33、总字符和 UTF-8 byte 上限；
- token 和 request ID 缺失时保存 `null`，不保存为 0；
- attempt 首次写入失败时，Provider calls 和 credit 变化都为 0。

### 11.18 测试策略

- 纯函数单元测试：两个 canonical serializer、双 HMAC、状态转换、窗口计算；
- Provider mock：调用次数、超时、明确失败和成功；
- PostgreSQL 集成测试：真实事务、advisory lock、CAS、唯一约束和跨连接并发；
- 故障注入：在 RUNNING 提交、Provider 返回、原子 finalizer 和响应发送等检查点终止流程；
- E2E：用户可见的 402、409、429、503 和成功重放；
- 不使用真实 OpenAI 调用证明并发正确性。

## 12. P0 与 P1 范围

### 12.1 两天 P0

- 只接入 `generateGptResponse`；
- `idempotencyPayloadHash` 与 `executionSnapshotHash` 分离；
- 原子 credit 预留、消费和退款；
- 用户级和全局 in-flight；
- attempt 滑动短窗、suppression bucket、dispatch 滑动短窗和 UTC 日限制；
- 准入事务原子创建 `RUNNING` 并占用 dispatch 配额；
- 具体输入和输出硬上限；
- Provider 45 秒 timeout、关闭 SDK 自动重试；
- `AiInvocation` 状态摘要；
- `AiInvocationAttempt` 尝试日志；
- attempt/suppression 30 天清理；
- 单次状态查询；
- 原子 terminal finalizer 与 CAS lease 过期回收；
- finalizer 败方/invariant 与 admission/finalizer COMMIT unknown 恢复；
- PgBoss reaper；
- finalizer/reaper/retention 的等待上界和 DB-only retry；
- 服务端用户和管理员查询；
- 部署级节点启停配置；
- 配置 fingerprint/key ID/readiness 与三个 User 外键 `Restrict`；
- 关键并发、故障注入和授权测试。

### 12.2 P1

- Admin 可视化页面；
- 数据库 `AiControlState` 与多实例实时全局暂停/恢复；
- 精细金额估算和价格版本；
- 完整 append-only 状态事件；
- Redis、API Gateway 或 WAF 层限流；
- attempt/invocation 月度分区和归档；
- 通用 AI Gateway；
- 多模型、多操作策略；
- 全局 token 和金额预算。

## 13. 两天实施计划

### 第一天

- 确认状态机、错误合同和数据库约束；
- 新增 `AiInvocation`、`AiInvocationAttempt`、`AiAttemptSuppressionBucket`；
- 实现双 hash、有界 execution snapshot、interactive transaction 锁和额度预留；
- 在同一准入事务接入 attempt、用户/全局 in-flight 和 Provider dispatch 限制；
- 接入现有 `generateGptResponse`。

### 第二天

- 完成三个原子 finalizer、错误分类、退款和状态查询；
- 实现 finalizer 败方/invariant、COMMIT unknown 回读、PgBoss reaper 和 CAS 回收；
- 接入后台 timeout、数据库有界重试和配置 fingerprint readiness；
- 实现 attempt/suppression 保留期限清理；
- 补客户端 key 复用和错误提示；
- 完成跨连接并发、故障注入、授权和边界测试；
- 整理 PR 说明、设计取舍、证明边界和后续规划。

两天范围偏紧。若实施时间不足，优先保证幂等、额度、限流、状态收敛和数据库并发测试；Admin UI 和货币成本估算不得挤占 P0 正确性。

## 14. 证明边界

即使 P0 全部完成，也不能声称：

- 已完成 Provider 最终账单结算；
- 已完成企业级全局金额预算；
- 所有崩溃场景都能知道 Provider 最终结果；
- 数据库限流可以无限水平扩展；
- attempt 限流能够抵御网络层或数据库层 DDoS；
- 部署级环境变量等同于多实例实时全局 kill switch；
- 仅凭 execution snapshot hash 可以重建历史 Prompt 正文；
- token 统计等于最终账单；
- 已防御账户共享、多账号注册和所有外部滥用。
- 拥有 DDL/超级用户权限的操作者不会主动移除或绕过数据库约束。

本 PR 能证明的是：

> 对当前 AI Scheduler，平台使用稳定业务 payload hash 恢复相同 key 的原调用，并用独立 execution snapshot hash 审计实际执行配置；在同一数据库准入事务中完成 dispatch 限额检查、credit 预留和 RUNNING 记账；通过稳定 leaseOwner/response ID 恢复已建模的 COMMIT acknowledgement 丢失窗口，并用有界原子 finalizer、CAS lease reaper 与数据库 `Restrict` 使状态、额度、in-flight 和受控用户删除收敛。配置 fingerprint 能关联进入活动流量池的节点与关键 AI 配置。attempt 限额以内的请求保存逐条摘要，超限流量只提供有界聚合。Provider dispatch attempt 是保守成本保护口径，不是 Provider 收单或最终账单证明。

## 15. 快速需求拆解

| ID  | 需求包                | 对应业务问题                       | P0 交付物                                                      | 关键验收                                |
| --- | --------------------- | ---------------------------------- | -------------------------------------------------------------- | --------------------------------------- |
| R1  | 鉴权与单次成本上界    | 匿名调用、超大输入或输出放大成本   | 参数 schema、有界任务快照、模型与 token 固定配置               | 越界请求 Provider calls = 0             |
| R2  | 幂等与请求内容绑定    | 双击、重试、服务端配置变化         | payload hash、execution hash、唯一约束                         | 配置变化后同 key 仍恢复原调用           |
| R3  | 原子 credits 生命周期 | 先调用后检查、终态与退款分裂       | 原子准入、三个原子 finalizer、数据库 CHECK                     | 余额与 terminal status 不出现分裂       |
| R4  | 用户级与全局滥用控制  | 重放洪泛、并发和脚本调用           | attempt/dispatch 限流、in-flight、UTC 日额度                   | 被拒请求 Provider calls = 0 且日志有界  |
| R5  | Provider 调用边界     | SDK 隐式重试、超时和成本事实混淆   | timeout 45 秒、maxRetries 0、dispatch attempt                  | 一次 dispatch 最多一次 mock HTTP 请求   |
| R6  | 状态机与崩溃恢复      | 额度永久冻结、未知结果被重复调用   | RUNNING、原子 finalizer、COMMIT 恢复、CAS lease、PgBoss reaper | 崩溃后额度和 in-flight 收敛且不自动重调 |
| R7  | 调用摘要、尝试与查询  | 无法解释扣费、拒绝和重放           | invocation、attempt、suppression、查询与清理                   | 授权、分页、状态恢复和保留期限通过      |
| R8  | 并发与故障注入证明    | 单进程 happy path 不能证明并发安全 | 纯函数、Provider mock、PostgreSQL 集成与 E2E 测试              | 两连接/两进程竞争仍满足唯一性和 CAS     |

依赖关系：

```mermaid
flowchart LR
  R1["R1 输入与成本上界"] --> R2["R2 幂等绑定"]
  R2 --> R3["R3 原子 credits"]
  R2 --> R4["R4 限流与并发"]
  R3 --> R5["R5 Provider 边界"]
  R4 --> R5
  R5 --> R6["R6 崩溃恢复"]
  R2 --> R7["R7 摘要与查询"]
  R6 --> R7
  R1 --> R8["R8 验收证明"]
  R3 --> R8
  R4 --> R8
  R6 --> R8
```

实现切片顺序不是按页面拆，而是按可证明的治理闭环拆：

1. **Admission slice**：R1 + R2 + R3，先证明无额度、重复和越界请求不会调用 Provider；
2. **Abuse slice**：R4 + R5，证明用户级、全局限制和 SDK 行为不会绕过成本上界；
3. **Recovery slice**：R6，证明正常完成、明确失败和未知结果都能收敛；
4. **Evidence slice**：R7 + R8，补查询、审计口径和跨连接/故障注入证据。

## 16. 快速技术评审

### 16.1 评审结论

第二轮提出的四个 P0 正确性门槛已全部纳入，技术设计可进入实现。实施前仍需确认输入阈值、两类退款政策、管理员查询粒度和工作区隔离方式。两天 P0 必须严格限于 `generateGptResponse`，不增加 Admin UI、金额估算或通用 Gateway。

### 16.2 技术决策

1. **双 hash**：`idempotencyPayloadHash` 只绑定客户端稳定业务参数；`executionSnapshotHash` 绑定任务和服务端执行配置。重复请求先查 invocation，不因任务或部署变化失去恢复能力。
2. **原子 dispatch 准入**：准入事务直接创建 `RUNNING` 并写 dispatch 时间，不保留 `RESERVED/EXPIRED`。因此 dispatch 限额检查和记账之间不存在 TOCTOU。
3. **原子 terminal finalizer**：状态 CAS、响应保存、credit 状态和 User 余额变化必须在同一 interactive transaction；初始未锁到 `RUNNING` 才回读终态，锁到后 CAS=0 是 invariant error 并回滚报警。
4. **attempt 流量保护**：attempt 和 dispatch 使用独立限额；超出 attempt 限额的请求不逐条持久化，只做有界 suppression 聚合。该机制不冒充 DDoS 防护。
5. **数据库锁**：使用 PostgreSQL transaction-scoped advisory lock；固定顺序为用户锁后全局锁。锁和后续业务读写必须全部使用同一个 `tx` client。全局锁使用保留常量，用户锁使用稳定 64-bit 派生值；hash 碰撞只允许降低并发，不得影响正确性。
6. **SDK 行为与版本证据**：基线 lockfile diff 记录 OpenAI SDK 6.38.0 且 manifest 使用 semver range；本 PR 将 manifest 与 lockfile 固定为 6.49.0。该 SDK 的默认 `maxRetries = 2`、timeout 为 10 分钟，不是本功能运行合同；实现通过测试固定 `maxRetries = 0`、45 秒 timeout、成功 request ID 和 `APIError.requestID`。
7. **Wasp 错误合同**：Wasp `HttpError(status, message, data)` 支持向客户端返回结构化 `data`，因此 409/429/503 可携带 `invocationId`、`status` 和 `retryAfterMs`。
8. **定时任务**：仓库已有 PgBoss recurring job，可复用 lease 回收和 30 天明细清理；PgBoss 随 Web Server 运行，因此正确性必须依赖数据库 CAS，而不能依赖只有一个调度实例。
9. **Prisma 与迁移**：CRUD 使用 Prisma；advisory lock、数据库时间和 `CHECK credits >= 0` 使用参数化 raw SQL/migration SQL。禁止拼接 userId 到 SQL 字符串。
10. **测试形态**：纯逻辑提取为无 Wasp 依赖模块用 Vitest 测试；数据库并发使用独立 Prisma/SQL 连接；用户可见合同使用 Playwright E2E。
11. **Provider 可观测性**：`providerRequestId` 和 token 用量是 nullable 证据；成功响应可读取时才保存，缺失不得填 0。dispatch attempt 只表示服务端已授权并准备发送，不表示 Provider 已收单。
12. **COMMIT 结果未知**：admission 使用稳定 key/leaseOwner 回读，finalizer 使用预生成 response ID 回读；只重试数据库 finalizer，绝不重调 Provider。
13. **后台等待上界**：finalizer/reaper/retention 分别配置 row-lock、statement、transaction timeout 和有界 DB-only retry；耗尽后保留状态给下一轮收敛。
14. **数据库删除保护**：三个 AI 用户外键使用 `Restrict`，受控删除显式清理；直接 `User.delete` 不能绕过 RUNNING 检查和审计保留窗口。
15. **跨节点配置一致性**：关键 AI 配置和 secret proof 形成 fingerprint，并与部署期望值比较；漂移节点 readiness=false。

### 16.3 建议模块边界

| 模块                         | 职责                                                            |
| ---------------------------- | --------------------------------------------------------------- |
| idempotency payload          | 稳定业务参数 canonical serialization 与 payload HMAC            |
| execution snapshot           | 有界读取、稳定排序、执行配置冻结与 execution HMAC               |
| attempt admission service    | attempt 滑动窗口、逐条日志准入与 suppression 聚合               |
| invocation admission service | 幂等重查、全局/用户锁、限流、credit 预留、原子 RUNNING 创建     |
| provider adapter             | 固定模型、timeout、maxRetries、token/request ID 提取、错误分类  |
| invocation finalizer         | SUCCEEDED/FAILED/OUTCOME_UNKNOWN 的 CAS、响应保存和 credit 迁移 |
| invocation reaper            | 扫描过期 lease、CAS 回收、幂等退款                              |
| retention cleaner            | 分批清理 30 天前 attempt 与 suppression bucket                  |
| operation/query adapters     | Wasp 鉴权、HttpError 映射、分页和 DTO，不承载核心并发规则       |

该拆分的目的不是在两天内建设通用 Gateway，而是让并发和状态机逻辑可以脱离 Wasp HTTP 层测试。

### 16.4 风险与处理

| 风险                                         | 级别 | 处理                                                                 |
| -------------------------------------------- | ---- | -------------------------------------------------------------------- |
| 任务/部署变化破坏同 key 恢复                 | P0   | payload hash 与 execution hash 分离；重复请求先查 invocation         |
| dispatch 检查与记账之间 TOCTOU               | P0   | 准入事务直接创建 RUNNING 并写 dispatch 时间                          |
| terminal CAS 与退款/响应分裂                 | P0   | 三个原子 finalizer；CAS 为 0 时整笔无副作用                          |
| finalizer 败方被静默吞掉                     | P0   | 初始 lock miss 才回读；锁到后 CAS=0 回滚并 critical alert            |
| COMMIT 已成功但应用未收到确认                | P0   | key/leaseOwner/response ID 回读；只做 DB-only retry                  |
| finalizer/reaper/retention 无限等待          | P0   | 路径级 timeout、SKIP LOCKED 和有界数据库重试                         |
| 直接 User.delete 绕过受控删除                | P0   | 三个 User FK `Restrict`；存在 AI 子记录时数据库拒绝                  |
| 活动节点采用不同限额/模型/密钥               | P0   | config fingerprint/key ID/readiness；只启用同质流量池                |
| 相同 key 重放制造逐条日志膨胀                | P0   | 独立 attempt 限额和 suppression bucket；收窄日志覆盖承诺             |
| SDK 自动重试造成多次线请求                   | P0   | 显式 `maxRetries: 0`，mock 断言 HTTP 调用次数                        |
| `RUNNING` 提交与真实网络发送之间不存在原子性 | P0   | 使用保守 dispatch attempt 口径；崩溃进入 OUTCOME_UNKNOWN，不自动重调 |
| 现有 Task 的 `time` 或 description 已经超长  | P0   | 生成时拒绝并返回 422；不静默截断                                     |
| migration 前已有负数 credits                 | P0   | preflight 失败并报告，不自动修数据                                   |
| PgBoss 与 Web Server 同进程                  | P0   | CAS 保证多实例安全；测试直接调用 reaper handler                      |
| 尝试日志写入后进程退出                       | P0   | 允许未完成 attempt；额度收敛只依赖 invocation                        |
| 逐条 attempt 表持续增长                      | P0   | 30 天保留期限、PgBoss 分批清理；分区放 P1                            |
| 两天范围过大                                 | P0   | 按 Admission → Abuse → Recovery → Evidence 顺序，砍 P1 不砍正确性    |
| 当前原生 Windows 环境没有可用 Wasp CLI       | 工程 | 实现阶段使用 WSL 或 CI 完成 Wasp build/migration/E2E 验证            |
| 工作区仍有未提交 HTML animation 改动         | 工程 | 开工前用独立干净分支或 worktree 隔离，不混入本 PR                    |

## 17. 开工门槛与待确认问题

第二轮四项 P0 正确性门槛状态：

| 门槛                                         | 状态   | PRD 决策                                    |
| -------------------------------------------- | ------ | ------------------------------------------- |
| payload hash 与 execution snapshot hash 分离 | 已补齐 | 重试先查 invocation，只比较稳定业务 payload |
| dispatch 限额原子占用                        | 已补齐 | 准入事务直接创建 RUNNING，不使用 RESERVED   |
| 状态迁移与 credit/响应同事务                 | 已补齐 | success/failed/unknown 三个原子 finalizer   |
| attempt 级流量保护与日志承诺收窄             | 已补齐 | 30/min、超限聚合、逐条覆盖不含攻击流量      |

第三轮五项 P0 异常与一致性门槛状态：

| 门槛                | 状态   | PRD 决策                                                    |
| ------------------- | ------ | ----------------------------------------------------------- |
| Finalizer 败方语义  | 已补齐 | 初始 lock miss 回读；锁到 RUNNING 后 CAS=0 为 invariant     |
| COMMIT 结果未知恢复 | 已补齐 | admission 按 key/leaseOwner；finalizer 复用 response ID     |
| 后台等待上界        | 已补齐 | finalizer/reaper/retention timeout + DB-only retry          |
| 用户删除数据库保护  | 已补齐 | 三个 AI User FK Restrict；受控删除显式清理                  |
| 跨节点配置一致性    | 已补齐 | config fingerprint/key ID/readiness；漂移节点不进入活动流量 |

进入实现前仍需确认：

1. 是否接受推荐输入上限：`1–10 tasks / description 500 / time 32 / canonical UTF-8 16 KiB / output 2,000 tokens`；
2. 是否确认 `OUTCOME_UNKNOWN` 退还用户 credit、保留 dispatch 计数且同 key 永不自动重调；
3. 是否确认 `PROVIDER_OUTPUT_INVALID` 也退还用户 credit，作为用户体验补偿，同时保留 dispatch/token 成本证据；
4. P0 管理员接口是否只返回 invocation 状态摘要，不返回每次 attempt 明细；推荐只返回摘要，attempt 明细放 P1；
5. 跨实例证明是否要求两个独立 Node 进程；推荐纳入 P0，若 Wasp 测试环境阻塞，最低证据为两个独立数据库连接加唯一约束/CAS 测试；
6. 实现前是否新建干净 worktree 隔离现有 HTML animation 改动；推荐必须隔离。
