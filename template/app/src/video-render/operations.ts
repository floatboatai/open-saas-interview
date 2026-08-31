import type { User, VideoRenderJob } from "wasp/entities";
import { HttpError, prisma } from "wasp/server";
import { ensureArgsSchemaOrThrowHttpError } from "../server/validation";
import {
  globalVideoRenderScheduler,
  type DatabaseJobRecord,
} from "./scheduler";
import {
  cancelVideoRenderJobInputSchema,
  createVideoRenderJobInputSchema,
  deleteVideoRenderJobInputSchema,
  getVideoRenderJobByIdInputSchema,
  RenderJobStatus,
  retryVideoRenderJobInputSchema,
  type CancelVideoRenderJobInput,
  type CreateVideoRenderJobInput,
  type DeleteVideoRenderJobInput,
  type GetVideoRenderJobByIdInput,
  type RetryVideoRenderJobInput,
} from "./types";

export interface VideoRenderJobEntityDelegate {
  findUnique: (args: {
    where: { id: string };
  }) => Promise<VideoRenderJob | null>;
  findFirst: (args: {
    where: { id: string; user?: { id: string } };
  }) => Promise<VideoRenderJob | null>;
  findMany: (args?: {
    where?: {
      user?: { id: string };
      status?: string;
      id?: { notIn?: string[] };
      updatedAt?: { lt?: Date };
    };
    orderBy?: { createdAt: "asc" | "desc" };
    take?: number;
  }) => Promise<VideoRenderJob[]>;
  create: (args: {
    data: {
      title: string;
      htmlContent: string;
      durationSeconds: number;
      fps: number;
      width: number;
      height: number;
      format: string;
      status: string;
      progress: number;
      user: { connect: { id: string } };
    };
  }) => Promise<VideoRenderJob>;
  update: (args: {
    where: { id: string };
    data: Record<string, unknown>;
  }) => Promise<VideoRenderJob>;
  delete: (args: { where: { id: string } }) => Promise<VideoRenderJob>;
}

export interface VideoRenderOperationContext {
  user?: User;
  entities: {
    VideoRenderJob: VideoRenderJobEntityDelegate;
  };
}

// Helper to initialize scheduler database delegate with Prisma
function ensureSchedulerDbInitialized() {
  const prismaDelegate = (
    prisma as unknown as {
      videoRenderJob: {
        findUnique: (args: {
          where: { id: string };
        }) => Promise<DatabaseJobRecord | null>;
        findMany: (args: {
          where?: Record<string, unknown>;
          orderBy?: Record<string, "asc" | "desc">;
          take?: number;
        }) => Promise<DatabaseJobRecord[]>;
        update: (args: {
          where: { id: string };
          data: Record<string, unknown>;
        }) => Promise<DatabaseJobRecord>;
        delete: (args: { where: { id: string } }) => Promise<DatabaseJobRecord>;
      };
    }
  ).videoRenderJob;

  globalVideoRenderScheduler.setDb({
    videoRenderJob: {
      findUnique: (args) => prismaDelegate.findUnique(args),
      findMany: (args) => prismaDelegate.findMany(args),
      update: (args) => prismaDelegate.update(args),
      delete: (args) => prismaDelegate.delete(args),
    },
  });
}

export const createVideoRenderJob = async (
  rawArgs: CreateVideoRenderJobInput,
  context: VideoRenderOperationContext,
): Promise<VideoRenderJob> => {
  if (!context.user) {
    throw new HttpError(401, "Authentication required to render video");
  }

  const args = ensureArgsSchemaOrThrowHttpError(
    createVideoRenderJobInputSchema,
    rawArgs,
  );

  ensureSchedulerDbInitialized();

  const newJob = await context.entities.VideoRenderJob.create({
    data: {
      title: args.title,
      htmlContent: args.htmlContent,
      durationSeconds: args.durationSeconds,
      fps: args.fps,
      width: args.width,
      height: args.height,
      format: args.format,
      status: RenderJobStatus.PENDING,
      progress: 0,
      user: { connect: { id: context.user.id } },
    },
  });

  // Trigger background scheduler processing
  globalVideoRenderScheduler.processQueue().catch((err) => {
    console.error("[Operations] Error initiating background queue:", err);
  });

  return newJob;
};

export const getVideoRenderJobs = async (
  _args: void,
  context: VideoRenderOperationContext,
): Promise<VideoRenderJob[]> => {
  if (!context.user) {
    throw new HttpError(401, "Authentication required");
  }

  ensureSchedulerDbInitialized();
  // Optional watchdog run on queries to guarantee stale job recovery
  globalVideoRenderScheduler.runWatchdog().catch(() => {});

  return context.entities.VideoRenderJob.findMany({
    where: {
      user: { id: context.user.id },
    },
    orderBy: {
      createdAt: "desc",
    },
  });
};

export const getVideoRenderJobById = async (
  rawArgs: GetVideoRenderJobByIdInput,
  context: VideoRenderOperationContext,
): Promise<VideoRenderJob> => {
  if (!context.user) {
    throw new HttpError(401, "Authentication required");
  }

  const { id } = ensureArgsSchemaOrThrowHttpError(
    getVideoRenderJobByIdInputSchema,
    rawArgs,
  );

  const job = await context.entities.VideoRenderJob.findFirst({
    where: {
      id,
      user: { id: context.user.id },
    },
  });

  if (!job) {
    throw new HttpError(404, "Video render job not found");
  }

  return job;
};

export const retryVideoRenderJob = async (
  rawArgs: RetryVideoRenderJobInput,
  context: VideoRenderOperationContext,
): Promise<VideoRenderJob> => {
  if (!context.user) {
    throw new HttpError(401, "Authentication required");
  }

  const { id } = ensureArgsSchemaOrThrowHttpError(
    retryVideoRenderJobInputSchema,
    rawArgs,
  );

  ensureSchedulerDbInitialized();

  // Verify ownership
  const job = await context.entities.VideoRenderJob.findFirst({
    where: {
      id,
      user: { id: context.user.id },
    },
  });

  if (!job) {
    throw new HttpError(404, "Video render job not found");
  }

  return (await globalVideoRenderScheduler.retryJob(id)) as VideoRenderJob;
};

export const cancelVideoRenderJob = async (
  rawArgs: CancelVideoRenderJobInput,
  context: VideoRenderOperationContext,
): Promise<VideoRenderJob> => {
  if (!context.user) {
    throw new HttpError(401, "Authentication required");
  }

  const { id } = ensureArgsSchemaOrThrowHttpError(
    cancelVideoRenderJobInputSchema,
    rawArgs,
  );

  ensureSchedulerDbInitialized();

  const job = await context.entities.VideoRenderJob.findFirst({
    where: {
      id,
      user: { id: context.user.id },
    },
  });

  if (!job) {
    throw new HttpError(404, "Video render job not found");
  }

  return (await globalVideoRenderScheduler.cancelJob(id)) as VideoRenderJob;
};

export const deleteVideoRenderJob = async (
  rawArgs: DeleteVideoRenderJobInput,
  context: VideoRenderOperationContext,
): Promise<{ success: boolean }> => {
  if (!context.user) {
    throw new HttpError(401, "Authentication required");
  }

  const { id } = ensureArgsSchemaOrThrowHttpError(
    deleteVideoRenderJobInputSchema,
    rawArgs,
  );

  ensureSchedulerDbInitialized();

  const job = await context.entities.VideoRenderJob.findFirst({
    where: {
      id,
      user: { id: context.user.id },
    },
  });

  if (!job) {
    throw new HttpError(404, "Video render job not found");
  }

  await globalVideoRenderScheduler.deleteJob(id);
  return { success: true };
};
