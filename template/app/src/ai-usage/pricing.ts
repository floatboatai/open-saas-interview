/**
 * Provider cost accounting.
 *
 * Money is tracked in integer micro-USD (1 USD = 1_000_000 micro-USD) rather
 * than floats. Per-call costs are fractions of a cent, so accumulating them as
 * floats drifts; integers make the daily spend counter exact and let it live in
 * a plain `Int` column that can be incremented atomically.
 */

const MICRO_USD_PER_USD = 1_000_000;
const TOKENS_PER_PRICING_UNIT = 1_000_000;

export interface ModelPricing {
  /** Micro-USD per 1M input (prompt) tokens. */
  inputPerMillionTokens: number;
  /** Micro-USD per 1M output (completion) tokens. */
  outputPerMillionTokens: number;
}

/**
 * Published list prices. Keep this table in sync with the provider's pricing
 * page; it is the one place in the codebase that needs touching when prices move.
 */
export const modelPricing: Record<string, ModelPricing> = {
  "gpt-3.5-turbo": {
    inputPerMillionTokens: 0.5 * MICRO_USD_PER_USD,
    outputPerMillionTokens: 1.5 * MICRO_USD_PER_USD,
  },
  "gpt-4o-mini": {
    inputPerMillionTokens: 0.15 * MICRO_USD_PER_USD,
    outputPerMillionTokens: 0.6 * MICRO_USD_PER_USD,
  },
  "gpt-4o": {
    inputPerMillionTokens: 2.5 * MICRO_USD_PER_USD,
    outputPerMillionTokens: 10 * MICRO_USD_PER_USD,
  },
};

/**
 * Used when the provider reports a model we have no price for — a fine-tuned
 * model, a new release, or a silent upgrade behind an alias.
 *
 * It is set to the most expensive model we know about so that an unpriced model
 * over-reports rather than under-reports. Billing a bit too much to an internal
 * spend counter is recoverable; silently letting an unknown model run free of
 * charge against the cap is not.
 */
export const fallbackModelPricing: ModelPricing = {
  inputPerMillionTokens: 2.5 * MICRO_USD_PER_USD,
  outputPerMillionTokens: 10 * MICRO_USD_PER_USD,
};

export function getModelPricing(model: string): {
  pricing: ModelPricing;
  isKnownModel: boolean;
} {
  const pricing = modelPricing[model];
  return pricing
    ? { pricing, isKnownModel: true }
    : { pricing: fallbackModelPricing, isKnownModel: false };
}

export interface TokenUsage {
  model: string;
  promptTokens: number;
  completionTokens: number;
}

/**
 * Cost of one call in micro-USD, rounded up.
 *
 * Rounding up means a 1-token call costs 1 micro-USD instead of 0. Charging
 * nothing would let an attacker make unbounded cheap calls without ever moving
 * the spend counter, so the floor of 1 is a deliberate anti-abuse choice rather
 * than an accounting nicety.
 */
export function estimateCostInMicroUsd(usage: TokenUsage): number {
  const { pricing } = getModelPricing(usage.model);
  const promptTokens = Math.max(0, usage.promptTokens);
  const completionTokens = Math.max(0, usage.completionTokens);

  const cost =
    (promptTokens * pricing.inputPerMillionTokens +
      completionTokens * pricing.outputPerMillionTokens) /
    TOKENS_PER_PRICING_UNIT;

  if (cost === 0) {
    return 0;
  }
  return Math.max(1, Math.ceil(cost));
}

export function formatMicroUsd(microUsd: number): string {
  return `$${(microUsd / MICRO_USD_PER_USD).toFixed(4)}`;
}

export { MICRO_USD_PER_USD };
