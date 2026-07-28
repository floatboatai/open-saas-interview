export type AIModel = "gpt-3.5-turbo" | "gpt-4" | "gpt-4o" | string;

export interface ModelPricing {
  inputCostPer1K: number;
  outputCostPer1K: number;
}

export const modelPricing: Record<AIModel, ModelPricing> = {
  "gpt-3.5-turbo": { inputCostPer1K: 0.0015, outputCostPer1K: 0.002 },
  "gpt-3.5-turbo-0125": { inputCostPer1K: 0.0015, outputCostPer1K: 0.002 },
  "gpt-4": { inputCostPer1K: 0.03, outputCostPer1K: 0.06 },
  "gpt-4-turbo": { inputCostPer1K: 0.01, outputCostPer1K: 0.03 },
  "gpt-4o": { inputCostPer1K: 0.005, outputCostPer1K: 0.015 },
};

export function estimateCost(
  model: AIModel,
  inputTokens: number,
  outputTokens: number,
): number {
  const pricing = modelPricing[model] || modelPricing["gpt-3.5-turbo"];
  const inputCost = (inputTokens / 1000) * pricing.inputCostPer1K;
  const outputCost = (outputTokens / 1000) * pricing.outputCostPer1K;
  return Math.round((inputCost + outputCost) * 10000) / 10000;
}

export function formatCost(cost: number): string {
  return `$${cost.toFixed(4)}`;
}
