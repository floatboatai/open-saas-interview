import { createHash } from "node:crypto";

/**
 * Pure, framework-agnostic helpers for AI cost accounting and abuse control.
 * Everything here is intentionally free of `wasp/*` imports so it can be unit
 * tested in isolation and reused across the server without pulling in the
 * Wasp runtime.
 */

// Approximate OpenAI list prices in USD per 1,000,000 tokens. These move over
// time, so keep them in sync with OpenAI's published pricing when the model
// list changes. Unknown models intentionally return `null` from
// `estimateCostUsd` rather than guessing.
export const MODEL_PRICING_USD_PER_1M_TOKENS: Record<
  string,
  { input: number; output: number }
> = {
  "gpt-3.5-turbo": { input: 0.5, output: 1.5 },
  "gpt-4": { input: 30, output: 60 },
  "gpt-4o": { input: 5, output: 15 },
  "gpt-4o-mini": { input: 0.15, output: 0.6 },
};

export function estimateCostUsd(
  model: string,
  promptTokens: number,
  completionTokens: number,
): number | null {
  const pricing = MODEL_PRICING_USD_PER_1M_TOKENS[model];
  if (!pricing) {
    return null;
  }
  return (
    (promptTokens * pricing.input + completionTokens * pricing.output) /
    1_000_000
  );
}

/**
 * Derives a deterministic idempotency key from the user + operation + payload
 * so that even callers that don't send an explicit key can't accidentally fire
 * the same request twice within the deduplication window.
 */
export function buildIdempotencyKey(
  userId: string,
  operation: string,
  payload: unknown,
): string {
  const canonical = JSON.stringify({ userId, operation, payload });
  return createHash("sha256").update(canonical).digest("hex");
}

export const RATE_LIMIT_WINDOW_MS = 60_000;

export const RATE_LIMIT_MAX_CALLS_PER_WINDOW = {
  // Users with an active (or cancel-at-period-end) subscription get a more
  // generous allowance since their usage is covered by their plan.
  subscribed: 30,
  // Users without a subscription are additionally capped by their credit
  // balance; this just bounds how fast they can burn through it.
  unsubscribed: 5,
} as const;
