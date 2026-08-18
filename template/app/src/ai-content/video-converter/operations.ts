import {
  type CreateVideoConversionTask,
  type GetVideoTaskStatus,
  type GetVideoTasks,
  type CancelVideoTask,
} from 'wasp/server/operations';
import { convertVideoJob } from 'wasp/server/jobs';
import { type AnimationToVideoTask } from 'wasp/entities';
import { HttpError } from 'wasp/server';
import { z } from 'zod';
import { ensureArgsSchemaOrThrowHttpError } from '../../server/validation';
import {
  checkAndDecrementCredits,
  logAIOperation,
  checkVideoTaskLimit,
  isUserSubscribed,
} from '../shared/utils';
import { CREDITS_COST, DEFAULTS, LIMITS } from '../shared/constants';

// ============================================================================
// Video Converter Operations
// Core business logic for converting HTML animations to video
// ============================================================================

// ============================================================================
// Input Schemas (Zod validation)
// ============================================================================

const createVideoTaskInputSchema = z.object({
  animationId: z.string().uuid(),
  format: z.enum(['mp4', 'webm']).default(DEFAULTS.VIDEO_FORMAT),
  resolution: z.enum(['720p', '1080p']).default(DEFAULTS.VIDEO_RESOLUTION),
  fps: z.number().min(15).max(60).default(DEFAULTS.VIDEO_FPS),
  duration: z
    .number()
    .min(1)
    .max(LIMITS.MAX_VIDEO_DURATION)
    .default(DEFAULTS.VIDEO_DURATION),
});

const videoTaskIdInputSchema = z.object({
  taskId: z.string().uuid(),
});

// ============================================================================
// Action: createVideoConversionTask
// Create a new video conversion task from an HTML animation
// ============================================================================

export const createVideoConversionTask: CreateVideoConversionTask<
  z.infer<typeof createVideoTaskInputSchema>,
  AnimationToVideoTask
> = async (rawArgs, context) => {
  // 1. Authentication check
  if (!context.user) {
    throw new HttpError(401, 'Not authenticated');
  }

  // 2. Validate input
  const { animationId, format, resolution, fps, duration } =
    ensureArgsSchemaOrThrowHttpError(createVideoTaskInputSchema, rawArgs);

  const startTime = Date.now();
  let creditsUsed = 0;

  try {
    // 3. Verify animation ownership (prevent IDOR)
    const animation = await context.entities.HtmlAnimation.findFirst({
      where: { id: animationId, userId: context.user.id },
    });

    if (!animation) {
      throw new HttpError(404, 'Animation not found or access denied');
    }

    // 4. Check concurrency limit AND create the task atomically (TOCTOU fix)
    const task = await checkVideoTaskLimit(context.user.id, {
      animationId,
      videoFormat: format,
      resolution,
      fps,
      duration,
    });

    // 5. Check and decrement credits (only for non-subscribed users)
    if (!isUserSubscribed(context.user)) {
      await checkAndDecrementCredits(context.user.id, CREDITS_COST.VIDEO_CONVERT);
      creditsUsed = CREDITS_COST.VIDEO_CONVERT;
    }

    // 6. Submit the background job to process the video conversion
    await convertVideoJob.submit({ taskId: task.id });
    console.log(`Video conversion job submitted: ${task.id}`);

    // 7. Log successful operation
    await logAIOperation({
      userId: context.user.id,
      operation: 'video_convert',
      status: 'success',
      creditsUsed,
      duration: Date.now() - startTime,
      metadata: {
        taskId: task.id,
        format,
        resolution,
        fps,
        duration,
      },
    });

    return task;
  } catch (error) {
    // 8. Log failed operation
    await logAIOperation({
      userId: context.user.id,
      operation: 'video_convert',
      status: 'failed',
      creditsUsed,
      duration: Date.now() - startTime,
      errorMessage: error instanceof Error ? error.message : String(error),
    });

    // Re-throw the error
    throw error;
  }
};

// ============================================================================
// Query: getVideoTaskStatus
// Get the current status of a specific video conversion task
// ============================================================================

export const getVideoTaskStatus: GetVideoTaskStatus<
  z.infer<typeof videoTaskIdInputSchema>,
  AnimationToVideoTask
> = async (rawArgs, context) => {
  // 1. Authentication check
  if (!context.user) {
    throw new HttpError(401, 'Not authenticated');
  }

  // 2. Validate input
  const { taskId } = ensureArgsSchemaOrThrowHttpError(
    videoTaskIdInputSchema,
    rawArgs,
  );

  // 3. Find the task — only if owned by the current user
  const task = await context.entities.AnimationToVideoTask.findFirst({
    where: {
      id: taskId,
      userId: context.user.id,
    },
  });

  if (!task) {
    throw new HttpError(404, 'Video task not found or access denied');
  }

  return task;
};

// ============================================================================
// Query: getVideoTasks
// Get all video conversion tasks for the current user
// Includes animation details for display purposes
// ============================================================================

export const getVideoTasks: GetVideoTasks<void, AnimationToVideoTask[]> =
  async (_args, context) => {
    // Authentication check
    if (!context.user) {
      throw new HttpError(401, 'Not authenticated');
    }

    // Get all video tasks for the current user, ordered by most recent first
    // Include animation details for display
    return context.entities.AnimationToVideoTask.findMany({
      where: { userId: context.user.id },
      include: {
        animation: true,
      },
      orderBy: { createdAt: 'desc' },
    });
  };

// ============================================================================
// Action: cancelVideoTask
// Cancel a pending or processing video conversion task
// ============================================================================

export const cancelVideoTask: CancelVideoTask<
  z.infer<typeof videoTaskIdInputSchema>,
  AnimationToVideoTask
> = async (rawArgs, context) => {
  // 1. Authentication check
  if (!context.user) {
    throw new HttpError(401, 'Not authenticated');
  }

  // 2. Validate input
  const { taskId } = ensureArgsSchemaOrThrowHttpError(
    videoTaskIdInputSchema,
    rawArgs,
  );

  // 3. Find the task — only if owned by the current user
  const task = await context.entities.AnimationToVideoTask.findFirst({
    where: {
      id: taskId,
      userId: context.user.id,
    },
  });

  if (!task) {
    throw new HttpError(404, 'Video task not found or access denied');
  }

  // 4. Can only cancel tasks that are pending or processing
  if (task.status !== 'pending' && task.status !== 'processing') {
    throw new HttpError(
      400,
      `Cannot cancel task with status '${task.status}'. Only pending or processing tasks can be cancelled.`,
    );
  }

  // 5. Update status to 'failed' with cancellation message
  const updatedTask = await context.entities.AnimationToVideoTask.update({
    where: { id: taskId },
    data: {
      status: 'failed',
      errorMessage: 'Cancelled by user',
    },
  });

  return updatedTask;
};
