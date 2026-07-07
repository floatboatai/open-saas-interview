import { HttpError, prisma } from "wasp/server";
import { type ProcessAnimationRenderJobsJob } from "wasp/server/jobs";
import {
  ANIMATION_RENDER_FORMAT,
  ANIMATION_RENDER_JOB_STATUS,
  ANIMATION_RENDER_MAX_RETRIES,
} from "./schemas";
import {
  getAnimationRenderOutputDir,
  readRenderOutputAsDataUrl,
  renderHtmlAnimationToWebm,
} from "./videoRenderer";

export const processAnimationRenderJobsJob: ProcessAnimationRenderJobsJob<
  never,
  void
> = async (_args, context) => {
  const queuedJobs = await context.entities.AnimationRenderJob.findMany({
    where: {
      status: ANIMATION_RENDER_JOB_STATUS.Queued,
      retryCount: {
        lte: ANIMATION_RENDER_MAX_RETRIES,
      },
    },
    include: {
      htmlAnimation: true,
    },
    orderBy: {
      createdAt: "asc",
    },
    take: 3,
  });

  for (const job of queuedJobs) {
    await processSingleRenderJob(job.id, context);
  }
};

export async function processSingleRenderJob(
  jobId: string,
  context: {
    entities: {
      AnimationRenderJob: {
        findUnique: typeof prisma.animationRenderJob.findUnique;
        update: typeof prisma.animationRenderJob.update;
      };
    };
  },
) {
  const job = await context.entities.AnimationRenderJob.findUnique({
    where: { id: jobId },
    include: { htmlAnimation: true },
  });

  if (!job || job.status !== ANIMATION_RENDER_JOB_STATUS.Queued) {
    return;
  }

  await context.entities.AnimationRenderJob.update({
    where: { id: job.id },
    data: {
      status: ANIMATION_RENDER_JOB_STATUS.Processing,
      errorMessage: null,
    },
  });

  const outputDir = getAnimationRenderOutputDir();
  const outputFilePath = `${outputDir}/${job.id}.${ANIMATION_RENDER_FORMAT.Webm}`;

  try {
    await renderHtmlAnimationToWebm({
      htmlContent: job.htmlAnimation.htmlContent,
      outputFilePath,
    });

    await context.entities.AnimationRenderJob.update({
      where: { id: job.id },
      data: {
        status: ANIMATION_RENDER_JOB_STATUS.Succeeded,
        outputPath: outputFilePath,
        errorMessage: null,
      },
    });
  } catch (error) {
    const errorMessage =
      error instanceof Error ? error.message : "Unknown render error";
    const nextRetryCount = job.retryCount + 1;
    const shouldRetry = nextRetryCount <= ANIMATION_RENDER_MAX_RETRIES;

    await context.entities.AnimationRenderJob.update({
      where: { id: job.id },
      data: {
        status: shouldRetry
          ? ANIMATION_RENDER_JOB_STATUS.Queued
          : ANIMATION_RENDER_JOB_STATUS.Failed,
        retryCount: nextRetryCount,
        errorMessage,
      },
    });
  }
}

export async function getRenderDownloadForJob({
  jobId,
  userId,
}: {
  jobId: string;
  userId: string;
}) {
  const job = await prisma.animationRenderJob.findFirst({
    where: {
      id: jobId,
      userId,
      status: ANIMATION_RENDER_JOB_STATUS.Succeeded,
    },
  });

  if (!job?.outputPath) {
    throw new HttpError(404, "Rendered video is not available.");
  }

  return {
    fileName: `${job.id}.webm`,
    dataUrl: await readRenderOutputAsDataUrl(job.outputPath),
  };
}
