# AI 成本与滥用控制 API / 数据模型设计

- 文档版本：v0.2
- 状态：待 API / Schema 技术评审
- 对应 PRD：[AI_COST_ABUSE_CONTROL_PRD.md](./AI_COST_ABUSE_CONTROL_PRD.md) v0.5
- 对应 System Design：[AI_COST_ABUSE_CONTROL_SYSTEM_DESIGN.md](./AI_COST_ABUSE_CONTROL_SYSTEM_DESIGN.md) v0.3
- 目标项目：`floatboatai/open-saas-interview`
- 基线：上游 `HEAD=22c2013`
- 范围：现有 AI Scheduler 的 `generateGptResponse`

## 1. 文档目的与决策优先级

本文把 PRD 的业务规则和 System Design 的并发/恢复设计收敛为可直接编码与迁移的合同，覆盖：

- Wasp Action / Query 的输入输出；
- 稳定错误码、状态恢复和分页；
- 用户与管理员授权边界；
- Prisma 模型、关系、索引和 PostgreSQL CHECK；
- 状态、credit、attempt 与 response 的数据不变量；
- migration、兼容性和数据库验证用例。

当上游文档存在差异时，采用以下优先级：

1. PRD v0.5 决定产品范围、额度政策和统计口径；
2. System Design v0.3 对数据库时间、锁顺序、锁超时、Task 有界读取、COMMIT 结果未知、受控删除、配置一致性和混合版本发布的修正优先；
3. 本文只细化传输和持久化形式，不擅自扩大到通用 AI Gateway。

System Design v0.3 列出的六项产品/验收参数仍是 provisional defaults。若评审改变这些值，本文的 DTO、CHECK、迁移和测试必须同步更新。

## 2. Framework 合同

本项目使用 Wasp TypeScript Spec：

- 有副作用的生成入口定义为 Action；
- 状态和列表读取定义为 Query；
- Action/Query handler 必须再次检查服务端鉴权，不能依赖页面 `authRequired`；
- `HttpError(status, message, data)` 的 `data` 承载客户端稳定错误合同；
- Wasp spec 中显式声明 operation 使用的 entities；
- 涉及 advisory lock、raw SQL、CAS 或多表 credit 原子性的代码使用 `prisma.$transaction` 的同一个 `tx`；
- 普通只读 Query 可以使用 `context.entities`；
- PgBoss job wrapper 与可直接测试的 handler 分开。

### 2.1 AI readiness 合同

节点启动时严格 Base64 解码 `AI_REQUEST_HASH_SECRET`，解码后必须至少 32 bytes；密钥必须来自 CSPRNG/Secret Manager，不以环境变量字符串长度或运行时 Shannon entropy 评分代替来源要求。节点计算：

```text
secretProof = HMAC-SHA256(decodedSecret, "ai-config-secret-proof-v1")
aiConfigFingerprint = SHA-256(canonical AI config tuple)
```

canonical tuple 包含 operation/Prompt/tool schema 版本、Provider/model/生成参数、输入输出上限、attempt/dispatch/in-flight 限额、timeout/retry、lease/reaper、credit policy version、`AI_REQUEST_HASH_KEY_ID` 和 `secretProof`。不得包含 secret 明文；`AI_OPERATIONS_ENABLED` 有意排除以支持 disabled canary。

`AI_EXPECTED_CONFIG_FINGERPRINT` 缺失或与计算值不一致时，readiness 必须为 false，节点不得进入活动流量池。内部 readiness/部署证据至少包含 `buildSha`、`aiConfigFingerprint`、`requestHashKeyId`、`aiOperationsEnabled`；除故意关闭的 canary 外，活动节点必须使用相同 build SHA、fingerprint 和 key ID。该信息是内部运维合同，不作为公开 Wasp Query。

本文定义的是 Wasp operation 合同，不承诺稳定的底层 HTTP URL。客户端通过 Wasp 生成的 operation import 调用，不能依赖内部 RPC 路径。

参考：

- [Open SaaS Authentication](https://raw.githubusercontent.com/wasp-lang/open-saas/main/opensaas-sh/blog/src/content/docs/guides/authentication.md)
- [Open SaaS Authorization](https://raw.githubusercontent.com/wasp-lang/open-saas/main/opensaas-sh/blog/src/content/docs/guides/authorization.md)
- [Open SaaS Tests](https://raw.githubusercontent.com/wasp-lang/open-saas/main/opensaas-sh/blog/src/content/docs/guides/tests.md)
- [Wasp Operations](https://wasp.sh/docs/data-model/operations/overview)
- [Wasp Entities](https://wasp.sh/docs/data-model/entities)
- [Wasp Jobs](https://wasp.sh/docs/advanced/jobs)

## 3. API Surface

| Operation                        | 类型   | 鉴权                   | 作用                                              |
| -------------------------------- | ------ | ---------------------- | ------------------------------------------------- |
| `generateGptResponse`            | Action | 已登录用户             | 幂等生成、准入、Provider 调用和结果收敛           |
| `getAiInvocationStatus`          | Query  | 已登录且为记录 owner   | 读取单次状态和成功结果                            |
| `getMyAiInvocations`             | Query  | 已登录用户             | 游标分页读取自己的 invocation 摘要                |
| `getAdminAiInvocations`          | Query  | `context.user.isAdmin` | 按条件分页读取全局 invocation 摘要                |
| `deleteUserControlled`           | Action | `context.user.isAdmin` | 在 user lock 下受控删除账户及 AI 数据             |
| `getGptResponses`                | Query  | 已登录用户             | 保留现有兼容查询，不改变旧 `GptResponse[]` 返回值 |
| `reapExpiredAiInvocationsJob`    | Job    | 服务端                 | 收敛过期 RUNNING，不调用 Provider                 |
| `cleanupAiInvocationAttemptsJob` | Job    | 服务端                 | 清理 30 天前 attempt / suppression bucket         |

P0 不提供：

- attempt 明细 API；
- invocation/attempt 管理删除 API；
- Admin UI；
- 手动重试 Provider API；
- 运行时全局暂停 API；
- 修改 credit 或 terminal status 的运维 API。

## 4. 共享传输类型

### 4.1 枚举

```ts
export type AiOperation = "generateGptResponse";

export type AiInvocationStatus =
  | "RUNNING"
  | "SUCCEEDED"
  | "FAILED"
  | "OUTCOME_UNKNOWN";

export type AiCreditStatus =
  | "NOT_REQUIRED"
  | "RESERVED"
  | "CONSUMED"
  | "REFUNDED";
```

### 4.2 GeneratedSchedule

API 复用现有 `generatedScheduleSchema`，不在成本控制 PR 中改变生成结果形状：

```ts
export type GeneratedSchedule = {
  tasks: Array<{
    name: string;
    priority: "low" | "medium" | "high";
  }>;
  taskItems: Array<{
    description: string;
    time: number;
    taskName: string;
  }>;
};
```

所有从 `GptResponse.content` 读取的结果必须重新通过 `generatedScheduleSchema`；不能只做 `JSON.parse` 后直接返回。

### 4.3 时间与 nullable 证据

- 对客户端 DTO 的时间统一返回 UTC ISO 8601 string，例如 `2026-08-06T10:00:00.123Z`；
- 数据库使用 `timestamptz(3)`；
- Provider request ID 和 token 用量缺失时返回/保存 `null`，不能填空字符串或 0；
- Query DTO 不直接暴露 Prisma entity，避免未来加字段时意外扩大 API。

### 4.4 稳定错误体

```ts
export type AiErrorCode =
  | "INVALID_INPUT"
  | "UNAUTHENTICATED"
  | "FORBIDDEN"
  | "AI_INVOCATION_NOT_FOUND"
  | "AI_ATTEMPT_RATE_LIMITED"
  | "AI_INPUT_LIMIT_EXCEEDED"
  | "AI_CREDIT_REQUIRED"
  | "AI_REQUEST_IN_PROGRESS"
  | "IDEMPOTENCY_KEY_REUSED"
  | "AI_CONCURRENCY_LIMITED"
  | "AI_DISPATCH_RATE_LIMITED"
  | "AI_ADMISSION_BUSY"
  | "AI_OPERATION_DISABLED"
  | "PROVIDER_REJECTED"
  | "PROVIDER_OUTPUT_INVALID"
  | "LOCAL_DISPATCH_FAILED"
  | "PROVIDER_OUTCOME_UNKNOWN"
  | "AI_STORED_RESPONSE_INVALID";

export type AiOperationErrorData = {
  code: AiErrorCode;
  invocationId?: string;
  idempotencyKey?: string;
  status?: AiInvocationStatus;
  retryAfterMs?: number;
};

export type AiInvocationErrorCode =
  | "PROVIDER_REJECTED"
  | "PROVIDER_OUTPUT_INVALID"
  | "LOCAL_DISPATCH_FAILED"
  | "PROVIDER_OUTCOME_UNKNOWN";
```

`message` 用于人类可读说明，不作为客户端分支条件；客户端只依赖 HTTP status 与 `data.code`。错误体不返回 stack、raw Provider response、Prompt、任务正文、hash 或 leaseOwner。

当 error data 带 `invocationId` 时，必须同时带 `idempotencyKey/status`。数据库 invocation 的 `errorCode` 只允许 `AiInvocationErrorCode`；额度、限流、鉴权和 cursor 等 request-level code 只记录在 attempt/HTTP，不写入 invocation terminal error。

## 5. `generateGptResponse` Action

### 5.1 输入

```ts
export const generateGptResponseInputSchema = z
  .object({
    hours: z.number().int().min(1).max(24),
    idempotencyKey: z.string().uuid(),
  })
  .strict();

export type GenerateGptResponseInput = z.infer<
  typeof generateGptResponseInputSchema
>;
```

约束：

- idempotency key 放在 Action input，而不是依赖不可控的内部 RPC header；
- UUID 解析后规范化为数据库 UUID 的小写 canonical string；查询、保存和响应统一使用该形式；
- `.strict()` 拒绝未声明字段，避免客户端以为模型、temperature 等字段生效；
- 未登录先返回 401；
- `hours/key` 语法失败发生在 attempt persistence boundary 之前，不创建逐条 attempt；
- 相同用户意图的客户端重试必须复用 key；busy、credit、attempt/dispatch 限流、并发、operation disabled、输入超限且尚未创建 invocation 时也保留原 key，只有用户明确开始新意图才生成新 key；服务端不识别使用不同 key 提交的语义相同意图。

### 5.2 成功输出

```ts
export type GenerateGptResponseSuccess = {
  invocationId: string;
  idempotencyKey: string;
  status: "SUCCEEDED";
  replayed: boolean;
  responseId: string;
  result: GeneratedSchedule;
};
```

- 首次完成返回 `replayed=false`；
- 同 key 找到已有 `SUCCEEDED` 时返回 `replayed=true`；
- 两种情况均为 HTTP 200；
- 首次 HTTP response 丢失后，客户端用相同 key 可获得完全相同的 `invocationId/responseId/result`；
- Action 不返回 Provider request ID、token 或内部 credit 状态。

### 5.3 错误矩阵

| HTTP | code                         | invocationId | retryAfterMs                        | Provider |
| ---: | ---------------------------- | ------------ | ----------------------------------- | -------: |
|  400 | `INVALID_INPUT`              | 无           | 无                                  |       否 |
|  401 | `UNAUTHENTICATED`            | 无           | 无                                  |       否 |
|  402 | `AI_CREDIT_REQUIRED`         | 无           | 无                                  |       否 |
|  409 | `AI_REQUEST_IN_PROGRESS`     | 有           | 默认 3,000                          |       否 |
|  409 | `IDEMPOTENCY_KEY_REUSED`     | 有           | 无                                  |       否 |
|  422 | `AI_INPUT_LIMIT_EXCEEDED`    | 无           | 无                                  |       否 |
|  429 | `AI_ATTEMPT_RATE_LIMITED`    | 无           | 由最早有效 attempt 计算             |       否 |
|  429 | `AI_CONCURRENCY_LIMITED`     | 无           | 默认 3,000                          |       否 |
|  429 | `AI_DISPATCH_RATE_LIMITED`   | 无           | 分钟窗口/下个 UTC 日界的较大值      |       否 |
|  500 | `LOCAL_DISPATCH_FAILED`      | 有           | 无                                  |       否 |
|  500 | `AI_STORED_RESPONSE_INVALID` | 有           | 无                                  |       否 |
|  502 | `PROVIDER_REJECTED`          | 有           | 无                                  |       是 |
|  502 | `PROVIDER_OUTPUT_INVALID`    | 有           | 无                                  |       是 |
|  503 | `AI_ADMISSION_BUSY`          | 可能有       | 默认 1,000，客户端再加随机 jitter   |       否 |
|  503 | `AI_OPERATION_DISABLED`      | 无           | 无                                  |       否 |
|  503 | `PROVIDER_OUTCOME_UNKNOWN`   | 有           | 无；这是终态，不允许同 key 自动重调 |     可能 |

说明：

- `AI_ADMISSION_BUSY` 在明确 attempt/invocation admission timeout 时通常没有 invocationId；若 COMMIT 结果未知恢复已回读到 invocation，则必须返回该 `invocationId/idempotencyKey/status`，不能伪装成未创建；
- busy、credit、限流、并发、operation disabled 和输入拒绝不创建 invocation 时，客户端在同一意图内继续使用原 key；
- 已有 FAILED invocation 使用相同 key 时返回保存的原 error code/HTTP 映射，不调用 Provider；
- SDK timeout、连接中断和无法证明 Provider 未处理的错误统一返回 unknown；
- `finish_reason=length` 归类为 `PROVIDER_OUTPUT_INVALID`；
- 未列出的数据库/程序错误使用框架通用 500，必须确保 Provider 未被静默重试，且不向客户端泄露内部异常。

### 5.4 Idempotency response table

| 已有记录          | payload hash | Action 结果                    |
| ----------------- | ------------ | ------------------------------ |
| 不存在            | 任意         | 继续 Task snapshot 与原子准入  |
| 任意状态          | 不同         | 409 `IDEMPOTENCY_KEY_REUSED`   |
| `RUNNING`         | 相同         | 409 `AI_REQUEST_IN_PROGRESS`   |
| `SUCCEEDED`       | 相同         | 200 保存结果，`replayed=true`  |
| `FAILED`          | 相同         | 原错误码和 HTTP status         |
| `OUTCOME_UNKNOWN` | 相同         | 503 `PROVIDER_OUTCOME_UNKNOWN` |

相同 key 的已有记录查询发生在读取当前 Task 之前。服务端配置、Prompt 或 Task 变化不能破坏旧结果恢复。

### 5.5 COMMIT 结果未知与 Action 返回

`leaseOwner` 在 admission 事务前生成并固定。若连接在 COMMIT acknowledgement 前断开，服务端不能把异常等同于 rollback：

1. 使用新连接按 `(userId, operation, idempotencyKey)` 有界回读；
2. 回读到本次 `leaseOwner` 且进程明确尚未调用 Provider，可使用已冻结 snapshot 继续唯一一次 dispatch；无法确认时不 dispatch，保留 `RUNNING` 给 reaper；
3. 回读到其他 owner 的 invocation 时，按其 payload hash/status 返回；
4. 未回读到 invocation 时，attempt 只能用 `WHERE id = ? AND invocationId IS NULL AND outcome = RECEIVED` 条件更新为 busy；条件未命中必须再次回读；
5. 恢复查询/更新最多做 2 次数据库重试，绝不重调 Provider。

Finalizer 的 response UUID 在事务前生成。finalizer COMMIT acknowledgement 丢失时按 invocation ID 回读：已保存本次 response ID 即返回数据库结果；其他终态按数据库事实返回；仍为 `RUNNING` 才能用相同 response ID 和相同 Provider 证据重试数据库事务，最多 2 次。重试耗尽返回 409 `AI_REQUEST_IN_PROGRESS`；任何路径都不得再次调用 Provider。

## 6. `getAiInvocationStatus` Query

### 6.1 输入

```ts
export const getAiInvocationStatusInputSchema = z
  .object({ invocationId: z.string().uuid() })
  .strict();
```

### 6.2 输出

```ts
export type AiInvocationStatusDto = {
  invocationId: string;
  idempotencyKey: string;
  operation: "generateGptResponse";
  status: AiInvocationStatus;
  errorCode: AiInvocationErrorCode | null;
  responseId: string | null;
  result: GeneratedSchedule | null;
  providerDispatchStartedAt: string;
  completedAt: string | null;
  retryAfterMs: number | null;
};
```

语义：

- Query 找到 owner 的 invocation 后始终返回 HTTP 200，包括 `FAILED` 和 `OUTCOME_UNKNOWN`；
- `RUNNING` 返回 `retryAfterMs=3000`，其他状态为 `null`；
- 只有 `SUCCEEDED` 返回非空 `responseId/result`；
- `FAILED/OUTCOME_UNKNOWN` 返回保存的 errorCode；
- 不存在和非 owner 统一 404 `AI_INVOCATION_NOT_FOUND`，不能让攻击者枚举他人 ID；
- `SUCCEEDED` 但 response 缺失或 schema 非法时记录高优先级告警并返回 500 `AI_STORED_RESPONSE_INVALID`，不得重新调用 Provider。

## 7. Invocation 列表 Queries

### 7.1 用户列表

```ts
export const getMyAiInvocationsInputSchema = z
  .object({
    cursor: z.string().max(512).optional(),
    pageSize: z.number().int().min(1).max(100).default(20),
  })
  .strict();
```

```ts
export type AiInvocationSummaryDto = {
  invocationId: string;
  idempotencyKey: string;
  operation: "generateGptResponse";
  status: AiInvocationStatus;
  errorCode: AiInvocationErrorCode | null;
  responseId: string | null;
  hours: number;
  startedAt: string;
  completedAt: string | null;
};

export type CursorPage<T> = {
  items: T[];
  nextCursor: string | null;
  hasMore: boolean;
};
```

用户列表不返回 token、Provider request ID、hash、credit 内部状态或其他用户信息。客户端需要结果正文时调用单次状态 Query。

### 7.2 管理员列表

```ts
export const getAdminAiInvocationsInputSchema = z
  .object({
    userId: z.string().uuid().optional(),
    status: z
      .enum(["RUNNING", "SUCCEEDED", "FAILED", "OUTCOME_UNKNOWN"])
      .optional(),
    operation: z.literal("generateGptResponse").optional(),
    from: z.string().datetime({ offset: true }).optional(),
    to: z.string().datetime({ offset: true }).optional(),
    cursor: z.string().max(512).optional(),
    pageSize: z.number().int().min(1).max(100).default(50),
  })
  .strict();
```

```ts
export type AdminAiInvocationSummaryDto = AiInvocationSummaryDto & {
  userId: string;
  provider: string;
  model: string;
  providerRequestId: string | null;
  inputTokens: number | null;
  outputTokens: number | null;
  totalTokens: number | null;
  creditAmount: number;
  creditStatus: AiCreditStatus;
  taskCount: number;
  taskFieldCharacters: number;
  canonicalRequestUtf8Bytes: number;
  providerDispatchStartedAt: string;
  requestHashKeyId: string;
  configFingerprint: string;
};
```

管理员合同：

- 未登录返回 401；非 admin 返回 403 `FORBIDDEN`；
- P0 只返回 invocation 摘要，不返回 attempt 明细、Prompt、任务或生成结果正文；允许返回非敏感的 `requestHashKeyId/configFingerprint` 以关联部署证据，但绝不返回 hash secret、secret proof、payload/execution hash；
- `from` inclusive，`to` exclusive；
- 没有时间条件时默认最近 7 天；只有 `from` 时 `to=from+31d`；只有 `to` 时 `from=to-31d`；
- 时间跨度最大 31 天；非法顺序或超限返回 400；
- 所有时间转成 UTC 后查询，不能依赖数据库 session timezone。

### 7.3 Cursor contract

排序固定为：

```text
createdAt DESC, id DESC
```

服务端取 `pageSize + 1` 条判断 `hasMore`。cursor 是 base64url 编码的版本化 JSON：

```ts
type InvocationCursorV1 = {
  v: 1;
  createdAt: string;
  id: string;
  filterFingerprint: string;
};
```

下一页条件：

```text
createdAt < cursor.createdAt
OR (createdAt = cursor.createdAt AND id < cursor.id)
```

`filterFingerprint` 是规范化 owner/admin filters 的 SHA-256，用于拒绝“旧 cursor + 新 filters”的误用。cursor 不是授权凭据，可以被客户端伪造；每次查询仍必须应用 owner/admin 条件。解析失败、版本未知、filter 不匹配返回 400 `INVALID_INPUT`。

## 8. Wasp Spec 注册

建议注册如下：

```ts
query(getGptResponses, {
  entities: ["User", "GptResponse"],
}),
action(generateGptResponse, {
  entities: [
    "User",
    "Task",
    "GptResponse",
    "AiInvocation",
    "AiInvocationAttempt",
    "AiAttemptSuppressionBucket",
  ],
}),
query(getAiInvocationStatus, {
  entities: ["AiInvocation", "GptResponse"],
}),
query(getMyAiInvocations, {
  entities: ["AiInvocation"],
}),
query(getAdminAiInvocations, {
  entities: ["User", "AiInvocation"],
}),
action(deleteUserControlled, {
  auth: true,
  entities: [
    "User",
    "Task",
    "File",
    "ContactFormMessage",
    "GptResponse",
    "AiInvocation",
    "AiInvocationAttempt",
    "AiAttemptSuppressionBucket",
  ],
}),
```

两个 PgBoss jobs 注册在同一 feature spec 或独立 `ai-control.wasp.ts`，但不能重复注册。Job entity 列表以 handler 实际访问为准：

```text
reaper: User, AiInvocation, AiInvocationAttempt
cleanup: AiInvocationAttempt, AiAttemptSuppressionBucket
```

## 9. 数据关系

```mermaid
erDiagram
  User ||--o{ Task : owns
  User ||--o{ GptResponse : owns
  User ||--o{ AiInvocation : owns
  User ||--o{ AiInvocationAttempt : makes
  User ||--o{ AiAttemptSuppressionBucket : aggregates
  AiInvocation ||--o{ AiInvocationAttempt : groups
  AiInvocation o|--o| GptResponse : produces
```

关系语义：

- 一个用户、操作和 idempotency key 最多一个 invocation；
- 一个 invocation 可关联多个入口 attempts；
- 一个 invocation 最多一个 response；
- 只有 `SUCCEEDED` invocation 必须有 response；
- 历史 `GptResponse` 可以没有 invocation，不做伪造 backfill；
- 独立删除被引用的 `GptResponse` 必须被 Restrict；
- 三张直接引用 User 的 AI 表均使用 `Restrict`；用户删除必须走受控服务显式清理，任何遗漏的直接 `User.delete` 都应由数据库拒绝。

## 10. Prisma Schema Proposal

```prisma
enum AiInvocationStatus {
  RUNNING
  SUCCEEDED
  FAILED
  OUTCOME_UNKNOWN
}

enum AiCreditStatus {
  NOT_REQUIRED
  RESERVED
  CONSUMED
  REFUNDED
}

enum AiAttemptOutcome {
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
}

model AiInvocation {
  id                            String             @id @default(uuid())
  userId                        String
  user                          User               @relation(fields: [userId], references: [id], onDelete: Restrict)

  operation                     String             @db.VarChar(64)
  operationVersion              Int
  idempotencyKey                String             @db.Uuid
  hours                         Int
  idempotencyPayloadHash        String             @db.VarChar(64)
  idempotencyHashVersion        Int
  requestHashKeyId              String             @db.VarChar(64)
  executionSnapshotHash         String             @db.VarChar(64)
  executionSnapshotHashVersion  Int
  configFingerprint             String             @db.VarChar(64)

  status                        AiInvocationStatus
  errorCode                     String?            @db.VarChar(64)

  provider                      String             @db.VarChar(32)
  model                         String             @db.VarChar(128)
  promptTemplateVersion         Int
  toolSchemaVersion             Int
  temperature                   Float
  maxCompletionTokens           Int
  providerTimeoutMs             Int
  providerMaxRetries            Int
  providerRequestId             String?            @db.VarChar(255)
  providerDispatchStartedAt     DateTime           @db.Timestamptz(3)

  taskCount                     Int
  taskFieldCharacters           Int
  canonicalRequestUtf8Bytes     Int
  inputTokens                   Int?
  outputTokens                  Int?
  totalTokens                   Int?

  creditAmount                  Int
  creditStatus                  AiCreditStatus

  responseId                    String?            @unique
  response                      GptResponse?       @relation(fields: [responseId], references: [id], onDelete: Restrict)
  attempts                      AiInvocationAttempt[]

  leaseOwner                    String             @db.VarChar(128)
  leaseVersion                  Int
  leaseExpiresAt                DateTime           @db.Timestamptz(3)
  lastTransitionAt              DateTime           @db.Timestamptz(3)
  startedAt                     DateTime           @db.Timestamptz(3)
  completedAt                   DateTime?          @db.Timestamptz(3)
  createdAt                     DateTime           @default(now()) @db.Timestamptz(3)
  updatedAt                     DateTime           @updatedAt @db.Timestamptz(3)

  @@unique([userId, operation, idempotencyKey])
  @@index([userId, providerDispatchStartedAt])
  @@index([userId, status])
  @@index([status, leaseExpiresAt])
  @@index([status, createdAt, id])
  @@index([operation, createdAt, id])
  @@index([userId, createdAt, id])
  @@index([createdAt, id])
}

model AiInvocationAttempt {
  id                            String            @id @default(uuid())
  invocationId                  String?
  invocation                    AiInvocation?     @relation(fields: [invocationId], references: [id], onDelete: Cascade)
  userId                        String
  user                          User              @relation(fields: [userId], references: [id], onDelete: Restrict)

  operation                     String            @db.VarChar(64)
  idempotencyKey                String            @db.Uuid
  hours                         Int
  idempotencyPayloadHash        String            @db.VarChar(64)
  idempotencyHashVersion        Int
  requestHashKeyId              String            @db.VarChar(64)
  executionSnapshotHash         String?           @db.VarChar(64)
  executionSnapshotHashVersion  Int?

  outcome                       AiAttemptOutcome
  httpStatus                    Int?
  errorCode                     String?           @db.VarChar(64)
  startedAt                     DateTime          @db.Timestamptz(3)
  completedAt                   DateTime?         @db.Timestamptz(3)
  createdAt                     DateTime          @default(now()) @db.Timestamptz(3)

  @@index([userId, startedAt])
  @@index([invocationId, createdAt])
  @@index([createdAt])
}

model AiAttemptSuppressionBucket {
  id                      String   @id @default(uuid())
  userId                  String
  user                    User     @relation(fields: [userId], references: [id], onDelete: Restrict)
  operation               String   @db.VarChar(64)
  windowStartedAt         DateTime @db.Timestamptz(3)
  suppressedAttemptCount  Int      @default(1)
  firstSuppressedAt       DateTime @db.Timestamptz(3)
  lastSuppressedAt        DateTime @db.Timestamptz(3)
  createdAt               DateTime @default(now()) @db.Timestamptz(3)
  updatedAt               DateTime @updatedAt @db.Timestamptz(3)

  @@unique([userId, operation, windowStartedAt])
  @@index([userId, windowStartedAt])
  @@index([createdAt])
}
```

现有模型增加反向关系和 Task 索引：

```prisma
model User {
  aiInvocations                AiInvocation[]
  aiInvocationAttempts         AiInvocationAttempt[]
  aiAttemptSuppressionBuckets  AiAttemptSuppressionBucket[]
}

model GptResponse {
  invocation AiInvocation?
}

model Task {
  @@index([userId, createdAt, id])
}
```

## 11. 字段语义

### 11.1 `AiInvocation`

| 字段组          | 权威语义                                                             |
| --------------- | -------------------------------------------------------------------- |
| identity        | 一个用户、operation、key 的唯一调用摘要                              |
| payload hash    | 只绑定 `operation + hours`，用于检测 key 被不同客户端 payload 复用   |
| execution hash  | 绑定首次冻结 Task、Prompt/schema/model/timeout/retry 配置            |
| hash key/config | `requestHashKeyId/configFingerprint` 关联非敏感部署证据，不含 secret |
| dispatch time   | 已提交 Provider dispatch intent；不证明 Provider 收到请求            |
| usage           | Provider 返回的 nullable 证据；不等于最终账单                        |
| credit          | 产品权益的预留/消费/退款；不能代替 Provider 成本统计                 |
| response        | 成功结果一对一引用；旧 response 允许无 invocation                    |
| lease           | worker/reaper 竞争的 CAS 版本和过期时间                              |
| transitions     | `lastTransitionAt/completedAt` 使用数据库实际时钟                    |

`AiInvocation` 不保存完整 execution snapshot，Task 修改后不能通过 hash 还原 Prompt。

`providerDispatchStartedAt/startedAt/leaseExpiresAt/lastTransitionAt` 必须由取得锁后的数据库时间显式写入；`createdAt @default(now())` 只是 schema fallback，创建 invocation 时也显式写同一个 dbNow。`updatedAt` 不参与限流、lease 或审计时序判断。

### 11.2 `AiInvocationAttempt`

- 基础鉴权、hours/key 语法和 attempt rate limit 通过后创建；
- 相同 key 的重放也创建 attempt，但不增加 dispatch；
- attempt admission 自身 lock timeout 或超限流量不保证逐条记录；
- `idempotencyHashVersion/requestHashKeyId` 自创建即存在；
- 关联 invocation 时复制其 execution hash/version；
- `RECEIVED/ACCEPTED` 可能因进程退出保持未完成；
- 它是可更新的入口摘要，不是 append-only event。

attempt 滑动窗口只按显式 `startedAt` 统计，不使用可能冻结在 transaction start 的 `createdAt @default(now())`。

### 11.3 `AiAttemptSuppressionBucket`

- 同一用户、operation、UTC minute 最多一行；
- attempt 超限后 best-effort upsert；
- bucket 写失败不改变原 429 决策；
- 只限制日志行增长，不提供网络层 DDoS 防护。

### 11.4 Attempt outcome mapping

| outcome                         | 使用时机                                                 | HTTP |
| ------------------------------- | -------------------------------------------------------- | ---: |
| `RECEIVED`                      | attempt 已创建，尚未完成后续决策                         | null |
| `ACCEPTED`                      | invocation admission 已提交，等待 Provider/finalizer     | null |
| `REPLAYED`                      | 已有 SUCCEEDED 结果重放                                  |  200 |
| `IN_PROGRESS`                   | 已有 RUNNING                                             |  409 |
| `REJECTED_INVALID_INPUT`        | 进入 attempt 后发现的业务输入错误；raw schema 错误无记录 |  400 |
| `REJECTED_INPUT_LIMIT`          | Task/Prompt 上界失败                                     |  422 |
| `REJECTED_NO_CREDIT`            | 原子 credit 预留失败                                     |  402 |
| `REJECTED_RATE_LIMIT`           | invocation concurrency/dispatch 限制                     |  429 |
| `REJECTED_ADMISSION_BUSY`       | attempt 已创建，但 invocation admission 超时             |  503 |
| `REJECTED_DEPLOYMENT_DISABLED`  | 当前新节点禁用                                           |  503 |
| `REJECTED_IDEMPOTENCY_CONFLICT` | 相同 key、不同 payload                                   |  409 |
| `PROVIDER_REJECTED`             | Provider 明确 HTTP 失败                                  |  502 |
| `PROVIDER_OUTPUT_INVALID`       | 截断、tool arguments 或业务 schema 非法                  |  502 |
| `LOCAL_DISPATCH_FAILED`         | 可证明网络发送前本地失败                                 |  500 |
| `OUTCOME_UNKNOWN`               | 网络/进程/lease 结果未知                                 |  503 |
| `SUCCEEDED`                     | 成功保存 response                                        |  200 |

attempt rate limit 自身超限时不创建逐条 attempt，因此没有 `REJECTED_RATE_LIMIT` 行，只增加 suppression bucket。

## 12. PostgreSQL Constraints

Prisma 不能表达全部跨字段 CHECK，migration 必须补充原生 SQL。约束失败必须回滚事务并报警，不能降级绕过。

### 12.1 User credit

```sql
ALTER TABLE "User"
  ADD CONSTRAINT "User_credits_nonnegative"
  CHECK ("credits" >= 0) NOT VALID;

ALTER TABLE "User"
  VALIDATE CONSTRAINT "User_credits_nonnegative";
```

执行前先查询负余额；发现脏数据则停止，不自动修正。

### 12.2 Invocation state/response

```sql
ALTER TABLE "AiInvocation"
ADD CONSTRAINT "AiInvocation_state_shape" CHECK (
  (
    "status" = 'RUNNING'
    AND "responseId" IS NULL
    AND "completedAt" IS NULL
    AND "errorCode" IS NULL
  )
  OR (
    "status" = 'SUCCEEDED'
    AND "responseId" IS NOT NULL
    AND "completedAt" IS NOT NULL
    AND "errorCode" IS NULL
  )
  OR (
    "status" = 'FAILED'
    AND "responseId" IS NULL
    AND "completedAt" IS NOT NULL
    AND "errorCode" IN (
      'PROVIDER_REJECTED',
      'PROVIDER_OUTPUT_INVALID',
      'LOCAL_DISPATCH_FAILED'
    )
  )
  OR (
    "status" = 'OUTCOME_UNKNOWN'
    AND "responseId" IS NULL
    AND "completedAt" IS NOT NULL
    AND "errorCode" = 'PROVIDER_OUTCOME_UNKNOWN'
  )
);
```

success finalizer 必须在一个 CAS update 中同时写 `SUCCEEDED + responseId + completedAt + creditStatus`。因为 response 需先在事务中创建，CAS=0 必须抛内部回滚信号，不能提交孤儿 response。

Finalizer 只有在事务开始时以 conditional `SELECT ... FOR UPDATE` 未锁到 `RUNNING` 行，才是正常竞争败方；此时随后重新读取 invocation 并返回数据库已保存终态。若 Provider 已成功但 reaper 先保存 `OUTCOME_UNKNOWN`，worker 必须返回该 unknown，不能返回本地生成内容。成功锁到 `RUNNING` 后，同一事务中的 CAS=0 不可能是正常竞争，统一视为 `FinalizerInvariantError`：整笔事务回滚并触发 critical alert。

### 12.3 Credit/status

```sql
ALTER TABLE "AiInvocation"
ADD CONSTRAINT "AiInvocation_credit_shape" CHECK (
  (
    "creditStatus" = 'NOT_REQUIRED'
    AND "creditAmount" = 0
  )
  OR (
    "creditStatus" = 'RESERVED'
    AND "creditAmount" = 1
    AND "status" = 'RUNNING'
  )
  OR (
    "creditStatus" = 'CONSUMED'
    AND "creditAmount" = 1
    AND "status" = 'SUCCEEDED'
  )
  OR (
    "creditStatus" = 'REFUNDED'
    AND "creditAmount" = 1
    AND "status" IN ('FAILED', 'OUTCOME_UNKNOWN')
  )
);
```

订阅用户在任意 invocation 状态都保持 `NOT_REQUIRED + amount=0`。非订阅用户从 `RESERVED` 只能转 `CONSUMED` 或 `REFUNDED`。

### 12.4 Bounds and evidence

```sql
ALTER TABLE "AiInvocation"
ADD CONSTRAINT "AiInvocation_bounds" CHECK (
  "hours" BETWEEN 1 AND 24
  AND "operationVersion" >= 1
  AND "idempotencyHashVersion" >= 1
  AND "executionSnapshotHashVersion" >= 1
  AND char_length("requestHashKeyId") BETWEEN 1 AND 64
  AND "taskCount" BETWEEN 1 AND 10
  AND "taskFieldCharacters" BETWEEN 0 AND 5320
  AND "canonicalRequestUtf8Bytes" BETWEEN 1 AND 16384
  AND "maxCompletionTokens" BETWEEN 1 AND 2000
  AND "providerTimeoutMs" > 0
  AND "providerMaxRetries" = 0
  AND "temperature" BETWEEN 0 AND 2
  AND "leaseVersion" >= 1
  AND "leaseExpiresAt" > "providerDispatchStartedAt"
  AND ("inputTokens" IS NULL OR "inputTokens" >= 0)
  AND ("outputTokens" IS NULL OR "outputTokens" >= 0)
  AND ("totalTokens" IS NULL OR "totalTokens" >= 0)
  AND "idempotencyPayloadHash" ~ '^[0-9a-f]{64}$'
  AND "executionSnapshotHash" ~ '^[0-9a-f]{64}$'
  AND "configFingerprint" ~ '^[0-9a-f]{64}$'
);
```

若输入/输出联合 smoke 调整 task/token 上限，必须先更新该约束设计，不能只改环境变量。

### 12.5 Attempt shape

```sql
ALTER TABLE "AiInvocationAttempt"
ADD CONSTRAINT "AiInvocationAttempt_shape" CHECK (
  "hours" BETWEEN 1 AND 24
  AND "idempotencyHashVersion" >= 1
  AND char_length("requestHashKeyId") BETWEEN 1 AND 64
  AND "idempotencyPayloadHash" ~ '^[0-9a-f]{64}$'
  AND (
    ("invocationId" IS NULL
      AND "executionSnapshotHash" IS NULL
      AND "executionSnapshotHashVersion" IS NULL)
    OR
    ("invocationId" IS NOT NULL
      AND "executionSnapshotHash" ~ '^[0-9a-f]{64}$'
      AND "executionSnapshotHashVersion" >= 1)
  )
  AND (
    ("completedAt" IS NULL AND "httpStatus" IS NULL)
    OR
    ("completedAt" IS NOT NULL AND "httpStatus" BETWEEN 100 AND 599)
  )
);
```

### 12.6 Suppression bucket

```sql
ALTER TABLE "AiAttemptSuppressionBucket"
ADD CONSTRAINT "AiAttemptSuppressionBucket_shape" CHECK (
  "suppressedAttemptCount" >= 1
  AND "firstSuppressedAt" <= "lastSuppressedAt"
  AND "windowStartedAt" = (
    date_trunc('minute', "windowStartedAt" AT TIME ZONE 'UTC')
    AT TIME ZONE 'UTC'
  )
);
```

最终 SQL 必须在目标 PostgreSQL/Prisma migration 上验证 enum literal、identifier 和函数可用于 CHECK，不能只凭文档复制执行。

## 13. State / Credit Transition Matrix

| From      | To                | response            | credit 非订阅       | credit 订阅  | errorCode                  |
| --------- | ----------------- | ------------------- | ------------------- | ------------ | -------------------------- |
| new       | `RUNNING`         | null                | reserve -> RESERVED | NOT_REQUIRED | null                       |
| `RUNNING` | `SUCCEEDED`       | create/link same tx | CONSUMED            | NOT_REQUIRED | null                       |
| `RUNNING` | `FAILED`          | null                | refund -> REFUNDED  | NOT_REQUIRED | provider/local stable code |
| `RUNNING` | `OUTCOME_UNKNOWN` | null                | refund -> REFUNDED  | NOT_REQUIRED | `PROVIDER_OUTCOME_UNKNOWN` |

不存在其他合法迁移。terminal 状态不允许重新进入 RUNNING，也不允许修改为另一个 terminal 状态。

CAS 条件至少包括：

```text
id
status = RUNNING
leaseVersion = expected
creditStatus = expected
```

worker 还比较 leaseOwner；reaper 使用 `leaseExpiresAt <= clock_timestamp()`。最初 conditional lock 未取得时回读数据库 terminal，不产生 response、credit 或 attempt terminal 副作用；已锁到 `RUNNING` 后 CAS=0 必须回滚并报警，不能作为普通 no-op。

## 14. Query / Index Mapping

| 访问模式                        | 条件/排序                             | 支撑索引                                      |
| ------------------------------- | ------------------------------------- | --------------------------------------------- |
| idempotency lookup              | userId + operation + key              | unique `(userId, operation, idempotencyKey)`  |
| user in-flight                  | userId + status=RUNNING               | `(userId, status)`                            |
| global in-flight                | status=RUNNING                        | `(status, createdAt, id)` 左前缀              |
| user dispatch minute/day        | userId + dispatchAt range             | `(userId, providerDispatchStartedAt)`         |
| reaper                          | status=RUNNING + leaseExpiresAt range | `(status, leaseExpiresAt)`                    |
| user invocation page            | userId + createdAt/id descending      | `(userId, createdAt, id)`                     |
| admin status page               | status + createdAt/id                 | `(status, createdAt, id)`                     |
| admin operation page            | operation + createdAt/id              | `(operation, createdAt, id)`                  |
| admin unfiltered page           | createdAt/id                          | `(createdAt, id)`                             |
| attempt sliding window          | userId + startedAt range              | `(userId, startedAt)`                         |
| linked attempt cleanup/finalize | invocationId + createdAt              | `(invocationId, createdAt)`                   |
| attempt retention               | createdAt                             | `(createdAt)`                                 |
| suppression upsert              | userId + operation + minute           | unique `(userId, operation, windowStartedAt)` |
| suppression retention           | createdAt                             | `(createdAt)`                                 |
| bounded Task snapshot           | userId, order createdAt/id, take 11   | `(userId, createdAt, id)`                     |

实现后必须用目标等价 PostgreSQL 的 `EXPLAIN` 验证关键查询，而不是仅凭索引名称声明命中。

## 15. Transaction and Isolation Matrix

| 路径                   | Isolation       | 锁                         | DB time                             | 外部网络 |
| ---------------------- | --------------- | -------------------------- | ----------------------------------- | -------- |
| attempt admission      | READ COMMITTED  | user advisory              | 取锁后 `clock_timestamp()`          | 无       |
| Task bounded snapshot  | REPEATABLE READ | 无 advisory                | 仅用于审计/statement timeout        | 无       |
| invocation admission   | READ COMMITTED  | user -> global advisory    | 两把锁后 `clock_timestamp()`        | 无       |
| Provider adapter       | 无 DB tx        | 无                         | SDK timeout 45s                     | OpenAI   |
| terminal finalizer     | READ COMMITTED  | conditional row FOR UPDATE | 行锁后 `clock_timestamp()`          | 无       |
| reaper finalizer       | READ COMMITTED  | conditional row FOR UPDATE | expiry/CAS 使用 `clock_timestamp()` | 无       |
| status/list Query      | default read    | 无                         | DTO 时间转 UTC                      | 无       |
| controlled user delete | READ COMMITTED  | user advisory              | 取锁后 `clock_timestamp()`          | 无       |

admission 默认 timeout：

```text
PostgreSQL lock_timeout       2,000 ms
PostgreSQL statement_timeout  8,000 ms
Prisma maxWait                2,000 ms
Prisma transaction timeout   10,000 ms
```

事务开始后通过参数化 `set_config(..., true)` 设置 local timeout。数据库 `55P03/57014` 和对应 Prisma timeout 代表明确的 admission lock/statement timeout，可映射为 `AI_ADMISSION_BUSY`，不能降级为绕过限制继续调用 Provider；连接在 COMMIT 阶段断开属于“结果未知”，必须按 5.5 回读，不能直接覆盖 attempt。

Finalizer、reaper、retention 的上界与重试合同：

| 路径      | row lock | statement | Prisma maxWait | transaction | DB-only retry |
| --------- | -------: | --------: | -------------: | ----------: | ------------: |
| finalizer |    2,000 |     5,000 |          2,000 |       8,000 |             2 |
| reaper    |      500 |     5,000 |          2,000 |       8,000 |             1 |
| retention |      500 |    10,000 |          2,000 |      15,000 |             1 |

单位均为 ms。reaper/retention 选择行时使用 `FOR UPDATE SKIP LOCKED`。Finalizer 重试耗尽后保留 `RUNNING` 给 reaper；reaper/retention 耗尽后保留原数据等待下一轮。所有重试仅操作数据库，绝不调用 Provider；分别记录 timeout、DB retry 和 invariant 指标并设置告警。

## 16. Retention and Deletion

### 16.1 Retention

- `AiInvocationAttempt`：30 天；
- `AiAttemptSuppressionBucket`：30 天；
- 每日 PgBoss job 分批删除，每批建议 1,000，循环次数有上限；
- 每批使用 `FOR UPDATE SKIP LOCKED` 和第 15 节 retention timeout；最多 1 次数据库重试，失败留待下次 job；
- `AiInvocation/GptResponse`：随账户和产品历史生命周期；
- P0 不做分区、冷归档或法务保留。

### 16.2 Controlled user deletion

所有账户删除入口必须调用同一个服务：

1. 设置 local timeout 并取得 user advisory lock；
2. 查询该用户 `RUNNING` invocation；存在则拒绝删除；
3. 先删除 `AiInvocation`，解除 response Restrict 引用；
4. 再删除 GptResponse、attempt、suppression bucket 和 User；
5. 全部在一个短事务，失败整体回滚。

P0 将该服务暴露为仅管理员可调用的 `deleteUserControlled` Action，不增加删除 UI。输入为严格的 `{ userId: UUID }`；管理员不能删除当前登录的自己。成功只返回 `{ userId, deleted: true }`。稳定错误合同如下：

| HTTP | code                                     | 条件                        |
| ---- | ---------------------------------------- | --------------------------- |
| 400  | `CONTROLLED_USER_DELETE_INVALID_INPUT`   | input 非法                  |
| 401  | `CONTROLLED_USER_DELETE_UNAUTHENTICATED` | 未登录                      |
| 403  | `CONTROLLED_USER_DELETE_FORBIDDEN`       | 非管理员                    |
| 404  | `CONTROLLED_USER_DELETE_NOT_FOUND`       | 目标 User 不存在            |
| 409  | `CONTROLLED_USER_DELETE_SELF_FORBIDDEN`  | 管理员试图删除自己          |
| 409  | `CONTROLLED_USER_DELETE_RUNNING`         | 目标存在 RUNNING invocation |

`CONTROLLED_USER_DELETE_RUNNING` 的 error data 额外返回 `runningInvocationCount`。若目标仍有 Task、File、ContactFormMessage 等非 AI 子记录，底层 User FK 会让整个事务失败并回滚；现有账户生命周期服务必须先按各自合同清理这些记录，不能在本 Action 内静默扩大删除范围。

三个直接引用 User 的 AI 外键都使用 `Restrict`。因此存在任意 AI invocation、attempt 或 suppression bucket 时，遗漏受控流程的直接 `User.delete` 必须由数据库拒绝；受控服务负责显式清理全部子记录。这样可避免 Provider 仍执行时丢失成本/幂等证据。上线前仍必须盘点所有 auth/admin 删除入口；数据库超级用户主动删除约束或绕过 FK 不在应用保证内。

## 17. Migration and Backfill

### 17.1 Preflight queries

只读检查至少包含：

```sql
SELECT COUNT(*) AS negative_credit_users
FROM "User"
WHERE "credits" < 0;

SELECT "userId", COUNT(*) AS task_count
FROM "Task"
GROUP BY "userId"
HAVING COUNT(*) > 10;

SELECT COUNT(*) AS oversized_tasks
FROM "Task"
WHERE char_length("description") > 500
   OR char_length("time") > 32;
```

只报告数量；确需定位时，把受影响 user/task ID 写入受限的本地运维输出，不把 ID 或任务正文复制到公开 PR、CI artifact 或应用日志。

### 17.2 Migration order

1. 建立外层 Action 关闭能力或完成全量兼容 guard；
2. 排空原始未保护实例；
3. 添加 enums、新表、关系和新表约束；
4. 对 User credit 使用 `NOT VALID -> VALIDATE`；
5. 添加 Task 排序索引；数据量大时使用独立 concurrent index migration；
6. 运行 schema/constraint/index verification；
7. 部署新服务但保持 AI disabled；
8. canary 验证后只向新服务池恢复流量。

每个 DDL 设置 lock/statement timeout。不能笼统声称 schema 纯 additive：User CHECK validation 和既有 Task index 都会访问存量表。

### 17.3 Backfill policy

- 新表没有历史 invocation backfill；
- 现有 `GptResponse` 保持 `invocation=null`；
- 不根据旧 response 时间猜测 idempotency、Provider request ID、token 或 credit 状态；
- 历史超限 Task 不截断、不自动修改，生成时返回 422；
- migration 不修复负 credits，发现即停止并要求显式数据决策。

### 17.4 Rollback

- 先通过共同关闭能力切断 AI Action；
- 等待或收敛 RUNNING；
- 只回到认识关闭能力的 guard 版本；
- 保留新表、约束和 invocation 数据；
- 常规回滚不 drop tables、不删除审计数据；
- 原始未保护版本不能重新接收 AI 流量。

## 18. Compatibility and Versioning

### 18.1 Existing API

- `generateGptResponse` 从 `{ hours }` 变为 `{ hours, idempotencyKey }`，属于 breaking input change；
- 成功返回从裸 `GeneratedSchedule` 变为 envelope，属于 breaking output change；
- 页面必须与新服务协调发布；
- 旧客户端命中新服务会安全 400/503，但不能调用 Provider；
- 新客户端命中原始旧服务可能被旧 Zod 去除额外 key 后绕过控制，因此混合版本期间必须关闭 Action；
- 现有 `getGptResponses` 暂时保留，避免无关历史 UI 重构。
- 为保证新生成输入上界，按当前代码真实字段修改 validator：`createTask` 只给 `description` 增加 `<=500`；`updateTask` 只给 `time` 增加 `<=32`，`isDone` 继续是 boolean。未来开放 description 更新时再给对应 update schema 增加相同上限；历史超限行仍由生成时两阶段预检拒绝。

### 18.2 Hash versions

- `idempotencyHashVersion=1`；
- `executionSnapshotHashVersion=1`；
- attempt 保存自己的 payload version 和 `requestHashKeyId`，关联 invocation 后复制 execution version；
- `AI_REQUEST_HASH_SECRET` 必须严格 Base64 解码，实际 decoded bytes 至少 32，所有实例一致；同时配置非空 `AI_REQUEST_HASH_KEY_ID`；
- P0 不轮换；未来轮换必须使用 versioned keyring，不能直接覆盖旧 secret。

### 18.3 配置版本与 readiness

- 每个 invocation 固化 `requestHashKeyId/configFingerprint`；
- `AI_EXPECTED_CONFIG_FINGERPRINT` 与节点计算值不同时 readiness=false；
- fingerprint 改变时建立新的同质服务池并重新留存部署证据，不能让不同配置节点随机共同承接 AI 流量；
- `AI_OPERATIONS_ENABLED` 不参与 fingerprint，允许新节点先以 disabled canary 验证；
- readiness 返回的信息只用于内部健康检查/部署证明，不暴露 secret proof。

### 18.4 Cursor version

- cursor 自带 `v=1`；
- 服务端只接受已知版本；
- DTO 新增可选字段可以向后兼容，删除/改名/改变枚举语义需要新 API contract version；
- cursor 只保证短期翻页，不承诺跨部署永久有效。

## 19. Validation Matrix

### 19.1 API contract

| Case                               | Expected                                  |
| ---------------------------------- | ----------------------------------------- |
| missing/invalid key                | 400，无 attempt/invocation/Provider       |
| hours 0、25、小数                  | 400，无 Provider                          |
| extra model/temperature field      | strict schema 400                         |
| same key + same payload + success  | 200 identical saved result, replayed=true |
| same key + different hours         | 409 conflict, Provider=0                  |
| same key while RUNNING             | 409 + invocationId + retryAfterMs         |
| pre-invocation busy/credit/limit   | 保留同一 key；条件恢复后可继续同一意图    |
| status query for FAILED/UNKNOWN    | 200 status DTO，不调用 Provider           |
| status query non-owner/not found   | indistinguishable 404                     |
| non-admin admin query              | 403                                       |
| invalid/tampered cursor            | 400，不扩大 owner/admin scope             |
| page boundary same createdAt       | id tie-break，无重复/遗漏                 |
| SUCCEEDED response missing/invalid | 500 stored-response error，报警，不重调   |

### 19.2 Database constraints

| Invalid mutation                            | Expected rejection   |
| ------------------------------------------- | -------------------- |
| User credits -1                             | User CHECK           |
| RUNNING + completedAt                       | state CHECK          |
| SUCCEEDED + responseId null                 | state CHECK          |
| FAILED + errorCode null                     | state CHECK          |
| RESERVED + amount 0                         | credit CHECK         |
| CONSUMED + FAILED                           | credit CHECK         |
| negative token                              | bounds CHECK         |
| leaseVersion 0                              | bounds CHECK         |
| malformed hash                              | bounds/attempt CHECK |
| empty hash key ID / malformed fingerprint   | bounds/attempt CHECK |
| invocationId without execution hash version | attempt CHECK        |
| suppression count 0                         | suppression CHECK    |
| delete referenced successful GptResponse    | FK Restrict          |
| direct User.delete with any AI child        | FK Restrict          |

### 19.3 Concurrency and time

- 两个独立 Node 进程/数据库连接同时创建相同 key；
- credit=1 时两个不同 key 并发；
- attempt 和 invocation admission lock timeout；
- user lock 人为等待后确认 startedAt/dispatchAt/lease 从取锁后的 `clock_timestamp()` 开始；
- database session timezone 非 UTC 的日界和 suppression minute；
- finalizer 与 reaper 同时竞争；
- finalizer 最初未锁到 RUNNING 时回读 terminal，Provider 本地结果不得返回；
- 已锁到 RUNNING 后故障注入 CAS=0，验证 rollback 和 critical invariant alert；
- admission COMMIT acknowledgement 丢失，按 key/leaseOwner 回读且 Provider 最多一次；
- finalizer COMMIT acknowledgement 丢失，复用 response ID，仅 DB retry 且 Provider 最多一次；
- finalizer/reaper/retention 的 row-lock、statement、transaction timeout 与重试耗尽路径；
- 用户删除与 RUNNING/finalizer 竞争；
- 事务中 CAS 后故障，验证 response/credit/status 整体回滚；
- model、limit、timeout、key ID 或 secret 漂移时 fingerprint 不同且 readiness=false。

## 20. Open Decisions

以下仍沿用 System Design v0.3 的 provisional recommendation，进入实现前确认：

| Decision                  | Recommendation                                       |
| ------------------------- | ---------------------------------------------------- |
| input/output joint limits | smoke 1–10 tasks、500/32 chars、16 KiB、2,000 tokens |
| unknown credit            | refund；dispatch 保留；同 key 永不重调               |
| invalid output credit     | refund as UX compensation；保存 usage/dispatch       |
| admin P0 payload          | invocation summary only；attempt detail P1           |
| cross-instance proof      | 两个独立 Node process；最低不能低于两个独立连接      |
| workspace isolation       | 干净 worktree，不混入现有 HTML animation 改动        |

如果时间不足，管理员列表和 retention 自动化可以后移；不能削弱 idempotency、数据库时间、真正有界 Task 读取、admission timeout/COMMIT unknown、credit/state constraints、finalizer invariant、reaper、后台等待上界、配置 readiness 和混合版本关闭合同。

## 21. Implementation Checklist

### API

- [ ] Action/Query Zod schemas 使用 `.strict()`；
- [ ] 返回显式 DTO，不返回 Prisma entity；
- [ ] `HttpError.data.code` 与矩阵一致；
- [ ] 同一意图在所有 pre-invocation 拒绝后保留 key；
- [ ] admission/finalizer COMMIT unknown 按稳定标识回读；
- [ ] owner 条件进入数据库 where；
- [ ] admin 权限在服务端检查；
- [ ] cursor 版本、filters 和 page size 校验；
- [ ] 旧 `getGptResponses` 兼容路径保留。

### Data

- [ ] 三张新表、三个 enums 和反向关系；
- [ ] unique/FK/三个 User `Restrict`/response `Restrict`/索引；
- [ ] User credit、state、credit、bounds、attempt、suppression CHECK；
- [ ] 所有窗口/lease 时间为 `timestamptz(3)`；
- [ ] hash versions、requestHashKeyId、configFingerprint 完整；
- [ ] Task `(userId, createdAt, id)` 索引；
- [ ] migration preflight/verify/rollback 命令留证。

### Proof

- [ ] Provider fake 证明拒绝和重放的调用次数为 0；
- [ ] 两进程/两连接证明 unique、credit 和 CAS；
- [ ] lock wait、后台 timeout、UTC、超大 Task、deletion race 和直接 User.delete；
- [ ] finalizer loser/invariant 与两类 COMMIT acknowledgement 丢失；
- [ ] readiness 拒绝跨节点关键配置漂移；
- [ ] exact lockfile OpenAI SDK version；
- [ ] Wasp build/typecheck、数据库测试和 Playwright exit 0；
- [ ] 证据绑定最终 commit SHA。

## 22. Proof Boundary

API 200/202、存在 invocation、存在 request ID 或单个测试通过，都不能单独证明 Provider 最终收单或最终账单。本文能定义并验证的是应用层输入、幂等、准入、状态、credit、查询、配置 fingerprint/readiness 和数据库约束；`Restrict` 能证明普通受约束数据库连接不能直接删除仍有 AI 子记录的 User。

本文仍不能证明：

- Provider 对 OUTCOME_UNKNOWN 的最终处理结果；
- token 等于最终货币账单；
- attempt 限流抵御 DDoS；
- 历史 execution hash 可以还原 Prompt；
- 拥有 DDL/超级用户权限的操作者不会主动移除或绕过数据库约束；
- 该 schema 已适用于其他 AI 操作。
