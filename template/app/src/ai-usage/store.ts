/**
 * The persistence contract the guard needs.
 *
 * Every method here has to be atomic on its own, because the guard relies on
 * that atomicity instead of holding a lock across the (slow) provider call. The
 * Prisma implementation lives in `prismaStore.ts`; the in-memory one used by the
 * tests lives in `testing/inMemoryAiUsageStore.ts`.
 *
 * Defining this as a port rather than calling Prisma directly is what makes the
 * concurrency behaviour testable: the fake store can interleave operations
 * deterministically, which is impossible to do reliably against a real database
 * in a unit test.
 */

export type AiAttemptStatus = "pending" | "succeeded" | "failed" | "rejected";

export interface AiAttempt {
  id: string;
  userId: string;
  operation: string;
  idempotencyKey: string;
  requestFingerprint: string;
  status: AiAttemptStatus;
  /** Set once when the row is first inserted; the tie-break for attempt ordering. */
  createdAt: Date;
  /** Reset on every retry; used to decide whether an attempt is still alive. */
  startedAt: Date;
  /** Serialized successful result, present only for `succeeded` attempts. */
  resultJson: string | null;
  creditsCharged: number;
}

export interface ClaimAttemptInput {
  userId: string;
  operation: string;
  idempotencyKey: string;
  requestFingerprint: string;
  now: Date;
}

export type ClaimAttemptResult =
  /** We inserted the row and own this attempt. */
  | { outcome: "claimed"; attempt: AiAttempt }
  /** A row already existed for this (userId, idempotencyKey). */
  | { outcome: "duplicate"; attempt: AiAttempt };

export interface SettleAttemptInput {
  attemptId: string;
  status: Exclude<AiAttemptStatus, "pending">;
  now: Date;
  model?: string | null;
  promptTokens?: number | null;
  completionTokens?: number | null;
  costInMicroUsd?: number | null;
  creditsCharged?: number;
  latencyInMs?: number | null;
  errorCode?: string | null;
  rejectionReason?: string | null;
  resultJson?: string | null;
  /** Set when this attempt was served from another attempt's stored result. */
  replayedFromAttemptId?: string | null;
}

export interface AiUsageStore {
  /**
   * Insert a `pending` attempt, or return the row that already holds this
   * idempotency key. Must be a single atomic insert whose uniqueness violation
   * is caught — a `findFirst` followed by a `create` would let two concurrent
   * requests both believe they claimed the key.
   */
  claimAttempt(input: ClaimAttemptInput): Promise<ClaimAttemptResult>;

  /**
   * Atomically move an attempt out of a terminal (or abandoned) state back to
   * `pending`, so a genuine retry can reuse its idempotency key.
   *
   * Returns false when the row was not in one of `fromStatuses` any more, which
   * means a concurrent request got there first and this caller must back off.
   */
  reopenAttempt(input: {
    attemptId: string;
    fromStatuses: AiAttemptStatus[];
    /** Only reopen a `pending` row if it started before this instant. */
    abandonedBefore: Date;
    now: Date;
  }): Promise<boolean>;

  /**
   * The most useful duplicate of this request, or null if there is none.
   *
   * Two kinds count as a duplicate, and the caller tells them apart by `status`:
   *
   * - `succeeded` — we already answered this exact question recently, so the
   *   stored result can be replayed for free. Matched on `settledAt`, not
   *   `createdAt`: measuring from creation silently shrinks the window by
   *   however long the provider took, so any call slower than the window could
   *   never be deduplicated — precisely the case that matters, because slow
   *   calls are the expensive ones.
   *
   * - `pending` — the same question is being answered right now by another
   *   request. Without this, two concurrent identical requests carrying
   *   different idempotency keys are invisible to each other and both get
   *   billed. Matched on `startedAt` so an abandoned attempt stops counting.
   *
   * A `succeeded` match must win over a `pending` one: handing back an answer
   * beats refusing.
   *
   * Only attempts strictly *older* than the caller's count as in-flight, for the
   * same reason the concurrency gate counts only older attempts: if two
   * simultaneous identical requests could each see the other, both would be
   * refused and neither would ever run.
   */
  findDuplicateAttempt(input: {
    userId: string;
    operation: string;
    requestFingerprint: string;
    /** Lower bound on `settledAt` for a replayable match. */
    settledSince: Date;
    /** Lower bound on `startedAt` for an in-flight match. */
    liveSince: Date;
    /** Only in-flight attempts created before this instant block the caller. */
    createdBefore: Date;
    /** Tie-break for in-flight attempts sharing a `createdAt` timestamp. */
    idBefore: string;
    excludeAttemptId: string;
  }): Promise<AiAttempt | null>;

  /**
   * How many of this user's attempts are still alive and were created strictly
   * before the given attempt.
   *
   * Counting only *older* attempts is what makes the concurrency gate fair under
   * a simultaneous burst: of N requests that arrive at once, the oldest sees 0
   * ahead of it and proceeds, while the others see 1..N-1 and are refused. A
   * plain "count all pending" would let every request in the burst see the same
   * number and either all pass or all fail.
   */
  countOlderLiveAttempts(input: {
    userId: string;
    createdBefore: Date;
    /** Tie-break for attempts sharing a `createdAt` timestamp. */
    idBefore: string;
    startedAfter: Date;
  }): Promise<number>;

  /**
   * Add `delta` to a counter, creating it at `delta` if absent, and return the
   * resulting value. Must be atomic: the returned value is what admission
   * decisions are made on.
   */
  incrementCounter(input: {
    key: string;
    delta: number;
    expiresAt: Date;
  }): Promise<number>;

  readCounter(key: string): Promise<number>;

  /**
   * Conditionally deduct credits: succeeds only if the balance is at least
   * `amount`, in one statement. This replaces the read-then-write pattern that
   * lets two concurrent calls both see a balance of 1 and both spend it.
   */
  reserveCredits(input: { userId: string; amount: number }): Promise<boolean>;

  /** Give credits back after a failed call. Unconditional by design. */
  refundCredits(input: { userId: string; amount: number }): Promise<void>;

  settleAttempt(input: SettleAttemptInput): Promise<void>;
}
