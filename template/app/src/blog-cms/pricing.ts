import { Prisma } from "@prisma/client";

// Pure token-pricing math for the AI wallet. Kept free of any `wasp/*` import
// (like slug.ts) so the tricky money arithmetic is unit-testable without the
// server runtime or a DB. aiGuard.ts wires these into the DB-touching guard.

// Token pricing, RMB (¥) per 1,000,000 tokens. Modeled on how large-model
// vendors bill (e.g. DeepSeek): input is split into a cheap cache-hit tier and
// a full-price cache-miss tier, and output is priced separately.
export const PRICE_PER_MTOK = {
  inputCacheHit: 0.02,
  inputCacheMiss: 1,
  output: 2,
} as const;
const MILLION = 1_000_000;

export interface AiUsage {
  promptTokens: number;
  completionTokens: number;
  // How many of `promptTokens` were served from the prompt cache. Optional
  // because not every provider reports it; when absent we bill all input at the
  // (more expensive) cache-miss rate so we never undercharge.
  cachedInputTokens?: number;
}

export interface MaxUsage {
  promptTokens: number;
  completionTokens: number;
}

/**
 * Exact RMB (¥) cost of a call from its token usage, using the three-tier table.
 * Input tokens split into cache-hit (cheap) and cache-miss (full price); the
 * cached count is clamped to [0, promptTokens] so a bogus provider value can't
 * make the bill go negative. Returns a Decimal for exact money arithmetic.
 */
export function priceUsage(usage?: AiUsage): Prisma.Decimal {
  if (!usage) return new Prisma.Decimal(0);
  const prompt = Math.max(0, usage.promptTokens);
  const cached = Math.min(Math.max(0, usage.cachedInputTokens ?? 0), prompt);
  const missed = prompt - cached;
  const output = Math.max(0, usage.completionTokens);
  return new Prisma.Decimal(cached)
    .mul(PRICE_PER_MTOK.inputCacheHit)
    .add(new Prisma.Decimal(missed).mul(PRICE_PER_MTOK.inputCacheMiss))
    .add(new Prisma.Decimal(output).mul(PRICE_PER_MTOK.output))
    .div(MILLION);
}

/**
 * Worst-case cost we pre-authorize before a call. Since we don't know the token
 * count until the call finishes, we reserve the maximum: all input at the
 * cache-miss (full) rate plus the max output. Refunded down to actual at settle.
 */
export function maxHold(max: MaxUsage): Prisma.Decimal {
  return new Prisma.Decimal(max.promptTokens)
    .mul(PRICE_PER_MTOK.inputCacheMiss)
    .add(new Prisma.Decimal(max.completionTokens).mul(PRICE_PER_MTOK.output))
    .div(MILLION);
}

/**
 * Split a hold into the amount actually charged and the amount refunded. The
 * charge never exceeds the pre-authorized hold (that's the point of holding the
 * worst case up front), so `charge = min(actual, hold)` and `refund = hold -
 * charge`. Pure, so the settle logic is unit-testable independent of the DB.
 */
export function computeSettlement(
  hold: Prisma.Decimal,
  actual: Prisma.Decimal,
): { charge: Prisma.Decimal; refund: Prisma.Decimal } {
  const charge = Prisma.Decimal.min(actual, hold);
  return { charge, refund: hold.sub(charge) };
}
