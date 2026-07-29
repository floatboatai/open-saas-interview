# PR 草稿：为 AI 操作增加原子额度、滥用控制与调用审计

## 变更摘要

本次改动把 AI 日程生成从“调用 provider 后再扣额度”调整为由 PostgreSQL
统一裁决的调用生命周期：

- 调用 provider 前原子预占免费用户额度；
- 按用户执行滚动窗口限流和并发限制；
- 使用与请求内容绑定的幂等键去重；
- 保证一次已准入调用最多启动一次 provider 请求；
- 对成功、失败和过期调用执行一次性结算或退款；
- 持久化脱敏后的调用状态、用量和错误元数据；
- 向客户端返回稳定的 HTTP 状态、错误码和 `Retry-After`；
- 完善前端请求键生命周期，但不把前端防抖当作安全边界。

## 问题背景

原实现会先调用 OpenAI，再检查或扣减 credits。由此产生四类风险：

1. 多个并发请求可能共同越过同一份额度；
2. 双击、网络重试或多标签页可能产生重复 provider 成本；
3. 订阅用户虽然不消耗 credits，但没有调用频率和并发保护；
4. provider 失败缺少可持久化的生命周期与审计记录。

## 关键设计取舍

### PostgreSQL 是控制层事实来源

准入事务先锁定 `User` 行，再完成幂等检查、过期恢复、限流、并发判断、可选
额度预占以及 `AiCall` 创建。事务在 provider 请求开始前结束，因此不会在外部
I/O 期间长期持有数据库事务。

对于当前项目规模，按用户串行化的 PostgreSQL 方案比新增 Redis 更易解释和
验证，也避免引入第二套一致性边界。若未来监控表明该锁成为瓶颈，再评估 Redis。

### 额度采用“预占后结算”

- 免费用户在 provider 调用前预占 1 credit。
- 结果成功持久化后确认消费。
- provider 失败、超时、输出非法或调用过期时，最多退款一次。
- `active` 和 `cancel_at_period_end` 订阅用户不预占额度，但仍受限流、并发和
  幂等规则约束。

### 幂等键与请求内容绑定

唯一身份为 `(userId, operation, idempotencyKey)`，同时保存规范化请求的
SHA-256 摘要：

- 同一键、同一内容、已成功：复用既有结果；
- 同一键仍在执行：返回 `409` 和 `Retry-After`；
- 同一键但请求内容不同：返回冲突；
- 客户端只在结果未知或仍非终态时保留请求键；
- hours 或 tasks 发生变化时生成新的逻辑请求键。

### 公共错误稳定，内部审计详细

客户端只看到稳定错误码，例如 `AI_PROVIDER_UNAVAILABLE`、
`AI_PROVIDER_TIMEOUT` 和 `AI_QUOTA_EXHAUSTED`。数据库与结构化日志只允许
记录内部错误分类、token 数、provider request ID、模型和耗时等白名单字段。

不会记录：

- API key 或其他凭据；
- 完整 prompt 或完整任务内容；
- provider 原始响应体；
- 未经筛选的异常对象。

### 恢复与拒绝日志均有上限

PgBoss 定时任务每分钟扫描一次，每批最多恢复 100 条过期调用。候选查询只读取
ID 和 userId，不持有 `AiCall` 行锁；随后按用户分组，在每个事务中先锁
`User`，再用 `FOR UPDATE SKIP LOCKED` 锁定该用户的过期 `AiCall`，从而保持
统一的 `User → AiCall` 锁顺序。拒绝记录按用户和窗口设置持久化上限，超过
上限后只产生脱敏结构化事件，避免攻击者利用拒绝请求无限增长数据库。

## HTTP 契约

| 场景                       |                  状态 | 客户端行为               |
| -------------------------- | --------------------: | ------------------------ |
| 额度不足                   |                 `402` | 终态；提示前往付费页面   |
| 同一幂等键仍在执行         | `409` + `Retry-After` | 保留请求键，等待后重试   |
| 幂等键内容不匹配或终态冲突 |                 `409` | 清除请求键               |
| 达到应用限流或并发上限     | `429` + `Retry-After` | 冷却结束后创建新逻辑请求 |
| provider 输出非法          |                 `502` | 终态；退款               |
| provider 不可用            |                 `503` | 终态；退款               |
| 本地结算结果不确定         |                 `503` | 非终态；保留请求键       |
| provider 超时              |                 `504` | 终态；退款               |

## 数据模型与迁移

新增：

- `AiCall`；
- `AiCallStatus`；
- `AiCallRejectionReason`；
- `User` 与 `GptResponse` 的关联；
- 幂等唯一约束；
- 准入、限流和过期恢复索引。

在明确账户删除后的审计保留或匿名化策略前，`AiCall.userId` 使用
`onDelete: Restrict`。

Wasp 0.25 生成的 SQL 已分别应用到：

1. 独立空 PostgreSQL 测试数据库；
2. 含虚构 User 和历史 `GptResponse` 的独立测试数据库。

已有数据保持不变。仓库有意忽略 `template/app/migrations`，因此模板侧提交
权威 `schema.prisma`；会版本化迁移的 `opensaas-sh` 派生应用则在
`app_diff/migrations` 中包含相同的 Wasp 生成 SQL。

## 测试与验证结果

| 验证项                   | 结果                           | 证明范围                                        |
| ------------------------ | ------------------------------ | ----------------------------------------------- |
| 服务端单元测试           | 70/70 通过                     | 纯规则、provider 分类、请求键、审计脱敏、中间件 |
| PostgreSQL 集成测试      | 30/30 通过                     | schema、事务、状态机和 mock provider 结算       |
| 单额度并发竞态           | 连续 5/5 轮通过                | 最多一个请求取得 provider 准入                  |
| 同键并发竞态             | 连续 5/5 轮通过                | 同一逻辑请求只调用一次 mock provider            |
| ESLint                   | 通过                           | 静态 lint                                       |
| Prettier                 | 通过                           | 格式                                            |
| `git diff --check`       | 通过                           | diff 空白错误                                   |
| Wasp 0.25 compile        | 在固定兼容运行时通过           | Wasp 生成和本地测试数据库契约                   |
| 生成源码 TypeScript 检查 | 通过                           | 编译期契约                                      |
| 生成服务端 bundle        | 通过                           | 服务端打包                                      |
| `app_diff` dry-run       | 通过                           | schema 和主配置补丁可应用                       |
| 派生应用 lockfile        | `npm ci --ignore-scripts` 通过 | manifest 与 lockfile 一致                       |

所有 provider 行为测试都使用进程内确定性 mock。没有配置真实 API key，也
没有向 OpenAI 发出真实请求。

## 已知验证边界

- 浏览器 E2E 未执行：兼容运行时存在既有 React hydration
  `Invalid hook call` 问题，现有 AI E2E 又依赖真实 OpenAI 凭据。
- `wasp build` 仍受仓库既有 Dummy email sender 生产保护阻塞；本功能没有
  为绕过该保护而修改邮件配置。
- 本地 PostgreSQL、mock provider、生成源码和 bundle 证据不等价于真实
  provider、生产数据库、部署或生产成本证明。
- 当前 fork 的 workflow 位于 `.github/workflows-disabled`，不能假定远端
  CI 会自动执行。

## 文档索引

- [阶段 1：架构与风险清单](./ai-cost-abuse-controls.md)
- [阶段 2：运行与复现证据](./ai-cost-abuse-runtime-evidence.md)
- [阶段 3：产品与技术决策](./ai-cost-abuse-design.md)
- [阶段 4：开发与测试计划](./ai-cost-abuse-development-plan.md)
- [阶段 5–9：实施与验证证据](./ai-cost-abuse-implementation-evidence.md)

## 后续规划

- 为仓库增加正式的服务端测试命令，替代独立 Vitest/PostgreSQL harness；
- 建立完全可 mock 的浏览器 E2E provider 边界；
- 明确账户删除时 `AiCall` 的保留、删除或匿名化语义；
- 输出生产指标并定义长期审计保留策略；
- 仅在实测负载证明 PostgreSQL 用户行锁成为瓶颈时评估 Redis。

## 发布边界

本 PR 只交付源码、测试、schema、派生迁移和文档，不包含生产部署、远程数据库
迁移、真实 OpenAI 调用或生产配置变更。
