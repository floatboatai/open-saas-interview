import OpenAI from "openai";
import type {
  AiCallLog,
  AiModelConfig,
  GptResponse,
  Task,
  User,
} from "wasp/entities";
import { env, HttpError, prisma } from "wasp/server";
import type {
  CreateTask,
  DeleteTask,
  GenerateGptResponse,
  GetAiUsageStats,
  GetAllTasksByUser,
  GetGptResponses,
  GetUserAiUsage,
  GetUserAiUsageDetail,
  UpdateTask,
} from "wasp/server/operations";
import * as z from "zod";
import { SubscriptionStatus } from "../payment/plans";
import { concurrencyGuard, rateLimiter } from "../server/aiGuards";
import { ensureArgsSchemaOrThrowHttpError } from "../server/validation";
import { GeneratedSchedule, generatedScheduleSchema } from "./schedule";

type OpenAiUsage = {
  promptTokens: number;
  completionTokens: number;
} | null;

// 将 Decimal 转换为 number
function toNumber(val: unknown): number {
  if (val === null || val === undefined) return 0;
  if (typeof val === "number") return val;
  if (typeof val === "string") return parseFloat(val);
  if (typeof val === "object" && "toNumber" in val) {
    return (val as { toNumber: () => number }).toNumber();
  }
  return 0;
}

const openAi = new OpenAI({ apiKey: env.OPENAI_API_KEY });

// 默认模型配置
const DEFAULT_MODEL_CONFIG = {
  name: "gpt-3.5-turbo",
  provider: "openai",
  isThirdParty: true,
  inputCostPer1kTokens: 0.0005,
  outputCostPer1kTokens: 0.0015,
  rateLimitPerMinute: 20,
  rateLimitPerHour: 100,
};

//#region Actions
const generateGptResponseInputSchema = z.object({
  hours: z.number(),
});

type GenerateGptResponseInput = z.infer<typeof generateGptResponseInputSchema>;

export const generateGptResponse: GenerateGptResponse<
  GenerateGptResponseInput,
  GeneratedSchedule
> = async (rawArgs, context) => {
  if (!context.user) {
    throw new HttpError(
      401,
      "Only authenticated users can perform this action",
    );
  }

  const { hours } = ensureArgsSchemaOrThrowHttpError(
    generateGptResponseInputSchema,
    rawArgs,
  );

  const userId = context.user.id;
  const startedAt = Date.now();
  const sessionId = `session_${Date.now()}`;

  // 获取或创建默认模型配置
  const modelConfig = await getOrCreateDefaultModel();

  // 按模型限流检查
  const rateCheck = rateLimiter.check(userId, modelConfig.name);
  if (!rateCheck.allowed) {
    await logAiCall({
      userId,
      modelId: modelConfig.id,
      action: "generateSchedule",
      status: "rate_limited",
      latencyMs: Date.now() - startedAt,
      errorMessage: `Rate limited, retry after ${Math.ceil((rateCheck.retryAfterMs ?? 0) / 1000)}s`,
      sessionId,
    });
    throw new HttpError(429, "请求过于频繁，请稍后再试");
  }

  // 并发保护
  if (!concurrencyGuard.acquire(userId)) {
    await logAiCall({
      userId,
      modelId: modelConfig.id,
      action: "generateSchedule",
      status: "concurrency_blocked",
      latencyMs: Date.now() - startedAt,
      errorMessage: "已有 AI 请求正在处理中",
      sessionId,
    });
    throw new HttpError(429, "您已有 AI 请求正在处理，请等待完成后再试");
  }

  try {
    // 获取最新用户信息
    const freshUser = await context.entities.User.findUnique({
      where: { id: userId },
    });
    if (!freshUser) {
      throw new HttpError(404, "用户不存在");
    }

    // 检查月度配额
    if (freshUser.monthlyAiUsed >= freshUser.monthlyAiQuota) {
      await logAiCall({
        userId,
        modelId: modelConfig.id,
        action: "generateSchedule",
        status: "insufficient_credits",
        latencyMs: Date.now() - startedAt,
        errorMessage: "月度配额已用完",
        sessionId,
      });
      throw new HttpError(
        402,
        "本月 AI 调用配额已用完，请升级套餐或等待下月重置",
      );
    }

    // 检查 credits（非订阅用户）
    if (!isUserSubscribed(freshUser) && toNumber(freshUser.credits) <= 0) {
      await logAiCall({
        userId,
        modelId: modelConfig.id,
        action: "generateSchedule",
        status: "insufficient_credits",
        latencyMs: Date.now() - startedAt,
        errorMessage: "额度不足",
        sessionId,
      });
      throw new HttpError(402, "额度不足，请订阅或购买额度");
    }

    // 获取用户任务
    const tasks = await context.entities.Task.findMany({
      where: { user: { id: userId } },
    });

    // 调用 OpenAI
    const { schedule, usage } = await generateScheduleWithGpt(tasks, hours);
    if (schedule === null) {
      await logAiCall({
        userId,
        modelId: modelConfig.id,
        action: "generateSchedule",
        status: "failed",
        latencyMs: Date.now() - startedAt,
        errorMessage: "AI 服务响应异常",
        sessionId,
      });
      throw new HttpError(500, "AI 服务响应异常，请重试");
    }

    // 提取 token 使用信息
    const inputTokens = usage?.promptTokens ?? 0;
    const outputTokens = usage?.completionTokens ?? 0;
    const totalTokens = inputTokens + outputTokens;

    // 计算成本
    const costUsd = calculateCost(inputTokens, outputTokens, modelConfig);

    // 异常检测
    const anomaly = detectAnomaly(inputTokens, outputTokens);

    // 保存 GPT 响应
    await context.entities.GptResponse.create({
      data: {
        user: { connect: { id: userId } },
        content: JSON.stringify(schedule),
      },
    });

    // 扣减 credits（非订阅用户）并增加月度使用量
    if (!isUserSubscribed(freshUser)) {
      await context.entities.User.update({
        where: { id: userId },
        data: {
          credits: { decrement: 1 },
          monthlyAiUsed: { increment: 1 },
        },
      });
    } else {
      await context.entities.User.update({
        where: { id: userId },
        data: {
          monthlyAiUsed: { increment: 1 },
        },
      });
    }

    // 记录成功调用
    await logAiCall({
      userId,
      modelId: modelConfig.id,
      action: "generateSchedule",
      status: "success",
      inputTokens,
      outputTokens,
      totalTokens,
      costUsd,
      latencyMs: Date.now() - startedAt,
      taskDescription: tasks
        .map((t) => t.description)
        .join(", ")
        .slice(0, 200),
      sessionId,
      isAnomaly: anomaly.isAnomaly,
      anomalyReason: anomaly.reason,
    });

    return schedule;
  } catch (error) {
    // 释放并发锁
    concurrencyGuard.release(userId);

    if (error instanceof HttpError) {
      throw error;
    }

    await logAiCall({
      userId,
      modelId: modelConfig.id,
      action: "generateSchedule",
      status: "failed",
      latencyMs: Date.now() - startedAt,
      errorMessage: error instanceof Error ? error.message : "未知错误",
      sessionId,
    });

    throw new HttpError(500, "服务异常，请稍后重试");
  }
};

//#region Task CRUD Operations

const createTaskInputSchema = z.object({
  description: z.string().nonempty(),
});

type CreateTaskInput = z.infer<typeof createTaskInputSchema>;

export const createTask: CreateTask<CreateTaskInput, Task> = async (
  rawArgs,
  context,
) => {
  if (!context.user) {
    throw new HttpError(401);
  }

  const { description } = ensureArgsSchemaOrThrowHttpError(
    createTaskInputSchema,
    rawArgs,
  );

  const task = await context.entities.Task.create({
    data: {
      description,
      user: { connect: { id: context.user.id } },
    },
  });

  return task;
};

const updateTaskInputSchema = z.object({
  id: z.string().nonempty(),
  isDone: z.boolean().optional(),
  time: z.string().optional(),
});

type UpdateTaskInput = z.infer<typeof updateTaskInputSchema>;

export const updateTask: UpdateTask<UpdateTaskInput, Task> = async (
  rawArgs,
  context,
) => {
  if (!context.user) {
    throw new HttpError(401);
  }

  const { id, isDone, time } = ensureArgsSchemaOrThrowHttpError(
    updateTaskInputSchema,
    rawArgs,
  );

  const task = await context.entities.Task.update({
    where: {
      id,
      user: {
        id: context.user.id,
      },
    },
    data: {
      isDone,
      time,
    },
  });

  return task;
};

const deleteTaskInputSchema = z.object({
  id: z.string().nonempty(),
});

type DeleteTaskInput = z.infer<typeof deleteTaskInputSchema>;

export const deleteTask: DeleteTask<DeleteTaskInput, Task> = async (
  rawArgs,
  context,
) => {
  if (!context.user) {
    throw new HttpError(401);
  }

  const { id } = ensureArgsSchemaOrThrowHttpError(
    deleteTaskInputSchema,
    rawArgs,
  );

  const task = await context.entities.Task.delete({
    where: {
      id,
      user: {
        id: context.user.id,
      },
    },
  });

  return task;
};
//#endregion

//#region Queries

export const getGptResponses: GetGptResponses<void, GptResponse[]> = async (
  _args,
  context,
) => {
  if (!context.user) {
    throw new HttpError(401);
  }
  return context.entities.GptResponse.findMany({
    where: {
      user: {
        id: context.user.id,
      },
    },
  });
};

export const getAllTasksByUser: GetAllTasksByUser<void, Task[]> = async (
  _args,
  context,
) => {
  if (!context.user) {
    throw new HttpError(401);
  }
  return context.entities.Task.findMany({
    where: {
      user: {
        id: context.user.id,
      },
    },
  });
};

//#region AI Usage Queries

export const getUserAiUsage: GetUserAiUsage<void, UserAiUsageResult> = async (
  _args,
  context,
) => {
  if (!context.user) {
    throw new HttpError(401, "仅登录用户可查看");
  }

  const userId = context.user.id;
  const now = new Date();
  const todayStart = new Date(now.setHours(0, 0, 0, 0));
  const weekStart = new Date(now.setDate(now.getDate() - now.getDay()));
  const monthStart = new Date(now.setDate(1));

  // 获取用户信息
  const user = await context.entities.User.findUnique({
    where: { id: userId },
    include: { aiCallLogs: true },
  });

  if (!user) {
    throw new HttpError(404, "用户不存在");
  }

  // 统计各周期调用数据
  const [todayCalls, weekCalls, monthCalls] = await Promise.all([
    context.entities.AiCallLog.count({
      where: { userId, createdAt: { gte: todayStart }, status: "success" },
    }),
    context.entities.AiCallLog.count({
      where: { userId, createdAt: { gte: weekStart }, status: "success" },
    }),
    context.entities.AiCallLog.count({
      where: { userId, createdAt: { gte: monthStart }, status: "success" },
    }),
  ]);

  // 获取最近 20 条调用记录
  const recentCalls = await context.entities.AiCallLog.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
    take: 20,
    include: { model: true },
  });

  // 计算限流状态
  const rateLimitStatus = rateLimiter.getStatus(userId);

  return {
    // 额度信息
    monthlyQuota: toNumber(user.monthlyAiQuota),
    monthlyUsed: toNumber(user.monthlyAiUsed),
    monthlyRemaining:
      toNumber(user.monthlyAiQuota) - toNumber(user.monthlyAiUsed),
    quotaUsagePercent:
      (toNumber(user.monthlyAiUsed) / toNumber(user.monthlyAiQuota)) * 100,
    credits: toNumber(user.credits),
    isSubscribed: isUserSubscribed(user),
    quotaResetAt: user.quotaResetAt,

    // 调用统计
    todayCalls,
    weekCalls,
    monthCalls,

    // 限流状态
    rateLimitPerMinute: rateLimitStatus.maxPerMinute,
    rateLimitPerHour: rateLimitStatus.maxPerHour,
    rateLimitUsedPerMinute: rateLimitStatus.perMinute,
    rateLimitUsedPerHour: rateLimitStatus.perHour,
    rateLimitRemaining: rateLimitStatus.remaining,

    // 并发状态
    hasActiveRequest: concurrencyGuard.isActive(userId),

    // 最近调用记录
    recentCalls: recentCalls.map((log) => ({
      id: log.id,
      createdAt: log.createdAt,
      modelName: log.model?.name ?? "unknown",
      action: log.action,
      status: log.status,
      inputTokens: toNumber(log.inputTokens),
      outputTokens: toNumber(log.outputTokens),
      totalTokens: toNumber(log.totalTokens),
      costUsd: toNumber(log.costUsd),
      latencyMs: toNumber(log.latencyMs),
      errorMessage: log.errorMessage,
      isAnomaly: log.isAnomaly,
    })),
  };
};

//#region Detailed AI Usage Query (with date range filter)

const getUserAiUsageDetailInputSchema = z.object({
  startDate: z.string().optional(),
  endDate: z.string().optional(),
  page: z.number().int().min(1).default(1),
  pageSize: z.number().int().min(1).max(100).default(20),
});

type GetUserAiUsageDetailInput = z.infer<
  typeof getUserAiUsageDetailInputSchema
>;

export const getUserAiUsageDetail: GetUserAiUsageDetail<
  GetUserAiUsageDetailInput | void,
  UserAiUsageDetailResult
> = async (rawArgs, context) => {
  if (!context.user) {
    throw new HttpError(401, "仅登录用户可查看");
  }

  const userId = context.user.id;
  const args: GetUserAiUsageDetailInput = rawArgs
    ? ensureArgsSchemaOrThrowHttpError(
        getUserAiUsageDetailInputSchema,
        rawArgs,
      )
    : {
        startDate: undefined,
        endDate: undefined,
        page: 1,
        pageSize: 20,
      };

  // 日期范围：默认最近 30 天
  const now = new Date();
  const endDate = args.endDate ? new Date(args.endDate) : new Date(now);
  endDate.setHours(23, 59, 59, 999);
  const startDate = args.startDate ? new Date(args.startDate) : new Date(now);
  if (!args.startDate) {
    startDate.setDate(startDate.getDate() - 29);
  }
  startDate.setHours(0, 0, 0, 0);

  if (startDate > endDate) {
    throw new HttpError(400, "开始日期不能晚于结束日期");
  }

  // 额度与用户信息
  const user = await context.entities.User.findUnique({
    where: { id: userId },
  });
  if (!user) {
    throw new HttpError(404, "用户不存在");
  }

  // 范围内的日志
  const rangeWhere = {
    userId,
    createdAt: { gte: startDate, lte: endDate },
  };

  const [
    rangeLogs,
    rangeTotal,
    rangeSuccess,
    rangeFailed,
    rangeRateLimited,
    rangeConcurrencyBlocked,
    rangeAnomaly,
    rangeCostSum,
    rangeTokensSum,
    modelBreakdownRows,
  ] = await Promise.all([
    context.entities.AiCallLog.findMany({
      where: rangeWhere,
      orderBy: { createdAt: "desc" },
      skip: (args.page - 1) * args.pageSize,
      take: args.pageSize,
      include: { model: true },
    }),
    context.entities.AiCallLog.count({ where: rangeWhere }),
    context.entities.AiCallLog.count({
      where: { ...rangeWhere, status: "success" },
    }),
    context.entities.AiCallLog.count({
      where: {
        ...rangeWhere,
        status: { notIn: ["success", "rate_limited", "concurrency_blocked"] },
      },
    }),
    context.entities.AiCallLog.count({
      where: { ...rangeWhere, status: "rate_limited" },
    }),
    context.entities.AiCallLog.count({
      where: { ...rangeWhere, status: "concurrency_blocked" },
    }),
    context.entities.AiCallLog.count({
      where: { ...rangeWhere, isAnomaly: true },
    }),
    context.entities.AiCallLog.aggregate({
      where: rangeWhere,
      _sum: { costUsd: true },
    }),
    context.entities.AiCallLog.aggregate({
      where: rangeWhere,
      _sum: { totalTokens: true },
    }),
    context.entities.AiCallLog.groupBy({
      by: ["modelId"],
      where: rangeWhere,
      _count: { _all: true },
      _sum: {
        costUsd: true,
        inputTokens: true,
        outputTokens: true,
        totalTokens: true,
      },
    }),
  ]);

  // 模型名称映射
  const modelIds = modelBreakdownRows
    .filter((r) => r.modelId)
    .map((r) => r.modelId!) as string[];
  const models = modelIds.length
    ? await context.entities.AiModelConfig.findMany({
        where: { id: { in: modelIds } },
      })
    : [];
  const modelMap = new Map(models.map((m) => [m.id, m]));

  const modelBreakdown = modelBreakdownRows
    .map((row) => {
      const model = row.modelId ? modelMap.get(row.modelId) : undefined;
      return {
        modelId: row.modelId ?? "unknown",
        modelName: model?.name ?? "unknown",
        provider: model?.provider ?? "unknown",
        isThirdParty: model?.isThirdParty ?? true,
        callCount: row._count._all,
        totalCost: toNumber(row._sum.costUsd),
        totalInputTokens: toNumber(row._sum.inputTokens),
        totalOutputTokens: toNumber(row._sum.outputTokens),
        totalTokens: toNumber(row._sum.totalTokens),
        successRate: 0,
      };
    })
    .sort((a, b) => b.callCount - a.callCount);

  // 按日期分组聚合（用于趋势图）
  const allLogsForTrend = await context.entities.AiCallLog.findMany({
    where: rangeWhere,
    select: {
      createdAt: true,
      status: true,
      costUsd: true,
      totalTokens: true,
    },
  });

  const dateMap = new Map<
    string,
    { calls: number; success: number; cost: number; tokens: number }
  >();

  const dayCursor = new Date(startDate);
  while (dayCursor <= endDate) {
    const key = dayCursor.toISOString().slice(0, 10);
    dateMap.set(key, { calls: 0, success: 0, cost: 0, tokens: 0 });
    dayCursor.setDate(dayCursor.getDate() + 1);
  }

  for (const log of allLogsForTrend) {
    const key = log.createdAt.toISOString().slice(0, 10);
    const entry = dateMap.get(key);
    if (!entry) continue;
    entry.calls += 1;
    if (log.status === "success") entry.success += 1;
    entry.cost += toNumber(log.costUsd);
    entry.tokens += toNumber(log.totalTokens);
  }

  const dailyTrend = Array.from(dateMap.entries()).map(([date, v]) => ({
    date,
    calls: v.calls,
    success: v.success,
    cost: Number(v.cost.toFixed(6)),
    tokens: v.tokens,
  }));

  const statusBreakdown = [
    { status: "success", label: "成功", count: rangeSuccess, color: "#10b981" },
    { status: "failed", label: "失败", count: rangeFailed, color: "#ef4444" },
    {
      status: "rate_limited",
      label: "限流",
      count: rangeRateLimited,
      color: "#f59e0b",
    },
    {
      status: "concurrency_blocked",
      label: "并发拦截",
      count: rangeConcurrencyBlocked,
      color: "#f97316",
    },
  ];

  // 今日/本周/本月统计（不受日期范围影响）
  const todayStart = new Date(now);
  todayStart.setHours(0, 0, 0, 0);
  const weekStart = new Date(now);
  weekStart.setDate(weekStart.getDate() - weekStart.getDay());
  weekStart.setHours(0, 0, 0, 0);
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);

  const [todayCalls, weekCalls, monthCalls] = await Promise.all([
    context.entities.AiCallLog.count({
      where: { userId, createdAt: { gte: todayStart }, status: "success" },
    }),
    context.entities.AiCallLog.count({
      where: { userId, createdAt: { gte: weekStart }, status: "success" },
    }),
    context.entities.AiCallLog.count({
      where: { userId, createdAt: { gte: monthStart }, status: "success" },
    }),
  ]);

  const rateLimitStatus = rateLimiter.getStatus(userId);

  return {
    monthlyQuota: toNumber(user.monthlyAiQuota),
    monthlyUsed: toNumber(user.monthlyAiUsed),
    monthlyRemaining:
      toNumber(user.monthlyAiQuota) - toNumber(user.monthlyAiUsed),
    quotaUsagePercent: user.monthlyAiQuota
      ? (toNumber(user.monthlyAiUsed) / toNumber(user.monthlyAiQuota)) * 100
      : 0,
    credits: toNumber(user.credits),
    isSubscribed: isUserSubscribed(user),
    quotaResetAt: user.quotaResetAt,

    todayCalls,
    weekCalls,
    monthCalls,

    rateLimitPerMinute: rateLimitStatus.maxPerMinute,
    rateLimitPerHour: rateLimitStatus.maxPerHour,
    rateLimitUsedPerMinute: rateLimitStatus.perMinute,
    rateLimitUsedPerHour: rateLimitStatus.perHour,
    rateLimitRemaining: rateLimitStatus.remaining,

    hasActiveRequest: concurrencyGuard.isActive(userId),

    startDate: startDate.toISOString(),
    endDate: endDate.toISOString(),

    rangeTotalCalls: rangeTotal,
    rangeSuccessCalls: rangeSuccess,
    rangeFailedCalls: rangeFailed,
    rangeRateLimitedCalls: rangeRateLimited,
    rangeConcurrencyBlockedCalls: rangeConcurrencyBlocked,
    rangeAnomalyCount: rangeAnomaly,
    rangeTotalCost: Number(toNumber(rangeCostSum._sum.costUsd).toFixed(6)),
    rangeTotalTokens: toNumber(rangeTokensSum._sum.totalTokens),

    page: args.page,
    pageSize: args.pageSize,
    totalPages: Math.max(1, Math.ceil(rangeTotal / args.pageSize)),

    dailyTrend,
    modelBreakdown,
    statusBreakdown,

    calls: rangeLogs.map((log) => ({
      id: log.id,
      createdAt: log.createdAt,
      modelName: log.model?.name ?? "unknown",
      modelProvider: log.model?.provider ?? "unknown",
      action: log.action,
      status: log.status,
      inputTokens: toNumber(log.inputTokens),
      outputTokens: toNumber(log.outputTokens),
      totalTokens: toNumber(log.totalTokens),
      costUsd: toNumber(log.costUsd),
      latencyMs: toNumber(log.latencyMs),
      errorMessage: log.errorMessage,
      isAnomaly: log.isAnomaly,
    })),
  };
};

//#endregion

const getAiUsageStatsInputSchema = z.object({
  startDate: z.string().optional(),
  endDate: z.string().optional(),
  page: z.number().int().min(1).default(1),
  pageSize: z.number().int().min(1).max(100).default(20),
});

type GetAiUsageStatsInput = z.infer<typeof getAiUsageStatsInputSchema>;

export const getAiUsageStats: GetAiUsageStats<
  GetAiUsageStatsInput | void,
  AiUsageStatsResult
> = async (rawArgs, context) => {
  if (!context.user?.isAdmin) {
    throw new HttpError(403, "仅管理员可查看");
  }

  const args: GetAiUsageStatsInput = rawArgs
    ? ensureArgsSchemaOrThrowHttpError(getAiUsageStatsInputSchema, rawArgs)
    : { startDate: undefined, endDate: undefined, page: 1, pageSize: 20 };

  // 日期范围：默认最近 30 天
  const now = new Date();
  const endDate = args.endDate ? new Date(args.endDate) : new Date(now);
  endDate.setHours(23, 59, 59, 999);
  const startDate = args.startDate ? new Date(args.startDate) : new Date(now);
  if (!args.startDate) {
    startDate.setDate(startDate.getDate() - 29);
  }
  startDate.setHours(0, 0, 0, 0);

  if (startDate > endDate) {
    throw new HttpError(400, "开始日期不能晚于结束日期");
  }

  const todayStart = new Date(now);
  todayStart.setHours(0, 0, 0, 0);

  const rangeWhere = {
    createdAt: { gte: startDate, lte: endDate },
  };

  // 平台总览 + 范围内汇总
  const [
    totalUsers,
    activeUsersToday,
    rangeTotal,
    rangeSuccess,
    rangeFailed,
    rangeRateLimited,
    rangeConcurrencyBlocked,
    rangeAnomaly,
    rangeCostSum,
    rangeTokensSum,
    activeUsersInRange,
  ] = await Promise.all([
    context.entities.User.count(),
    context.entities.AiCallLog.groupBy({
      by: ["userId"],
      where: { createdAt: { gte: todayStart }, status: "success" },
    }),
    context.entities.AiCallLog.count({ where: rangeWhere }),
    context.entities.AiCallLog.count({
      where: { ...rangeWhere, status: "success" },
    }),
    context.entities.AiCallLog.count({
      where: {
        ...rangeWhere,
        status: { notIn: ["success", "rate_limited", "concurrency_blocked"] },
      },
    }),
    context.entities.AiCallLog.count({
      where: { ...rangeWhere, status: "rate_limited" },
    }),
    context.entities.AiCallLog.count({
      where: { ...rangeWhere, status: "concurrency_blocked" },
    }),
    context.entities.AiCallLog.count({
      where: { ...rangeWhere, isAnomaly: true },
    }),
    context.entities.AiCallLog.aggregate({
      where: rangeWhere,
      _sum: { costUsd: true },
    }),
    context.entities.AiCallLog.aggregate({
      where: rangeWhere,
      _sum: { totalTokens: true },
    }),
    context.entities.AiCallLog.groupBy({
      by: ["userId"],
      where: { ...rangeWhere, status: "success" },
    }),
  ]);

  const rangeTotalCost = toNumber(rangeCostSum._sum.costUsd);
  const rangeTotalTokens = toNumber(rangeTokensSum._sum.totalTokens);
  const activeUserCount = activeUsersInRange.length;
  const rangeAvgCostPerUser = activeUserCount > 0 ? rangeTotalCost / activeUserCount : 0;
  const rangeFailureRate = rangeTotal > 0 ? (rangeFailed / rangeTotal) * 100 : 0;

  // 模型分类统计（范围内）
  const modelStatsRows = await context.entities.AiCallLog.groupBy({
    by: ["modelId"],
    where: rangeWhere,
    _count: { _all: true },
    _sum: {
      costUsd: true,
      inputTokens: true,
      outputTokens: true,
      totalTokens: true,
      latencyMs: true,
    },
  });

  const modelIds = modelStatsRows
    .filter((r) => r.modelId)
    .map((r) => r.modelId!) as string[];
  const models = modelIds.length
    ? await context.entities.AiModelConfig.findMany({
        where: { id: { in: modelIds } },
      })
    : [];
  const modelMap = new Map(models.map((m) => [m.id, m]));

  // 计算每个模型的成功率
  const modelSuccessCounts = await Promise.all(
    modelIds.map((mid) =>
      context.entities.AiCallLog.count({
        where: { ...rangeWhere, modelId: mid, status: "success" },
      }),
    ),
  );

  const modelBreakdown = modelStatsRows
    .map((row, idx) => {
      const model = row.modelId ? modelMap.get(row.modelId) : undefined;
      const callCount = row._count._all;
      const successCount = modelSuccessCounts[idx] ?? 0;
      return {
        modelId: row.modelId ?? "unknown",
        modelName: model?.name ?? "unknown",
        provider: model?.provider ?? "unknown",
        isThirdParty: model?.isThirdParty ?? true,
        callCount,
        totalCost: toNumber(row._sum.costUsd),
        totalInputTokens: toNumber(row._sum.inputTokens),
        totalOutputTokens: toNumber(row._sum.outputTokens),
        totalTokens: toNumber(row._sum.totalTokens),
        avgLatency: callCount > 0 ? Math.round(toNumber(row._sum.latencyMs) / callCount) : 0,
        successRate: callCount > 0 ? Math.round((successCount / callCount) * 1000) / 10 : 0,
      };
    })
    .sort((a, b) => b.callCount - a.callCount);

  // 用户排行（范围内，按调用量 Top 10）
  const topUsersByCalls = await context.entities.AiCallLog.groupBy({
    by: ["userId"],
    where: { ...rangeWhere, status: "success" },
    _count: { userId: true },
    _sum: { costUsd: true, totalTokens: true },
    orderBy: { _count: { userId: "desc" } },
    take: 10,
  });

  const topUsers = await Promise.all(
    topUsersByCalls.map(async (item) => {
      const user = await context.entities.User.findUnique({
        where: { id: item.userId },
        select: { email: true, username: true },
      });
      const callCount = toNumber(item._count.userId);
      const totalCost = toNumber(item._sum.costUsd);
      return {
        userId: item.userId,
        email: user?.email ?? "未知",
        username: user?.username ?? "未知",
        callCount,
        totalCost,
        totalTokens: toNumber(item._sum.totalTokens),
        avgCostPerCall: callCount > 0 ? totalCost / callCount : 0,
      };
    }),
  );

  // 每日趋势
  const allLogsForTrend = await context.entities.AiCallLog.findMany({
    where: rangeWhere,
    select: {
      createdAt: true,
      status: true,
      costUsd: true,
      totalTokens: true,
    },
  });

  const dateMap = new Map<
    string,
    { calls: number; success: number; failed: number; cost: number; tokens: number }
  >();

  const dayCursor = new Date(startDate);
  while (dayCursor <= endDate) {
    const key = dayCursor.toISOString().slice(0, 10);
    dateMap.set(key, { calls: 0, success: 0, failed: 0, cost: 0, tokens: 0 });
    dayCursor.setDate(dayCursor.getDate() + 1);
  }

  for (const log of allLogsForTrend) {
    const key = log.createdAt.toISOString().slice(0, 10);
    const entry = dateMap.get(key);
    if (!entry) continue;
    entry.calls += 1;
    if (log.status === "success") entry.success += 1;
    else if (log.status !== "rate_limited" && log.status !== "concurrency_blocked") {
      entry.failed += 1;
    }
    entry.cost += toNumber(log.costUsd);
    entry.tokens += toNumber(log.totalTokens);
  }

  const dailyTrend = Array.from(dateMap.entries()).map(([date, v]) => ({
    date,
    calls: v.calls,
    success: v.success,
    failed: v.failed,
    cost: Number(v.cost.toFixed(6)),
    tokens: v.tokens,
  }));

  // 状态分布
  const statusBreakdown = [
    { status: "success", label: "成功", count: rangeSuccess, color: "#10b981" },
    { status: "failed", label: "失败", count: rangeFailed, color: "#ef4444" },
    {
      status: "rate_limited",
      label: "限流",
      count: rangeRateLimited,
      color: "#f59e0b",
    },
    {
      status: "concurrency_blocked",
      label: "并发拦截",
      count: rangeConcurrencyBlocked,
      color: "#f97316",
    },
  ];

  // 最近调用记录（分页）
  const recentCalls = await context.entities.AiCallLog.findMany({
    where: rangeWhere,
    orderBy: { createdAt: "desc" },
    skip: (args.page - 1) * args.pageSize,
    take: args.pageSize,
    include: {
      user: { select: { email: true, username: true } },
      model: { select: { name: true, provider: true } },
    },
  });

  return {
    startDate: startDate.toISOString(),
    endDate: endDate.toISOString(),

    totalUsers,
    activeUsersToday: activeUsersToday.length,

    rangeTotalCalls: rangeTotal,
    rangeSuccessCalls: rangeSuccess,
    rangeFailedCalls: rangeFailed,
    rangeTotalCost: Number(rangeTotalCost.toFixed(6)),
    rangeTotalTokens,
    rangeAvgCostPerUser: Number(rangeAvgCostPerUser.toFixed(4)),
    rangeFailureRate: Number(rangeFailureRate.toFixed(2)),

    rateLimitedCount: rangeRateLimited,
    concurrencyBlockedCount: rangeConcurrencyBlocked,
    anomalyCount: rangeAnomaly,

    modelBreakdown,
    topUsers,

    page: args.page,
    pageSize: args.pageSize,
    totalPages: Math.max(1, Math.ceil(rangeTotal / args.pageSize)),

    dailyTrend,
    statusBreakdown,

    recentCalls: recentCalls.map((log) => ({
      id: log.id,
      createdAt: log.createdAt,
      userEmail: log.user?.email ?? "未知",
      userName: log.user?.username ?? "未知",
      modelName: log.model?.name ?? "unknown",
      provider: log.model?.provider ?? "unknown",
      action: log.action,
      status: log.status,
      inputTokens: toNumber(log.inputTokens),
      outputTokens: toNumber(log.outputTokens),
      totalTokens: toNumber(log.totalTokens),
      costUsd: toNumber(log.costUsd),
      latencyMs: toNumber(log.latencyMs),
      errorMessage: log.errorMessage,
      isAnomaly: log.isAnomaly,
      taskDescription: log.taskDescription,
    })),
  };
};

//#region Helper Functions

async function getOrCreateDefaultModel(): Promise<AiModelConfig> {
  let model = await prisma.aiModelConfig.findUnique({
    where: { name: DEFAULT_MODEL_CONFIG.name },
  });

  if (!model) {
    model = await prisma.aiModelConfig.create({
      data: DEFAULT_MODEL_CONFIG,
    });
  }

  return model;
}

function calculateCost(
  inputTokens: number,
  outputTokens: number,
  model: AiModelConfig,
): number {
  const inputCost = (inputTokens / 1000) * model.inputCostPer1kTokens;
  const outputCost = (outputTokens / 1000) * model.outputCostPer1kTokens;
  return Math.round((inputCost + outputCost) * 10000) / 10000;
}

function detectAnomaly(
  inputTokens: number,
  outputTokens: number,
): { isAnomaly: boolean; reason?: string } {
  // 异常 token 数检测
  if (inputTokens > 10000 || outputTokens > 10000) {
    return { isAnomaly: true, reason: "high_token_count" };
  }

  // 可以添加更多异常检测逻辑，如短时间内大量调用等
  return { isAnomaly: false };
}

async function logAiCall(params: {
  userId: string;
  modelId: string;
  action: string;
  status: string;
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  costUsd?: number;
  latencyMs?: number;
  errorMessage?: string;
  taskDescription?: string;
  sessionId?: string;
  isAnomaly?: boolean;
  anomalyReason?: string;
}): Promise<AiCallLog> {
  return prisma.aiCallLog.create({
    data: {
      user: { connect: { id: params.userId } },
      model: { connect: { id: params.modelId } },
      action: params.action,
      status: params.status,
      inputTokens: params.inputTokens,
      outputTokens: params.outputTokens,
      totalTokens: params.totalTokens,
      costUsd: params.costUsd,
      latencyMs: params.latencyMs,
      errorMessage: params.errorMessage,
      taskDescription: params.taskDescription,
      sessionId: params.sessionId,
      isAnomaly: params.isAnomaly ?? false,
      anomalyReason: params.anomalyReason,
    },
  });
}

function isUserSubscribed(user: Pick<User, "subscriptionStatus">): boolean {
  return (
    user.subscriptionStatus === SubscriptionStatus.Active ||
    user.subscriptionStatus === SubscriptionStatus.CancelAtPeriodEnd
  );
}

async function generateScheduleWithGpt(
  tasks: Task[],
  hours: number,
): Promise<{ schedule: GeneratedSchedule | null; usage: OpenAiUsage }> {
  const completion = await openAi.chat.completions.create({
    model: "gpt-3.5-turbo",
    messages: [
      {
        role: "system",
        content:
          "You are a helpful assistant that generates daily schedules. Respond ONLY with valid JSON matching the schema. No markdown, no explanation.",
      },
      {
        role: "user",
        content: `Generate a schedule for ${hours} hours with these tasks: ${tasks.map((t) => t.description).join(", ")}`,
      },
    ],
    response_format: { type: "json_object" },
  });

  const usage: OpenAiUsage = completion.usage
    ? {
        promptTokens: completion.usage.prompt_tokens ?? 0,
        completionTokens: completion.usage.completion_tokens ?? 0,
      }
    : null;

  const raw = completion.choices[0]?.message?.content;
  if (!raw) return { schedule: null, usage };

  const parsed = JSON.parse(raw);
  return { schedule: generatedScheduleSchema.parse(parsed), usage };
}

export type UserAiUsageResult = {
  monthlyQuota: number;
  monthlyUsed: number;
  monthlyRemaining: number;
  quotaUsagePercent: number;
  credits: number;
  isSubscribed: boolean;
  quotaResetAt: Date | null;

  todayCalls: number;
  weekCalls: number;
  monthCalls: number;

  rateLimitPerMinute: number;
  rateLimitPerHour: number;
  rateLimitUsedPerMinute: number;
  rateLimitUsedPerHour: number;
  rateLimitRemaining: number;

  hasActiveRequest: boolean;

  recentCalls: Array<{
    id: string;
    createdAt: Date;
    modelName: string;
    action: string;
    status: string;
    inputTokens: number | null;
    outputTokens: number | null;
    totalTokens: number | null;
    costUsd: number | null;
    latencyMs: number | null;
    errorMessage: string | null;
    isAnomaly: boolean;
  }>;
};

export type UserAiUsageDetailResult = {
  // 额度信息
  monthlyQuota: number;
  monthlyUsed: number;
  monthlyRemaining: number;
  quotaUsagePercent: number;
  credits: number;
  isSubscribed: boolean;
  quotaResetAt: Date | null;

  // 周期统计
  todayCalls: number;
  weekCalls: number;
  monthCalls: number;

  // 限流
  rateLimitPerMinute: number;
  rateLimitPerHour: number;
  rateLimitUsedPerMinute: number;
  rateLimitUsedPerHour: number;
  rateLimitRemaining: number;
  hasActiveRequest: boolean;

  // 日期范围
  startDate: string;
  endDate: string;

  // 范围内汇总
  rangeTotalCalls: number;
  rangeSuccessCalls: number;
  rangeFailedCalls: number;
  rangeRateLimitedCalls: number;
  rangeConcurrencyBlockedCalls: number;
  rangeAnomalyCount: number;
  rangeTotalCost: number;
  rangeTotalTokens: number;

  // 分页
  page: number;
  pageSize: number;
  totalPages: number;

  // 图表数据：每日趋势
  dailyTrend: Array<{
    date: string;
    calls: number;
    success: number;
    cost: number;
    tokens: number;
  }>;

  // 图表数据：模型分布
  modelBreakdown: Array<{
    modelId: string;
    modelName: string;
    provider: string;
    isThirdParty: boolean;
    callCount: number;
    totalCost: number;
    totalInputTokens: number;
    totalOutputTokens: number;
    totalTokens: number;
    successRate: number;
  }>;

  // 图表数据：状态分布
  statusBreakdown: Array<{
    status: string;
    label: string;
    count: number;
    color: string;
  }>;

  // 调用记录
  calls: Array<{
    id: string;
    createdAt: Date;
    modelName: string;
    modelProvider: string;
    action: string;
    status: string;
    inputTokens: number | null;
    outputTokens: number | null;
    totalTokens: number | null;
    costUsd: number | null;
    latencyMs: number | null;
    errorMessage: string | null;
    isAnomaly: boolean;
  }>;
};

export type AiUsageStatsResult = {
  // 日期范围
  startDate: string;
  endDate: string;

  // 平台总览（不受日期范围影响）
  totalUsers: number;
  activeUsersToday: number;

  // 范围内汇总
  rangeTotalCalls: number;
  rangeSuccessCalls: number;
  rangeFailedCalls: number;
  rangeTotalCost: number;
  rangeTotalTokens: number;
  rangeAvgCostPerUser: number;
  rangeFailureRate: number;

  // 异常监控（范围内）
  rateLimitedCount: number;
  concurrencyBlockedCount: number;
  anomalyCount: number;

  // 模型分类统计（范围内）
  modelBreakdown: Array<{
    modelId: string;
    modelName: string;
    provider: string;
    isThirdParty: boolean;
    callCount: number;
    totalCost: number;
    totalInputTokens: number;
    totalOutputTokens: number;
    totalTokens: number;
    avgLatency: number;
    successRate: number;
  }>;

  // 用户排行（范围内）
  topUsers: Array<{
    userId: string;
    email: string;
    username: string;
    callCount: number;
    totalCost: number;
    totalTokens: number;
    avgCostPerCall: number;
  }>;

  // 分页
  page: number;
  pageSize: number;
  totalPages: number;

  // 图表数据：每日趋势
  dailyTrend: Array<{
    date: string;
    calls: number;
    success: number;
    failed: number;
    cost: number;
    tokens: number;
  }>;

  // 图表数据：状态分布
  statusBreakdown: Array<{
    status: string;
    label: string;
    count: number;
    color: string;
  }>;

  // 最近调用记录（分页）
  recentCalls: Array<{
    id: string;
    createdAt: Date;
    userEmail: string;
    userName: string;
    modelName: string;
    provider: string;
    action: string;
    status: string;
    inputTokens: number | null;
    outputTokens: number | null;
    totalTokens: number | null;
    costUsd: number | null;
    latencyMs: number | null;
    errorMessage: string | null;
    isAnomaly: boolean;
    taskDescription: string | null;
  }>;
};

//#endregion
