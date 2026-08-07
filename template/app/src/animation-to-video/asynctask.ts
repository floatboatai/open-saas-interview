import { Prisma } from "@prisma/client";
import type { AsyncTask } from "wasp/entities";
import { prisma } from "wasp/server";
import type { ConvertAnimationToVideoJob } from "wasp/server/jobs";
import { chromium } from "playwright";
import { pathToFileURL } from "url";
import { mkdir, readFile, readdir, rename } from "fs/promises";
import * as os from "os";
import * as path from "path";
import { getStorage } from "./storage";

export const AsyncTaskType = {
  AnimationToVideo: "media.animationToVideo",
} as const;

export const AsyncTaskStatus = {
  Queued: "queued",
  Running: "running",
  Succeeded: "succeeded",
  Failed: "failed",
} as const;

export type AnimationToVideoDetails = {
  progress: number;
  sourceFileName: string;
  sourceFilePath?: string;
  outputFilePath?: string;
  errorMessage?: string;
  durationMs?: number;
  attempts?: number;
};

export function asAnimationDetails(value: unknown): AnimationToVideoDetails {
  if (value === null || value === undefined || typeof value !== "object" || Array.isArray(value)) {
    return { progress: 0, sourceFileName: "" };
  }
  return value as AnimationToVideoDetails;
}

const RECORD_DURATION_MS = 5_000;

async function claimQueuedTask(taskId?: string): Promise<AsyncTask | null> {
  if (taskId) {
    const claimed = await prisma.asyncTask.updateMany({
      where: { id: taskId, type: AsyncTaskType.AnimationToVideo, status: AsyncTaskStatus.Queued },
      data: {
        status: AsyncTaskStatus.Running,
        startedAt: new Date(),
      },
    });
    if (claimed.count === 0) {
      return null;
    }
    return prisma.asyncTask.findUniqueOrThrow({ where: { id: taskId } });
  }

  const next = await prisma.asyncTask.findFirst({
    where: { type: AsyncTaskType.AnimationToVideo, status: AsyncTaskStatus.Queued },
    orderBy: { createdAt: "asc" },
  });
  if (!next) {
    return null;
  }

  const claimed = await prisma.asyncTask.updateMany({
    where: { id: next.id, status: AsyncTaskStatus.Queued },
    data: {
      status: AsyncTaskStatus.Running,
      startedAt: new Date(),
    },
  });
  if (claimed.count === 0) {
    return null;
  }
  return prisma.asyncTask.findUniqueOrThrow({ where: { id: next.id } });
}

async function updateDetails(task: AsyncTask, patch: Partial<AnimationToVideoDetails>): Promise<void> {
  const details = { ...asAnimationDetails(task.details), ...patch };
  await prisma.asyncTask.update({
    where: { id: task.id },
    data: { details: details as Prisma.InputJsonValue },
  });
  task.details = details as Prisma.JsonValue;
}

async function recordHtmlToWebm(sourceLocalPath: string, taskId: string): Promise<Buffer> {
  const videoDir = path.join(os.tmpdir(), "animation-to-video", taskId);
  await mkdir(videoDir, { recursive: true });

  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({
      viewport: { width: 1280, height: 720 },
      recordVideo: { dir: videoDir, size: { width: 1280, height: 720 } },
    });
    const page = await context.newPage();
    await page.goto(pathToFileURL(sourceLocalPath).href, { waitUntil: "load" });
    await page.waitForTimeout(RECORD_DURATION_MS);
    await context.close();

    const files = await readdir(videoDir);
    const webm = files.find((f) => f.endsWith(".webm"));
    if (!webm) {
      throw new Error("Playwright did not produce a WebM recording");
    }
    const recordedPath = path.join(videoDir, webm);
    const normalizedPath = path.join(videoDir, `${taskId}.webm`);
    if (recordedPath !== normalizedPath) {
      await rename(recordedPath, normalizedPath);
    }
    return readFile(normalizedPath);
  } finally {
    await browser.close();
  }
}

async function processTask(task: AsyncTask): Promise<void> {
  const started = Date.now();
  const details = asAnimationDetails(task.details);
  const attempts = (details.attempts ?? 0) + 1;
  await updateDetails(task, { progress: 30, attempts });

  try {
    if (!details.sourceFilePath) {
      throw new Error("Missing sourceFilePath on AsyncTask details");
    }

    const storage = getStorage();
    const sourceLocalPath = await storage.getReadableLocalPath({ path: details.sourceFilePath });
    await updateDetails(task, { progress: 50 });

    const videoBuffer = await recordHtmlToWebm(sourceLocalPath, task.id);
    await updateDetails(task, { progress: 80 });

    const put = await storage.put({
      key: `videos/${task.id}.webm`,
      body: videoBuffer,
      contentType: "video/webm",
      userId: task.userId,
    });

    const nextDetails: AnimationToVideoDetails = {
      ...asAnimationDetails(task.details),
      progress: 100,
      outputFilePath: put.path,
      durationMs: Date.now() - started,
      attempts,
    };

    await prisma.asyncTask.update({
      where: { id: task.id },
      data: {
        status: AsyncTaskStatus.Succeeded,
        finishedAt: new Date(),
        details: nextDetails as Prisma.InputJsonValue,
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown conversion error";
    const nextDetails: AnimationToVideoDetails = {
      ...asAnimationDetails(task.details),
      progress: details.progress,
      errorMessage: message,
      durationMs: Date.now() - started,
      attempts,
    };
    await prisma.asyncTask.update({
      where: { id: task.id },
      data: {
        status: AsyncTaskStatus.Failed,
        finishedAt: new Date(),
        details: nextDetails as Prisma.InputJsonValue,
      },
    });
    throw error;
  }
}

type JobArgs = { taskId?: string };

export const convertAnimationToVideoJob: ConvertAnimationToVideoJob<JobArgs, void> = async (
  args,
) => {
  const taskId = args?.taskId;
  const task = await claimQueuedTask(taskId);
  if (!task) {
    return;
  }
  await processTask(task);
};
