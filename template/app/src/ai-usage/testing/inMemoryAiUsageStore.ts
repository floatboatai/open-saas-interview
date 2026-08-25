import type {
  AiAttempt,
  AiAttemptStatus,
  AiUsageStore,
  ClaimAttemptInput,
  ClaimAttemptResult,
  SettleAttemptInput,
} from "../store";

interface StoredAttempt extends AiAttempt {
  rejectionReason: string | null;
  errorCode: string | null;
  costInMicroUsd: number | null;
  replayedFromAttemptId: string | null;
  settledAt: Date | null;
  attempts: number;
}

/** Total order on (createdAt, id), matching the SQL the real store runs. */
function isStrictlyOlder(
  attempt: StoredAttempt,
  createdBefore: Date,
  idBefore: string,
): boolean {
  const createdAtInMs = attempt.createdAt.getTime();
  const boundaryInMs = createdBefore.getTime();
  if (createdAtInMs < boundaryInMs) {
    return true;
  }
  return createdAtInMs === boundaryInMs && attempt.id < idBefore;
}

interface StoredCounter {
  value: number;
  expiresAt: Date;
}

/**
 * Reference implementation of `AiUsageStore` for tests.
 *
 * Every method body is synchronous under its `async` wrapper, which models the
 * property the real store must have: one method call is one indivisible
 * statement. Concurrency in tests therefore interleaves exactly where it would
 * interleave against a real database — at the `await` boundaries between
 * statements, never inside one.
 */
export class InMemoryAiUsageStore implements AiUsageStore {
  readonly attempts = new Map<string, StoredAttempt>();
  readonly counters = new Map<string, StoredCounter>();
  readonly credits = new Map<string, number>();

  /** Call log, in order, for asserting on the audit trail. */
  readonly settlements: SettleAttemptInput[] = [];

  private nextAttemptSequence = 1;

  constructor(initialCredits: Record<string, number> = {}) {
    for (const [userId, amount] of Object.entries(initialCredits)) {
      this.credits.set(userId, amount);
    }
  }

  async claimAttempt(input: ClaimAttemptInput): Promise<ClaimAttemptResult> {
    const existing = [...this.attempts.values()].find(
      (attempt) =>
        attempt.userId === input.userId &&
        attempt.idempotencyKey === input.idempotencyKey,
    );
    if (existing) {
      return { outcome: "duplicate", attempt: { ...existing } };
    }

    // Zero-padded so lexicographic id comparison matches insertion order, the
    // same way a monotonic database id would.
    const id = `attempt-${String(this.nextAttemptSequence++).padStart(6, "0")}`;
    const attempt: StoredAttempt = {
      id,
      userId: input.userId,
      operation: input.operation,
      idempotencyKey: input.idempotencyKey,
      requestFingerprint: input.requestFingerprint,
      status: "pending",
      createdAt: input.now,
      startedAt: input.now,
      resultJson: null,
      creditsCharged: 0,
      rejectionReason: null,
      errorCode: null,
      costInMicroUsd: null,
      replayedFromAttemptId: null,
      settledAt: null,
      attempts: 1,
    };
    this.attempts.set(id, attempt);
    return { outcome: "claimed", attempt: { ...attempt } };
  }

  async reopenAttempt(input: {
    attemptId: string;
    fromStatuses: AiAttemptStatus[];
    abandonedBefore: Date;
    now: Date;
  }): Promise<boolean> {
    const attempt = this.attempts.get(input.attemptId);
    if (!attempt) {
      return false;
    }

    const isRetryableTerminalState = input.fromStatuses.includes(
      attempt.status,
    );
    const isAbandoned =
      attempt.status === "pending" &&
      attempt.startedAt.getTime() < input.abandonedBefore.getTime();

    if (!isRetryableTerminalState && !isAbandoned) {
      return false;
    }

    attempt.status = "pending";
    attempt.startedAt = input.now;
    attempt.settledAt = null;
    attempt.rejectionReason = null;
    attempt.errorCode = null;
    attempt.attempts += 1;
    return true;
  }

  async findDuplicateAttempt(input: {
    userId: string;
    operation: string;
    requestFingerprint: string;
    settledSince: Date;
    liveSince: Date;
    createdBefore: Date;
    idBefore: string;
    excludeAttemptId: string;
  }): Promise<AiAttempt | null> {
    const matchesRequest = (attempt: StoredAttempt) =>
      attempt.id !== input.excludeAttemptId &&
      attempt.userId === input.userId &&
      attempt.operation === input.operation &&
      attempt.requestFingerprint === input.requestFingerprint;

    const all = [...this.attempts.values()].filter(matchesRequest);

    // Measured against settlement, not creation: see `AiUsageStore`.
    const settled = all
      .filter(
        (attempt) =>
          attempt.status === "succeeded" &&
          attempt.resultJson !== null &&
          attempt.settledAt !== null &&
          attempt.settledAt.getTime() >= input.settledSince.getTime(),
      )
      .sort(
        (left, right) =>
          (right.settledAt?.getTime() ?? 0) - (left.settledAt?.getTime() ?? 0),
      );

    if (settled.length > 0) {
      return { ...settled[0] };
    }

    const inFlight = all
      .filter(
        (attempt) =>
          attempt.status === "pending" &&
          attempt.startedAt.getTime() >= input.liveSince.getTime() &&
          isStrictlyOlder(attempt, input.createdBefore, input.idBefore),
      )
      .sort(
        (left, right) => right.startedAt.getTime() - left.startedAt.getTime(),
      );

    return inFlight.length > 0 ? { ...inFlight[0] } : null;
  }

  async countOlderLiveAttempts(input: {
    userId: string;
    createdBefore: Date;
    idBefore: string;
    startedAfter: Date;
  }): Promise<number> {
    return [...this.attempts.values()].filter((attempt) => {
      if (attempt.userId !== input.userId || attempt.status !== "pending") {
        return false;
      }
      if (attempt.startedAt.getTime() < input.startedAfter.getTime()) {
        return false;
      }
      const createdAtInMs = attempt.createdAt.getTime();
      const boundaryInMs = input.createdBefore.getTime();
      if (createdAtInMs < boundaryInMs) {
        return true;
      }
      return createdAtInMs === boundaryInMs && attempt.id < input.idBefore;
    }).length;
  }

  async incrementCounter(input: {
    key: string;
    delta: number;
    expiresAt: Date;
  }): Promise<number> {
    const existing = this.counters.get(input.key);
    const value = (existing?.value ?? 0) + input.delta;
    this.counters.set(input.key, { value, expiresAt: input.expiresAt });
    return value;
  }

  async readCounter(key: string): Promise<number> {
    return this.counters.get(key)?.value ?? 0;
  }

  async reserveCredits(input: {
    userId: string;
    amount: number;
  }): Promise<boolean> {
    const balance = this.credits.get(input.userId) ?? 0;
    if (balance < input.amount) {
      return false;
    }
    this.credits.set(input.userId, balance - input.amount);
    return true;
  }

  async refundCredits(input: {
    userId: string;
    amount: number;
  }): Promise<void> {
    this.credits.set(
      input.userId,
      (this.credits.get(input.userId) ?? 0) + input.amount,
    );
  }

  async settleAttempt(input: SettleAttemptInput): Promise<void> {
    this.settlements.push(input);

    const attempt = this.attempts.get(input.attemptId);
    if (!attempt) {
      return;
    }
    attempt.status = input.status;
    attempt.settledAt = input.now;
    attempt.creditsCharged = input.creditsCharged ?? attempt.creditsCharged;
    attempt.rejectionReason = input.rejectionReason ?? null;
    attempt.errorCode = input.errorCode ?? null;
    attempt.costInMicroUsd = input.costInMicroUsd ?? null;
    attempt.replayedFromAttemptId = input.replayedFromAttemptId ?? null;
    if (input.resultJson !== undefined) {
      attempt.resultJson = input.resultJson;
    }
  }

  // --- test helpers -------------------------------------------------------

  getCredits(userId: string): number {
    return this.credits.get(userId) ?? 0;
  }

  getAttempt(attemptId: string): StoredAttempt | undefined {
    return this.attempts.get(attemptId);
  }

  listAttempts(): StoredAttempt[] {
    return [...this.attempts.values()];
  }

  countAttemptsByStatus(status: AiAttemptStatus): number {
    return this.listAttempts().filter((attempt) => attempt.status === status)
      .length;
  }
}
