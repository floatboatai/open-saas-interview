import { Prisma } from "@prisma/client";
import { HttpError } from "wasp/server";
import {
  computeSettlement,
  maxHold,
  priceUsage,
  type AiUsage,
  type MaxUsage,
} from "./pricing";

// Shared guard for every AI entry point (write / seo / review / proxy). It
// layers, in order: idempotency -> rate limit -> balance hold -> run -> settle
// + logging. Writing it once keeps cost & abuse control consistent everywhere.
// The pure token-pricing math lives in ./pricing (unit-tested there); this file
// wires it into the DB-touching guard steps.

export type AiAgentName = "write" | "seo" | "review" | "proxy";

// Re-export the pricing surface so existing call sites keep importing it from
// ./aiGuard (the guard is the feature's single cost-control entry point).
export { maxHold, priceUsage, PRICE_PER_MTOK } from "./pricing";
export type { AiUsage, MaxUsage } from "./pricing";

// --- Tunables --------------------------------------------------------------
export const RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000; // 1 hour
export const RATE_LIMIT_MAX_CALLS = 20; // AI calls per user per window

// Upper bound on a single call's token usage, used to size the pre-authorization
// hold (see maxHold). Generous enough to cover the longest write/review call;
// the unused portion is refunded at settle time, so a loose bound only briefly
// reserves a little extra balance.
export const DEFAULT_MAX_USAGE = {
  promptTokens: 24_000,
  completionTokens: 4_096,
} as const;

// --- Types -----------------------------------------------------------------
export interface AiRunResult<T> {
  data: T;
  usage?: AiUsage;
}

interface GuardUser {
  id: string;
}

// Structural slice of `context.entities` the guard touches. `any` on the Prisma
// delegate args is deliberate: this is a thin adapter over generated delegates,
// and the concrete call sites below are fully typed.
interface GuardEntities {
  User: { updateMany(args: any): Promise<{ count: number }> };
  RateLimit: { upsert(args: any): Promise<{ count: number }> };
  AiCallLog: { create(args: any): Promise<unknown> };
  IdempotencyKey: {
    create(args: any): Promise<unknown>;
    findUnique(args: any): Promise<{ result: string | null } | null>;
    update(args: any): Promise<unknown>;
    delete(args: any): Promise<unknown>;
  };
}

export interface WithAiGuardArgs<T> {
  user: GuardUser;
  entities: GuardEntities;
  agent: AiAgentName;
  /** Subscribers bypass balance charges (but still get rate limited + logged). */
  isSubscribed: boolean;
  /** Optional client-supplied key to make this call idempotent. */
  idempotencyKey?: string;
  /** Worst-case token usage for this call; sizes the pre-auth hold. */
  maxUsage?: MaxUsage;
  /** Performs the actual AI call. Return the payload plus token usage. */
  run: () => Promise<AiRunResult<T>>;
}

// --- Pure helpers (unit-testable) ------------------------------------------
export function currentWindowStart(
  now: number = Date.now(),
  windowMs: number = RATE_LIMIT_WINDOW_MS,
): Date {
  return new Date(Math.floor(now / windowMs) * windowMs);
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

function isUniqueViolation(e: unknown): boolean {
  return (
    e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002"
  );
}

// --- Guard steps -----------------------------------------------------------

/**
 * Fixed-window rate limit via an atomic counter. We bump a per-(user, window)
 * row with `increment` and read the *post-increment* value, so N concurrent
 * requests receive N distinct counts and only those <= the cap pass. A naive
 * "read count, then check, then write" would let concurrent requests all read
 * the same sub-limit value and slip through together.
 */
export async function enforceRateLimit(
  entities: Pick<GuardEntities, "RateLimit">,
  userId: string,
): Promise<void> {
  const windowStart = currentWindowStart();
  const record = await entities.RateLimit.upsert({
    where: { userId_windowStart: { userId, windowStart } },
    create: { userId, windowStart, count: 1 },
    update: { count: { increment: 1 } },
  });
  if (record.count > RATE_LIMIT_MAX_CALLS) {
    throw new HttpError(
      429,
      `Rate limit exceeded: at most ${RATE_LIMIT_MAX_CALLS} AI calls per hour.`,
    );
  }
}

/**
 * Atomic, conditional balance hold. The `aiBalance >= hold` predicate lives in
 * the WHERE clause so the DB checks-and-decrements in a single statement — this
 * closes the check-then-act (TOCTOU) race a read-from-context approach has,
 * where two concurrent calls both read the same balance and both spend it.
 * `count === 0` means the balance was too low, i.e. nothing matched.
 */
export async function authorizeHold(
  entities: Pick<GuardEntities, "User">,
  userId: string,
  hold: Prisma.Decimal,
): Promise<void> {
  const { count } = await entities.User.updateMany({
    where: { id: userId, aiBalance: { gte: hold } },
    data: { aiBalance: { decrement: hold } },
  });
  if (count === 0) {
    throw new HttpError(
      402,
      "Insufficient AI balance. Top up to keep using AI.",
    );
  }
}

/**
 * Settle a hold to the actual cost: refund `hold - min(actual, hold)` back to
 * the wallet. Charging never exceeds the pre-authorized hold (that's the whole
 * point of holding the worst case up front). Returns the amount actually kept.
 */
export async function settleHold(
  entities: Pick<GuardEntities, "User">,
  userId: string,
  hold: Prisma.Decimal,
  actual: Prisma.Decimal,
): Promise<Prisma.Decimal> {
  const { charge, refund } = computeSettlement(hold, actual);
  if (refund.gt(0)) {
    await entities.User.updateMany({
      where: { id: userId },
      data: { aiBalance: { increment: refund } },
    });
  }
  return charge;
}

/** Release the full hold back to the wallet (call failed → charge nothing). */
export async function refundHold(
  entities: Pick<GuardEntities, "User">,
  userId: string,
  hold: Prisma.Decimal,
): Promise<void> {
  if (hold.lte(0)) return;
  await entities.User.updateMany({
    where: { id: userId },
    data: { aiBalance: { increment: hold } },
  });
}

export async function logCall(
  entities: Pick<GuardEntities, "AiCallLog">,
  userId: string,
  agent: AiAgentName,
  usage: AiUsage | undefined,
  cost: Prisma.Decimal,
  status: "ok" | "error",
): Promise<void> {
  await entities.AiCallLog.create({
    data: {
      userId,
      agent,
      promptTokens: usage?.promptTokens ?? 0,
      cachedInputTokens: usage?.cachedInputTokens ?? 0,
      completionTokens: usage?.completionTokens ?? 0,
      cost,
      status,
    },
  });
}

/**
 * Claim an idempotency key. Returns the cached result when this is a replay of
 * an already-completed call, so we never re-run the AI or re-charge the wallet.
 * Relies on the primary-key uniqueness of `key` to serialize concurrent claims.
 */
async function claimIdempotency(
  entities: GuardEntities,
  userId: string,
  action: AiAgentName,
  key: string,
): Promise<{ replayCached: string | null }> {
  try {
    await entities.IdempotencyKey.create({ data: { key, userId, action } });
    return { replayCached: null };
  } catch (e) {
    if (!isUniqueViolation(e)) throw e;
    const existing = await entities.IdempotencyKey.findUnique({
      where: { key },
    });
    if (existing && existing.result != null) {
      return { replayCached: existing.result };
    }
    // Key exists but the original call hasn't finished (result still null).
    throw new HttpError(409, "A duplicate request is already being processed.");
  }
}

// --- Orchestrator ----------------------------------------------------------
export async function withAiGuard<T>(args: WithAiGuardArgs<T>): Promise<T> {
  const { user, entities, agent, isSubscribed, idempotencyKey, run } = args;
  const hold = maxHold(args.maxUsage ?? DEFAULT_MAX_USAGE);

  // 1) Idempotency: replay a completed duplicate without side effects.
  if (idempotencyKey) {
    const { replayCached } = await claimIdempotency(
      entities,
      user.id,
      agent,
      idempotencyKey,
    );
    if (replayCached != null) {
      return JSON.parse(replayCached) as T;
    }
  }

  // 2) Rate limit.
  await enforceRateLimit(entities, user.id);

  // 3) Pre-authorize the worst-case cost *before* the call so concurrent
  //    requests can't all run the (costly) AI on the same balance. Settled to
  //    the real cost on success, fully refunded on failure.
  if (!isSubscribed) {
    await authorizeHold(entities, user.id, hold);
  }

  // 4) Run the AI call; always log, refund + release the key on failure.
  let result: AiRunResult<T>;
  try {
    result = await run();
  } catch (e) {
    if (!isSubscribed) await refundHold(entities, user.id, hold);
    if (idempotencyKey) {
      await entities.IdempotencyKey.delete({ where: { key: idempotencyKey } });
    }
    await logCall(entities, user.id, agent, undefined, new Prisma.Decimal(0), "error");
    throw e;
  }

  // 5) Settle the hold to the real token cost and log it.
  const cost = priceUsage(result.usage);
  if (!isSubscribed) {
    await settleHold(entities, user.id, hold, cost);
  }
  await logCall(entities, user.id, agent, result.usage, cost, "ok");

  // 6) Persist the result so a later retry with the same key replays it.
  if (idempotencyKey) {
    await entities.IdempotencyKey.update({
      where: { key: idempotencyKey },
      data: { result: JSON.stringify(result.data) },
    });
  }

  return result.data;
}
