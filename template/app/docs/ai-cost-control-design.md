# AI Cost & Abuse Control — 设计文档

> 对应需求：`docs/ai成本控制.txt`  
> 状态：设计阶段 → 实现中

## 1. 背景与目标

Open SaaS 的 Demo AI App（`generateGptResponse`）当前存在以下问题：

- OpenAI 调用发生在额度检查**之前**，存在透支风险
- 无并发限制，用户可同时发起大量请求
- 无幂等保护，重复点击会产生重复计费
- 无调用审计，无法追踪 Token / 成本 / 失败率

**目标**：实现统一的 **AI Cost Guard**，所有 AI 调用必须经过额度检查 → 并发控制 → 幂等检查 → Provider 调用 → 审计与结算。

## 2. 架构概览

```
generateGptResponse
       │
       ▼
  withAiCostGuard()
       │
       ├── checkIdempotency()     ──► 已有 SUCCESS → 返回缓存结果
       ├── checkConcurrency()     ──► PENDING ≥ 2 → REJECTED
       ├── estimateCost()         ──► 调用前预估
       ├── checkCreditBalance()   ──► 余额 / 日额度不足 → REJECTED
       ├── createUsage(PENDING)
       ├── callOpenAI()
       │     ├── FAIL → updateUsage(FAILED)，不扣款
       │     └── OK   → settleCredit() 原子扣款 → SUCCESS
       └── return result
```

## 3. 数据模型

### 3.1 AiCreditAccount

用户 AI 额度账户，与现有 `User.credits` 保持同步。

| 字段 | 说明 |
|------|------|
| balance | 当前可用额度（Int，与 User.credits 对齐） |
| dailyLimit | 每日上限（默认 100） |
| dailyUsed | 今日已用 |
| dailyResetAt | 上次日重置时间 |

### 3.2 AiCreditTransaction

额度变动流水，支持审计。

| type | 说明 |
|------|------|
| INITIAL | 账户初始化 |
| USAGE | AI 调用扣款 |
| REFUND | 失败/预估差额退还 |
| ADMIN_ADJUSTMENT | 管理员调整 |
| PURCHASE | 支付充值（与 webhook 联动） |

### 3.3 AiUsage

每次 AI 调用的审计记录。

| status | 说明 |
|--------|------|
| PENDING | 进行中（用于并发计数） |
| SUCCESS | 成功 |
| FAILED | Provider 失败 |
| REJECTED | 额度/并发/日限拒绝 |

唯一约束：`@@unique([userId, idempotencyKey])`

## 4. 核心设计决策

### 4.1 数据库 vs Redis

MVP 使用 **PostgreSQL 事务 + 原子 UPDATE**，不引入 Redis。理由：

- 单应用部署，事务一致性足够
- 面试任务周期可控
- Future: Redis Token Bucket 限流

### 4.2 预估成本先于调用

调用 OpenAI **之前**根据 prompt 长度估算 Token 并计算 `estimatedCost`，余额不足直接 REJECTED，避免产生外部账单。

成功后按实际 Token 计算 `actualCost`，原子扣减实际成本（≤ estimatedCost 预检已通过）。

### 4.3 并发控制

统计用户 `status = PENDING` 的 AiUsage 数量，≥ `MAX_CONCURRENT (2)` 则拒绝。

### 4.4 幂等

客户端传 `idempotencyKey`（UUID）。服务端 `(userId, idempotencyKey)` 唯一：

- 首次：正常执行
- 重复且 SUCCESS：返回 `resultPayload` 缓存
- 重复且 PENDING：等待或返回进行中（MVP：返回 409）

### 4.5 原子扣款

```sql
UPDATE "AiCreditAccount"
SET balance = balance - :cost,
    "dailyUsed" = "dailyUsed" + :cost
WHERE "userId" = :userId
  AND balance >= :cost
  AND ("dailyUsed" + :cost) <= "dailyLimit";
-- affectedRows === 1 才成功
```

### 4.6 订阅用户

保持现有逻辑：`subscriptionStatus` 为 active / cancel_at_period_end 的用户**跳过扣款**，但仍记录 AiUsage 并执行并发/幂等检查。

### 4.7 隐私

AiUsage 不存完整 prompt，仅记录 `promptHash` + `promptLength`。

## 5. API 变更

### generateGptResponse 输入

```typescript
{
  hours: number;
  idempotencyKey: string; // 客户端 UUID
}
```

### 新增 Query: getAiCreditStatus

返回：`balance`, `dailyLimit`, `dailyUsed`, `pendingRequests`, `maxConcurrent`

## 6. 错误码

| code | HTTP | 说明 |
|------|------|------|
| AI_CREDIT_INSUFFICIENT | 402 | 余额不足 |
| AI_DAILY_LIMIT_EXCEEDED | 402 | 日额度超限 |
| AI_CONCURRENCY_LIMIT | 429 | 并发超限 |
| AI_DUPLICATE_REQUEST | 409 | 重复请求进行中 |
| AI_PROVIDER_ERROR | 502 | OpenAI 失败 |

## 7. 目录结构

```
src/ai/
├── ai.wasp.ts          # Wasp spec
├── operations.ts       # getAiCreditStatus
├── aiCostGuard.ts      # 核心守卫
├── aiPricing.ts        # 模型定价配置
├── aiErrors.ts         # 错误码
├── types.ts
└── aiCostGuard.test.ts # 单元测试
```

## 8. 测试计划

| 场景 | 预期 |
|------|------|
| 余额充足 | 扣 actualCost，balance 减少 |
| 余额不足 | REJECTED，balance 不变 |
| 并发 = 2 | 第 3 个 REJECTED |
| 相同 idempotencyKey | 第二次返回相同结果 |
| 并发扣款 A=80, B=80, balance=100 | 仅一个成功 |
| OpenAI 失败 | FAILED，不扣款 |

## 9. 实现进度与汇总

> 更新时间：2026-08-20

### 9.1 已完成（P0）

| 功能 | 状态 | 实现位置 |
|------|------|----------|
| 用户 AI 额度账户 | ✅ | `schema.prisma` → `AiCreditAccount` |
| 调用审计日志 | ✅ | `schema.prisma` → `AiUsage` |
| 额度变动流水 | ✅ | `schema.prisma` → `AiCreditTransaction` |
| 统一 Cost Guard | ✅ | `src/ai/aiCostGuard.ts` → `withAiCostGuard()` |
| 并发控制（max 2） | ✅ | `checkConcurrency()` |
| 幂等保护 | ✅ | `idempotencyKey` + `@@unique([userId, idempotencyKey])` |
| 预估成本先于调用 | ✅ | `src/ai/aiPricing.ts` |
| 原子扣款 | ✅ | `deductCreditsAtomically()` — `updateMany` + `balance >= cost` |
| 失败不扣款 | ✅ | FAILED 状态，跳过 deduct |
| 接入 Demo AI App | ✅ | `src/demo-ai-app/operations.ts` |
| 前端额度展示 | ✅ | `DemoAppPage.tsx` → `AiCreditsPanel` |
| 支付充值同步 | ✅ | `src/payment/user.ts` → `updateUserCredits()` |

### 9.2 已完成（P1 部分）

| 功能 | 状态 | 说明 |
|------|------|------|
| 模型成本配置 | ✅ | `src/ai/aiPricing.ts` 配置文件，非硬编码在 Action |
| 用户每日额度 | ✅ | `dailyLimit=100`，UTC 零点重置 `dailyUsed` |

### 9.3 测试

```bash
npm test   # 8 tests passed
```

覆盖场景：定价计算、余额不足、并发扣款模拟、并发上限。

### 9.4 迁移

```bash
cd template/app
wasp db migrate-dev "Add AI cost control models"
```

> 需要 Wasp ^0.25.0（项目 `main.wasp.ts` 指定版本）。

### 9.5 关键代码入口

```
generateGptResponse (demo-ai-app/operations.ts)
    └── withAiCostGuard (ai/aiCostGuard.ts)
            ├── checkIdempotency
            ├── checkConcurrency (max 2 PENDING)
            ├── estimateCreditCost (ai/aiPricing.ts)
            ├── create AiUsage(PENDING)
            ├── callOpenAI
            ├── deductCreditsAtomically (atomic UPDATE)
            └── update AiUsage(SUCCESS|FAILED)
```

### 9.6 设计取舍回顾

1. **数据库事务 vs Redis**：MVP 用 PostgreSQL 原子 UPDATE，零额外基础设施。
2. **保留 User.credits**：与现有支付 webhook 兼容，扣款时双向同步。
3. **不记录完整 Prompt**：仅 `promptHash` + `promptLength`。
4. **订阅用户免扣款**：保持 Open SaaS 原有商业逻辑，仍受并发/幂等约束。

### 9.7 未做（P2 / Future）

- Admin 成本 Dashboard
- Redis 分布式限流
- 多 Provider 路由
- E2E 浏览器测试（需 OpenAI Key + 运行环境）

## 10. Future Improvements

- Redis 分布式限流
- Admin 成本 Dashboard
- 多 Provider 路由
- AiModelPricing 数据库化管理
