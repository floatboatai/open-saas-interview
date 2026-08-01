interface ModelPricing {
  /** USD per 1M input tokens. */
  inputPerMillion: number;
  /** USD per 1M output tokens. */
  outputPerMillion: number;
}

/**
 * Prices are duplicated here rather than fetched, because OpenAI exposes no
 * pricing API. They are only used to attribute spend after the fact, so a stale
 * entry skews reporting but never affects whether a request is allowed. Update
 * them from https://openai.com/api/pricing when you change models.
 */
const MODEL_PRICING: Record<string, ModelPricing> = {
  "gpt-3.5-turbo": { inputPerMillion: 0.5, outputPerMillion: 1.5 },
  "gpt-4o": { inputPerMillion: 2.5, outputPerMillion: 10 },
  "gpt-4o-mini": { inputPerMillion: 0.15, outputPerMillion: 0.6 },
};

/**
 * Returns the estimated cost in USD, or `null` for a model we have no price
 * for. Null is deliberate: recording a wrong number would quietly corrupt cost
 * reporting, while a null is visibly missing.
 */
export function estimateCostUsd({
  model,
  promptTokens,
  completionTokens,
}: {
  model: string;
  promptTokens: number | null;
  completionTokens: number | null;
}): number | null {
  const pricing = MODEL_PRICING[model];
  if (pricing === undefined || promptTokens === null) {
    return null;
  }

  const inputCost = (promptTokens / 1_000_000) * pricing.inputPerMillion;
  const outputCost =
    ((completionTokens ?? 0) / 1_000_000) * pricing.outputPerMillion;

  return inputCost + outputCost;
}
