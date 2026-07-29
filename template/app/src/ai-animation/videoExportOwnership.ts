import { type ExportFormat } from "./videoExportFormat";
import { EXPORT_STATUS, type ExportStatus } from "./videoExportStatus";

/**
 * Ownership-carrying Prisma argument builders (C-14).
 *
 * Every user-reachable read or write of `VideoExportTask` / `HtmlAnimation`
 * takes its first argument from exactly one of the seven functions below, and
 * never spreads or rewrites the result. That makes "does this path filter by
 * the current user?" a property of this file alone rather than of every call
 * site, and lets `tools/check-video-wiring.mjs` decide it mechanically.
 *
 * Adding a new read/write path means adding an entry here first; the
 * enumeration in C-14 has no exceptions.
 */

/** 1. One animation of this user, by id (C-16). */
export function ownedAnimationArgs(userId: string, animationId: string) {
  return { where: { id: animationId, userId } };
}

/**
 * 2. Every export task of this user (C-18).
 *
 * The `select` is explicit and exhaustive so the payload can never grow a
 * column by accident — in particular there is no column holding video bytes,
 * and there never may be (C-03).
 */
export function ownedExportTasksQueryArgs(userId: string) {
  return {
    where: { userId },
    select: {
      id: true,
      animationId: true,
      status: true,
      format: true,
      attemptCount: true,
      failureReason: true,
      videoBytes: true,
      artifactExpiresAt: true,
      updatedAt: true,
      createdAt: true,
    },
    orderBy: { createdAt: "desc" as const },
  };
}

/**
 * The row shape `ownedExportTasksQueryArgs` selects, mirroring C-18's key
 * enumeration. Type-only, so the module's runtime exports remain exactly the
 * seven argument builders C-14 enumerates.
 *
 * Written as a type alias rather than an interface on purpose: only aliases
 * get an implicit index signature, and without one this shape does not satisfy
 * the `Payload` (superjson) constraint Wasp puts on a query's return type.
 */
export type ExportTaskSummary = {
  id: string;
  animationId: string;
  status: string;
  format: string;
  attemptCount: number;
  failureReason: string | null;
  videoBytes: number | null;
  artifactExpiresAt: Date | null;
  updatedAt: Date;
  createdAt: Date;
};

/** 3. One export task of this user, by task id (C-17). */
export function ownedExportTaskArgs(userId: string, taskId: string) {
  return { where: { id: taskId, userId } };
}

/** 4. This user's task for one (animation, format) — the admission pre-read. */
export function ownedExportTaskByAnimationArgs(
  userId: string,
  animationId: string,
  format: ExportFormat,
) {
  return { where: { animationId, userId, format } };
}

/**
 * 5. This user's `queued` / `processing` candidates, for C-19's in-flight
 * count. Staleness is decided row by row in the application, never as a time
 * comparison inside the `where` — that would be a second implementation of
 * C-06.
 */
export function ownedInFlightTasksArgs(userId: string) {
  return {
    where: {
      userId,
      status: { in: [EXPORT_STATUS.queued, EXPORT_STATUS.processing] },
    },
    select: {
      id: true,
      animationId: true,
      status: true,
      updatedAt: true,
    },
  };
}

export interface ExportTaskUpsertInput {
  userId: string;
  animationId: string;
  format: ExportFormat;
  /**
   * Request timestamp. Part of C-14's signature and passed by the caller so
   * the admission decision and the write agree on "now"; the row's own
   * timestamps come from Prisma's `@default(now())` / `@updatedAt`, so no
   * field below is derived from it — C-64 enumerates the written fields
   * exhaustively and `updatedAt` is not among them.
   */
  now: Date;
}

/**
 * 6. The one write path for the `submit` event (C-64).
 *
 * First export and manual re-export are the same operation: there is at most
 * one task per (animation, format) — the composite unique index — so both are
 * an upsert on `animationId_format`, each format keeps its own row and
 * history, and the `update` branch resets exactly the seven fields C-64
 * enumerates. Leaving any of them behind is a real defect — a stale
 * `attemptCount` would exhaust the retries on the first failure of the *new*
 * run, and a stale `failureReason` or `artifactExpiresAt` would keep the old
 * failure/expiry text on screen while the task sits in `queued`.
 *
 * `userId` rides along in the `where` (Prisma's extended where-unique) so this
 * write path carries the ownership constraint like every other builder here.
 *
 * `runEpoch` increments here and is what makes a superseded job abandon its
 * run instead of writing over the new one (C-65).
 */
export function ownedExportTaskUpsertArgs({
  userId,
  animationId,
  format,
}: ExportTaskUpsertInput) {
  return {
    where: { animationId_format: { animationId, format }, userId },
    create: {
      userId,
      animationId,
      status: EXPORT_STATUS.queued,
      format,
      attemptCount: 0,
      failureReason: null,
      videoBytes: null,
      artifactExpiresAt: null,
    },
    update: {
      status: EXPORT_STATUS.queued,
      format,
      attemptCount: 0,
      failureReason: null,
      videoBytes: null,
      artifactExpiresAt: null,
      runEpoch: { increment: 1 },
    },
  };
}

/** The fields the job is allowed to write on a task row. */
export interface FencedExportTaskUpdateData {
  status?: ExportStatus;
  attemptCount?: { increment: number };
  failureReason?: string | null;
  videoBytes?: number | null;
  artifactExpiresAt?: Date | null;
}

/**
 * 7. The one write path inside the job (C-65).
 *
 * `runEpoch` in the `where` is the fence: a run whose epoch no longer matches
 * the row affects zero rows and must abandon itself. This is why the job uses
 * `updateMany` — `update` would throw `P2025` on a miss, which C-12 would map
 * to "unknown failure" and write over the *newer* task, exactly the outcome
 * the fence exists to prevent.
 */
export function fencedExportTaskUpdateArgs({
  userId,
  taskId,
  runEpoch,
  data,
}: {
  userId: string;
  taskId: string;
  runEpoch: number;
  data: FencedExportTaskUpdateData;
}) {
  return { where: { id: taskId, userId, runEpoch }, data };
}
