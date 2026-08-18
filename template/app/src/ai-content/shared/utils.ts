import { type User } from 'wasp/entities';
import { prisma } from 'wasp/server';
import { HttpError } from 'wasp/server';
import { Prisma } from '@prisma/client';

// ============================================================================
// Shared Utilities for AI Content Platform
// ============================================================================

/**
 * Check if user has an active subscription
 * Subscribed users get unlimited AI credits
 */
export function isUserSubscribed(user: User): boolean {
  return (
    user.subscriptionStatus === 'active' ||
    user.subscriptionStatus === 'cancel_at_period_end'
  );
}

/**
 * Check user credits and decrement atomically
 * Throws 402 if insufficient credits
 */
export async function checkAndDecrementCredits(
  userId: string,
  creditsNeeded: number
): Promise<void> {
  // First check if user exists and whether they are subscribed.
  // Subscribed users have unlimited credits — no deduction needed.
  const user = await prisma.user.findUnique({
    where: { id: userId },
  });

  if (!user) {
    throw new HttpError(401, 'User not found');
  }

  // Subscribed users have unlimited credits
  if (isUserSubscribed(user)) {
    return;
  }

  // Atomically check credits >= creditsNeeded AND decrement in a single
  // SQL statement. The `where: { credits: { gte: creditsNeeded } }` guard
  // ensures that if another concurrent request drains credits between our
  // read above and this update, the WHERE clause matches zero rows and
  // Prisma throws P2025 instead of silently allowing a negative balance.
  try {
    await prisma.user.update({
      where: {
        id: userId,
        credits: { gte: creditsNeeded },
      },
      data: { credits: { decrement: creditsNeeded } },
    });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2025') {
      // Either the user was deleted concurrently, or their credits dropped
      // below creditsNeeded due to a concurrent request.
      const latest = await prisma.user.findUnique({
        where: { id: userId },
        select: { credits: true },
      });
      if (!latest) {
        throw new HttpError(401, 'User not found');
      }
      throw new HttpError(
        402,
        'Insufficient credits. Please upgrade your plan or purchase more credits.'
      );
    }
    throw err;
  }
}

/**
 * Log AI operation for auditing and cost tracking
 */
export async function logAIOperation(params: {
  userId: string;
  operation: string;
  status: 'success' | 'failed';
  creditsUsed: number;
  duration: number;
  errorMessage?: string;
  metadata?: Prisma.InputJsonValue;
}): Promise<void> {
  await prisma.aIOperationLog.create({
    data: {
      userId: params.userId,
      operation: params.operation,
      status: params.status,
      creditsUsed: params.creditsUsed,
      duration: params.duration,
      errorMessage: params.errorMessage,
      metadata: params.metadata,
    },
  });
}

/**
 * Check concurrency limit for video conversion tasks and create task atomically
 * Each user can have at most 3 concurrent tasks
 */
export async function checkVideoTaskLimit(
  userId: string,
  taskData: {
    animationId: string;
    videoFormat: string;
    resolution: string;
    fps: number;
    duration: number;
  }
): Promise<any> {
  const MAX_CONCURRENT_TASKS = 3;

  return await prisma.$transaction(async (tx) => {
    const activeTasks = await tx.animationToVideoTask.count({
      where: {
        userId,
        status: { in: ['pending', 'processing'] },
      },
    });

    if (activeTasks >= MAX_CONCURRENT_TASKS) {
      throw new HttpError(
        429,
        `Too many concurrent video conversion tasks (max ${MAX_CONCURRENT_TASKS}). Please wait for existing tasks to complete.`
      );
    }

    return await tx.animationToVideoTask.create({
      data: {
        userId,
        animationId: taskData.animationId,
        videoFormat: taskData.videoFormat,
        resolution: taskData.resolution,
        fps: taskData.fps,
        duration: taskData.duration,
        status: 'pending',
      },
    });
  });
}

/**
 * Get user's current credit balance
 */
export async function getUserCredits(userId: string): Promise<number> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { credits: true },
  });

  if (!user) {
    throw new HttpError(401, 'User not found');
  }

  return user.credits;
}

/**
 * Format duration in milliseconds to human-readable string
 */
export function formatDuration(ms: number): string {
  if (ms < 1000) return `${ms}ms`;
  if (ms < 60000) return `${(ms / 1000).toFixed(1)}s`;
  return `${Math.floor(ms / 60000)}m ${Math.floor((ms % 60000) / 1000)}s`;
}

/**
 * Truncate text to specified length with ellipsis
 */
export function truncateText(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text;
  return text.slice(0, maxLength - 3) + '...';
}
