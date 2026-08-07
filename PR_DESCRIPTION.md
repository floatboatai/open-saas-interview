# AI 成本与滥用控制

## 背景

`generateGptResponse` 原有的“先检查、调 AI、再扣额度”流程存在 TOCTOU 窗口：并发请求可以同时通过额度检查，导致超额调用。同时，调用没有可靠的幂等键、成本记录、失败回滚与异常请求清理机制。

## 实现概览

### 1. 原子准入账本

`reserveAiCall` 在同一个数据库事务内完成：

1. 按 `userId` 获取 PostgreSQL advisory transaction lock；
2. 检查 `(userId, operation, requestId)` 幂等记录；
3. 统计窗口内所有调用尝试并判定限流；
4. 非订阅用户通过 `UPDATE ... WHERE credits >= 1` 原子预扣；
5. 写入带租约的 `pending` 账本记录。

因此，幂等占位、额度扣减和可恢复的 pending 记录要么一起提交，要么一起回滚。数据库临时故障时 fail-closed，不会越过额度与幂等边界去调用 AI。

### 2. 幂等与结果重放

- 幂等唯一性按用户和操作隔离，避免跨租户 request ID 冲突。
- `pending` 重试返回 409，前端保留同一 request ID 继续查询。
- `success` 保存与 `GptResponse` 的关联；即使首次 HTTP 响应丢失，重试也会直接重放原结果，不再扣费或调用 provider。
- 前端仅在成功或服务端明确标记终态失败时释放 request ID；未知网络结果会复用原 ID。

### 3. 终态、失败回滚与超时清理

- `completeAiCall` 在一个事务内完成 `pending -> success`、业务结果创建和账本关联。
- `failAiCall` 用条件更新争抢 `pending -> failed`；只有状态转移胜者才能按账本中不可变的 `creditsCharged` 退额度。
- 退款不再根据用户当前订阅状态推断，避免调用期间订阅变化导致错退/漏退。
- 定时 Job 只处理 `leaseExpiresAt <= now` 的 pending 记录；它与正在返回的 action 争抢同一终态，不会双重退款或覆盖成功状态。

### 4. 限流、熔断与 provider 配置

- 限流统计窗口内所有尝试（包含 pending/failed），失败风暴不能绕过限额。
- 同一用户的统计与预留被 advisory lock 串行化，防止订阅用户的并发突发同时通过非原子计数。
- 只有 provider 连接、超时、429 和 5xx 类错误计入可用性熔断；JSON/结构化输出校验错误不会误伤全局流量。
- 单次调用限制任务数、字段长度和最大输出 token，并禁用 SDK 隐式自动重试，避免一次账本准入的成本被超长 prompt 或 provider 内部重试放大。
- `OPENAI_BASE_URL`、`OPENAI_MODEL` 和 timeout 由同一配置解析器校验。默认是 OpenAI + `gpt-3.5-turbo`；DeepSeek endpoint 必须与 `deepseek-*` 模型配套，避免把供应商专用模型发往错误端点。

### 5. 可观测性

`AiCallLog` 记录实际扣费、租约、退款时间、token、估算成本、耗时和错误。新增索引支持用户终态聚合与超时扫描。Admin 失败率的分母改为“成功 + 失败”终态，pending 不再稀释失败率。

## 关键取舍

- **PostgreSQL advisory lock vs Redis**：项目已使用 PostgreSQL，MVP 不新增分布式组件；代价是准入实现与 PostgreSQL 绑定。
- **fail-closed vs fail-open**：账本同时承担计费和幂等边界，DB 异常时不调 provider，优先保证不透支、不重复计费。
- **预扣 + 失败退回**：能在调 provider 之前完成预算边界；进程崩溃由租约 Job 恢复。
- **固定窗口 DB 计数**：实现简单且可审计，适合当前规模；高流量下可升级为 Redis sliding window/token bucket。

## 测试与验证

新增 Vitest 用例，覆盖：

- OpenAI/DeepSeek 配置配对与 timeout/租约边界；
- 免费/订阅用户准入、原子预扣、成功结果重放、不足额度/限流路径；
- 所有调用尝试的限流口径与 retry-after 计算；
- 失败退款幂等、不可变 `creditsCharged`、成功/超时终态争抢；
- 成本估算与 provider 可用性错误分类；
- 单次 prompt 的任务数、字段长度和输出 token 上限。

本地验证命令：

```bash
npm test
npm run test:typecheck
npx eslint <changed-files>
wasp compile
npx tsc -p tsconfig.src.json --noEmit
cd .wasp/out/server && npm run bundle
git diff --check
```

当前结果：31 个测试全部通过，Wasp 编译、TypeScript 检查、server bundle、ESLint 和 diff check 均通过。

## 上线操作

1. **执行数据库迁移**
   - 部署前根据 `schema.prisma` 生成并审核 migration：
     `wasp db migrate-dev --name ai-call-ledger --create-only`。
   - 在生产数据库执行已审核的 migration。若部署平台没有自动迁移，在生成的 server 产物中执行 `npm run db-migrate-prod`（底层为 `prisma migrate deploy`）。
   - 迁移成功后再切换新版本应用流量。

## 部署注意事项

- 当前熔断器为单进程内存状态，多实例部署时各实例独立；后续可迁移至 Redis 并增加 half-open 探测。
- 模型定价表为静态配置，provider 调价时需同步更新。
- 当前限流维度是认证用户，未包含 IP/设备或全局预算限流。
