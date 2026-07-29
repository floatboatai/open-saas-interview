# AI 成本与滥用控制：阶段 5–9 实施与验证证据

## 文档定位

本文记录
[开发与测试计划](./ai-cost-abuse-development-plan.md)
各切片的 Red–Green–Refactor、最终验证结果和证明边界。低层测试通过不能替代
高层运行证据；mock provider 不能表示真实 OpenAI。

## 1. 切片 0：服务端测试基础设施

### 要证明的命题

原 checkout 可以：

- 在不加载客户端 Wasp Vite plugin 的情况下运行服务端 Vitest；
- 拒绝不安全的数据库地址；
- 连接任务专用 PostgreSQL；
- 使用 barrier 和计数 stub 确定性协调并发调用。

### Red

基线命令加载 `template/app/vite.config.ts` 时失败，因为没有生成
`.wasp/out`，`wasp/client/vite` 无法解析。仓库也没有服务端 Vitest 配置、
安全数据库 guard、并发 barrier 或 provider 计数器。

这是测试基础设施 Red，不是 AI 业务行为 Red。

### Green

新增：

- `vitest.server.config.ts`；
- 安全数据库 URL 校验；
- 任务专用 PostgreSQL harness；
- async barrier；
- counting async stub。

最终单元测试证明：

- server config 不加载客户端 Vite plugin；
- 缺失、非 PostgreSQL、远程主机和非 test 数据库 URL 默认拒绝；
- barrier 无需固定 sleep 即可制造重叠；
- counting stub 记录总调用数、活跃数和最大并发数。

PostgreSQL 测试证明任务专用数据库可访问，测试 DDL 可回滚且不残留表。

### 边界

`pg` 和 `@types/pg` 只用于测试。生产数据库边界仍为 Wasp/Prisma。本切片不
证明额度、幂等、provider、Action、UI 或真实 OpenAI。

## 2. 切片 1：输入与幂等身份规则

### Red

基线没有：

- 服务端 hours 严格范围；
- 小写规范 UUID；
- 稳定 Task 快照；
- 请求摘要；
- `Retry-After` 计算规则。

### Green

新增纯规则：

- hours 必须为 1–24 的有限数值，步长 0.5；
- idempotency key 必须为小写规范 UUID；
- Task 按稳定顺序规范化；
- SHA-256 包含 hours 和 Task 的业务字段；
- `active`、`cancel_at_period_end` 视为订阅；
- `Retry-After` 向上取整且至少 1 秒。

修改任一纳入字段都会改变摘要；Task 输入顺序不会改变摘要。

### 边界

纯规则测试不证明数据库唯一约束、并发准入或客户端实际发送 key。

## 3. 切片 2：`AiCall` schema 与迁移

### 决策 Gate

账户删除后的审计保留/匿名化没有产品结论，因此本次选择：

- `AiCall.userId` 必填；
- 外键 `onDelete: Restrict`；
- 不新增虚构匿名用户；
- 不扩大到账户删除功能；
- 后续单独决定保留策略。

### Red

schema 基线只有成功 `GptResponse`，缺少调用状态、幂等、拒绝、provider 用量、
额度结算和 recovery 索引。

### Green

新增：

- `AiCallStatus`；
- `AiCallRejectionReason`；
- `AiCall`；
- User/GptResponse relations；
- `(userId, operation, idempotencyKey)` 唯一约束；
- 可空且唯一的 `gptResponseId`；
- 限流、活跃调用和 recovery 索引。

Raw Prisma validation 通过。固定 Wasp 0.25 运行时生成的 SQL：

- 创建两个 enum 和 `AiCall`；
- 不修改已有 User/GptResponse 字段；
- 添加唯一约束与三个查询索引；
- 添加 User/GptResponse 的 `RESTRICT` 外键。

迁移分别验证：

1. 独立空 PostgreSQL 16 数据库；
2. 包含虚构 User、7 credits 和历史 `GptResponse` 的数据库。

迁移后既有 User 和 GptResponse 保持不变，历史用户的 `aiCallCount` 为 0。

模板仓库有意忽略 `template/app/migrations`，因此模板提交权威 schema；
`opensaas-sh` 派生应用单独版本化相同的 Wasp 生成 SQL。

### 边界

schema 约束不能表达全部状态机规则；例如“只有 `SUCCEEDED` 关联结果”和
“最多结算一次”仍由事务服务与集成测试保证。

## 4. 切片 3–5：原子准入、额度、幂等、限流与并发

### 实现

PostgreSQL 是权威控制层：

1. 锁 User；
2. 检查同一幂等身份；
3. 恢复该用户过期预占；
4. 判断活跃调用和滚动窗口；
5. 对免费用户执行带条件的原子 credit 扣减；
6. 创建 `IN_PROGRESS`；
7. 提交后再进入 provider。

所有同用户事务使用 `User → AiCall` 锁顺序；没有事务跨越 provider I/O。

### PostgreSQL 证据

集成测试覆盖：

- 1 credit、10 个不同 key 并发：最多一个准入，余额为 0；
- 同 key、10 个并发：只有一个逻辑调用；
- credits=0：无 provider 资格；
- 60 秒内第 6 次准入返回限流；
- 已有活跃调用时拒绝新请求；
- 不同用户的额度、限流、并发和 key 隔离；
- 订阅用户免额度但不免限流/并发；
- 已成功请求重放结果；
- payload mismatch 和非法终态复用被拒绝；
- 拒绝持久化有上限；
- admission 与批量 job 均能恢复过期 lease；
- stale recovery 退款后，同一事务内的新准入可以使用返还额度。

两个最重要竞态在最终修复后分别连续运行五轮：

```text
单额度 / 不同 key：5/5 通过
同 key / provider 调用计数：5/5 通过
```

测试使用 PostgreSQL 行锁和确定性 barrier，不使用固定 sleep 制造竞态。

### 设计取舍

- User 行是每用户串行化点，正确性优先于单用户吞吐；
- 不引入 Redis；
- 拒绝记录按用户/窗口封顶；
- 被抑制的拒绝日志不会占用幂等身份；
- credits 是否可用由原子条件更新决定，不依赖旧余额快照。

## 5. 切片 6–8：Provider、结算、恢复与审计

### Provider

- OpenAI SDK `maxRetries: 0`；
- timeout 为 60,000 ms；
- 结构化输出必须通过 JSON 和业务 schema；
- timeout、socket timeout、HTTP、网络和非法输出分类稳定；
- 公共错误不暴露原始 provider 细节。

### 一次性结算

- 一条调用最多 claim 一次 provider start；
- 成功结算锁顺序为 `User → AiCall`；
- 成功只创建一个 `GptResponse`；
- 失败最多退款一次；
- stale recovery 只处理过期预占；
- finalization 结果未知时保持非终态并保留客户端 key。

### 审计

结构化事件只允许：

- 调用 ID、用户内部 ID、operation；
- 状态、拒绝原因和内部错误分类；
- request hash；
- model、token、duration、provider request ID；
- 结算与 recovery 元数据。

测试确认日志不包含 API key、完整 prompt、完整 Task、provider raw body 或未筛选
异常对象。

### Mock provider 证据

服务测试证明：

- 零额度时 provider 次数为 0；
- 完成后的重复请求只调用一次；
- 同 key 10 并发只调用一次；
- provider 失败最多退款一次；
- timeout、非法输出和 HTTP 错误映射稳定；
- finalization 未知保持原 key；
- stale recovery 只退款过期记录。

所有证据来自进程内 mock，没有真实 OpenAI。

## 6. 切片 9：Wasp Action、HTTP、recovery job 与客户端

### 服务端接线

- `generateGptResponse` 仅负责认证与调用控制服务；
- Action entities 包含 `AiCall`；
- PgBoss job 每分钟运行，每批最多恢复 100 条；
- 全局中间件为 409/429 JSON 契约补充 `Retry-After`；
- 公共错误使用稳定 code/status。

### 客户端生命周期

- 生成小写 UUID；
- key 与规范化 hours/tasks payload 绑定；
- 未知或非终态结果保留 key；
- payload 变化后生成新 key；
- Tasks 查询未完成、正在请求或冷却期间禁止提交；
- `Retry-After` 实际驱动客户端冷却，不只显示文案。

### Wasp 生成与编译证据

原 wrapper 解析到不兼容的开发版 Wasp，因此在既有固定 Wasp 0.25、Node 24
兼容运行时同步最终源码并执行：

```text
wasp compile：通过，数据库无 schema difference
tsc -p tsconfig.src.json --noEmit：通过
生成服务端 npm run bundle：通过
```

另有集成测试通过 Wasp 生成 Prisma client 执行
`createPrismaAiCallDatabase`，补足独立 `pg` harness 与生产 adapter 的接线证据。

`wasp build` 仍被仓库既有 Dummy email sender 生产保护阻塞。本功能没有修改
邮件配置绕过该保护。

## 7. 最终本地验证

| 验证                | 结果                                 | 证明范围                                 |
| ------------------- | ------------------------------------ | ---------------------------------------- |
| 服务端单元测试      | 7 个文件，70/70 通过                 | 纯规则、provider 分类、key、审计、中间件 |
| PostgreSQL 集成测试 | 4 个文件，30/30 通过                 | schema、事务、状态机、mock provider      |
| 核心并发重复        | 两个竞态分别 5/5                     | 本地 PostgreSQL 和确定性 mock            |
| ESLint              | 通过                                 | 静态 lint                                |
| Prettier            | 通过                                 | 格式                                     |
| `git diff --check`  | 通过                                 | diff 空白错误                            |
| Wasp 0.25 compile   | 固定兼容运行时通过                   | Wasp 生成和测试 DB                       |
| 生成源码 TypeScript | 通过                                 | 编译期契约                               |
| 生成服务端 bundle   | 通过                                 | 服务端打包，不是 runtime smoke           |
| `app_diff` dry-run  | schema/main config 补丁通过          | 模板到派生应用兼容                       |
| 派生 migration      | 包含 Wasp 生成 SQL                   | 未执行生产部署                           |
| 派生 lockfile       | 重建并通过 `npm ci --ignore-scripts` | manifest/lockfile 一致                   |
| 真实 OpenAI         | 按设计未运行                         | 无 key、无外部请求                       |
| 浏览器 E2E          | 未运行                               | 无 UI runtime 证明                       |
| 生产 build          | 被既有 Dummy email guard 阻塞        | 不归类为功能回归                         |

## 8. 本地审查与修复台账

完整 diff 审查曾发现并修复：

1. 非终态 503 会丢弃幂等键；
2. OpenAI SDK timeout 可能落入普通网络错误；
3. 客户端显示但没有执行 `Retry-After`；
4. 公共 provider-unavailable code 随内部原因变化；
5. 被保留 key 没有与请求 payload 绑定；
6. Tasks 查询未完成时仍可生成；
7. stale recovery 已退款，但准入仍读取恢复前余额快照；
8. 派生应用缺少 `AiCall` migration；
9. 派生 lockfile 缺少测试依赖；
10. 成功 finalization 使用反向锁顺序。

对应修复：

- key lifecycle 与 payload 绑定；
- timeout 和公共错误统一；
- 客户端真正执行冷却；
- 查询 loading 纳入提交条件；
- 条件 credit update 成为唯一额度裁决；
- 增加派生 migration 和 lockfile；
- 所有事务统一 `User → AiCall` 锁顺序。

修复后完成多轮 focused review，并在完整未提交范围复审中没有发现离散的可执行
代码缺陷。随后文档专项审查发现中文交付与历史状态问题，已将全部 6 份交付文档
改为中文主导，并把阶段 1–4 明确标记为基线/历史快照。中文重构后的 focused
review 又发现恢复锁策略表述含糊、跨 key 去重目标写得过宽、复现汇总数字与场景
矩阵不一致；对应修订为明确的 `User → AiCall` 恢复顺序、同 key 幂等边界以及
7 次 Action/21 次受控 provider 尝试。

## 9. 验证边界

已证明：

- 本地 PostgreSQL 中的额度、幂等、限流、并发与状态机行为；
- mock provider 的调用次数、超时和错误接线；
- Wasp 生成源码和服务端 bundle；
- 派生 schema、migration 和 lockfile 的本地兼容性；
- 日志白名单与敏感字段缺失。

未证明：

- 真实 OpenAI 成功、token 或成本；
- 浏览器完整交互；
- 生产数据库迁移；
- 生产部署、性能、监控或审计保留；
- GitHub Actions，因为 workflow 未启用；
- `wasp build`，因为既有邮件生产保护仍生效。

## 10. 发布边界

本次交付只包含源码、测试、schema、派生迁移和文档。提交或创建 PR 只代表进入
代码评审，不代表：

- 已执行生产部署；
- 已迁移远程或生产数据库；
- 已配置或调用真实 OpenAI；
- 已验证生产性能、监控或审计保留。
