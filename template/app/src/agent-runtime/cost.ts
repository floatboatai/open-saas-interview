export type ModelUsage = {
  inputTokens: number;
  outputTokens: number;
};

export type ModelPricing = {
  inputMicrosPerMillionTokens: number;
  outputMicrosPerMillionTokens: number;
};

/** Converts provider token usage into integer micro-currency units. */
export function calculateInvocationCostMicros(
  usage: ModelUsage,
  pricing: ModelPricing,
): number {
  const inputCost =
    (usage.inputTokens * pricing.inputMicrosPerMillionTokens) / 1_000_000;
  const outputCost =
    (usage.outputTokens * pricing.outputMicrosPerMillionTokens) / 1_000_000;
  return Math.ceil(inputCost + outputCost);
}

/** Returns the UTC day boundary used by the immutable daily budget ledger. */
export function getUtcBudgetDate(now = new Date()): Date {
  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
  );
}
