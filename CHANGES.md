# AI 成本与滥用控制 — 设计文档

## 当前问题

`generateGptResponse` 存在三个漏洞：

1. **无限流** — 同一用户可以同一秒发 100+ 请求
2. **无调用日志** — 不知道谁调了多少次、花了多少钱
3. **无并发控制** — 同一用户同时 5 个请求绕过低额度检查

## 修改方案

### 1. 新增数据模型（schema.prisma）

```prisma
model AICallLog {
  id              String   @id @default(uuid())
  userId          String
  model           String          // 用的哪个模型
  status          String          // success | rate_limited | quota_exhausted | error
  promptTokens    Int?            // OpenAI 返回的实际 token 用量
  completionTokens Int?
  cost            Float?          // 实际费用（美元）
  duration        Int?            // 调用耗时（ms）
  ip              String?         // 请求来源 IP
  idempotencyKey  String?  @unique // 幂等键
  errorMessage    String?         // 失败原因
  createdAt       DateTime @default(now())
}
```

### 2. 限流器（rateLimiter.ts）

- 内存 sliding window（不引入 Redis，减少依赖）
- 订阅用户：30 次/分钟
- 非订阅用户：5 次/分钟
- 超频返回 HTTP 429

### 3. 调用日志（callLogger.ts）

- 每次调用记录到 AICallLog 表
- 记录状态、tokens、费用、耗时、IP

### 4. 改造 operations.ts

修改 generateGptResponse 流程：

```
用户请求
  │
  ▼
检查登录 → 401
  │
  ▼
检查限流 → 429
  │
  ▼
检查额度（非订阅用户）→ 402
  │
  ▼
调用 OpenAI
  │
  ▼
保存结果 + 写日志
```

### 5. 并发控制（可选加分）

- 内存 Map：userId → Promise
- 同一用户同时只能有 1 个 AI 请求
- 后续请求等待前一个完成（而不是直接拒绝）

## 设计取舍说明（写入 PR）

1. **为什么用内存 sliding window 而不是 Redis？** — 单机部署下内存足够，不引入额外依赖。未来多机部署时可替换为 Redis 实现，接口一致。
2. **为什么不改额度扣减顺序？** — 当前事务保证原子性，先调后扣不会丢额度。只有金融级场景才需要先扣后调。
3. **为什么非订阅用户 5 次/分钟？** — 3 credits 总量限制 + 5 次/分钟速率限制，双重保护。防止并发绕过额度检查。

## 文件改动清单

| 文件 | 操作 | 说明 |
|------|------|------|
| `schema.prisma` | 修改 | 加 AICallLog 表 |
| `src/demo-ai-app/rateLimiter.ts` | 新增 | 双层限流 |
| `src/demo-ai-app/callLogger.ts` | 新增 | 调用日志 |
| `src/demo-ai-app/operations.ts` | 修改 | 集成限流+日志 |

## 测试验证

1. 非订阅用户连续调用 6 次 → 第 6 次返回 429
2. 额度用完 → 返回 402
3. 订阅用户正常调用 → 不限流
4. AICallLog 表有记录
