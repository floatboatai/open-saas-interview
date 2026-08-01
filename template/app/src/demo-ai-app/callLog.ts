import { prisma } from "wasp/server";

/**
 * @author fxbin
 * @description AI 调用日志记录与成本估算
 *
 * 本模块负责结构化记录每次 AI 调用的执行情况，
 * 用于成本治理、滥用检测、运营监控与故障排查。
 *
 * 日志记录采用"尽力而为"策略：写入失败仅记控制台错误，不阻塞主业务流程，
 * 避免 DB 临时故障导致用户无法使用 AI 功能。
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

/**
 * AI 调用日志创建参数
 * 与 AiCallLog 表字段一一对应，可选字段对应可空列
 */
export interface CreateCallLogParams {
  userId: string;
  operation: AiCallOperation;
  requestId: string;
  status: AiCallStatus;
  tokensUsed?: number;
  cacheHitTokens?: number;
  cacheMissTokens?: number;
  costUsd?: number;
  durationMs?: number;
  errorMessage?: string;
}

/**
 * 创建一条 AI 调用日志
 *
 * 采用"尽力而为"策略：DB 写入失败时仅 console.error，不抛异常，
 * 避免 DB 临时故障阻塞用户主流程。调用方无需 try/catch。
 *
 * @param params 日志参数
 */
export async function createCallLog(params: CreateCallLogParams): Promise<void> {
  try {
    await prisma.aiCallLog.create({
      data: {
        userId: params.userId,
        operation: params.operation,
        requestId: params.requestId,
        status: params.status,
        tokensUsed: params.tokensUsed ?? null,
        cacheHitTokens: params.cacheHitTokens ?? null,
        cacheMissTokens: params.cacheMissTokens ?? null,
        costUsd: params.costUsd ?? null,
        durationMs: params.durationMs ?? null,
        errorMessage: params.errorMessage ?? null,
      },
    });
  } catch (error) {
    console.error("Failed to create AI call log:", error);
  }
}

/**
 * 日志状态更新参数
 * 仅在状态从 pending 转为 success/failed 时使用，
 * 补充 token 用量、成本、耗时、错误信息等字段
 */
export interface UpdateCallLogParams {
  /** 目标状态 */
  status: AiCallStatus;
  tokensUsed?: number;
  cacheHitTokens?: number;
  cacheMissTokens?: number;
  costUsd?: number;
  durationMs?: number;
  errorMessage?: string;
}

/**
 * 按 requestId 更新日志状态与补充字段
 *
 * 用于 pending → success/failed 的状态转换。
 * 采用"尽力而为"策略：DB 更新失败时仅 console.error，不抛异常。
 *
 * @param requestId 幂等键，定位待更新的日志记录
 * @param params 更新参数
 */
export async function updateCallLogStatus(
  requestId: string,
  params: UpdateCallLogParams,
): Promise<void> {
  try {
    await prisma.aiCallLog.update({
      where: { requestId },
      data: {
        status: params.status,
        tokensUsed: params.tokensUsed ?? null,
        cacheHitTokens: params.cacheHitTokens ?? null,
        cacheMissTokens: params.cacheMissTokens ?? null,
        costUsd: params.costUsd ?? null,
        durationMs: params.durationMs ?? null,
        errorMessage: params.errorMessage ?? null,
      },
    });
  } catch (error) {
    console.error("Failed to update AI call log:", error);
  }
}
