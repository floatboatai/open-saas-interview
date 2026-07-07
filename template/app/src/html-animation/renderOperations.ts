import { type AnimationRenderJob } from "wasp/entities";
import { HttpError } from "wasp/server";
import type {
  GetAnimationRenderDownload,
  GetAnimationRenderJobs,
  QueueAnimationRenderJob,
} from "wasp/server/operations";
import * as z from "zod";
import { ensureArgsSchemaOrThrowHttpError } from "../server/validation";
import { getRenderDownloadForJob, processSingleRenderJob } from "./renderJobs";
import {
  ANIMATION_RENDER_FORMAT,
  ANIMATION_RENDER_JOB_STATUS,
  HTML_ANIMATION_STATUS,
} from "./schemas";

const queueAnimationRenderJobInputSchema = z.object({
  htmlAnimationId: z.string().uuid(),
});

type QueueAnimationRenderJobInput = z.infer<
  typeof queueAnimationRenderJobInputSchema
>;

export const queueAnimationRenderJob: QueueAnimationRenderJob<
  QueueAnimationRenderJobInput,
  AnimationRenderJob
> = async (rawArgs, context) => {
  if (!context.user) {
    throw new HttpError(401);
  }

  const { htmlAnimationId } = ensureArgsSchemaOrThrowHttpError(
    queueAnimationRenderJobInputSchema,
    rawArgs,
  );

  const htmlAnimation = await context.entities.HtmlAnimation.findFirst({
    where: {
      id: htmlAnimationId,
      userId: context.user.id,
      status: HTML_ANIMATION_STATUS.Succeeded,
    },
  });

  if (!htmlAnimation) {
    throw new HttpError(404, "HTML animation not found.");
  }

  const existingQueuedJob = await context.entities.AnimationRenderJob.findFirst({
    where: {
      htmlAnimationId,
      userId: context.user.id,
      status: {
        in: [
          ANIMATION_RENDER_JOB_STATUS.Queued,
          ANIMATION_RENDER_JOB_STATUS.Processing,
        ],
      },
    },
  });

  if (existingQueuedJob) {
    return existingQueuedJob;
  }

  const createdJob = await context.entities.AnimationRenderJob.create({
    data: {
      user: { connect: { id: context.user.id } },
      htmlAnimation: { connect: { id: htmlAnimationId } },
      status: ANIMATION_RENDER_JOB_STATUS.Queued,
      format: ANIMATION_RENDER_FORMAT.Webm,
    },
  });

  await processSingleRenderJob(createdJob.id, context);

  return context.entities.AnimationRenderJob.findUniqueOrThrow({
    where: { id: createdJob.id },
  });
};

export const getAnimationRenderJobs: GetAnimationRenderJobs<
  void,
  AnimationRenderJob[]
> = async (_args, context) => {
  if (!context.user) {
    throw new HttpError(401);
  }

  return context.entities.AnimationRenderJob.findMany({
    where: {
      userId: context.user.id,
    },
    orderBy: {
      createdAt: "desc",
    },
    take: 20,
  });
};

const getAnimationRenderDownloadInputSchema = z.object({
  jobId: z.string().uuid(),
});

type GetAnimationRenderDownloadInput = z.infer<
  typeof getAnimationRenderDownloadInputSchema
>;

export const getAnimationRenderDownload: GetAnimationRenderDownload<
  GetAnimationRenderDownloadInput,
  { fileName: string; dataUrl: string }
> = async (rawArgs, context) => {
  if (!context.user) {
    throw new HttpError(401);
  }

  const { jobId } = ensureArgsSchemaOrThrowHttpError(
    getAnimationRenderDownloadInputSchema,
    rawArgs,
  );

  return getRenderDownloadForJob({
    jobId,
    userId: context.user.id,
  });
};
