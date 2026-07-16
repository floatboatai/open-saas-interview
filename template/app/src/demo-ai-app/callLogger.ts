/**
 * AI 调用日志记录
 *
 * 每次 AI 调用（成功或失败）都写入 AICallLog 表。
 * 费用估算基于 OpenAI 官方定价。
 */

import type { OpenAI } from "openai";
import type { User } from "wasp/entities";

// gpt-3.5-turbo 官方定价（$/1K tokens）
const PRICING: Record<string, { input: number; output: number }> = {
  "gpt-3.5-turbo": { input: 0.0015, output: 0.002 },
  "gpt-4": { input: 0.03, output: 0.06 },
  "gpt-4-turbo": { input: 0.01, output: 0.03 },
};

export interface CallLogInput {
  userId: string;
  model: string;
  status: "success" | "rate_limited" | "quota_exhausted" | "error";
  ip?: string;
  idempotencyKey?: string;
  duration?: number;
  errorMessage?: string;
  openAiResponse?: Awaited<
    ReturnType<OpenAI["chat"]["completions"]["create"]>
  >;
}

/**
 * 根据 OpenAI response 估算费用
 */
export function estimateCost(
  model: string,
  promptTokens: number,
  completionTokens: number
): number {
  const price = PRICING[model] ?? PRICING["gpt-3.5-turbo"];
  return (
    (promptTokens / 1000) * price.input +
    (completionTokens / 1000) * price.output
  );
}

/**
 * 构建 Prisma create 数据对象（不调用 prisma，由调用方传入 prisma 实例）
 */
export function buildCallLogData(log: CallLogInput) {
  const usage = log.openAiResponse?.usage;

  let cost: number | undefined;
  if (usage?.prompt_tokens && usage?.completion_tokens) {
    cost = estimateCost(
      log.model,
      usage.prompt_tokens,
      usage.completion_tokens
    );
  }

  return {
    userId: log.userId,
    model: log.model,
    status: log.status,
    promptTokens: usage?.prompt_tokens ?? null,
    completionTokens: usage?.completion_tokens ?? null,
    cost: cost ?? null,
    duration: log.duration ?? null,
    ip: log.ip ?? null,
    idempotencyKey: log.idempotencyKey ?? null,
    errorMessage: log.errorMessage ?? null,
  };
}
