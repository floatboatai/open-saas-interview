import { type ExportAnimationVideoJob } from "wasp/server/jobs";
import { runExclusive } from "./renderMutex";
import { assertVideoArtifact } from "./videoArtifact";
import { artifactStore, computeArtifactExpiry } from "./videoArtifactStore";
import {
  EXPORT_JOB_TIMEOUT_MS,
  EXPORT_RECORDING_MS,
  EXPORT_VIDEO_HEIGHT,
  EXPORT_VIDEO_MAX_BYTES,
  EXPORT_VIDEO_WIDTH,
  MAX_EXPORT_ATTEMPTS,
} from "./videoExportConstants";
import { EXPORT_FAILURE_CODE, exportFailure } from "./videoExportFailure";
import { EXPORT_FORMAT_SPECS, isExportFormat } from "./videoExportFormat";
import {
  fencedExportTaskUpdateArgs,
  ownedAnimationArgs,
  ownedExportTaskArgs,
} from "./videoExportOwnership";
import { decideExportOutcome } from "./videoExportRetry";
import { EXPORT_STATUS } from "./videoExportStatus";
import { renderAnimationVideo } from "./videoRender";
import { transcodeVideo } from "./videoTranscode";

/**
 * The background worker that turns an animation into a downloadable video.
 *
 * Three things shape the control flow here:
 *
 * - **Fencing.** Every write to the task row goes through
 *   `fencedExportTaskUpdateArgs`, which matches on `runEpoch`. A user may
 *   re-submit while this run is still queued or rendering; that bumps the
 *   epoch, and this run then affects zero rows and quietly abandons itself
 *   rather than overwriting the newer task's state.
 * - **A single time budget.** The deadline is computed once at the start and
 *   the *remaining* milliseconds are handed to each adapter, which is what
 *   lets them shut their own browser or ffmpeg process down. Racing the
 *   promises from out here would abandon them still running, precisely on the
 *   path where cleanup matters most.
 * - **Render then optionally transcode, under one lock.** Chromium and ffmpeg
 *   are the heaviest work this server does, so both happen inside the same
 *   `runExclusive` region — releasing the slot between them would let the next
 *   render start while ffmpeg is still competing for the CPU.
 */

type ExportVideoJobPayload = {
  taskId: string;
  userId: string;
  runEpoch: number;
};

export const exportAnimationVideoJob: ExportAnimationVideoJob<
  ExportVideoJobPayload,
  void
> = async ({ taskId, userId, runEpoch }, context) => {
  const task = await context.entities.VideoExportTask.findFirst(
    ownedExportTaskArgs(userId, taskId),
  );
  if (!task) {
    // Deleted or reassigned since the job was posted; nothing to do.
    return;
  }

  const deadline = Date.now() + EXPORT_JOB_TIMEOUT_MS;
  const remainingMs = (): number => deadline - Date.now();
  const attemptNumber = task.attemptCount + 1;

  // Marking the attempt refreshes `updatedAt`, which is what keeps a healthy
  // retry chain from looking stale to the admission check. If this write
  // itself fails, there is no attempt to judge yet, so it propagates as-is and
  // pg-boss re-delivers.
  const started = await context.entities.VideoExportTask.updateMany(
    fencedExportTaskUpdateArgs({
      userId,
      taskId,
      runEpoch,
      data: {
        status: EXPORT_STATUS.processing,
        attemptCount: { increment: 1 },
      },
    }),
  );
  if (started.count === 0) {
    return;
  }

  try {
    const animation = await context.entities.HtmlAnimation.findFirst(
      ownedAnimationArgs(userId, task.animationId),
    );
    if (!animation) {
      throw exportFailure(
        EXPORT_FAILURE_CODE.animationNotRenderable,
        "The animation this export refers to no longer exists.",
      );
    }

    const format = task.format;
    if (!isExportFormat(format)) {
      throw exportFailure(
        EXPORT_FAILURE_CODE.artifactInvalidFormat,
        "The task records a format this build does not know how to produce.",
      );
    }
    const spec = EXPORT_FORMAT_SPECS[format];

    const bytes = await runExclusive(async () => {
      const rendered = await renderAnimationVideo({
        html: animation.html,
        width: EXPORT_VIDEO_WIDTH,
        height: EXPORT_VIDEO_HEIGHT,
        recordingMs: EXPORT_RECORDING_MS,
        budgetMs: remainingMs(),
      });
      // Whether a format needs ffmpeg is a property of the format table, not a
      // branch on the format itself: WebM is already what the recorder emits.
      if (spec.ffmpegArgs === null) {
        return rendered.bytes;
      }
      return transcodeVideo({
        bytes: rendered.bytes,
        ffmpegArgs: spec.ffmpegArgs,
        fileExtension: spec.fileExtension,
        budgetMs: remainingMs(),
      });
    });

    assertVideoArtifact(bytes, format, EXPORT_VIDEO_MAX_BYTES);

    const finishedAt = new Date();
    const expiresAt = computeArtifactExpiry(finishedAt);
    // Row first, store second. The store is process memory and the row is the
    // database, so the two cannot be made atomic; this order means the worst
    // residue is a row that says "succeeded" while the bytes are missing,
    // which the download endpoint already answers with its uniform 404. The
    // reverse order would leave bytes in the store for a run that then turns
    // out to have been superseded, and nothing would take them back out.
    const succeeded = await context.entities.VideoExportTask.updateMany(
      fencedExportTaskUpdateArgs({
        userId,
        taskId,
        runEpoch,
        data: {
          status: EXPORT_STATUS.succeeded,
          failureReason: null,
          videoBytes: bytes.byteLength,
          artifactExpiresAt: expiresAt,
        },
      }),
    );
    if (succeeded.count > 0) {
      artifactStore.put({ taskId, bytes, format, expiresAt, now: finishedAt });
    }
  } catch (error) {
    const outcome = decideExportOutcome({
      attemptCount: attemptNumber,
      maxAttempts: MAX_EXPORT_ATTEMPTS,
      error,
    });
    const recorded = await context.entities.VideoExportTask.updateMany(
      fencedExportTaskUpdateArgs({
        userId,
        taskId,
        runEpoch,
        data: {
          status: outcome.nextStatus,
          failureReason: outcome.failureReason,
        },
      }),
    );
    if (recorded.count === 0) {
      // Superseded while this attempt was running: the newer task owns the row
      // now, and this failure is no longer anybody's business.
      return;
    }
    if (outcome.shouldRethrow) {
      throw error;
    }
  }
};
