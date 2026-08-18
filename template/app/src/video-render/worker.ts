import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { RenderVideoJob } from "wasp/server/jobs";
import { transcodeWebmToMp4 } from "./ffmpeg";
import { captureHtmlAnimationToWebm } from "./renderer";
import { uploadRenderedVideo } from "./storage";
import type { VideoRenderFormat } from "./types";

type RenderVideoJobInput = {
  renderId: string;
};

type RenderVideoJobOutput = {
  renderId: string;
  status: "SUCCEEDED";
};

export const renderVideoJob: RenderVideoJob<
  RenderVideoJobInput,
  RenderVideoJobOutput
> = async ({ renderId }, context) => {
  let tempDirectory: string | undefined;

  const render = await context.entities.VideoRenderJob.findUnique({
    where: { id: renderId },
  });

  if (!render) {
    throw new Error(`Video render ${renderId} no longer exists.`);
  }

  if (render.status === "SUCCEEDED") {
    return { renderId, status: "SUCCEEDED" };
  }

  const nextAttempt = render.attempt + 1;

  await context.entities.VideoRenderJob.update({
    where: { id: renderId },
    data: {
      attempt: nextAttempt,
      status: "RENDERING",
      progress: 10,
      error: null,
      startedAt: render.startedAt ?? new Date(),
      completedAt: null,
    },
  });

  try {
    tempDirectory = await mkdtemp(join(tmpdir(), "open-saas-video-render-"));
    const capturedWebmPath = join(tempDirectory, "capture.webm");

    await captureHtmlAnimationToWebm({
      html: render.html,
      outputPath: capturedWebmPath,
      width: render.width,
      height: render.height,
      durationSeconds: render.durationSeconds,
    });

    let outputPath = capturedWebmPath;
    if (render.format === "MP4") {
      await context.entities.VideoRenderJob.update({
        where: { id: renderId },
        data: { status: "ENCODING", progress: 70 },
      });

      outputPath = join(tempDirectory, "output.mp4");
      await transcodeWebmToMp4(capturedWebmPath, outputPath);
    }

    await context.entities.VideoRenderJob.update({
      where: { id: renderId },
      data: { status: "UPLOADING", progress: 85 },
    });

    const uploaded = await uploadRenderedVideo({
      filePath: outputPath,
      userId: render.userId,
      renderId,
      format: render.format as VideoRenderFormat,
    });

    await context.entities.VideoRenderJob.update({
      where: { id: renderId },
      data: {
        status: "SUCCEEDED",
        progress: 100,
        outputS3Key: uploaded.key,
        outputFileName: uploaded.fileName,
        outputSizeBytes: uploaded.sizeBytes,
        error: null,
        completedAt: new Date(),
      },
    });

    return { renderId, status: "SUCCEEDED" };
  } catch (error) {
    console.error("Video render attempt failed", {
      renderId,
      attempt: nextAttempt,
      error,
    });
    const message = getSafeWorkerError(error);
    const isFinalAttempt = nextAttempt >= render.maxAttempts;

    await context.entities.VideoRenderJob.update({
      where: { id: renderId },
      data: {
        status: isFinalAttempt ? "FAILED" : "RETRYING",
        progress: 0,
        error: message,
        completedAt: isFinalAttempt ? new Date() : null,
      },
    });

    // Re-throwing is intentional: PgBoss uses the failure to schedule the
    // configured automatic retry. On the last attempt, the job stays failed.
    throw error;
  } finally {
    if (tempDirectory) {
      await rm(tempDirectory, { recursive: true, force: true }).catch((error) => {
        console.error("Failed to clean video render temp directory", error);
      });
    }
  }
};

function getSafeWorkerError(error: unknown) {
  const message = error instanceof Error ? error.message.toLowerCase() : "";

  if (message.includes("ffmpeg is not installed")) {
    return "The video encoder is unavailable on the render server.";
  }
  if (message.includes("timed out") || message.includes("hard timeout")) {
    return "The video render exceeded its execution time limit.";
  }
  if (
    message.includes("browser") ||
    message.includes("executable doesn't exist") ||
    message.includes("chromium")
  ) {
    return "The render browser could not complete this job.";
  }

  return "Video rendering failed. The job will be retried when possible.";
}
