import type { AiProviderUsage } from "./types";

/** 预扣安全系数：预扣额度 = 预估成本 × 系数，结算时退还差额 */
export const RESERVE_SAFETY_FACTOR = 1.2;

export type ModelPricing = {
  inputCreditsPer1kTokens: number;
  outputCreditsPer1kTokens: number;
  minimumCredits: number;
};

const MODEL_PRICING: Record<string, ModelPricing> = {
  "gpt-3.5-turbo": {
    inputCreditsPer1kTokens: 1,
    outputCreditsPer1kTokens: 2,
    minimumCredits: 1,
  },
  "gpt-4o-mini": {
    inputCreditsPer1kTokens: 2,
    outputCreditsPer1kTokens: 4,
    minimumCredits: 1,
  },
};

const DEFAULT_PRICING: ModelPricing = {
  inputCreditsPer1kTokens: 1,
  outputCreditsPer1kTokens: 2,
  minimumCredits: 1,
};

export function getModelPricing(model: string): ModelPricing {
  return MODEL_PRICING[model] ?? DEFAULT_PRICING;
}

export function estimateTokensFromText(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}

export function calculateCreditCost(
  model: string,
  usage: Pick<AiProviderUsage, "promptTokens" | "completionTokens">,
): number {
  const pricing = getModelPricing(model);
  const inputCost =
    (usage.promptTokens / 1000) * pricing.inputCreditsPer1kTokens;
  const outputCost =
    (usage.completionTokens / 1000) * pricing.outputCreditsPer1kTokens;
  const total = Math.ceil(inputCost + outputCost);

  return Math.max(pricing.minimumCredits, total);
}

export function estimateCreditCost(
  model: string,
  promptTokens: number,
  estimatedCompletionTokens: number,
): number {
  return calculateCreditCost(model, {
    promptTokens,
    completionTokens: estimatedCompletionTokens,
  });
}

/**
 * 计算预扣额度 = 预估成本 × 安全系数（向上取整）。
 * 预扣偏大，结算时通过 REFUND 退还差额，避免平台承担「实际 > 预估」风险。
 */
export function calculateReserveAmount(
  model: string,
  promptTokens: number,
  estimatedCompletionTokens: number,
): number {
  const estimated = estimateCreditCost(
    model,
    promptTokens,
    estimatedCompletionTokens,
  );
  return Math.max(1, Math.ceil(estimated * RESERVE_SAFETY_FACTOR));
}
