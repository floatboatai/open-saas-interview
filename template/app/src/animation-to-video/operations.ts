import type { AsyncTask } from "wasp/entities";
import { HttpError, prisma } from "wasp/server";
import { convertAnimationToVideoJob } from "wasp/server/jobs";
import type {
  CreateAnimationToVideoTask,
  GetAsyncTask,
} from "wasp/server/operations";
import { Prisma } from "@prisma/client";
import * as z from "zod";
import { ensureArgsSchemaOrThrowHttpError } from "../server/validation";
import {
  AnimationToVideoDetails,
  AsyncTaskStatus,
  AsyncTaskType,
} from "./asynctask";
import { getStorage } from "./storage";

const MAX_HTML_BYTES = 1_000_000;

const createInputSchema = z.object({
  html: z.string().min(1),
  fileName: z.string().min(1).refine((name) => name.toLowerCase().endsWith(".html"), {
    message: "fileName must end with .html",
  }),
});

type CreateInput = z.infer<typeof createInputSchema>;

export const createAnimationToVideoTask: CreateAnimationToVideoTask<
  CreateInput,
  AsyncTask
> = async (rawArgs, context) => {
  if (!context.user) {
    throw new HttpError(401);
  }

  const { html, fileName } = ensureArgsSchemaOrThrowHttpError(createInputSchema, rawArgs);
  if (Buffer.byteLength(html, "utf8") > MAX_HTML_BYTES) {
    throw new HttpError(400, "HTML file is too large (max 1MB)");
  }

  const activeCount = await context.entities.AsyncTask.count({
    where: {
      userId: context.user.id,
      type: AsyncTaskType.AnimationToVideo,
      status: { in: [AsyncTaskStatus.Queued, AsyncTaskStatus.Running] },
    },
  });
  if (activeCount > 0) {
    throw new HttpError(429, "An animation-to-video task is already in progress");
  }

  const details: AnimationToVideoDetails = {
    progress: 0,
    sourceFileName: fileName,
  };

  const task = await context.entities.AsyncTask.create({
    data: {
      userId: context.user.id,
      type: AsyncTaskType.AnimationToVideo,
      status: AsyncTaskStatus.Queued,
      details: details as Prisma.InputJsonValue,
    },
  });

  const storage = getStorage();
  const put = await storage.put({
    key: `animations/${task.id}.html`,
    body: html,
    contentType: "text/html",
    userId: context.user.id,
  });

  const nextDetails: AnimationToVideoDetails = {
    ...details,
    progress: 10,
    sourceFilePath: put.path,
  };

  const updated = await context.entities.AsyncTask.update({
    where: { id: task.id },
    data: { details: nextDetails as Prisma.InputJsonValue },
  });

  await convertAnimationToVideoJob.submit({ taskId: task.id });

  return updated;
};

const getAsyncTaskInputSchema = z.object({
  id: z.string().uuid(),
});

type GetAsyncTaskInput = z.infer<typeof getAsyncTaskInputSchema>;

export const getAsyncTask: GetAsyncTask<GetAsyncTaskInput, AsyncTask> = async (
  rawArgs,
  context,
) => {
  if (!context.user) {
    throw new HttpError(401);
  }

  const { id } = ensureArgsSchemaOrThrowHttpError(getAsyncTaskInputSchema, rawArgs);
  const task = await prisma.asyncTask.findFirst({
    where: { id, userId: context.user.id },
  });
  if (!task) {
    throw new HttpError(404, "AsyncTask not found");
  }
  return task;
};
