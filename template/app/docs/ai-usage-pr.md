# PR: AI 成本与滥用控制

## 改动概览

- 用 Wasp 自定义 API `POST /ai/generate-schedule` 取代未保护的 AI Action；自定义 API 能读取 Express 请求的 IP 与 User-Agent。
- 每位用户每天默认 10 次免费调用，Redis key 为 `quota:{userId}:{YYYY-MM-DD}`，按 UTC+8 的下一个零点设置 TTL。
- 每分钟最多 5 次请求，Redis key 为 `rate:{userId}:{YYYY-MM-DDTHH:mm}`。当前分钟 INCR，上一分钟计数按剩余秒数加权，构成约 60 秒的滑动窗口；超限返回 `429` 和 `Retry-After`。
- 客户端每次生成传入 `crypto.randomUUID()`；Redis key 为 `idempotency:{userId}:{requestId}`。成功结果保存 24 小时，重复请求直接返回缓存结果，不再调用 OpenAI、扣额度或新增日志。
- 配额消费用 Lua 的“读取/初始化/检查/DECR”单命令完成，避免并发超发。OpenAI 或数据库写入失败时会补回额度并释放幂等锁。
- Redis 是计费正确性的依赖。连接或命令失败时记录服务端错误并返回 `503`，选择拒绝而不是放行，避免额度被绕过。
- `AiCallLog` 通过 Prisma 落 PostgreSQL；普通用户仅能看自身日志，管理员可看全部日志并设置当天剩余额度。

## 设计取舍

| 决策 | 选择 | 原因 |
|------|------|------|
| 日额度存储 | Redis，而非 `User.credits` | 日切重置与 TTL 更自然；与支付积分解耦 |
| Redis 故障策略 | fail-closed（503） | 保证不超扣，优先成本安全 |
| 限流窗口 | 双桶滑动窗口（当前+上一分钟） | 仍使用约定 key `rate:{userId}:{minute}`，同时避免整分边界突发 |
| 幂等粒度 | `(userId, requestId)` | 避免跨用户碰撞；DB 侧 `@@unique` 双保险 |
| 成本字段 | 固定 `AI_COST_PER_CALL` | Demo 场景足够；真实 token 计费留作后续 |

## 接口

- `POST /ai/generate-schedule`：body `{ hours, requestId }`，已登录用户。
- `GET /ai/quota`：返回 `{ remaining, dailyLimit }`，已登录用户；Demo 页展示今日剩余次数。
- `GET /ai/call-logs?page=1&pageSize=20`：普通用户只返回自身记录，管理员返回全部记录。
- `PUT /admin/ai/users/:userId/quota`：body `{ remaining }`，管理员设置用户当日剩余额度。后台页面：`/admin/ai-usage`。

## Redis 结构

- `quota:{userId}:{date}`：字符串，保存剩余调用次数；TTL 到 UTC+8 当日结束。
- `rate:{userId}:{minute}`：字符串计数器；TTL 到当前分钟结束。
- `idempotency:{userId}:{requestId}`：`PROCESSING` 短锁或 `COMPLETED:{JSON}` 结果；成功结果 TTL 24 小时。

## 本地验证

1. 在 `.env.server` 设置 `REDIS_URL`、`OPENAI_API_KEY` 和可选的 `AI_*` 配置。
2. 运行 `wasp db migrate-dev --name add-ai-call-log` 生成并执行 `AiCallLog` 迁移。
3. 运行 `wasp start`，登录后访问 `/demo-app`。
4. 安装依赖后运行 `npx vitest run --config vitest.ai-usage.config.ts` 验证 UTC+8 日界与分钟窗口计算。
5. 使用 `npx tsx scripts/ai-usage-concurrency-test.ts` 验证 100 个并发请求只成功扣减 10 次（需先安装 `tsx`，或用任意 TypeScript 运行器）。
6. 手动重复同一个 `requestId` 调用 `/ai/generate-schedule`，确认只产生一条 `AiCallLog`。

## 单元测试清单

- 新用户查询额度时返回 `AI_DAILY_FREE_QUOTA`，首次消费后 Redis TTL 存在且额度减一。
- `consumeQuota` 在余额为零时返回拒绝值，且余额不会变为负数。
- 同一用户第 6 次一分钟内请求返回 `429`，上一分钟打满时新分钟开始也会被滑动窗口拦住。
- 相同 `requestId` 的首次请求为 `claimed`，处理中请求为 `processing`，完成后返回缓存结果。
- Redis 客户端连接/命令报错时包装为 `AiUsageRedisError`，API 返回 `503`，不会调用 OpenAI。
- 非管理员读取日志只能得到自身记录；管理员可读取全量并调整指定用户当日额度。
- `getUtc8Day` / `getUtcMinute` / `slidingWindowCount` 覆盖跨日、整分与加权边界（见 `src/ai-usage/*.test.ts`）。

## 后续优化

- 从 OpenAI `usage` 计算模型、输入与输出 token 的真实成本，而非当前的 `AI_COST_PER_CALL` 固定估算。
