import { EXPORT_STALE_AFTER_MS } from "./videoExportConstants";

/**
 * The export task state machine (C-04, C-05, C-06).
 *
 * This is the only module in `src/ai-animation/` allowed to contain the four
 * status literals; everything else refers to `EXPORT_STATUS`.
 *
 * Transitions are keyed by a *(current state, event)* pair rather than by a
 * start/end status pair: `queued -> processing` and `processing -> queued` are
 * both reachable, and the same end status can be reached by different events,
 * so a single-valued form could not distinguish them.
 */

/** The exhaustive set of persisted task statuses. */
export const EXPORT_STATUS = {
  queued: "queued",
  processing: "processing",
  succeeded: "succeeded",
  failed: "failed",
} as const;

export type ExportStatus = (typeof EXPORT_STATUS)[keyof typeof EXPORT_STATUS];

/** The pseudo-state of an animation that has no export task yet (C-05). */
export const NO_TASK_STATE = "none";

export type ExportState = ExportStatus | typeof NO_TASK_STATE;

/** The exhaustive set of state machine events. */
export const EXPORT_EVENT = {
  submit: "submit",
  attemptStart: "attemptStart",
  succeed: "succeed",
  failRetryable: "failRetryable",
  failExhausted: "failExhausted",
} as const;

export type ExportEvent = (typeof EXPORT_EVENT)[keyof typeof EXPORT_EVENT];

/**
 * The legal cells of the state x event matrix. Every pair absent from this
 * table is rejected; `nextExportStatus` returns `null` for it.
 */
const TRANSITIONS: {
  readonly [S in ExportState]?: {
    readonly [E in ExportEvent]?: ExportStatus;
  };
} = {
  [NO_TASK_STATE]: { [EXPORT_EVENT.submit]: EXPORT_STATUS.queued },
  [EXPORT_STATUS.queued]: {
    [EXPORT_EVENT.submit]: EXPORT_STATUS.queued,
    [EXPORT_EVENT.attemptStart]: EXPORT_STATUS.processing,
  },
  [EXPORT_STATUS.processing]: {
    [EXPORT_EVENT.submit]: EXPORT_STATUS.queued,
    [EXPORT_EVENT.succeed]: EXPORT_STATUS.succeeded,
    [EXPORT_EVENT.failRetryable]: EXPORT_STATUS.queued,
    [EXPORT_EVENT.failExhausted]: EXPORT_STATUS.failed,
  },
  [EXPORT_STATUS.succeeded]: { [EXPORT_EVENT.submit]: EXPORT_STATUS.queued },
  [EXPORT_STATUS.failed]: { [EXPORT_EVENT.submit]: EXPORT_STATUS.queued },
};

/**
 * Resolves one *(current state, event)* cell.
 *
 * Returns the resulting status, or `null` when the cell is not part of C-05's
 * enumeration. This function judges *shape only*: whether a `submit` may
 * happen right now is C-06's admission question, and the two may not stand in
 * for each other.
 */
export function nextExportStatus(
  state: ExportState,
  event: ExportEvent,
): ExportStatus | null {
  return TRANSITIONS[state]?.[event] ?? null;
}

/** True for the two statuses that mean "a job may still act on this row". */
export function isInFlightStatus(status: string): boolean {
  return status === EXPORT_STATUS.queued || status === EXPORT_STATUS.processing;
}

/** The task fields the admission predicates read. */
export interface ExportTaskSnapshot {
  readonly status: string;
  readonly updatedAt: Date;
}

/**
 * Whether the user may (re-)submit an export for this animation (C-06).
 *
 * True when there is no task, when the task reached a terminal status, or when
 * an in-flight task has gone longer than `EXPORT_STALE_AFTER_MS` without a
 * write. C-55 sizes that window so a healthy retry chain — which writes on
 * every attempt — never looks stale; a task that *does* go stale can be
 * superseded safely because the job fences every write on `runEpoch` (C-65).
 */
export function canRequestExport({
  task,
  now,
}: {
  task: ExportTaskSnapshot | null | undefined;
  now: Date;
}): boolean {
  if (!task) {
    return true;
  }
  if (!isInFlightStatus(task.status)) {
    return (
      task.status === EXPORT_STATUS.succeeded ||
      task.status === EXPORT_STATUS.failed
    );
  }
  return now.getTime() - task.updatedAt.getTime() >= EXPORT_STALE_AFTER_MS;
}
