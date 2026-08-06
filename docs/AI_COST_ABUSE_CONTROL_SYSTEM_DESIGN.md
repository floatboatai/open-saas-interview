# AI 成本与滥用控制 System Design

- 文档版本：v0.3
- 状态：第四轮技术评审的五项 P0 已纳入；PRD v0.5 已同步；六项产品/验收参数待确认
- 对应 PRD：[AI_COST_ABUSE_CONTROL_PRD.md](./AI_COST_ABUSE_CONTROL_PRD.md)
- 目标项目：`floatboatai/open-saas-interview`
- 基线：上游 `HEAD=22c2013`
- 实施范围：现有 AI Scheduler 的 `generateGptResponse`

## 1. 设计目标

本设计把 PRD v0.5 转换为可实现、可测试的服务端方案。P0 必须保证：

1. 无 credit、被限流或部署节点禁用的请求不会调用 Provider；
2. 同一用户、操作和 idempotency key 最多启动一次 Provider 调用；
3. 同 key 重试不受任务或服务端配置变化影响；
4. dispatch 准入、credit 预留和 `RUNNING` 记账原子完成；
5. terminal 状态、响应和 credit 变化在同一事务内收敛；
6. 崩溃后不会自动重复调用结果未知的 Provider 请求；
7. attempt 流量和 Provider dispatch 成本使用两套独立限制；
8. 单次输入、输出和等待时间有明确上界；
9. 用户和管理员能查询稳定的调用状态摘要。

### 1.1 非目标

P0 不建设通用 AI Gateway，不计算最终货币账单，不提供 Admin UI，不实现跨实例实时 kill switch，不保存完整 Prompt/任务快照，不承诺防御网络层或数据库层 DDoS，也不迁移现有模型。

### 1.2 不可破坏的设计约束

- Provider 网络调用永远在数据库事务之外；
- 所有受 advisory lock 保护的读写必须使用同一个 interactive transaction 的 `tx`；
- 所有 admission lock 必须有等待上限；取得全部锁后再读取 PostgreSQL `clock_timestamp()`；
- transaction COMMIT 结果未知时必须回读数据库收敛，不能把“未收到提交确认”当成“已回滚”；
- 事务内需要持久化的拒绝必须先返回 typed decision，提交后再抛 `HttpError`；
- `RUNNING` 是唯一 in-flight 状态；
- Provider dispatch 计数一旦提交永不回退，即使用户 credit 已退款；
- `FAILED` 与 `OUTCOME_UNKNOWN` 使用原 key 只能重放终态，不能再次调用 Provider；
- token 和 Provider request ID 缺失时保存 `null`，不能填 0；
- `AiInvocation`、`AiInvocationAttempt` 都是可更新摘要，不称为 append-only 审计账本。
- 除有意 canary 的 `AI_OPERATIONS_ENABLED` 外，活动节点必须通过同一 AI config fingerprint readiness gate。

## 2. 系统上下文

```mermaid
flowchart LR
  Client["AI Scheduler 页面"] --> Action["Wasp generateGptResponse Action"]
  Client --> Query["Wasp invocation Queries"]
  Action --> Attempt["Attempt Admission"]
  Action --> Snapshot["Execution Snapshot Builder"]
  Action --> Admission["Invocation Admission"]
  Admission --> DB[(PostgreSQL)]
  Attempt --> DB
  Action --> Provider["OpenAI Provider Adapter"]
  Provider --> OpenAI["OpenAI API"]
  Action --> Finalizer["Atomic Finalizers"]
  Finalizer --> DB
  Jobs["PgBoss Reaper and Retention Jobs"] --> DB
  Query --> DB
```

请求分为四段：

1. **入口保护**：鉴权、基础语法校验、attempt 滑动窗口；
2. **准入决策**：幂等重查、输入冻结、并发/dispatch 限制、credit 预留、创建 `RUNNING`；
3. **外部执行**：事务外调用 Provider，单次 HTTP、45 秒 timeout；
4. **状态收敛**：成功、失败或未知 finalizer；崩溃遗留由 reaper 收敛。

## 3. 组件与文件边界

建议在现有 `template/app/src/demo-ai-app` 内增加窄作用域模块，不抽象成通用 Gateway：

```text
template/app/
├─ schema.prisma
├─ src/demo-ai-app/
│  ├─ demo-ai-app.wasp.ts
│  ├─ operations.ts                         # Wasp Action/Query adapter
│  ├─ ai-control/
│  │  ├─ config.ts                          # P0 固定阈值及环境变量解析
│  │  ├─ contracts.ts                       # DTO、状态、typed decision
│  │  ├─ canonical.ts                       # 双 hash 和 canonical serializer
│  │  ├─ executionSnapshot.ts               # 有界读取、排序和不可变快照
│  │  ├─ advisoryLocks.ts                    # 参数化 lock key 与固定锁顺序
│  │  ├─ attemptAdmission.ts                 # attempt 限流与 suppression
│  │  ├─ invocationAdmission.ts              # 原子 dispatch/credit 准入
│  │  ├─ providerAdapter.ts                  # OpenAI 调用及错误分类
│  │  ├─ finalizers.ts                       # success/failed/unknown CAS
│  │  ├─ invocationQueries.ts                # 用户/管理员状态查询
│  │  └─ jobs.ts                             # reaper 与 retention handler
│  └─ __tests__/ai-control/                  # 纯逻辑和数据库并发测试
└─ e2e-tests/tests/aiCostAbuseControl.spec.ts
```

`operations.ts` 只负责鉴权、Zod 解析、调用服务和把 typed decision 映射为 Wasp `HttpError`。并发、额度、状态机规则不得散落在页面或 Wasp adapter 中。

### 3.1 Wasp spec 注册

`demo-ai-app.wasp.ts` 需要显式注册：

- `generateGptResponse` action：`User`、`Task`、`GptResponse`、`AiInvocation`、`AiInvocationAttempt`、`AiAttemptSuppressionBucket`；
- `getAiInvocationStatus` query：`AiInvocation`、`GptResponse`；
- `getMyAiInvocations` query：`AiInvocation`、`GptResponse`；
- `getAdminAiInvocations` query：`User`、`AiInvocation`；
- `reapExpiredAiInvocationsJob`：`User`、`AiInvocation`、`AiInvocationAttempt`；
- `cleanupAiInvocationAttemptsJob`：`AiInvocationAttempt`、`AiAttemptSuppressionBucket`。

两个 job 使用仓库已有的 PgBoss executor。业务 handler 与 Wasp job wrapper 分离，使测试可以直接调用 handler，不等待 cron。Wasp `context.entities` 可用于普通 Query；涉及 advisory lock、CAS 或跨表 credit 原子性的路径统一使用 `prisma.$transaction` 的 `tx`，不能混用两个 client。

## 4. API 合同

### 4.1 Generate Action

```ts
type GenerateGptResponseInput = {
  hours: number; // 1..24 integer
  idempotencyKey: string; // UUID
};

type GenerateGptResponseSuccess = {
  invocationId: string;
  idempotencyKey: string;
  status: "SUCCEEDED";
  replayed: boolean;
  responseId: string;
  result: GeneratedSchedule;
};
```

客户端在用户明确点击一次新的 Generate 时创建 UUID。由网络超时、连接恢复或页面轮询引起的同一意图重试必须复用该 key。busy、credit、attempt/dispatch 限流、并发、operation disabled、输入超限且尚未创建 invocation 时，只要仍是同一次用户意图也保留原 key；再次主动生成才创建新 key。

非 2xx 使用 `HttpError(status, message, data)`；`data` 采用稳定结构：

```ts
type AiOperationErrorData = {
  code:
    | "INVALID_INPUT"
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
  invocationId?: string;
  idempotencyKey?: string;
  status?: InvocationStatus;
  retryAfterMs?: number;
};
```

错误到 HTTP 的映射以 PRD 第 9 节为准。特别地：

- 相同 key 的 `RUNNING` 返回 409，并提供轮询字段；
- `OUTCOME_UNKNOWN` 返回原 503 终态，不自动重调；
- `SUCCEEDED` 返回 200 和已保存结果，`replayed=true`；
- 明确的 admission lock/statement/transaction timeout 返回 503 `AI_ADMISSION_BUSY` 且事务整体回滚；COMMIT acknowledgement 丢失不能套用该假设，必须按 9.3 回读；
- 事务内不抛 `HttpError`，避免回滚已经写入的 attempt/rejection 信息。

### 4.2 单次状态 Query

```ts
type GetAiInvocationStatusInput = {
  invocationId: string;
};

type AiInvocationStatusDto = {
  invocationId: string;
  idempotencyKey: string;
  operation: "generateGptResponse";
  status: "RUNNING" | "SUCCEEDED" | "FAILED" | "OUTCOME_UNKNOWN";
  errorCode: string | null;
  responseId: string | null;
  result: GeneratedSchedule | null;
  providerDispatchStartedAt: string;
  completedAt: string | null;
  retryAfterMs: number | null;
};
```

普通用户只能读取 `userId = context.user.id` 的记录。不存在和不属于当前用户统一返回 404，避免枚举他人 invocation。

`RUNNING` 的 `retryAfterMs` 仅是建议轮询间隔，不承诺该时间内完成。terminal 状态固定返回 `null`。

### 4.3 列表 Queries

- `getMyAiInvocations({ cursor?, pageSize? })`：默认 20，最大 100；
- `getAdminAiInvocations({ userId?, status?, operation?, from?, to?, cursor?, pageSize? })`：默认 50，最大 100，必须校验 `context.user.isAdmin`；
- 使用 `(createdAt, id)` 的不透明 cursor，排序固定为 `createdAt DESC, id DESC`；
- P0 管理员查询只返回 invocation 状态摘要，不返回 attempt 明细；可返回非敏感 `configFingerprint/requestHashKeyId` 关联部署证据，但不返回 secret、secret proof 或请求 hash；该项仍需产品确认；
- P0 不提供删除审计摘要的 API。

### 4.4 客户端 key 生命周期

当前页面需要适配 Action 的 envelope 返回值，从 `result` 读取原 `GeneratedSchedule`。key 生命周期为：

1. 用户点击新的 Generate 时创建 key，并与本次 `hours` 一起保存在组件状态；
2. 请求 pending 时禁用按钮只是 UX，不作为安全控制；
3. 网络错误，或收到 busy、credit、attempt/dispatch 限流、并发限制、operation disabled、输入超限、`AI_REQUEST_IN_PROGRESS` 时，只要仍是同一次用户意图就保留 key；
4. 使用 `invocationId` 轮询状态，或用相同 key 重试 Action；
5. 收到任一 terminal 状态后仍保留 key 供页面恢复，直到用户明确开始下一次生成；
6. 用户修改 `hours` 后再次生成必须创建新 key，不能复用旧 key。

刷新页面后的最低恢复合同是持久化 `invocationId + idempotencyKey + hours` 到 session storage；它不是安全边界，服务端仍以数据库记录为准。若不做页面刷新恢复，也不能在同一次自动重试中重新生成 UUID。

## 5. 数据模型

以下为 Prisma 形态的设计草案；字段名和约束是实现合同，最终 migration 需由 Prisma 生成内容和手写 SQL 共同完成。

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
  id                           String             @id @default(uuid())
  userId                       String
  user                         User               @relation(fields: [userId], references: [id], onDelete: Restrict)
  operation                    String
  operationVersion             Int
  idempotencyKey               String
  hours                        Int
  idempotencyPayloadHash       String
  idempotencyHashVersion       Int
  executionSnapshotHash        String
  executionSnapshotHashVersion Int
  requestHashKeyId             String
  configFingerprint            String

  status                       AiInvocationStatus
  errorCode                    String?

  provider                     String
  model                        String
  promptTemplateVersion        Int
  toolSchemaVersion            Int
  temperature                  Float
  maxCompletionTokens          Int
  providerTimeoutMs            Int
  providerMaxRetries           Int
  providerRequestId            String?
  providerDispatchStartedAt    DateTime           @db.Timestamptz(3)

  taskCount                    Int
  taskFieldCharacters          Int
  canonicalRequestUtf8Bytes    Int
  inputTokens                  Int?
  outputTokens                 Int?
  totalTokens                  Int?

  creditAmount                 Int
  creditStatus                 AiCreditStatus

  responseId                   String?            @unique
  response                     GptResponse?       @relation(fields: [responseId], references: [id], onDelete: Restrict)
  attempts                     AiInvocationAttempt[]

  leaseOwner                   String
  leaseVersion                 Int
  leaseExpiresAt               DateTime           @db.Timestamptz(3)
  lastTransitionAt             DateTime           @db.Timestamptz(3)
  startedAt                    DateTime           @db.Timestamptz(3)
  completedAt                  DateTime?          @db.Timestamptz(3)
  createdAt                    DateTime           @default(now()) @db.Timestamptz(3)
  updatedAt                    DateTime           @updatedAt @db.Timestamptz(3)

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
  id                       String            @id @default(uuid())
  invocationId             String?
  invocation               AiInvocation?     @relation(fields: [invocationId], references: [id], onDelete: Cascade)
  userId                   String
  user                     User              @relation(fields: [userId], references: [id], onDelete: Restrict)
  operation                String
  idempotencyKey           String
  hours                    Int
  idempotencyPayloadHash   String
  idempotencyHashVersion   Int
  requestHashKeyId         String
  executionSnapshotHash    String?
  executionSnapshotHashVersion Int?
  outcome                  AiAttemptOutcome
  httpStatus               Int?
  errorCode                String?
  startedAt                DateTime          @db.Timestamptz(3)
  completedAt              DateTime?         @db.Timestamptz(3)
  createdAt                DateTime          @default(now()) @db.Timestamptz(3)

  @@index([userId, startedAt])
  @@index([invocationId, createdAt])
  @@index([createdAt])
}

model AiAttemptSuppressionBucket {
  id                       String   @id @default(uuid())
  userId                   String
  user                     User     @relation(fields: [userId], references: [id], onDelete: Restrict)
  operation                String
  windowStartedAt          DateTime @db.Timestamptz(3)
  suppressedAttemptCount   Int      @default(1)
  firstSuppressedAt        DateTime @db.Timestamptz(3)
  lastSuppressedAt         DateTime @db.Timestamptz(3)
  createdAt                DateTime @default(now()) @db.Timestamptz(3)
  updatedAt                DateTime @updatedAt @db.Timestamptz(3)

  @@unique([userId, operation, windowStartedAt])
  @@index([userId, windowStartedAt])
  @@index([createdAt])
}
```

现有模型还需增加反向关系：

```prisma
model User {
  aiInvocations               AiInvocation[]
  aiInvocationAttempts        AiInvocationAttempt[]
  aiAttemptSuppressionBuckets AiAttemptSuppressionBucket[]
}

model GptResponse {
  invocation AiInvocation?
}

model Task {
  @@index([userId, createdAt, id])
}
```

`GptResponse` 不能被单独删除后留下 `SUCCEEDED + responseId=null`，因此 invocation 到 response 的外键使用 `Restrict`。账户删除不能依赖无序的级联路径；必须走第 16.1 节的受控删除流程。`responseId` 的 nullable unique 在 PostgreSQL 中允许多行 `NULL`。

Prisma schema 尚不能直接表达 `User.credits >= 0`，migration 必须加入：

```sql
ALTER TABLE "User"
ADD CONSTRAINT "User_credits_nonnegative" CHECK ("credits" >= 0);
```

执行 DDL 前必须先查询负余额；发现脏数据则 preflight 失败并报告，不能静默改数。

还必须用 migration SQL 添加状态不变量；以下为逻辑表达，最终约束名和 enum cast 以生成 migration 为准：

```text
RUNNING             -> responseId IS NULL AND completedAt IS NULL
SUCCEEDED           -> responseId IS NOT NULL AND completedAt IS NOT NULL
FAILED/UNKNOWN      -> responseId IS NULL AND completedAt IS NOT NULL
RESERVED credit     -> creditAmount > 0 AND status = RUNNING
NOT_REQUIRED credit -> creditAmount = 0
CONSUMED credit     -> creditAmount > 0 AND status = SUCCEEDED
REFUNDED credit     -> creditAmount > 0 AND status IN (FAILED, OUTCOME_UNKNOWN)
input/output/total tokens IS NULL OR >= 0
leaseVersion >= 1
```

这些 CHECK 会影响 finalizer 的语句顺序：每次状态变化必须在同一条 CAS update 中同时写入 `responseId/completedAt/creditStatus`，不能先提交或先执行一个暂时违反约束的中间状态。

## 6. 双 hash 与执行快照

### 6.1 Canonical 版本

P0 使用版本化、无可选字段的 tuple JSON，避免对象属性顺序造成漂移：

```ts
const idempotencyPayloadV1 = [
  "ai-idempotency-v1",
  "generateGptResponse",
  hours,
];

const executionSnapshotV1 = [
  "ai-execution-v1",
  "generateGptResponse",
  operationVersion,
  hours,
  stableTasks.map((task) => [task.id, task.description, task.time]),
  promptTemplateVersion,
  toolSchemaVersion,
  provider,
  model,
  temperature,
  maxCompletionTokens,
  providerTimeoutMs,
  providerMaxRetries,
  configFingerprint,
];
```

算法固定为：

1. 验证所有 number 为有限整数或配置规定的有限数；
2. 任务按 `createdAt ASC, id ASC` 稳定排序；
3. 使用 `JSON.stringify(tuple)`，不插入空白；
4. 使用 UTF-8 编码；
5. 使用专用 `AI_REQUEST_HASH_SECRET` 做 HMAC-SHA256；
6. 保存小写 hex 和对应 hash version；
7. hash 比较使用定长 buffer 和 timing-safe compare。

`AI_REQUEST_HASH_SECRET` 使用严格 Base64 编码，解码后至少 32 bytes，不能复用 OpenAI key。运行时无法通过 Shannon entropy 等统计可靠证明密码学熵，因此不做伪“熵评分”；密钥必须由 CSPRNG/Secret Manager 生成，并配置非敏感 `AI_REQUEST_HASH_KEY_ID`。AI 启用但密钥、key ID 缺失或 Base64/实际字节长度不合法时，readiness 失败。P0 不在线轮换密钥；未来按 version + key ID 维护 keyring。

### 6.2 跨节点配置 fingerprint

所有会改变准入结果、成本上界或 execution snapshot 的配置必须形成 canonical config tuple：

```text
operationVersion
promptTemplateVersion
toolSchemaVersion
provider/model/temperature/maxCompletionTokens
providerTimeoutMs/providerMaxRetries
task count/field/canonical byte limits
attempt/dispatch/in-flight limits
lease duration/reaper interval
credit policy version
AI_REQUEST_HASH_KEY_ID
secretProof = HMAC-SHA256(decodedSecret, "ai-config-secret-proof-v1")
```

`configFingerprint = SHA-256(canonicalConfigTuple)`。fingerprint 只包含 secret proof，不包含密钥明文；`AI_OPERATIONS_ENABLED` 被有意排除，以支持 disabled canary。

部署配置提供 `AI_EXPECTED_CONFIG_FINGERPRINT`。每个节点启动时自行计算并比较：缺失或不一致时 readiness 必须失败，节点不得进入活动流量池。内部 readiness/部署证据返回或记录：

```text
buildSha
aiConfigFingerprint
requestHashKeyId
aiOperationsEnabled
```

活动池中除 `aiOperationsEnabled` 外必须同 build SHA、fingerprint 和 key ID；配置变更需建立新同质流量池，不能让不同限额/模型节点随机共同接流量。每个 invocation 保存 `configFingerprint/requestHashKeyId`，用于把实际准入与部署证据关联起来。

### 6.3 两种 hash 的职责

`idempotencyPayloadHash` 只回答“客户端是否用同一个 key 提交了不同稳定业务参数”，因此只包含 operation 与 hours。

`executionSnapshotHash` 记录首次实际授权执行时使用的任务和服务端配置。它不参与同 key 重试的冲突判断，也不能用于还原任务正文。

处理顺序必须是：先计算 payload hash、写 attempt、查已有 invocation；只有 invocation 不存在时才读取任务并创建 execution snapshot。

### 6.4 快照与成本边界

不能先 `findMany` 读取用户全部 Task 再在 Node 内存中校验。P0 使用一个有 statement timeout 的 `REPEATABLE READ` 短事务：

1. 利用 `(userId, createdAt, id)` 索引，按 `createdAt ASC, id ASC` 只读取 `maxTasks + 1` 条元数据；
2. 第一阶段只返回 `id`、`createdAt`、数据库计算的 `char_length(description/time)` 与 `octet_length(description/time)`，不把正文传到 Node；
3. 如果得到 11 条、任一字段或累计长度超限，完成 attempt 为 `REJECTED_INPUT_LIMIT` 并返回 422；
4. 只有元数据合法时，才在同一数据库 snapshot 中按这些 ID 读取最多 10 条 `description/time`；
5. 在内存再次验证字符数并构造完整 Provider request，最后验证 canonical UTF-8 bytes；
6. 事务提交后冻结该数组，后续准入和 Provider 调用不得重新查询 Task。

同一 repeatable-read snapshot 防止元数据预检后 Task 被并发改成超大正文。数据库仍需读取/解 TOAST 历史大字段来计算长度，但这套算法限制为最多 11 条，并阻止超大正文进入应用进程和 Provider prompt；它不声称消除数据库处理恶意历史行的全部成本。

快照构建必须同时验证：

```text
hours                              1..24 integer
tasks                              1..10
task.description                   <= 500 characters
task.time                          <= 32 characters
sum(description + time)            <= 5,320 characters
canonical Provider request UTF-8   <= 16,384 bytes
max completion tokens              2,000
```

字符数采用 Unicode code point 口径，数据库预检使用 PostgreSQL `char_length`，Node 复检按 code point 计数；字节上限分别使用 `octet_length` 和 `Buffer.byteLength(value, "utf8")`。不截断历史任务；超限直接返回 422。

按当前代码的真实字段边界修改：`createTask` 只给 `description` schema 增加 `<= 500`；`updateTask` 只给 `time` schema 增加 `<= 32`，`isDone` 保持 boolean。未来若开放 description 更新，再在对应 update schema 加相同上限。历史数据仍由生成时预检处理，P0 不以数据库 schema 强行修复或截断已有正文。

## 7. Attempt 入口保护

### 7.1 算法

基础鉴权、`hours` 和 UUID 语法通过后：

```ts
async function admitAttempt(tx, input): Promise<AttemptDecision> {
  await setLocalAdmissionTimeouts(tx);
  await lockUser(tx, input.userId);
  const dbNow = await readClockTimestamp(tx);

  const count = await tx.aiInvocationAttempt.count({
    where: {
      userId: input.userId,
      startedAt: { gt: dbNow.minusSeconds(60) },
    },
  });

  if (count >= config.maxAttemptsPerMinutePerUser) {
    const earliest = await findEarliestAttemptStillInWindow(tx, input.userId);
    return limited(retryAfter(earliest, dbNow));
  }

  const attempt = await tx.aiInvocationAttempt.create({
    data: {
      ...input,
      idempotencyHashVersion: 1,
      requestHashKeyId: config.requestHashKeyId,
      outcome: "RECEIVED",
      startedAt: dbNow,
      createdAt: dbNow,
    },
  });
  return accepted(attempt.id);
}
```

- 窗口为数据库时间的滑动 60 秒；边界统一采用 `(dbNow - 60s, dbNow]`；
- `dbNow` 必须在取得 user lock 后用 `SELECT clock_timestamp()` 读取；禁止使用事务开始时就冻结的 `now()` / `CURRENT_TIMESTAMP`；
- 默认 `AI_MAX_ATTEMPTS_PER_MINUTE_PER_USER=30`；
- attempt 创建失败则请求停止，不能降级为无日志 Provider 调用；
- 基础语法不合法的请求不进入持久化准入边界，不保证逐条 attempt；
- 已创建 attempt 的后续拒绝必须更新 outcome、HTTP status、error code 和 completedAt。

### 7.2 超限聚合

超限 transaction 正常提交 limited decision，随后 best-effort upsert UTC 分钟桶：

```sql
INSERT ... (user_id, operation, window_started_at, suppressed_attempt_count, ...)
VALUES (
  ...,
  date_trunc('minute', clock_timestamp() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC',
  1,
  ...
)
ON CONFLICT (user_id, operation, window_started_at)
DO UPDATE SET
  suppressed_attempt_count = suppression.suppressed_attempt_count + 1,
  last_suppressed_at = EXCLUDED.last_suppressed_at;
```

UTC 分钟桶在 SQL 中显式计算，不依赖 session timezone。upsert 失败仍返回原 429，不影响安全决策。超限请求不得继续查询 invocation、读取任务、扣 credit 或调用 Provider。聚合只是限制日志行放大，不是 DDoS 防护。

## 8. Advisory lock 设计

### 8.1 Key 空间

- 全局 admission lock 使用保留常量 `0`；
- 用户 lock 使用 `SHA-256("ai-user-lock-v1:" + userId)` 的前 63 bits，并映射到 `1..2^63-1`；
- SQL 参数必须绑定，禁止把 `userId` 拼接进 raw SQL；
- 极低概率用户 lock 碰撞只会让两个用户串行，不得造成越权或错误共享数据；所有业务查询仍显式带 `userId`。

lock key 只用于稳定串行化而不是鉴权，所以不依赖 secret，避免密钥轮换或多实例配置漂移改变锁空间。实现不得直接把 UUID 截断后拼 SQL。

### 8.2 固定顺序

完整 invocation admission 固定先取用户 lock，再取全局 lock。attempt admission 只取用户 lock，且在持有用户 lock 时不再申请全局 lock；系统中不存在“已持有 global 再申请 user”的路径，因此等待图只有 `user -> global`，不会形成反向环。

```ts
await prisma.$transaction(
  async (tx) => {
    await setLocalAdmissionTimeouts(tx);
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(${userLockKey})`;
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(${GLOBAL_LOCK_KEY})`;
    const dbNow = await tx.$queryRaw`SELECT clock_timestamp()`;
    // 所有检查与写入仅使用 tx
  },
  {
    maxWait: 2_000,
    timeout: 10_000,
  },
);
```

先拿 user lock 可以避免某个热点用户在等待自己的 user lock 时占住 global lock。多个不同用户可以各自持有 user lock 后排队竞争 global lock；这会暂时阻塞这些用户的新 attempt，但不会形成循环等待。

P0 默认：

```text
AI_ADMISSION_LOCK_TIMEOUT_MS = 2,000
AI_ADMISSION_STATEMENT_TIMEOUT_MS = 8,000
Prisma transaction maxWait = 2,000
Prisma transaction timeout = 10,000
```

事务开始后使用 `set_config(..., true)` 设置 PostgreSQL `lock_timeout` 和 `statement_timeout`，配置值由服务端白名单解析，不能拼接用户输入。数据库错误 `55P03`、`57014` 及对应 Prisma transaction timeout 统一映射为 503 `AI_ADMISSION_BUSY`。

对 PostgreSQL `55P03/57014` 等可证明 transaction 未提交的 admission timeout，前一阶段已创建的 attempt 应以 `invocationId IS NULL AND outcome = RECEIVED` 为条件 best-effort 完成为 `REJECTED_ADMISSION_BUSY`；如果 attempt admission 自身超时，则没有逐条 attempt，只记录结构化应用日志和指标。连接中断或 COMMIT acknowledgement 丢失不能走此简化分支，必须执行第 9.3 节恢复合同。

全局 lock 仍会把短暂的 invocation 准入事务串行化，这是 P0 为换取精确全局 in-flight 和简单证明所接受的取舍。网络调用不在锁内，因此不把 45 秒 Provider 延迟传导到全局准入。`user -> global` 顺序已同步到 PRD v0.5。

## 9. Invocation 原子准入

### 9.1 事务外准备

1. 根据 `(userId, operation, key)` 查询 invocation；
2. 若存在，只比较 payload hash 并完成重放/冲突处理；
3. 若不存在，有界读取任务并构建冻结 execution snapshot；
4. 计算 execution hash；
5. 进入准入事务。

事务外查询只用于快速路径，不能替代事务内重查。

### 9.2 准入事务伪代码

```ts
const decision = await prisma.$transaction(async (tx) => {
  await setLocalAdmissionTimeouts(tx);
  await lockUser(tx, userId);
  await lockGlobal(tx);
  const dbNow = await readClockTimestamp(tx);

  const existing = await tx.aiInvocation.findUnique({
    where: { userId_operation_idempotencyKey: { userId, operation, idempotencyKey } },
    include: { response: true },
  });

  if (existing) {
    return decideExistingInvocation(tx, existing, payloadHash, attemptId, dbNow);
  }

  if (!config.aiOperationsEnabled) {
    await rejectAttempt(tx, attemptId, "REJECTED_DEPLOYMENT_DISABLED", 503);
    return rejected("AI_OPERATION_DISABLED", 503);
  }

  const globalInFlight = await countRunning(tx);
  const userInFlight = await countRunning(tx, userId);
  if (globalInFlight >= config.maxGlobalInFlight ||
      userInFlight >= config.maxInFlightPerUser) {
    await rejectAttempt(tx, attemptId, "REJECTED_RATE_LIMIT", 429);
    return concurrencyLimited();
  }

  const minuteUsage = await countDispatchesSince(tx, userId, dbNow - 60s);
  const dailyUsage = await countDispatchesSince(tx, userId, utcDayStart(dbNow));
  if (minuteUsage >= config.maxDispatchesPerMinute ||
      dailyUsage >= config.maxDispatchesPerUtcDay) {
    const retryAfterMs = await computeDispatchRetryAfter(tx, userId, dbNow);
    await rejectAttempt(tx, attemptId, "REJECTED_RATE_LIMIT", 429);
    return dispatchLimited(retryAfterMs);
  }

  const user = await tx.user.findUniqueOrThrow({ where: { id: userId } });
  const subscribed = isActiveOrCancelAtPeriodEnd(user.subscriptionStatus);
  let creditStatus = "NOT_REQUIRED";
  let creditAmount = 0;

  if (!subscribed) {
    const reserved = await tx.user.updateMany({
      where: { id: userId, credits: { gt: 0 } },
      data: { credits: { decrement: 1 } },
    });
    if (reserved.count !== 1) {
      await rejectAttempt(tx, attemptId, "REJECTED_NO_CREDIT", 402);
      return rejected("AI_CREDIT_REQUIRED", 402);
    }
    creditStatus = "RESERVED";
    creditAmount = 1;
  }

  const invocation = await tx.aiInvocation.create({
    data: {
      ...invocationSnapshotMetadata,
      requestHashKeyId: config.requestHashKeyId,
      configFingerprint: config.fingerprint,
      status: "RUNNING",
      providerDispatchStartedAt: dbNow,
      creditStatus,
      creditAmount,
      leaseOwner,
      leaseVersion: 1,
      leaseExpiresAt: dbNow + 120s,
      lastTransitionAt: dbNow,
      startedAt: dbNow,
      createdAt: dbNow,
    },
  });

  await tx.aiInvocationAttempt.update({
    where: { id: attemptId },
    data: {
      invocationId: invocation.id,
      executionSnapshotHash,
      executionSnapshotHashVersion: 1,
      outcome: "ACCEPTED",
    },
  });

  return dispatch(invocation.id, invocation.leaseVersion);
});

return mapDecisionAfterCommit(decision);
```

准入直接提交 `RUNNING + providerDispatchStartedAt`，所以 dispatch 限额检查和占用没有 TOCTOU 窗口。若进程在提交后、网络发送前崩溃，该 dispatch 仍保守计数，reaper 最终转为 `OUTCOME_UNKNOWN`。

订阅状态只在事务内读取：`active`、`cancel_at_period_end` 为 `NOT_REQUIRED`；`past_due`、`deleted`、`null` 需要预留一个 credit。所有订阅状态仍受 attempt、dispatch 和 in-flight 限制。

取得 user/global 两把锁后，使用 PostgreSQL `SELECT clock_timestamp()` 读取一次 `dbNow`。分钟窗口统计 `providerDispatchStartedAt > dbNow - 60 seconds`；UTC 日起点在 SQL 中用 `date_trunc('day', dbNow AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'` 计算，每日窗口统计 `providerDispatchStartedAt >= dayStart`。分钟限制的 retry time 是窗口内最早 dispatch 加 60 秒；每日限制的 retry time 是下一个 UTC 00:00；两者同时命中时返回两者中的较大值。应用节点时钟和 database session timezone 都不参与窗口判定。

### 9.3 Admission COMMIT 结果未知

`leaseOwner` 在事务前生成随机 UUID，并在本次请求生命周期保持不变。连接在 COMMIT 阶段断开或 Prisma 无法证明 rollback 时，不得立即把 attempt 标为 busy，也不得假定 invocation 不存在。

使用全新数据库连接执行有界恢复：

1. 按 `(userId, operation, idempotencyKey)` 回读 invocation；
2. 若 invocation 的 `leaseOwner` 等于本次值，说明本次 admission 已提交。当前进程明确尚未调用 Provider 时，可以继续原冻结 snapshot 的单次 dispatch；若进程状态或回读仍不确定，则不调用 Provider，保留 RUNNING 交给 reaper；
3. 若 invocation 属于其他 leaseOwner，按其已保存 payload/status 执行重放、冲突或 terminal 返回；
4. 若暂未找到 invocation，条件更新 attempt：`WHERE id=attemptId AND invocationId IS NULL AND outcome=RECEIVED`。该更新会与可能尚未结束的 admission transaction 竞争同一 attempt row；
5. 条件更新成功后再次回读 invocation；仍不存在才返回 `AI_ADMISSION_BUSY`；
6. 条件更新为 0 时回读 attempt/invocation：若已关联则按数据库状态返回，若仍无法判定则不 dispatch，等待同 key 重试或 reaper；
7. 恢复查询/条件更新都有独立 timeout 和最多 2 次数据库重试，绝不重调 Provider。

这一区分保证“明确锁/statement timeout”和“COMMIT 结果未知”不会共享错误的回滚假设。数据库保存的 invocation/attempt 是最终权威事实。

### 9.4 已有 invocation 决策

事务外快速路径和事务内竞态重查共用同一个纯决策函数：

| payload hash | 状态              | 决策                                                |
| ------------ | ----------------- | --------------------------------------------------- |
| 不同         | 任意              | 409 `IDEMPOTENCY_KEY_REUSED`                        |
| 相同         | `RUNNING`         | 409 `AI_REQUEST_IN_PROGRESS`                        |
| 相同         | `SUCCEEDED`       | 200，解析已保存 `GptResponse`，标记 `replayed=true` |
| 相同         | `FAILED`          | 返回原失败终态，不调用 Provider                     |
| 相同         | `OUTCOME_UNKNOWN` | 503 `PROVIDER_OUTCOME_UNKNOWN`，不调用 Provider     |

每条限额内的重复请求仍有 attempt，并关联已有 invocation。它不重新计算 execution hash、不扣 credit、不增加 dispatch。

如果并发请求已经在事务外构建了不同的候选 snapshot，但事务内发现另一请求率先创建 invocation，attempt 只能关联已保存 invocation，并复制该 invocation 的 `executionSnapshotHash + executionSnapshotHashVersion`；不得把落败请求的候选 hash 保存为实际执行证据。每条 attempt 自创建起也保存 `idempotencyHashVersion`，因此即使后续被拒绝且没有 invocation，payload hash 仍可解释。

## 10. Provider Adapter

```ts
interface ScheduleProvider {
  generate(snapshot: FrozenExecutionSnapshot): Promise<ProviderResult>;
}

type ProviderResult = {
  schedule: GeneratedSchedule;
  providerRequestId: string | null;
  inputTokens: number | null;
  outputTokens: number | null;
  totalTokens: number | null;
};
```

Adapter 固定：

- Provider：OpenAI；
- 模型：沿用仓库当前 `gpt-3.5-turbo`，本 PR 不迁移模型；
- `temperature=1`；
- `maxCompletionTokens=2000`，最终 wire 字段由提交版本的 SDK 类型检查确认；
- OpenAI client `maxRetries=0`；
- 单次请求 timeout 45,000 ms；
- tool schema 与 system prompt 分别版本化；
- Provider 请求只从 frozen snapshot 构造。

基线 lockfile diff 显示 OpenAI SDK 6.38.0 且 manifest 使用 semver range；本 PR 将 manifest 与 lockfile 固定为 6.49.0。该版本的默认行为不是本设计的运行合同，测试另外证明 45 秒 timeout、`maxRetries=0` 和 request ID 提取。

成功时通过该 SDK 版本支持的 `withResponse()`、响应对象 `_request_id` 或响应 header 提取 request ID。失败时读取 `APIError.requestID`（若存在）。字段缺失保存 `null`。

### 10.1 错误分类

| Adapter 证据                                        | 分类                       | 状态              | credit | dispatch |
| --------------------------------------------------- | -------------------------- | ----------------- | ------ | -------- |
| 明确 Provider HTTP 错误响应                         | `PROVIDER_REJECTED`        | `FAILED`          | 退款   | 保留     |
| `finish_reason=length` 或成功响应但业务 schema 非法 | `PROVIDER_OUTPUT_INVALID`  | `FAILED`          | 退款   | 保留     |
| 可证明尚未把请求交给 SDK/网络层的本地确定性错误     | `LOCAL_DISPATCH_FAILED`    | `FAILED`          | 退款   | 保留     |
| timeout、连接中断、无响应的 SDK/网络异常            | `PROVIDER_OUTCOME_UNKNOWN` | `OUTCOME_UNKNOWN` | 退款   | 保留     |
| Provider 返回后，本地结果无法原子保存               | 保持 `RUNNING` 供回收      | 最终 unknown      | 退款   | 保留     |

一旦请求控制权交给 SDK，无法取得明确 HTTP 拒绝证据的异常一律按 unknown 处理。P0 不做应用重试，也关闭 SDK 自动重试。

### 10.2 输入与输出上限联合校准

当前 Prompt 要求每个主任务至少生成 3 个子任务；10 个任务意味着至少 30 个子任务。`10 tasks + 2,000 output tokens` 不能只分别做边界测试，必须在目标模型和最终 tool schema 上做受控 smoke：

1. 使用 10 个接近长度上限但不含真实用户数据的任务；
2. 验证返回能在 2,000 tokens 内形成合法 tool arguments 并通过 `generatedScheduleSchema`；
3. 记录 finish reason、实际 token 和失败率，不把一次成功外推为稳定容量；
4. `finish_reason=length` 明确归类为 `PROVIDER_OUTPUT_INVALID`，保存可获得的 usage/request ID、退款 credit、保留 dispatch；
5. 若边界样本频繁截断，开工前优先降低 `tasksPerGeneration`，其次才评估提高 token 上限；任何调整必须同时更新成本上界和测试。

因此“1–10 tasks / 2,000 tokens”继续列为待确认的联合参数，而不是两个互不相关的常量。

## 11. 状态机与原子 Finalizer

```mermaid
stateDiagram-v2
  [*] --> RUNNING: admission transaction commits
  RUNNING --> SUCCEEDED: valid provider result
  RUNNING --> FAILED: explicit rejection or invalid output
  RUNNING --> OUTCOME_UNKNOWN: uncertain result or expired lease
  SUCCEEDED --> [*]
  FAILED --> [*]
  OUTCOME_UNKNOWN --> [*]
```

不存在 `RESERVED` 或 `EXPIRED` invocation 状态。所有 terminal finalizer 的 CAS 条件至少包含：

```text
id = invocationId
status = RUNNING
leaseVersion = expectedLeaseVersion
```

worker 还比较 `leaseOwner`；reaper 比较 `leaseExpiresAt <= databaseNow`。CAS 为 0 时，事务不得写响应、改 credit 或覆盖 terminal 证据。

正常竞争败方只可能发生在最初的 conditional `SELECT ... FOR UPDATE` 没有取得 RUNNING 行。此时必须重新读取 invocation 并返回数据库保存的 terminal 状态；记录不存在属于 invariant error。只要已经锁到 RUNNING 行，后续 CAS=0 就不可能由正常竞争造成，必须回滚并触发高优先级告警。

### 11.1 Success finalizer

```ts
try {
  await prisma.$transaction(async (tx) => {
    const invocation = await lockRunningInvocationForFinalize(tx, {
      invocationId,
      leaseOwner,
      leaseVersion,
    });
    if (!invocation)
      return readStoredTerminalOrThrowInvariant(tx, invocationId);
    const dbNow = await readClockTimestamp(tx);

    await tx.gptResponse.create({
      data: {
        id: preGeneratedResponseId,
        userId: invocation.userId,
        content: serializedResult,
      },
    });

    const nextCreditStatus =
      invocation.creditStatus === "RESERVED" ? "CONSUMED" : "NOT_REQUIRED";
    const claimed = await tx.aiInvocation.updateMany({
      where: {
        id: invocationId,
        status: "RUNNING",
        leaseOwner,
        leaseVersion,
        creditStatus: invocation.creditStatus,
      },
      data: {
        status: "SUCCEEDED",
        responseId: preGeneratedResponseId,
        completedAt: dbNow,
        lastTransitionAt: dbNow,
        creditStatus: nextCreditStatus,
        ...usage,
        providerRequestId,
      },
    });

    if (claimed.count === 0) throw new FinalizerInvariantError();
    await finishLinkedAttempts(tx, invocationId, "SUCCEEDED", 200, dbNow);
  });
} catch (error) {
  if (error instanceof FinalizerInvariantError) reportCriticalInvariant(error);
  throw error;
}
```

响应 UUID 在事务前生成，但 create 和 invocation link 必须在同一事务提交。因为 response create 发生在 CAS 前，CAS=0 必须抛 `FinalizerInvariantError` 让整个事务回滚，不能 `return noOp` 后提交孤儿响应。

如果 Provider 已成功但 reaper 先完成，最初的 conditional lock 不会取得 RUNNING 行；回读将得到 `OUTCOME_UNKNOWN`。worker 必须返回该已存终态，不保存或返回生成内容，也不重新调用 Provider。

### 11.2 Failed finalizer

```ts
await prisma.$transaction(async (tx) => {
  const invocation = await lockRunningInvocationForFinalize(tx, expectedLease);
  if (!invocation) return readStoredTerminalOrThrowInvariant(tx, invocationId);
  const dbNow = await readClockTimestamp(tx);

  const shouldRefund = invocation.creditStatus === "RESERVED";
  const claimed = await tx.aiInvocation.updateMany({
    where: {
      id: invocationId,
      status: "RUNNING",
      creditStatus: invocation.creditStatus,
      ...expectedLease,
    },
    data: {
      status: "FAILED",
      completedAt: dbNow,
      lastTransitionAt: dbNow,
      creditStatus: shouldRefund ? "REFUNDED" : "NOT_REQUIRED",
      ...errorEvidence,
    },
  });
  if (claimed.count === 0) throw new FinalizerInvariantError();

  if (shouldRefund) {
    await tx.user.update({
      where: { id: invocation.userId },
      data: { credits: { increment: invocation.creditAmount } },
    });
  }
  await finishLinkedAttempts(
    tx,
    invocationId,
    mappedOutcome,
    httpStatus,
    dbNow,
  );
});
```

状态、`completedAt` 和 creditStatus 在同一条 CAS update 中变化，退款余额增量仍在同一事务。若 credit 状态断言或 User 更新失败，整个 finalizer 回滚并报警，不能提交半套状态。

`lockRunningInvocationForFinalize` 使用参数化 `SELECT ... FOR UPDATE` 并带 status/lease 条件；拿到行锁后才读取 `clock_timestamp()`。后续 update 仍保留相同 CAS 条件作为断言。这样 worker/reaper 竞争会在读取阶段串行，等待时间不会让 `completedAt` 使用 transaction start 的旧时间。

`readStoredTerminalOrThrowInvariant` 只能返回 `SUCCEEDED/FAILED/OUTCOME_UNKNOWN`。如果仍读到 RUNNING、记录缺失或状态/credit/response 不合法，必须抛 invariant error，不能转换成成功或静默 no-op。

Success、failed、unknown finalizer 共用同一个外层错误包装器；任何 `FinalizerInvariantError` 都先记录 critical alert/metric，再把内部错误返回给调用方。示例只在 success 路径展开了该包装器，不代表其他 finalizer 可以吞掉异常。

### 11.3 Unknown finalizer

unknown finalizer 与 failed finalizer 具有相同原子退款结构，只把状态设为 `OUTCOME_UNKNOWN`、错误码设为 `PROVIDER_OUTCOME_UNKNOWN`。reaper 的 CAS 额外包含 `leaseExpiresAt <= clock_timestamp()`，并使用取得候选后的新 `clock_timestamp()`，不能用 cron/transaction 启动时的旧时间。同 key 永不自动调用 Provider；用户要再次生成必须提交新 key。

### 11.4 Finalizer COMMIT 结果未知

Provider result/error evidence 和预生成 response ID 在数据库事务外保持不变。finalizer 遇到连接中断或 COMMIT acknowledgement 丢失时，使用新连接按 invocation ID 回读：

1. 已是本次目标 terminal，且 success 的 `responseId` 等于预生成 ID：视为提交成功，返回保存结果；
2. 已是其他 terminal：返回数据库终态；例如 reaper 已写 unknown 时不得返回生成内容；
3. 仍是 RUNNING：仅重试相同数据库 finalizer，复用相同 response ID、usage 和错误证据；
4. SUCCEEDED 但 response ID 不同、记录缺失或状态/credit 不变量不合法：报警并返回内部错误；
5. 数据库 finalizer 最多重试 2 次，backoff 100ms/300ms；绝不再次调用 Provider；
6. 重试仍失败时保留 RUNNING，返回 `AI_REQUEST_IN_PROGRESS` 和 invocationId，由下一轮 reaper 收敛。

### 11.5 Finalizer timeout

```text
row lock timeout             2,000 ms
statement timeout            5,000 ms
Prisma maxWait               2,000 ms
Prisma transaction timeout   8,000 ms
database-only retries        2
```

timeout/重试指标区分 success、failed、unknown finalizer。任何重试都只操作数据库，不重新执行 Provider adapter。

## 12. Reaper 与保留任务

### 12.1 Lease reaper

- PgBoss cron：每分钟一次；
- Provider timeout：45 秒；
- lease：120 秒；
- P0 不续租；
- 每批最多扫描 100 条 `RUNNING AND leaseExpiresAt <= databaseNow`；
- 每条用独立短事务执行 `FOR UPDATE SKIP LOCKED`，锁到后调用 unknown finalizer，并保留 leaseVersion/expiry CAS 断言；
- 多个 job 实例或 worker 竞争时，未锁到的一方跳过并等待下一轮；锁到行后 CAS=0 属于 invariant error；
- reaper 不调用 Provider，不回退 dispatch 计数。

worker 与 reaper 竞争时：reaper 遇到 worker 行锁会 SKIP；worker 等待 reaper 提交后，conditional lock 不再取得 RUNNING 行并回读其 terminal。不存在“锁到 RUNNING 后 CAS=0 仍算正常败方”。如果 Provider 成功但 reaper 先写 unknown，结果不能落库或返回，worker 返回数据库的 `OUTCOME_UNKNOWN`。

Reaper 上界：

```text
row lock timeout             500 ms
statement timeout            5,000 ms
Prisma maxWait               2,000 ms
per-row transaction timeout  8,000 ms
database-only retries        1, then next cron
```

超时或重试耗尽保留 RUNNING，由下一分钟继续；绝不调用 Provider。记录 `ai_reaper_timeout_total`、`ai_reaper_db_retry_total` 和最大过期 age，连续两轮仍无法收敛触发告警。

### 12.2 Attempt 收尾

finalizer 和 reaper 对 `invocationId` 已关联且 `completedAt IS NULL` 的 attempt 做 `updateMany`。额度正确性不依赖 attempt 收尾；进程退出可能留下 `RECEIVED/ACCEPTED` 未完成摘要。

### 12.3 Retention cleaner

- PgBoss 每日执行；
- 删除 30 天前 `AiInvocationAttempt` 和 `AiAttemptSuppressionBucket`；
- 每次按主键选取最多 1,000 行并短事务删除，循环次数配置上限，避免长事务；
- 使用 `FOR UPDATE SKIP LOCKED`，`lock_timeout=500ms`、`statement_timeout=10s`、Prisma `maxWait=2s`、transaction timeout 15s；
- 每批最多 1 次数据库重试；仍失败则保留数据等待下次 job，并记录 `ai_retention_timeout_total`；
- 多实例执行必须幂等；
- 不删除 `AiInvocation` 或 `GptResponse`；
- 用户删除必须走受控删除流程；terminal AI 数据最终删除，`RUNNING` 存在时拒绝删除。

## 13. 关键时序

### 13.1 首次成功

```mermaid
sequenceDiagram
  participant C as Client
  participant A as Wasp Action
  participant D as PostgreSQL
  participant P as OpenAI
  C->>A: hours + new idempotencyKey
  A->>D: attempt admission transaction
  D-->>A: RECEIVED attempt
  A->>D: lookup invocation
  D-->>A: not found
  A->>D: read bounded tasks
  A->>A: freeze snapshot + execution HMAC
  A->>D: admission transaction and locks
  D-->>A: RUNNING + credit reserved + dispatch recorded
  Note over A,D: transaction and locks released
  A->>P: one request, timeout 45s, retries 0
  P-->>A: valid schedule + optional usage/request id
  A->>D: atomic success finalizer
  D-->>A: SUCCEEDED + response + credit consumed
  A-->>C: 200 result + invocationId
```

### 13.2 相同 key 重放

```mermaid
sequenceDiagram
  participant C as Client
  participant A as Wasp Action
  participant D as PostgreSQL
  C->>A: same hours + same key
  A->>D: admit and persist attempt
  A->>D: lookup existing invocation
  D-->>A: SUCCEEDED + saved response
  Note over A: no task read, no snapshot recompute
  Note over A,D: no credit or dispatch change
  A-->>C: 200 saved result, replayed=true
```

### 13.3 Attempt 超限

```mermaid
sequenceDiagram
  participant C as Client
  participant A as Wasp Action
  participant D as PostgreSQL
  C->>A: request 31 within sliding 60s
  A->>D: attempt admission transaction
  D-->>A: limited + retryAfterMs
  A->>D: best-effort suppression upsert
  Note over A: no invocation/task/credit/provider work
  A-->>C: 429 AI_ATTEMPT_RATE_LIMITED
```

### 13.4 `RUNNING` 提交后、网络前崩溃

```mermaid
sequenceDiagram
  participant A as App process
  participant D as PostgreSQL
  participant J as PgBoss reaper
  A->>D: commit RUNNING + dispatch + credit reserve
  D-->>A: committed
  A-xA: process exits before Provider call
  J->>D: scan after lease expiry
  J->>D: atomic unknown finalizer
  D-->>J: OUTCOME_UNKNOWN + credit refunded
  Note over D: dispatch count remains; same key cannot retry Provider
```

### 13.5 Worker 与 reaper 竞争

```mermaid
sequenceDiagram
  participant W as Original worker
  participant R as Reaper
  participant D as PostgreSQL
  W->>D: conditional SELECT RUNNING FOR UPDATE
  par competing terminal path
    W->>D: save response + CAS to SUCCEEDED
    R->>D: SELECT expired RUNNING FOR UPDATE SKIP LOCKED
  end
  D-->>R: locked row skipped
  D-->>W: SUCCEEDED committed
  Note over D: alternatively reaper locks first; worker later misses RUNNING and reads OUTCOME_UNKNOWN
  Note over D: a transaction that locked RUNNING must never treat CAS=0 as a normal loser
```

## 14. 查询授权与响应恢复

所有 Query 先验证登录。用户查询必须把 owner 条件放入数据库 where，而不是查询后在内存判断。管理员查询先验证 `isAdmin`，再应用白名单过滤字段。

查询 DTO 不返回：

- HMAC secret 或完整 hash；
- Prompt、任务正文、IP、User-Agent；
- leaseOwner；
- Provider 原始错误响应；
- 其他用户身份信息。

列表使用 cursor pagination，并对 `pageSize` 做服务端 clamp。过滤时间必须解析为有效 ISO 时间并限制最大查询跨度；P0 建议最大 31 天，避免无界管理员扫描。

`SUCCEEDED` 查询必须同时取得非空 response 并用 `generatedScheduleSchema` 校验保存内容。若该不变量因手工改库、损坏或未知旧数据被破坏，记录高优先级告警并返回 500 `AI_STORED_RESPONSE_INVALID`；不得把状态改回 RUNNING，也不得重新调用 Provider。正常删除会被 response FK `Restrict` 和状态 CHECK 阻止。

## 15. 可观测性

### 15.1 结构化日志

每个重要阶段记录结构化事件，但不记录任务正文或生成内容：

```text
event
invocationId / attemptId
userIdHash
operation
status / outcome / errorCode
leaseVersion
durationMs
admissionLockWaitMs nullable
configFingerprint / requestHashKeyId
providerRequestId nullable
inputTokens/outputTokens/totalTokens nullable
```

日志中的 user identifier 使用独立不可逆摘要，不直接打印邮箱或 Prompt。应用日志是排障辅助，数据库状态才是额度与幂等的权威来源。

### 15.2 指标

- `ai_attempt_total{outcome}`；
- `ai_attempt_suppressed_total`；
- `ai_dispatch_total{operation}`；
- `ai_invocation_terminal_total{status,errorCode}`；
- `ai_invocation_running`；
- `ai_invocation_lease_expired_total`；
- `ai_credit_reserved_total / consumed_total / refunded_total`；
- `ai_provider_duration_ms`；
- `ai_provider_tokens_total{type}`，仅统计非 null usage；
- `ai_admission_lock_wait_ms{lockType}`；
- `ai_admission_busy_total{stage,reason}`；
- `ai_commit_outcome_unknown_total{phase}` 与 `ai_commit_recovery_total{phase,result}`；
- `ai_finalizer_timeout_total{kind}` 与 `ai_finalizer_db_retry_total{kind}`；
- `ai_reaper_timeout_total`、`ai_reaper_db_retry_total`、`ai_retention_timeout_total`；
- `ai_config_fingerprint_mismatch_total`；
- finalizer invariant error 和退款断言失败计数。

告警重点是过期 `RUNNING`、`OUTCOME_UNKNOWN` 比例、CAS 异常、全局并发持续饱和和 suppression 激增。指标不能冒充 Provider 最终账单。

## 16. 安全、隐私与威胁模型

| 威胁/失效模式              | P0 控制                                                      | 剩余边界                               |
| -------------------------- | ------------------------------------------------------------ | -------------------------------------- |
| 双击、代理重放、多标签页   | 用户+操作+key 唯一约束、payload hash、状态重放               | 不同 key 的语义相同请求无法识别        |
| 并发透支 credit            | 用户锁、条件扣减、数据库 CHECK                               | 数据库不可用时服务不可用               |
| dispatch 限额 TOCTOU       | 同一准入事务内检查并创建 `RUNNING`                           | 全局 lock 限制准入吞吐                 |
| SDK 隐式重试               | `maxRetries=0` 和 adapter HTTP 次数测试                      | Provider 内部行为不由本系统控制        |
| 崩溃导致重复 Provider 调用 | lease、unknown 收敛、同 key 不自动重调                       | unknown 无法还原 Provider 最终事实     |
| COMMIT 确认丢失            | fresh connection 回读、leaseOwner/responseId 对账            | 数据库仍不可达时只能等待 reaper        |
| 跨节点配置漂移             | expected fingerprint readiness gate                          | 部署系统必须执行流量池准入             |
| 同 key 洪泛写日志          | attempt 独立限额、suppression bucket                         | 仍有基础 HTTP/DB 压力，需要 P1 WAF     |
| 低熵任务 hash 字典猜测     | 服务端 HMAC 专用 secret                                      | secret 泄露需版本化轮换                |
| 越权查询                   | owner 条件、admin check、分页上限                            | Admin 账号安全依赖现有鉴权             |
| 敏感内容进入日志           | P0 不保存 Prompt/任务正文/IP/User-Agent                      | `GptResponse` 仍按产品历史策略保存内容 |
| 用户删除与 Provider 并发   | user lock、RUNNING 删除前置检查、受控删除顺序、FK `Restrict` | DDL/超级用户主动绕过约束不在保证内     |

### 16.1 用户删除合同

所有账户删除入口必须调用同一个服务，禁止直接 `User.delete`：

1. 开启短事务并设置 admission lock/statement timeout；
2. 取得该用户 advisory lock，阻止新的 attempt 和 invocation admission；
3. 使用 `clock_timestamp()` 记录操作时间并检查 `RUNNING`；
4. 如果存在 `RUNNING`，返回冲突并要求稍后重试；不能级联删除 invocation；
5. 如果不存在 `RUNNING`，先删除 `AiInvocation`，解除对 `GptResponse` 的 `Restrict` 引用；
6. 再删除用户的 response、attempt、suppression bucket 和 User，全部在同一事务；
7. transaction timeout 时整体回滚。

P0 提供仅管理员可调用的 `deleteUserControlled` Wasp Action 作为统一入口，不提供删除 UI。Action 使用严格 `{ userId: UUID }` 输入，禁止管理员删除自己；未登录、非管理员、目标不存在和存在 RUNNING 分别返回稳定 401/403/404/409 合同。成功只返回最小删除回执，不暴露已删除记录内容。

三张 AI 控制表到 User 的外键均使用 `Restrict`。因此只要存在 invocation、attempt 或 suppression bucket，遗漏受控流程的直接 `User.delete` 就必须由数据库拒绝；受控服务先显式删除这些子记录后才能删除 User。上线前仍需清点全部 auth/admin 删除入口。若产品要求“点击后立即隐藏账号但后台等待 AI 收敛”，需要增加 pending-deletion 状态，属于 P1。

该 Action 只显式清理本设计拥有的 AI 数据。Task、File、ContactFormMessage 等其他领域若仍有阻止 User 删除的外键，事务必须整体失败；账户生命周期编排器需要先调用相应领域的受控清理，不允许本模块猜测或级联删除其他领域数据。

`AI_OPERATIONS_ENABLED` 只对读取该配置的部署节点生效。滚动部署期间不同节点可能值不同，因此不能称为实时全局 kill switch；数据库 `AiControlState` 放 P1。

## 17. Migration、发布与回滚

### 17.1 Preflight

1. 固定并记录上游和目标分支 commit SHA；
2. 确认 PostgreSQL 支持 transaction-scoped advisory lock；
3. 查询 `User.credits < 0`，必须为 0 行；
4. 统计超限 Task 数量、字段字符和 UTF-8 bytes，不修改历史数据；
5. 盘点所有旧应用实例、Action 路由、客户端缓存和用户删除入口；
6. 在目标等价数据库评估 `CHECK` validation、外键和 Task 索引的锁时间；
7. 严格 Base64 解码 hash secret，确认实际字节数、key ID、限额和 timeout/lease 关系，生成 expected config fingerprint；
8. 以提交 lockfile 确认 OpenAI SDK exact version；
9. 在干净 worktree 实施，避免混入现有 HTML animation 变更。

### 17.2 Schema rollout

当前旧 Action 只校验 `hours`，可能忽略新客户端发送的额外 `idempotencyKey`；新 Action 则拒绝缺少 key 的旧客户端。因此旧、新服务不能在仍接收 AI Action 流量的同一池中滚动共存。

发布采用两阶段兼容方案：

1. **建立共同关闭能力**：优先在网关/负载均衡层关闭该 Action 路由；若做不到，先向全部旧实例发布只增加关闭检查、仍兼容旧输入的 guard 版本；
2. **验证关闭**：用旧、新输入分别请求，确认外层/guard 拒绝且 Provider 调用为 0；
3. **排空旧版本**：从路由摘除并停止全部原始未保护实例，按确切 build SHA 核对，不以分支名代替；
4. **执行 migration**：添加 enums、新表、状态约束和索引；新表不做 invocation backfill；
5. **部署新代码但保持关闭**：所有服务端节点使用新合同，`AI_OPERATIONS_ENABLED=false`，computed fingerprint 必须等于 `AI_EXPECTED_CONFIG_FINGERPRINT`，jobs 先只做 read/smoke；
6. **验证确切新版本**：汇总每个节点的 build SHA/fingerprint/key ID/readiness，再对 canary/内部路由测试新旧客户端、额度、幂等、状态查询和 reaper；旧客户端缺 key 可以安全返回 400/503，但不得调用 Provider；
7. **切换客户端与流量池**：确认生产 AI Action 流量只可能到达新服务，客户端已发送 key；
8. **启用并观察**：只有同 build SHA/fingerprint/key ID 的 ready 节点进入活动池；先启用小流量新池，再逐步扩大，不能把旧实例或 fingerprint 不一致实例加入 fallback。

数据库变更不能笼统称为“纯 additive”：

- `User.credits >= 0` 对现有表有验证成本。建议先 `ADD CONSTRAINT ... NOT VALID`，再在受控窗口 `VALIDATE CONSTRAINT`；上线前用目标版本确认新写入在 NOT VALID 阶段仍受约束；
- `(userId, createdAt, id)` Task 索引会访问现有表。数据量较大时使用 PostgreSQL 支持的 concurrent index 流程，并注意它不能放在普通 transaction block；
- 每条 DDL 设置独立 `lock_timeout` 和 `statement_timeout`，超时失败而不是无限等待；
- migration 前后记录锁等待、执行时长、约束有效状态和索引有效状态。

紧急应用回滚前必须先通过共同关闭能力切断 AI Action，排空或收敛 `RUNNING`。只能回到认识该关闭能力的 guard 版本；禁止直接把流量恢复到原始未保护版本。保留新表和 invocation 数据，不能在常规回滚中 drop tables。

### 17.3 配置不变量

启动时验证：

```text
AI_MAX_ATTEMPTS_PER_MINUTE_PER_USER > 0
AI_MAX_DISPATCHES_PER_MINUTE_PER_USER > 0
AI_MAX_DISPATCHES_PER_UTC_DAY_PER_USER > 0
AI_MAX_IN_FLIGHT_PER_USER > 0
AI_MAX_GLOBAL_IN_FLIGHT >= per-user in-flight
AI_ADMISSION_LOCK_TIMEOUT_MS = 2,000
AI_ADMISSION_STATEMENT_TIMEOUT_MS = 8,000
Prisma transaction maxWait = 2,000
Prisma transaction timeout = 10,000
lock timeout < statement timeout < transaction timeout
providerMaxRetries = 0
providerTimeoutMs = 45,000
leaseDurationMs = 120,000 > providerTimeoutMs + safety margin
AI_REQUEST_HASH_SECRET strict Base64 decoded length >= 32 bytes
AI_REQUEST_HASH_KEY_ID non-empty and versioned
computed AI config fingerprint = AI_EXPECTED_CONFIG_FINGERPRINT
```

## 18. 测试与验证矩阵

| 层级      | 场景                                      | 核心断言                                                    |
| --------- | ----------------------------------------- | ----------------------------------------------------------- |
| Unit      | canonical payload                         | 同业务输入 hash 稳定；hours 变化 hash 不同                  |
| Unit      | execution snapshot                        | 排序稳定；配置/任务变化只改变 execution hash                |
| Unit      | 输入边界                                  | 任务数、字符、UTF-8 bytes、hours、token 上限边界            |
| Unit      | attempt hash version                      | 未关联/被拒 attempt 仍能解释 payload hash 版本              |
| Unit      | error mapper                              | HTTP error、invalid output、timeout、local failure 分类正确 |
| DB        | credit=1 的两个并发不同 key               | 最多一个 RUNNING；credits 永不为负                          |
| DB        | 相同 key 的十个并发请求                   | 一个 invocation、一个 dispatch、一次扣费                    |
| DB        | 相同 key 不同 hours                       | 409；Provider 调用 0                                        |
| DB        | 同 key 在任务/配置变化后重试              | 返回原状态/结果，不重算 execution hash                      |
| DB        | dispatch limit=1、user in-flight>1        | 两请求不能同时越过分钟 quota                                |
| DB        | 两个独立连接/进程                         | advisory lock、unique、CAS 在跨进程下仍成立                 |
| DB        | 人为持有 user/global lock                 | 测试超时允许等待 5–10 秒时，窗口与 lease 从取锁后开始       |
| DB        | production lock timeout                   | 503 busy；credit/invocation/Provider calls 均不变化         |
| DB        | database session timezone 非 UTC          | UTC 日界和 suppression bucket 不受 session timezone 影响    |
| DB        | 状态和 credit CHECK                       | 非法状态组合、负 token、leaseVersion=0 均被拒绝             |
| DB        | 删除 SUCCEEDED response                   | `Restrict` 阻止留下 `SUCCEEDED + responseId=null`           |
| DB        | 用户删除与 RUNNING finalizer 竞争         | RUNNING 时删除被拒；terminal 后按受控顺序删除               |
| DB        | 存在任意 invocation 时直接 `User.delete`  | 三个 AI 用户外键均以 `Restrict` 拒绝删除                    |
| Fault     | RUNNING commit 后、Provider 前退出        | reaper -> unknown；退款一次；dispatch 保留                  |
| Fault     | Provider 返回后、保存前退出               | 不重调；reaper -> unknown                                   |
| Fault     | response commit 后、HTTP response 前断线  | 同 key 返回原成功结果                                       |
| Fault     | finalizer 在 CAS 后注入异常               | 整个事务回滚，无状态/credit 分裂                            |
| Fault     | finalizer 初始未锁到 RUNNING              | 回读并返回数据库终态；不得返回 Provider 本地结果            |
| Fault     | 已锁到 RUNNING 后强制 CAS=0               | 整个事务回滚并触发 critical invariant 告警                  |
| Fault     | admission COMMIT acknowledgement 丢失     | 按 key/leaseOwner 回读；不覆盖 attempt；最多一次 dispatch   |
| Fault     | finalizer COMMIT acknowledgement 丢失     | 复用同一 response ID，仅重试数据库 finalizer；Provider=1    |
| Timeout   | finalizer 行锁/statement/transaction 超时 | 有界 DB-only 重试；失败后保留 RUNNING，Provider 不重调      |
| Timeout   | reaper 行锁/statement/transaction 超时    | `SKIP LOCKED`；有界重试后留待下一轮；Provider 不调用        |
| Timeout   | retention 行锁/statement/transaction 超时 | `SKIP LOCKED`；有界重试后留待下一批                         |
| Race      | success finalizer 与 reaper 并发          | reaper 跳过已锁行，或 worker 回读已保存终态；响应/退款互斥  |
| Rate      | 第 31 个 attempt                          | 429；无逐条 attempt；suppression best-effort；无下游工作    |
| Rate      | 60 秒与 UTC 日界线                        | 数据库时间、retryAfterMs 和计数边界正确                     |
| Input     | 上千条 Task                               | 只取前 11 条元数据并 422；正文不进入 Provider               |
| Input     | 单条超大 Task 与多字节 UTF-8              | DB 长度预检 422；不把超限正文传到 Node/Provider             |
| Provider  | SDK 配置                                  | `maxRetries=0`、45 秒 timeout、单 dispatch 最多一次 HTTP    |
| Provider  | nullable evidence                         | request ID/usage 缺失为 null；失败 requestID 可得时保存     |
| Provider  | `finish_reason=length`                    | invalid output；退款一次；dispatch/usage 证据保留           |
| Smoke     | 10 个最长合法任务 + 2,000 tokens          | 记录合法率和截断证据，据此确认联合上限                      |
| Auth      | 状态和列表越权                            | 非 owner 404；非 admin 403；page size 被 clamp              |
| Migration | 负 credit preflight 与 CHECK              | 脏数据时 migration 失败；约束阻止负数                       |
| Rollout   | 新客户端到旧服务                          | 外层/guard 保持关闭；旧逻辑 Provider 调用为 0               |
| Rollout   | 旧客户端到新服务                          | 安全拒绝缺失 key；Provider 调用为 0                         |
| Rollback  | 回到 guard 版本                           | Action 路由保持关闭；原始未保护实例不接流量                 |
| Config    | model/limit/timeout/secret 漂移           | computed fingerprint 不同于 expected；readiness=false       |
| Retention | 30 天清理                                 | 只删 attempt/bucket，不删 invocation/response               |

不需要真实 OpenAI 就能证明并发正确性：Provider adapter 使用可控 fake，记录调用次数、阻塞点和返回类型。真实 Provider smoke test 只能补充兼容性证据，不能替代数据库竞态测试。

Wasp 官方测试能力有限时，纯逻辑使用 Vitest，数据库并发使用两个独立 Prisma Client/Node 进程，用户可见合同使用 Playwright。最终 PR 记录每条命令、exit code、数据库版本和 commit SHA。

## 19. 性能与容量假设

- 全局准入 lock 只包围索引计数、条件扣减和单行创建，不包含 Task 读取、Prompt 构建或网络调用；
- 默认全局 in-flight 为 10，用户 in-flight 为 1；
- 每用户 attempt 30/min、dispatch 3/min、20/UTC day；
- attempt 明细是增长最快的表，30 天保留和索引是 P0 必需项；
- reaper 单批 100，retention 单批 1,000，实际值需用目标数据库验证；
- P0 不声称支持某个 RPS。若 global lock 等待、索引扫描或写放大成为瓶颈，P1 再引入数据库 counter、Redis/API Gateway/WAF，而不是删除正确性保护。

## 20. 发布观测与停止条件

发布顺序：建立全版本共同关闭能力 → 验证旧 Action 已无流量 → 排空原始旧实例 → migration → 全量部署新代码且保持关闭 → canary smoke → 只向新池恢复流量 → 小流量观察。禁止在启用后把旧实例作为自动 fallback。

出现以下任一情况应停止扩大流量并关闭对应节点的 AI 配置：

- `credits < 0` 或 credit/status 分裂；
- 相同 invocation 出现多个 Provider dispatch 证据；
- finalizer CAS 异常持续增长；
- 过期 `RUNNING` 无法被 reaper 收敛；
- `OUTCOME_UNKNOWN` 比例异常升高；
- OpenAI SDK 实际发生自动重试；
- `ai_admission_busy_total` 或 lock wait 持续异常；
- migration/索引导致不可接受的数据库压力。

节点级关闭不等于全局即时暂停。此次混合版本发布必须依赖已经验证的外层路由关闭或全量 guard；长期多实例实时控制仍需 P1 数据库 control state 或外部流量层能力。

## 21. ADR 与取舍

### ADR-01：双 hash，不用一个完整请求 hash

**决定**：payload hash 只绑定稳定客户端参数；execution hash 绑定首次执行快照。

**原因**：任务或部署配置变化后，客户端没有能力重传旧快照。单 hash 会把合法网络重试误判为 key 冲突。

### ADR-02：准入直接创建 `RUNNING`

**决定**：P0 不使用 `RESERVED/EXPIRED` invocation 状态。

**原因**：让 dispatch 限额检查和记账在一个事务内完成，消除 TOCTOU。代价是网络发送前崩溃也保守计入 dispatch 并进入 unknown。

### ADR-03：数据库 advisory lock + CAS

**决定**：准入使用 transaction-scoped locks，终态使用 CAS。

**原因**：锁保证精确准入统计，CAS 保证网络调用期间不持锁仍能安全收敛。只使用进程内 mutex 无法覆盖多实例。

### ADR-04：unknown 退款但不重调

**决定**：结果未知时退还产品 credit，保留成本保护计数，同 key 永不重调。

**原因**：用户不为不可确认结果承担权益损失，同时系统不把退款误当成 Provider 未产生成本。该政策待最终确认。

### ADR-05：输出非法也退款

**决定**：Provider 已产生成本但业务 schema 无效时退款，保留 dispatch/token 证据。

**原因**：这是用户体验补偿，成本风险由每日 dispatch 限额承接。该政策待最终确认。

### ADR-06：有界 attempt 日志，不承诺攻击流量逐条审计

**决定**：限额内逐条保存，超限后按分钟聚合。

**原因**：若无限请求都写一行日志，日志本身会成为写放大攻击面。

### ADR-07：P0 不保存可重放 execution snapshot

**决定**：只保存 HMAC、统计和执行配置摘要，不保存任务正文。

**原因**：降低隐私和范围成本。代价是任务修改后不能仅凭 hash 重建历史 Prompt；加密快照属于 P1。

### ADR-08：取锁后读取 `clock_timestamp()`

**决定**：窗口、dispatch 和 lease 的权威时间在取得所需 advisory locks 后读取，并保存为 `timestamptz`。

**原因**：`now()` 固定在 transaction start；锁等待会让窗口、UTC 日界和 lease 使用过期时间。

### ADR-09：`user -> global` 且锁等待有上界

**决定**：invocation admission 先 user 后 global，并配置 PostgreSQL/Prisma 双层 timeout。

**原因**：现有锁图没有 global 后再 user 的路径；该顺序避免热点 user lock 被占用时同时阻塞所有用户的 global admission。超时选择安全失败，不降级绕过控制。

### ADR-10：混合版本期间关闭 Action

**决定**：旧、新合同不能带 AI 流量滚动共存；先用外层路由或全量 guard 关闭，再排空、迁移和启用新池。

**原因**：旧服务会忽略额外 key，新服务会拒绝缺少 key；普通滚动发布和直接回滚都会绕过或破坏新合同。

### ADR-11：两阶段 Task 读取

**决定**：先读取最多 11 条长度元数据，通过后才在同一 repeatable-read snapshot 获取最多 10 条正文。

**原因**：内存校验发生在 `findMany` 之后已经太晚，无法限制数据库到 Node 的传输和 Node heap 暴露。

### ADR-12：Finalizer 败方回读，锁后 CAS miss 视为不变量错误

**决定**：只有 finalizer 最初未锁到 `RUNNING` 行时，才允许作为正常竞争败方回读数据库终态；一旦成功锁到 `RUNNING`，后续 CAS 影响行数为 0 必须回滚并告警。

**原因**：行锁持有期间不存在合法竞争事务能修改同一行。静默吞掉 CAS miss 会掩盖状态机、SQL 条件或事务连接错误，并可能提交孤儿 response。

### ADR-13：显式恢复 COMMIT 结果未知

**决定**：admission 用事务前生成的 `leaseOwner` 和幂等键回读；finalizer 用事务前生成并复用的 response ID 回读。只允许有界重试数据库 finalizer，任何恢复路径都不得再次调用 Provider。

**原因**：连接在 COMMIT acknowledgement 前断开时，应用无法仅凭异常判断事务已提交还是回滚。通过稳定标识回读数据库事实，才能避免 attempt 被错误覆盖、重复 dispatch 或重复 response。

### ADR-14：AI 配置 fingerprint 是活动节点准入条件

**决定**：模型、Prompt/schema 版本、限额、timeout、lease、credit policy、hash key ID 和 secret proof 共同形成非敏感 fingerprint；活动节点必须与部署期望值一致，`AI_OPERATIONS_ENABLED` 有意排除以支持 disabled canary。

**原因**：共享数据库锁只能串行化事务，不能消除不同节点按不同配置作出准入决定。readiness 拒绝配置漂移节点比请求时随机采用某节点规则更可证明。

### ADR-15：AI 用户外键使用 `Restrict`

**决定**：所有直接引用 `User` 的 AI 审计与状态表使用 `onDelete: Restrict`；账户删除必须经过受控服务显式清理。

**原因**：`Cascade` 会让任何遗漏的直接删除路径绕过 RUNNING 检查并抹除审计事实。数据库外键必须成为最后一道保护，而不只依赖应用约定。

## 22. 待确认项与开工门槛

第三轮四项 P0 技术门槛已经设计收敛：

| 门槛             | v0.2 决策                                                        |
| ---------------- | ---------------------------------------------------------------- |
| 数据库时间       | 取锁后 `clock_timestamp()`；窗口/lease 字段使用 `timestamptz(3)` |
| 锁等待上界       | `user -> global`；DB/Prisma timeout；503 `AI_ADMISSION_BUSY`     |
| 混合版本发布     | 外层关闭或全量 guard；排空旧实例；只能回滚到 guard               |
| 真正有界 Task 读 | `LIMIT 11` 元数据预检；repeatable read；通过后最多读取 10 条正文 |

第四轮五项 P0 异常合同也已收敛：

| 门槛               | v0.3 决策                                                                 |
| ------------------ | ------------------------------------------------------------------------- |
| Finalizer 败方语义 | 初始未锁到才回读终态；锁到 `RUNNING` 后 CAS=0 是 invariant error          |
| COMMIT 结果未知    | admission 按 key/leaseOwner 回读；finalizer 复用 response ID；只重试 DB   |
| 后台路径等待上界   | finalizer/reaper/retention 各有 lock、statement、transaction timeout      |
| 用户删除数据库保护 | AI 用户外键 `Restrict`；受控服务显式清理；直接 `User.delete` 被数据库拒绝 |
| 跨节点配置一致性   | 非敏感 fingerprint/key ID 纳入 readiness；漂移节点不进入活动流量池        |

### 22.1 PRD v0.5 与 API v0.2 同步状态

System Design v0.3 的实现合同已同步到 PRD v0.5 和 API/数据模型设计 v0.2。三份文档统一采用：

- `user -> global` 锁顺序、取锁后 `clock_timestamp()`、`timestamptz(3)` 与三层 admission timeout；
- 双 hash 和 hash key ID、两阶段 Task 读取、原子 `RUNNING` admission；
- `AI_ADMISSION_BUSY`、`AI_STORED_RESPONSE_INVALID`、COMMIT unknown 恢复与 finalizer invariant error；
- `Restrict` 用户外键、受控用户删除、混合版本关闭方案；
- config fingerprint/readiness、finalizer/reaper/retention 等待上界及对应测试。

| 项目                       | 推荐默认值/选择                                           | 未确认影响                 |
| -------------------------- | --------------------------------------------------------- | -------------------------- |
| 输入/输出联合上限          | 先 smoke 1–10 tasks、500/32 chars、16 KiB、2,000 tokens   | 截断频繁则降低 task 上限   |
| unknown credit 政策        | 退款；dispatch 保留；同 key 永不重调                      | 影响 unknown finalizer     |
| invalid output credit 政策 | 退款作为 UX 补偿；保留 token/dispatch                     | 影响 failed finalizer      |
| Admin P0 查询粒度          | 只返回 invocation 摘要，attempt 明细放 P1                 | 影响 Query DTO 与授权测试  |
| 跨实例证明                 | P0 使用两个独立 Node 进程；最低不可低于两个独立数据库连接 | 影响并发测试环境           |
| 工作区隔离                 | 必须使用干净 worktree，不混入当前 HTML animation 改动     | 影响 PR scope 和证据可信度 |

进入实现前应逐项确认。若两天时间不足，可以把管理员列表、retention job 的完整自动化、金额估算、通用抽象和精细事件流后移；必须先保留双 hash、取锁后数据库时间、真正有界读取、有超时的原子准入、COMMIT unknown 恢复、三个 finalizer、finalizer invariant、attempt 保护、lease reaper、后台事务上界、配置 fingerprint/readiness、混合版本关闭方案和跨连接并发测试。

## 23. 本设计的证明边界

实现并通过上述测试后，可以证明：

> 对当前 AI Scheduler，服务端能以稳定 payload hash 恢复同 key 请求，以 execution hash 标识首次授权执行内容；在同一数据库事务内完成限流、credit 预留和 dispatch 记账；通过稳定 leaseOwner/response ID 恢复指定的 COMMIT acknowledgement 丢失窗口；并通过有界 CAS finalizer、lease reaper 与数据库 `Restrict` 使状态、额度和用户删除在已建模并发及故障窗口下收敛。配置 fingerprint 还能证明进入活动流量池的节点使用同一套已声明 AI 关键配置。

仍不能证明 Provider 已收到每个 dispatch、unknown 的最终 Provider 结果、token 等于最终账单、系统可抵御 DDoS、部署级环境变量构成实时全局 kill switch，或该方案已经适用于所有 AI 操作。长度预检限制正文进入 Node/Provider，但不能消除 PostgreSQL 计算历史超大 TOAST 字段长度的成本；`Restrict` 能阻止带 AI 子记录的直接用户删除，但无法替代数据库访问控制，也不证明拥有 DDL/超级用户权限的操作者不会主动绕过约束。
