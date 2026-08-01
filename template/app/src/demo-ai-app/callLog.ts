import { prisma } from "wasp/server";

/**
 * @author fxbin
 * @description AI 调用日志记录与成本估算
 *
 * 本模块负责结构化记录每次 AI 调用的执行情况，
 * 用于成本治理、滥用检测、运营监控与故障排查。
 *
 * AiCallLog 同时是审计日志和额度/幂等控制账本，因此状态写入必须失败关闭。
 * 成功结果、失败退款和超时退款都通过条件事务完成，禁止 best-effort 更新。
 */

/**
 * AI 调用状态常量集合
 * 对应 AiCallLog.status 字段，避免代码中出现魔法值
 * - Pending: 额度已扣减，OpenAI 调用进行中，用于超时回滚 Job 识别崩溃请求
 * - Success: 调用成功完成，已扣减额度
 * - Failed: 调用失败，已回滚额度
 * - Refunded: 调用成功后因业务原因退款（预留，MVP 未使用）
 */
export const AiCallStatus = {
  Pending: "pending",
  Success: "success",
  Failed: "failed",
  Refunded: "refunded",
} as const;
export type AiCallStatus = (typeof AiCallStatus)[keyof typeof AiCallStatus];

/**
 * AI 调用操作名常量集合
 * 对应 AiCallLog.operation 字段，标识触发本次调用的 Wasp action
 * 当前仅 generateGptResponse，预留扩展位
 */
export const AiCallOperation = {
  GenerateGptResponse: "generateGptResponse",
} as const;
export type AiCallOperation =
  (typeof AiCallOperation)[keyof typeof AiCallOperation];

/**
 * 模型定价表（美元 / 百万 token）
 * 用于根据 token 用量估算单次调用成本
 * 价格来源：各厂商官方定价页，更新时需同步修改
 *
 * 支持两种定价结构：
 * 1. 基础定价（OpenAI 风格）：input + output
 * 2. 缓存定价（DeepSeek 风格）：cacheHit + cacheMiss + output
 *    cacheHit 为命中上下文缓存的输入 token 单价（通常远低于 cacheMiss）
 */
interface ModelPricing {
  /** 缓存命中输入单价（每百万 token），无缓存机制时不设 */
  cacheHit?: number;
  /** 缓存未命中输入单价（每百万 token），等价于基础定价的 input */
  cacheMiss: number;
  /** 输出单价（每百万 token） */
  output: number;
}

const MODEL_PRICING_USD_PER_1M: Record<string, ModelPricing> = {
  // OpenAI：基础定价，无缓存分档（价格来源 OpenAI 官方）
  "gpt-3.5-turbo": {
    cacheMiss: 0.5,
    output: 1.5,
  },
  // DeepSeek V4 Flash：三档定价（价格来源 DeepSeek 官方定价页 2026-08）
  // cacheHit 命中缓存 $0.0028/1M，cacheMiss 未命中 $0.14/1M，output $0.28/1M
  "deepseek-v4-flash": {
    cacheHit: 0.0028,
    cacheMiss: 0.14,
    output: 0.28,
  },
};

/**
 * 默认 token 单价换算基数
 * 统一以百万 token 为计价单位
 */
const TOKENS_PER_PRICING_UNIT = 1_000_000;

/**
 * 成本估算输入参数
 * cacheHitTokens / cacheMissTokens 为可选，支持带缓存的模型
 */
export interface CostEstimateInput {
  /** OpenAI 模型名，如 'gpt-3.5-turbo'、'deepseek-v4-flash' */
  model: string;
  /** 缓存命中输入 token 数（DeepSeek 等支持缓存的模型） */
  cacheHitTokens?: number;
  /** 缓存未命中输入 token 数（无缓存模型时等于 promptTokens） */
  cacheMissTokens: number;
  /** 输出 token 数 */
  completionTokens: number;
}

/**
 * 估算单次 AI 调用成本（美元）
 *
 * 根据模型定价与 token 用量计算，支持缓存命中分档计价。
 * 若模型不在定价表中，返回 null（日志 tokensUsed 仍会记录，仅成本缺失）。
 *
 * 计算公式：
 * - 带缓存：cost = cacheHit×cacheHitPrice + cacheMiss×cacheMissPrice + output×outputPrice
 * - 无缓存：cost = promptTokens×inputPrice + completionTokens×outputPrice
 *
 * @param input 成本估算输入参数
 * @returns 估算成本（美元），模型未配置时为 null
 */
export function estimateCostUsd(input: CostEstimateInput): number | null {
  const pricing = MODEL_PRICING_USD_PER_1M[input.model];
  if (!pricing) {
    return null;
  }

  // 缓存命中部分按 cacheHit 单价，未命中部分按 cacheMiss 单价
  const cacheHitTokens = input.cacheHitTokens ?? 0;
  const cacheMissTokens = input.cacheMissTokens;
  const inputCost =
    (cacheHitTokens * (pricing.cacheHit ?? pricing.cacheMiss) +
      cacheMissTokens * pricing.cacheMiss) /
    TOKENS_PER_PRICING_UNIT;
  const outputCost =
    (input.completionTokens * pricing.output) / TOKENS_PER_PRICING_UNIT;
  return Number((inputCost + outputCost).toFixed(6));
}

type TransactionRunner = Pick<typeof prisma, "$transaction">;

export interface CompleteAiCallParams {
  /** 待完成的 AI 调用日志 ID */
  callLogId: string;
  /** 用户 ID */
  userId: string;
  /** 业务结果（GeneratedSchedule 的 JSON 字符串），用于幂等重放 */
  resultContent: string;
  /** OpenAI 返回的 token 用量（prompt + completion tokens 合计） */
  tokensUsed?: number;
  /** 命中上下文缓存的输入 token 数（DeepSeek 扩展字段） */
  cacheHitTokens?: number;
  /** 未命中上下文缓存的输入 token 数（DeepSeek 扩展字段） */
  cacheMissTokens?: number;
  /** 估算成本（美元） */
  costUsd?: number;
  /** 调用耗时（毫秒） */
  durationMs?: number;
}

/**
 * 提交业务结果并完成 pending → success 状态转换（单一事务）
 *
 * 条件更新 where status=Pending 是幂等边界：
 * 若超时清理 Job 已抢先将其标记为 failed，updateMany 返回 count=0，
 * 事务不再创建孤立的 GptResponse，也不会覆盖终态。
 *
 * @param params 完成参数
 * @returns true 表示成功转换；false 表示记录已不在 pending 状态
 */
export async function completeAiCall(
  params: CompleteAiCallParams,
  database: TransactionRunner = prisma,
): Promise<boolean> {
  return database.$transaction(async (tx) => {
    const transition = await tx.aiCallLog.updateMany({
      where: {
        id: params.callLogId,
        userId: params.userId,
        status: AiCallStatus.Pending,
      },
      data: {
        status: AiCallStatus.Success,
        leaseExpiresAt: null,
        tokensUsed: params.tokensUsed ?? null,
        cacheHitTokens: params.cacheHitTokens ?? null,
        cacheMissTokens: params.cacheMissTokens ?? null,
        costUsd: params.costUsd ?? null,
        durationMs: params.durationMs ?? null,
        errorMessage: null,
      },
    });

    if (transition.count !== 1) {
      return false;
    }

    const response = await tx.gptResponse.create({
      data: {
        userId: params.userId,
        content: params.resultContent,
      },
      select: { id: true },
    });
    await tx.aiCallLog.update({
      where: { id: params.callLogId },
      data: { gptResponseId: response.id },
    });
    return true;
  });
}

export interface FailAiCallParams {
  /** 待失败的 AI 调用日志 ID */
  callLogId: string;
  /** 用户 ID，传入时额外约束行归属 */
  userId?: string;
  /** 调用耗时（毫秒） */
  durationMs: number;
  /** 失败原因（异常 message 或简短描述） */
  errorMessage: string;
  /** 清理 Job 传入时只回收租约已过期的 pending 记录 */
  leaseExpiredAtOrBefore?: Date;
  /** 当前时间，测试可注入 */
  now?: Date;
}

/**
 * 原子地将 pending 调用标记为 failed 并退还 admission 时记录的额度
 *
 * 条件更新 where status=Pending 是幂等边界：
 * 重试或并发 worker 观察到 count=0，因此不会重复增加用户额度。
 * 退款金额依据 creditsCharged 不可变字段，而非用户当前订阅状态。
 *
 * @param params 失败参数
 * @returns true 表示成功转换并完成退款；false 表示记录已不在 pending 状态
 */
export async function failAiCall(
  params: FailAiCallParams,
  database: TransactionRunner = prisma,
): Promise<boolean> {
  const now = params.now ?? new Date();

  return database.$transaction(async (tx) => {
    const pendingCall = await tx.aiCallLog.findFirst({
      where: {
        id: params.callLogId,
        ...(params.userId !== undefined ? { userId: params.userId } : {}),
        status: AiCallStatus.Pending,
        ...(params.leaseExpiredAtOrBefore
          ? { leaseExpiresAt: { lte: params.leaseExpiredAtOrBefore } }
          : {}),
      },
      select: { userId: true, creditsCharged: true },
    });
    if (!pendingCall) {
      return false;
    }

    const transition = await tx.aiCallLog.updateMany({
      where: {
        id: params.callLogId,
        userId: pendingCall.userId,
        status: AiCallStatus.Pending,
        ...(params.leaseExpiredAtOrBefore
          ? { leaseExpiresAt: { lte: params.leaseExpiredAtOrBefore } }
          : {}),
      },
      data: {
        status: AiCallStatus.Failed,
        leaseExpiresAt: null,
        durationMs: params.durationMs,
        errorMessage: truncateErrorMessage(params.errorMessage),
        refundedAt: pendingCall.creditsCharged > 0 ? now : null,
      },
    });
    if (transition.count !== 1) {
      return false;
    }

    if (pendingCall.creditsCharged > 0) {
      await tx.user.update({
        where: { id: pendingCall.userId },
        data: { credits: { increment: pendingCall.creditsCharged } },
      });
    }
    return true;
  });
}

/** 错误信息最大长度，避免数据库存储过长异常堆栈 */
const ERROR_MESSAGE_MAX_CHARS = 2_000;

/**
 * 截断错误信息到安全长度
 *
 * @param message 原始错误信息
 * @returns 截断后的错误信息
 */
function truncateErrorMessage(message: string): string {
  return message.slice(0, ERROR_MESSAGE_MAX_CHARS);
}

/**
 * 判断错误是否为 AI 服务可用性故障
 *
 * 仅对 provider 可用性故障（超时、限流、5xx、连接错误）触发熔断计数，
 * 避免业务参数错误（如 400）误触发熔断器。
 *
 * @param error 捕获的异常
 * @returns true 表示属于 provider 可用性故障
 */
export function isProviderAvailabilityFailure(error: unknown): boolean {
  if (!error || typeof error !== "object") {
    return false;
  }
  const status =
    "status" in error && typeof error.status === "number"
      ? error.status
      : undefined;
  if (
    status === 408 ||
    status === 429 ||
    (status !== undefined && status >= 500)
  ) {
    return true;
  }
  const name =
    "name" in error && typeof error.name === "string" ? error.name : "";
  return name === "APIConnectionError" || name === "APIConnectionTimeoutError";
}
