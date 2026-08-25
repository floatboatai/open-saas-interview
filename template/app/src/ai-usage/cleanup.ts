import { type PurgeAiUsageDataJob } from "wasp/server/jobs";

/**
 * Grace period before an expired counter row is swept. Counters are keyed by
 * window start, so an expired row is already unreachable; the delay just keeps
 * the sweep away from rows a request might still be incrementing at the boundary.
 */
const COUNTER_SWEEP_GRACE_IN_MS = 60 * 60 * 1000;

/**
 * How long past its timeout a `pending` attempt may sit before we mark it dead.
 *
 * The guard already ignores abandoned attempts when counting concurrency, so
 * this is only about not leaving rows that read as "in progress" forever in the
 * admin dashboard. Comfortably longer than any policy's `attemptTimeoutInSeconds`.
 */
const ABANDONED_ATTEMPT_GRACE_IN_MS = 15 * 60 * 1000;

/**
 * How long a cached result stays available for idempotent replay.
 *
 * Far longer than the deduplication window but far shorter than log retention:
 * the cost audit trail is worth keeping for months, while the model's output for
 * one user's prompt is not. Dropping the payload early bounds how much user
 * content the table holds without losing any accounting data.
 */
const RESULT_CACHE_RETENTION_IN_MS = 60 * 60 * 1000;

/** How long the audit trail itself is kept. */
const LOG_RETENTION_IN_MS = 90 * 24 * 60 * 60 * 1000;

/**
 * Housekeeping for the AI usage tables.
 *
 * Written so that every step is an independent bulk statement and the whole job
 * is idempotent: if a run is missed or repeated, the next one converges anyway.
 */
export const purgeAiUsageDataJob: PurgeAiUsageDataJob<never, void> = async (
  _args,
  context,
) => {
  const now = Date.now();
  const { AiUsageCounter, AiUsageLog } = context.entities;

  const [expiredCounters, abandonedAttempts, expiredResultCaches, expiredLogs] =
    await Promise.all([
      AiUsageCounter.deleteMany({
        where: { expiresAt: { lt: new Date(now - COUNTER_SWEEP_GRACE_IN_MS) } },
      }),

      // An attempt whose server died never settles on its own.
      AiUsageLog.updateMany({
        where: {
          status: "pending",
          startedAt: { lt: new Date(now - ABANDONED_ATTEMPT_GRACE_IN_MS) },
        },
        data: {
          status: "failed",
          errorCode: "abandoned",
          settledAt: new Date(now),
        },
      }),

      AiUsageLog.updateMany({
        where: {
          resultJson: { not: null },
          createdAt: { lt: new Date(now - RESULT_CACHE_RETENTION_IN_MS) },
        },
        data: { resultJson: null },
      }),

      AiUsageLog.deleteMany({
        where: { createdAt: { lt: new Date(now - LOG_RETENTION_IN_MS) } },
      }),
    ]);

  console.log(
    "[purgeAiUsageDataJob] " +
      `counters deleted: ${expiredCounters.count}, ` +
      `attempts marked abandoned: ${abandonedAttempts.count}, ` +
      `result caches cleared: ${expiredResultCaches.count}, ` +
      `logs deleted: ${expiredLogs.count}`,
  );
};
