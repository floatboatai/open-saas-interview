import { toReadableFailureReason } from "./videoExportFailure";
import { EXPORT_STATUS, type ExportStatus } from "./videoExportStatus";

/**
 * The single place that decides "retry or give up" after a failed attempt
 * (C-08). `VideoExportTask.attemptCount` is the only authority on how many
 * attempts have happened (C-09); pg-boss's own retry counter is deliberately
 * not an input, because it lives outside the Prisma schema and cannot be reset
 * when a user re-submits by hand.
 */

export interface ExportOutcome {
  /** Status the task row must be moved to. */
  readonly nextStatus: ExportStatus;
  /** User-facing reason, always drawn from C-12's closed enumeration. */
  readonly failureReason: string;
  /**
   * Whether the job must rethrow so pg-boss re-delivers the work. `false`
   * means the attempts are exhausted and the job returns normally.
   */
  readonly shouldRethrow: boolean;
}

/**
 * @param attemptCount attempts that have *already happened*, including the one
 *   that just failed — i.e. the value persisted by C-55's attempt-start write.
 * @param maxAttempts the business cap, `MAX_EXPORT_ATTEMPTS`.
 */
export function decideExportOutcome({
  attemptCount,
  maxAttempts,
  error,
}: {
  attemptCount: number;
  maxAttempts: number;
  error: unknown;
}): ExportOutcome {
  const exhausted = attemptCount >= maxAttempts;
  return {
    nextStatus: exhausted ? EXPORT_STATUS.failed : EXPORT_STATUS.queued,
    failureReason: toReadableFailureReason(error),
    shouldRethrow: !exhausted,
  };
}
