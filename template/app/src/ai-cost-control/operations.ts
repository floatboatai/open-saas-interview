/**
 * AI 成本与滥用控制 — 核心逻辑
 *
 * 三个核心函数：
 *   1. preCheckAndReserve() — 原子化额度扣减（悲观锁 + 事务）
 *   2. checkRateLimit()    — 滑动窗口速率限制
 *   3. safeAiCall()        — 完整的 AI 安全调用包装
 */

import type { AICallLog, User } from 'wasp/entities';
import { HttpError, prisma } from 'wasp/server';
import { SubscriptionStatus } from '../payment/plans';
import { calculateCost, costToCredits, type TokenUsage } from './pricing';
import { getAICallLogsInputSchema, type CostStats } from './types';

// ─── 配置 ───────────────────────────────────────────

/** 速率限制：每用户每分钟最多 10 次 AI 调用 */
const RATE_LIMIT = { maxCalls: 10, windowSeconds: 60 } as const;

/** OpenAI 调用默认超时（毫秒） */
const API_TIMEOUT_MS = 30_000;

// ─── 错误类型 ────────────────────────────────────────

/** 额度不足异常 → HTTP 402 Payment Required */
class InsufficientCreditsError extends HttpError {
  constructor(required: number, available: number) {
    super(402, `Insufficient credits: need ${required}, have ${available}`);
  }
}

/** 速率限制异常 → HTTP 429 Too Many Requests */
class RateLimitError extends HttpError {
  constructor(maxCalls: number, windowSeconds: number) {
    super(
      429,
      `Rate limit exceeded: max ${maxCalls} calls per ${windowSeconds}s`,
    );
  }
}

// ─── 用户订阅状态检查 ─────────────────────────────────

function isUserSubscribed(user: User): boolean {
  return (
    user.subscriptionStatus === SubscriptionStatus.Active ||
    user.subscriptionStatus === SubscriptionStatus.CancelAtPeriodEnd
  );
}

// ─── 核心函数 1：原子化额度扣减 ──────────────────────
//
// 💡 悲观锁（Pessimistic Lock）：
//    读数据时用 SELECT ... FOR UPDATE 锁住这一行，
//    其他请求必须排队等待当前事务提交后才能读。
//    和你 Java 里 @Transactional + SELECT FOR UPDATE 完全一样。
//
// 💡 事务（Transaction）：
//    一组操作要么全成功，要么全回滚。
//    Prisma 的 $transaction 等价于 Java 的 @Transactional。

async function preCheckAndReserve(
  userId: string,
  estimatedCredits: number,
): Promise<User> {
  return await prisma.$transaction(async (tx) => {
    // FOR UPDATE 锁住这行，防止并发读
    const users = await tx.$queryRaw<Pick<User, 'id' | 'credits' | 'subscriptionStatus'>[]>`
      SELECT id, credits, "subscriptionStatus"
      FROM "User"
      WHERE id = ${userId}
      FOR UPDATE
    `;

    const user = users[0];
    if (!user) {
      throw new HttpError(404, 'User not found');
    }

    // 订阅用户不限次数
    if (isUserSubscribed(user as unknown as User)) {
      return user as unknown as User;
    }

    // 非订阅用户检查额度
    if (user.credits < estimatedCredits) {
      throw new InsufficientCreditsError(estimatedCredits, user.credits);
    }

    // 原子扣减：decrement 是 Prisma 语法糖，等价于 UPDATE SET credits = credits - N
    return (await tx.user.update({
      where: { id: userId },
      data: { credits: { decrement: estimatedCredits } },
    })) as unknown as User;
  });
}

// ─── 核心函数 2：速率限制（滑动窗口）─────────────────
//
// 💡 滑动窗口（Sliding Window）：
//   不是固定的"0:00-0:01"时间段，而是"从现在往回推 60 秒"。
//   这样用户不能在第 59 秒刷完额度，第 1 秒又刷一轮。

async function checkRateLimit(userId: string): Promise<void> {
  const now = new Date();
  const windowStart = new Date(
    now.getTime() - RATE_LIMIT.windowSeconds * 1000,
  );

  const recentCount = await prisma.aICallLog.count({
    where: {
      userId,
      createdAt: { gte: windowStart },
      status: { not: 'rate_limited' }, // 被限流的请求不计入限额
    },
  });

  if (recentCount >= RATE_LIMIT.maxCalls) {
    // 记录限流事件（方便运营分析）
    await logAICall({
      userId,
      action: 'rate_limited',
      model: '',
      provider: '',
      promptTokens: 0,
      completionTokens: 0,
      totalTokens: 0,
      estimatedCostUsd: 0,
      durationMs: 0,
      status: 'rate_limited',
    });
    throw new RateLimitError(RATE_LIMIT.maxCalls, RATE_LIMIT.windowSeconds);
  }
}

// ─── 核心函数 3：调用日志记录 ────────────────────────

interface LogAICallParams {
  userId: string;
  action: string;
  model: string;
  provider: string;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  estimatedCostUsd: number;
  durationMs: number;
  status: string;
  errorMessage?: string;
  idempotencyKey?: string;
}

async function logAICall(params: LogAICallParams): Promise<void> {
  await prisma.aICallLog.create({
    data: {
      userId: params.userId,
      action: params.action,
      model: params.model,
      provider: params.provider,
      promptTokens: params.promptTokens,
      completionTokens: params.completionTokens,
      totalTokens: params.totalTokens,
      estimatedCostUsd: params.estimatedCostUsd,
      durationMs: params.durationMs,
      status: params.status,
      errorMessage: params.errorMessage,
      idempotencyKey: params.idempotencyKey,
    },
  });
}

// ─── 退款（失败时恢复额度）───────────────────────────

async function refundCredits(
  userId: string,
  creditsAmount: number,
): Promise<void> {
  await prisma.user.update({
    where: { id: userId },
    data: { credits: { increment: creditsAmount } },
  });
}

// ─── 核心封装：安全的 AI 调用 ─────────────────────────
//
// 💡 safeAiCall 是整个模块的对外接口。
//     任何 AI action（生成计划、HTML 动画、Prompt 优化...）
//     只需包装在 safeAiCall 里，自动获得：
//     - 并发保护（悲观锁）
//     - 速率限制（滑动窗口）
//     - 成本日志（AICallLog）
//     - 失败退款（API 挂了不扣费）
//
// 💡 调用流程：
//     1. 速率限制检查
//     2. 预估成本 → 先扣额度（悲观锁）
//     3. 调 AI API
//     4. 成功 → 精确计算费用 → 退差额 → 记录日志
//     5. 失败 → 全额退款 → 记录错误日志 → 原样抛错

export async function safeAiCall<T>(
  userId: string,
  action: string,
  model: string,
  callFn: () => Promise<T>,
): Promise<T> {
  // ① 速率限制
  await checkRateLimit(userId);

  // ② 预估成本并预扣（订阅用户跳过扣减）
  const estimatedCredits = costToCredits(
    calculateCost(model, {
      prompt_tokens: 500,
      completion_tokens: 2000,
      total_tokens: 2500,
    }),
  );

  // 🔑 关键标志：只有 preCheckAndReserve 成功后，才在失败时退款
  //    如果 preCheckAndReserve 抛异常（额度不足/用户不存在），
  //    credits 未被扣减，不需要退款——防止凭空增加用户 credits
  let creditsReserved = false;

  // ③ 预扣额度（可能抛 InsufficientCreditsError）
  await preCheckAndReserve(userId, estimatedCredits);
  creditsReserved = true;

  const startTime = Date.now();

  try {
    // ④ 执行 AI 调用（带超时）
    const result = await Promise.race([
      callFn(),
      new Promise<never>((_, reject) =>
        setTimeout(
          () => reject(new Error('AI API timeout')),
          API_TIMEOUT_MS,
        ),
      ),
    ]);

    const durationMs = Date.now() - startTime;

    // ⑤ 成功：记录日志
    const usage = extractUsage(result);
    const actualCost = usage
      ? calculateCost(model, usage)
      : calculateCost(model, {
          prompt_tokens: 500,
          completion_tokens: 2000,
          total_tokens: 2500,
        });
    const actualCredits = costToCredits(actualCost);

    await logAICall({
      userId,
      action,
      model,
      provider: 'openai',
      promptTokens: usage?.prompt_tokens ?? 500,
      completionTokens: usage?.completion_tokens ?? 2000,
      totalTokens: usage?.total_tokens ?? 2500,
      estimatedCostUsd: actualCost,
      durationMs,
      status: 'success',
    });

    // ⑥ 退差额（预扣多了退差额，预扣少了用户不受损）
    if (actualCredits < estimatedCredits) {
      await refundCredits(userId, estimatedCredits - actualCredits);
    }

    // ⑦ 更新用户汇总
    await prisma.user.update({
      where: { id: userId },
      data: {
        totalAiCalls: { increment: 1 },
        totalAiCostUsd: { increment: actualCost },
        lastAiCallAt: new Date(),
      },
    });

    return result;
  } catch (error) {
    const durationMs = Date.now() - startTime;

    // ⑧ 失败处理：只有预扣成功才退款
    //     preCheckAndReserve 抛异常时，creditsReserved = false → 不退款
    if (creditsReserved) {
      await refundCredits(userId, estimatedCredits);
    }

    // ⑨ 记录错误日志（无论预扣是否成功都要记录）
    await logAICall({
      userId,
      action,
      model,
      provider: 'openai',
      promptTokens: 0,
      completionTokens: 0,
      totalTokens: 0,
      estimatedCostUsd: 0,
      durationMs,
      status: 'error',
      errorMessage: error instanceof Error ? error.message : String(error),
    });

    throw error;
  }
}

// ─── 辅助函数：从 AI 返回中提取 Token 用量 ───────────

/**
 * 尝试从 OpenAI SDK 返回的结果中提取 usage 信息
 * 💡 OpenAI SDK 的 chat.completions.create() 返回对象里包含 usage 字段：
 *    { usage: { prompt_tokens, completion_tokens, total_tokens } }
 */
function extractUsage(result: unknown): TokenUsage | null {
  if (
    result &&
    typeof result === 'object' &&
    'usage' in result &&
    result.usage &&
    typeof result.usage === 'object'
  ) {
    const usage = result.usage as Record<string, unknown>;
    if (
      typeof usage.prompt_tokens === 'number' &&
      typeof usage.completion_tokens === 'number'
    ) {
      return {
        prompt_tokens: usage.prompt_tokens,
        completion_tokens: usage.completion_tokens,
        total_tokens: usage.total_tokens as number,
      };
    }
  }
  return null;
}

// ─── Queries：供管理后台调用 ──────────────────────────

/**
 * 查询 AI 调用日志（分页 + 筛选）
 * 💡 Wasp 自动从 .wasp.ts 生成 GetAICallLogs 类型，这里不加显式类型注解
 */
export const getAICallLogs = async (rawArgs: unknown, context: any) => {
  if (!context.user || !context.user.isAdmin) {
    throw new HttpError(403, 'Admin only');
  }

  const args = getAICallLogsInputSchema.parse(rawArgs);

  const where: Record<string, unknown> = {};
  if (args.userId) where.userId = args.userId;
  if (args.status) where.status = args.status;
  if (args.action) where.action = args.action;

  const [logs, total] = await Promise.all([
    context.entities.AICallLog.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip: (args.page - 1) * args.pageSize,
      take: args.pageSize,
    }),
    context.entities.AICallLog.count({ where }),
  ]);

  return { logs, total };
};

/**
 * 查询成本统计数据
 */
export const getCostStats = async (_args: unknown, context: any) => {
  if (!context.user || !context.user.isAdmin) {
    throw new HttpError(403, 'Admin only');
  }

  const todayStart = new Date();
  todayStart.setHours(0, 0, 0, 0);

  const monthStart = new Date();
  monthStart.setDate(1);
  monthStart.setHours(0, 0, 0, 0);

  const [todayLogs, monthLogs, allLogs] = await Promise.all([
    context.entities.AICallLog.findMany({
      where: { createdAt: { gte: todayStart } },
    }),
    context.entities.AICallLog.findMany({
      where: { createdAt: { gte: monthStart } },
    }),
    context.entities.AICallLog.findMany(),
  ]);

  const todaySuccess = todayLogs.filter((l) => l.status === 'success');
  const todayErrors = todayLogs.filter((l) => l.status === 'error');
  const todayLimited = todayLogs.filter((l) => l.status === 'rate_limited');

  return {
    todayCalls: todayLogs.length,
    todaySuccessCalls: todaySuccess.length,
    todayErrorCalls: todayErrors.length,
    todayRateLimitedCalls: todayLimited.length,
    todayCostUsd: todaySuccess.reduce((sum, l) => sum + l.estimatedCostUsd, 0),
    monthCostUsd: monthLogs
      .filter((l) => l.status === 'success')
      .reduce((sum, l) => sum + l.estimatedCostUsd, 0),
    totalCostUsd: allLogs
      .filter((l) => l.status === 'success')
      .reduce((sum, l) => sum + l.estimatedCostUsd, 0),
    totalCalls: allLogs.length,
  };
};
