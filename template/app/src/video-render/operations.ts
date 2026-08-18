import { HttpError } from "wasp/server";
import { renderVideoJob } from "wasp/server/jobs";
import type {
  CreateVideoRender,
  GetVideoDownloadUrl,
  GetVideoRenders,
  RetryVideoRender,
} from "wasp/server/operations";
import { ensureArgsSchemaOrThrowHttpError } from "../server/validation";
import { createRenderedVideoDownloadUrl } from "./storage";
import type {
  CreateVideoRenderResult,
  VideoRenderFormat,
  VideoRenderListItem,
} from "./types";
import {
  createVideoRenderInputSchema,
  MAX_RENDER_ATTEMPTS,
  type CreateVideoRenderInput,
  type VideoRenderIdInput,
  videoRenderIdInputSchema,
} from "./validation";

const AUTH_REQUIRED_MESSAGE =
  "Only authenticated users are allowed to perform this operation";

export const createVideoRender: CreateVideoRender<
  CreateVideoRenderInput,
  CreateVideoRenderResult
> = async (rawArgs, context) => {
  if (!context.user) {
    throw new HttpError(401, AUTH_REQUIRED_MESSAGE);
  }

  const input = ensureArgsSchemaOrThrowHttpError(
    createVideoRenderInputSchema,
    rawArgs,
  );

  const render = await context.entities.VideoRenderJob.create({
    data: {
      user: { connect: { id: context.user.id } },
      html: input.html,
      format: input.format,
      durationSeconds: input.durationSeconds,
      width: input.width,
      height: input.height,
      maxAttempts: MAX_RENDER_ATTEMPTS,
      status: "QUEUED",
      progress: 0,
    },
  });

  try {
    await renderVideoJob.submit(
      { renderId: render.id },
      { retryLimit: MAX_RENDER_ATTEMPTS - 1 },
    );
  } catch (error) {
    console.error("Unable to enqueue video render", error);
    await context.entities.VideoRenderJob.update({
      where: { id: render.id },
      data: {
        status: "FAILED",
        error: "Unable to enqueue the background render job.",
        completedAt: new Date(),
      },
    });
    throw new HttpError(500, "Unable to enqueue the video render.");
  }

  return { id: render.id, status: "QUEUED" };
};

export const getVideoRenders: GetVideoRenders<void, VideoRenderListItem[]> = async (
  _args,
  context,
) => {
  if (!context.user) {
    throw new HttpError(401, AUTH_REQUIRED_MESSAGE);
  }

  return context.entities.VideoRenderJob.findMany({
    where: { userId: context.user.id },
    orderBy: { createdAt: "desc" },
    take: 25,
    select: {
      id: true,
      createdAt: true,
      updatedAt: true,
      format: true,
      status: true,
      progress: true,
      attempt: true,
      maxAttempts: true,
      durationSeconds: true,
      width: true,
      height: true,
      outputFileName: true,
      outputSizeBytes: true,
      error: true,
      startedAt: true,
      completedAt: true,
    },
  });
};

export const retryVideoRender: RetryVideoRender<
  VideoRenderIdInput,
  CreateVideoRenderResult
> = async (rawArgs, context) => {
  if (!context.user) {
    throw new HttpError(401, AUTH_REQUIRED_MESSAGE);
  }

  const { id } = ensureArgsSchemaOrThrowHttpError(
    videoRenderIdInputSchema,
    rawArgs,
  );

  // updateMany acts as an atomic claim: only a FAILED job owned by this user
  // can transition back to QUEUED, avoiding duplicate manual retry clicks.
  const claimed = await context.entities.VideoRenderJob.updateMany({
    where: {
      id,
      userId: context.user.id,
      status: "FAILED",
    },
    data: {
      status: "QUEUED",
      progress: 0,
      attempt: 0,
      error: null,
      startedAt: null,
      completedAt: null,
      outputS3Key: null,
      outputFileName: null,
      outputSizeBytes: null,
    },
  });

  if (claimed.count !== 1) {
    throw new HttpError(
      409,
      "Only your failed render jobs can be retried, and each retry can be claimed once.",
    );
  }

  try {
    await renderVideoJob.submit(
      { renderId: id },
      { retryLimit: MAX_RENDER_ATTEMPTS - 1 },
    );
  } catch (error) {
    console.error("Unable to re-enqueue video render", error);
    await context.entities.VideoRenderJob.update({
      where: { id },
      data: {
        status: "FAILED",
        error: "Unable to enqueue the manual retry.",
        completedAt: new Date(),
      },
    });
    throw new HttpError(500, "Unable to retry the video render.");
  }

  return { id, status: "QUEUED" };
};

export const getVideoDownloadUrl: GetVideoDownloadUrl<
  VideoRenderIdInput,
  string
> = async (rawArgs, context) => {
  if (!context.user) {
    throw new HttpError(401, AUTH_REQUIRED_MESSAGE);
  }

  const { id } = ensureArgsSchemaOrThrowHttpError(
    videoRenderIdInputSchema,
    rawArgs,
  );

  const render = await context.entities.VideoRenderJob.findFirst({
    where: {
      id,
      userId: context.user.id,
      status: "SUCCEEDED",
    },
    select: {
      outputS3Key: true,
      outputFileName: true,
      format: true,
    },
  });

  if (!render?.outputS3Key || !render.outputFileName) {
    throw new HttpError(404, "Rendered video is not available for download.");
  }

  return createRenderedVideoDownloadUrl({
    key: render.outputS3Key,
    fileName: render.outputFileName,
    format: render.format as VideoRenderFormat,
  });
};
