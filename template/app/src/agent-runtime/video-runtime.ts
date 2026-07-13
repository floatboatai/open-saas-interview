import { Prisma } from "@prisma/client";
import {
  createHash,
  createHmac,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import { createReadStream } from "node:fs";
import { HttpError, prisma } from "wasp/server";
import * as z from "zod";
import { upsertAlert } from "./alerts";
import {
  registerRunController,
  requestLocalRunCancellation,
  unregisterRunController,
} from "./cancellation";
import { getAgentRuntimeConfig } from "./config";
import type { AnimationVideoJobView } from "./contracts";
import { getUtcBudgetDate } from "./cost";
import { decryptText, encryptText, hashText } from "./crypto";
import { animationDraftSchema } from "./types";
import { PgBossAnimationVideoQueue } from "./video-queue";
import type { VideoRenderPhase } from "./video-renderer";
import { createConfiguredVideoRenderer } from "./video-renderer-factory";
import type { VideoObjectStore } from "./video-storage";
import { createConfiguredVideoObjectStore } from "./video-storage-factory";

const ACTIVE_VIDEO_STATUSES = [
  "QUEUED",
  "CAPTURING",
  "TRANSCODING",
  "UPLOADING",
] as const;
const TERMINAL_VIDEO_STATUSES = ["SUCCEEDED", "FAILED", "CANCELLED"] as const;
const LEASE_DURATION_MS = 15_000;

type AuthContext = { user?: { id: string; isAdmin: boolean } | null };

const createVideoSchema = z.object({
  runId: z.string().uuid(),
  durationSeconds: z.union([z.literal(3), z.literal(5), z.literal(10)]),
  resolution: z.enum(["HD_720", "FULL_HD_1080"]),
  idempotencyKey: z.string().uuid(),
});
const runIdSchema = z.object({ runId: z.string().uuid() });
const jobIdSchema = z.object({ jobId: z.string().uuid() });
const retryVideoSchema = jobIdSchema.extend({
  idempotencyKey: z.string().uuid(),
});
const VIDEO_DOWNLOAD_TOKEN_TTL_MS = 60_000;

/** Creates a quota-reserved video job from an immutable safe artifact snapshot. */
export async function createAnimationVideo(
  rawArgs: unknown,
  context: AuthContext,
): Promise<AnimationVideoJobView> {
  const user = requireUser(context.user);
  const input = createVideoSchema.parse(rawArgs);
  const artifact = await prisma.animationArtifact.findFirst({
    where: {
      runId: input.runId,
      run: { userId: user.id, status: "SUCCEEDED" },
    },
  });
  if (!artifact)
    throw new HttpError(404, "A retained successful artifact is required");
  const snapshot = animationDraftSchema.parse({
    title: artifact.title,
    html: artifact.html,
    css: artifact.css,
    javascript: artifact.javascript,
    explanation: artifact.explanation,
    warnings: artifact.warnings,
  });
  const snapshotJson = JSON.stringify(snapshot);
  if (hashText(snapshotJson) !== artifact.contentHash) {
    throw new HttpError(409, "The artifact hash does not match");
  }
  const job = await createVideoJob({
    userId: user.id,
    runId: input.runId,
    artifactId: artifact.id,
    snapshotJson,
    durationSeconds: input.durationSeconds,
    resolution: input.resolution,
    idempotencyKey: input.idempotencyKey,
  });
  await dispatchAnimationVideo(job.id);
  return toAnimationVideoJobView(job);
}

/** Returns all non-sensitive video export records for one owned animation. */
export async function getAnimationVideoJobs(
  rawArgs: unknown,
  context: AuthContext,
): Promise<AnimationVideoJobView[]> {
  const user = requireUser(context.user);
  const { runId } = runIdSchema.parse(rawArgs);
  const run = await prisma.agentRun.findFirst({
    where: { id: runId, userId: user.id },
    select: { id: true },
  });
  if (!run) throw new HttpError(404, "Agent Run not found");
  const jobs = await prisma.animationVideoJob.findMany({
    where: { userId: user.id, runId: run.id },
    include: { assets: true },
    orderBy: { createdAt: "desc" },
  });
  return jobs.map(toAnimationVideoJobView);
}

/** Requests cooperative cancellation and settles a still-queued reservation. */
export async function cancelAnimationVideo(
  rawArgs: unknown,
  context: AuthContext,
): Promise<void> {
  const user = requireUser(context.user);
  const { jobId } = jobIdSchema.parse(rawArgs);
  const job = await prisma.animationVideoJob.findFirst({
    where: { id: jobId, userId: user.id },
  });
  if (!job) throw new HttpError(404, "Video job not found");
  if (
    TERMINAL_VIDEO_STATUSES.includes(
      job.status as (typeof TERMINAL_VIDEO_STATUSES)[number],
    )
  ) {
    return;
  }
  await prisma.animationVideoJob.update({
    where: { id: job.id },
    data: {
      cancelRequestedAt: new Date(),
      ...(job.status === "QUEUED"
        ? {
            status: "CANCELLED",
            finishedAt: new Date(),
            leaseToken: null,
            leaseExpiresAt: null,
          }
        : {}),
    },
  });
  requestLocalRunCancellation(`video:${job.id}`);
  if (job.pgBossJobId)
    await new PgBossAnimationVideoQueue().cancel(job.pgBossJobId);
  if (job.status === "QUEUED") await settleVideoJob(job.id, 0);
}

/** Creates an immutable child job from a retained failed or cancelled snapshot. */
export async function retryAnimationVideo(
  rawArgs: unknown,
  context: AuthContext,
): Promise<AnimationVideoJobView> {
  const user = requireUser(context.user);
  const input = retryVideoSchema.parse(rawArgs);
  const parent = await prisma.animationVideoJob.findFirst({
    where: { id: input.jobId, userId: user.id },
  });
  if (!parent) throw new HttpError(404, "Video job not found");
  if (
    !(["FAILED", "CANCELLED"] as const).includes(
      parent.status as "FAILED" | "CANCELLED",
    )
  ) {
    throw new HttpError(
      409,
      "Only failed or cancelled video jobs can be retried",
    );
  }
  const snapshotJson = decryptVideoSnapshot(parent);
  const job = await createVideoJob({
    userId: user.id,
    runId: parent.runId,
    artifactId: parent.artifactId ?? undefined,
    parentJobId: parent.id,
    snapshotJson,
    durationSeconds: parent.durationSeconds as 3 | 5 | 10,
    resolution: parent.resolution,
    idempotencyKey: input.idempotencyKey,
  });
  await dispatchAnimationVideo(job.id);
  return toAnimationVideoJobView(job);
}

/** Deletes published objects early while preserving operational job metrics. */
export async function deleteAnimationVideo(
  rawArgs: unknown,
  context: AuthContext,
): Promise<void> {
  const user = requireUser(context.user);
  const { jobId } = jobIdSchema.parse(rawArgs);
  const job = await prisma.animationVideoJob.findFirst({
    where: { id: jobId, userId: user.id },
    include: { assets: true },
  });
  if (!job) throw new HttpError(404, "Video job not found");
  if (
    !TERMINAL_VIDEO_STATUSES.includes(
      job.status as (typeof TERMINAL_VIDEO_STATUSES)[number],
    )
  ) {
    throw new HttpError(409, "An active video job cannot be deleted");
  }
  if (job.deletedAt) return;
  const store = createConfiguredVideoObjectStore();
  for (const asset of job.assets) await store.delete(asset.storageKey);
  await prisma.$transaction([
    prisma.animationVideoAsset.deleteMany({ where: { jobId: job.id } }),
    prisma.animationVideoJob.update({
      where: { id: job.id },
      data: { deletedAt: new Date() },
    }),
  ]);
}

/** Authorizes an owner and returns a short-lived signed download URL. */
export async function createAnimationVideoDownloadUrl(
  rawArgs: unknown,
  context: AuthContext,
): Promise<{ url: string }> {
  const user = requireUser(context.user);
  const { assetId } = z.object({ assetId: z.string().uuid() }).parse(rawArgs);
  const asset = await prisma.animationVideoAsset.findFirst({
    where: {
      id: assetId,
      job: {
        userId: user.id,
        status: "SUCCEEDED",
        deletedAt: null,
        expiresAt: { gt: new Date() },
      },
    },
    select: { id: true },
  });
  if (!asset) throw new HttpError(404, "Video asset not found");
  const token = createAnimationVideoDownloadToken({
    assetId: asset.id,
    userId: user.id,
    expiresAt: Date.now() + VIDEO_DOWNLOAD_TOKEN_TTL_MS,
  });
  return {
    url: `/api/agent-runtime/videos/${
      asset.id
    }/download?token=${encodeURIComponent(token)}`,
  };
}

/** Dispatches a committed job while its database row acts as an outbox. */
export async function dispatchAnimationVideo(jobId: string): Promise<void> {
  try {
    const submitted = await new PgBossAnimationVideoQueue().enqueue(
      jobId,
      jobId,
    );
    await prisma.animationVideoJob.updateMany({
      where: { id: jobId, pgBossJobId: null, status: "QUEUED" },
      data: {
        pgBossJobId: submitted.jobId,
        dispatchAttempts: { increment: 1 },
        lastDispatchError: null,
      },
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Video queue dispatch failed";
    await prisma.animationVideoJob.update({
      where: { id: jobId },
      data: { dispatchAttempts: { increment: 1 }, lastDispatchError: message },
    });
    await upsertAlert(prisma, {
      dedupeKey: `video-dispatch:${jobId}`,
      type: "VIDEO_DISPATCH_FAILED",
      severity: "WARNING",
      title: "Video job could not be dispatched",
      details: { jobId, message },
    });
  }
}

/** Executes capture, transcode, publication, and exactly-once quota settlement. */
export async function executeAnimationVideo(jobId: string): Promise<void> {
  const leaseToken = randomUUID();
  const claimed = await claimVideoCapacity(jobId, leaseToken);
  if (!claimed) return;
  const controller = new AbortController();
  const controllerKey = `video:${jobId}`;
  registerRunController(controllerKey, controller);
  const heartbeat = startVideoHeartbeat(jobId, leaseToken);
  const store = createConfiguredVideoObjectStore();
  const publishedKeys: string[] = [];
  let rendered: Awaited<
    ReturnType<ReturnType<typeof createConfiguredVideoRenderer>["render"]>
  > | null = null;
  try {
    const job = await prisma.animationVideoJob.findUniqueOrThrow({
      where: { id: jobId },
    });
    const artifact = animationDraftSchema.parse(
      JSON.parse(decryptVideoSnapshot(job)),
    );
    rendered = await createConfiguredVideoRenderer().render({
      artifact,
      durationSeconds: job.durationSeconds as 3 | 5 | 10,
      resolution: job.resolution,
      signal: controller.signal,
      onProgress: async (phase, progress) =>
        updateVideoProgress(job.id, leaseToken, phase, progress),
    });
    await assertVideoNotCancelled(job.id, controller.signal);
    await updateVideoProgress(job.id, leaseToken, "UPLOADING", 80);
    const outputs = [
      {
        format: "WEBM" as const,
        path: rendered.webmPath,
        mimeType: "video/webm",
      },
      { format: "MP4" as const, path: rendered.mp4Path, mimeType: "video/mp4" },
    ];
    const assets: Array<{
      format: "MP4" | "WEBM";
      storageKey: string;
      mimeType: string;
      sizeBytes: number;
      contentHash: string;
    }> = [];
    for (const [index, output] of outputs.entries()) {
      await assertVideoNotCancelled(job.id, controller.signal);
      const key = `users/${job.userId}/jobs/${
        job.id
      }/animation.${output.format.toLowerCase()}`;
      const [published, contentHash] = await Promise.all([
        store.publish(output.path, key, output.mimeType),
        hashFile(output.path),
      ]);
      publishedKeys.push(published.key);
      assets.push({
        format: output.format,
        storageKey: published.key,
        mimeType: output.mimeType,
        sizeBytes: published.sizeBytes,
        contentHash,
      });
      await updateVideoProgress(
        job.id,
        leaseToken,
        "UPLOADING",
        index === 0 ? 88 : 95,
      );
    }
    await assertVideoNotCancelled(job.id, controller.signal);
    await prisma.$transaction(async (tx) => {
      const current = await tx.animationVideoJob.findUniqueOrThrow({
        where: { id: job.id },
      });
      if (current.cancelRequestedAt)
        throw new VideoRuntimeError("Video cancelled", "CANCELLED");
      await tx.animationVideoAsset.createMany({
        data: assets.map((asset) => ({ ...asset, jobId: job.id })),
      });
      const completed = await tx.animationVideoJob.update({
        where: { id: job.id },
        data: {
          status: "SUCCEEDED",
          progress: 100,
          actualDurationSeconds:
            rendered?.actualDurationSeconds ?? job.durationSeconds,
          finishedAt: new Date(),
          heartbeatAt: new Date(),
          leaseToken: null,
          leaseExpiresAt: null,
          errorCategory: null,
          errorMessage: null,
        },
      });
      await settleVideoBudget(
        tx,
        completed,
        completed.actualDurationSeconds,
        new Date(),
      );
    });
  } catch (error) {
    for (const key of publishedKeys)
      await store.delete(key).catch(() => undefined);
    await handleVideoFailure(jobId, normalizeVideoError(error));
  } finally {
    clearInterval(heartbeat);
    unregisterRunController(controllerKey);
    await rendered?.cleanup();
  }
}

/** Returns the private store only after owner authorization succeeds. */
export async function getOwnedVideoAssetDownload(
  assetId: string,
  userId: string,
): Promise<{
  asset: { format: "MP4" | "WEBM"; mimeType: string };
  target: Awaited<ReturnType<VideoObjectStore["getDownloadTarget"]>>;
}> {
  const asset = await prisma.animationVideoAsset.findFirst({
    where: {
      id: assetId,
      job: {
        userId,
        status: "SUCCEEDED",
        deletedAt: null,
        expiresAt: { gt: new Date() },
      },
    },
  });
  if (!asset) throw new HttpError(404, "Video asset not found");
  const target = await createConfiguredVideoObjectStore().getDownloadTarget(
    asset.storageKey,
  );
  return { asset: { format: asset.format, mimeType: asset.mimeType }, target };
}

/** Verifies a short-lived token and returns the owner bound into its signature. */
export function verifyAnimationVideoDownloadToken(
  expectedAssetId: string,
  token: string,
): string {
  try {
    const [encodedPayload, encodedSignature] = token.split(".");
    if (!encodedPayload || !encodedSignature) throw new Error("invalid token");
    const expectedSignature = signDownloadPayload(encodedPayload);
    const actual = Buffer.from(encodedSignature, "base64url");
    const expected = Buffer.from(expectedSignature, "base64url");
    if (
      actual.length !== expected.length ||
      !timingSafeEqual(actual, expected)
    ) {
      throw new Error("invalid signature");
    }
    const payload = z
      .object({
        assetId: z.string().uuid(),
        userId: z.string().uuid(),
        expiresAt: z.number().int().positive(),
      })
      .parse(
        JSON.parse(Buffer.from(encodedPayload, "base64url").toString("utf8")),
      );
    if (
      payload.assetId !== expectedAssetId ||
      payload.expiresAt <= Date.now()
    ) {
      throw new Error("expired or mismatched token");
    }
    return payload.userId;
  } catch {
    throw new HttpError(401, "Video download token is invalid or expired");
  }
}

/** Creates a tamper-evident token bound to one owner and asset. */
function createAnimationVideoDownloadToken(payload: {
  assetId: string;
  userId: string;
  expiresAt: number;
}): string {
  const encodedPayload = Buffer.from(JSON.stringify(payload), "utf8").toString(
    "base64url",
  );
  return `${encodedPayload}.${signDownloadPayload(encodedPayload)}`;
}

/** Signs one encoded download payload with the server encryption key. */
function signDownloadPayload(encodedPayload: string): string {
  return createHmac(
    "sha256",
    Buffer.from(getAgentRuntimeConfig().encryptionKey, "base64"),
  )
    .update(encodedPayload, "utf8")
    .digest("base64url");
}

/** Removes expired objects while preserving task and aggregate metrics. */
export async function purgeExpiredAnimationVideos(): Promise<void> {
  const jobs = await prisma.animationVideoJob.findMany({
    where: {
      expiresAt: { lt: new Date() },
      deletedAt: null,
      status: "SUCCEEDED",
    },
    include: { assets: true },
    take: 100,
  });
  const store = createConfiguredVideoObjectStore();
  for (const job of jobs) {
    try {
      for (const asset of job.assets) await store.delete(asset.storageKey);
      await prisma.$transaction([
        prisma.animationVideoAsset.deleteMany({ where: { jobId: job.id } }),
        prisma.animationVideoJob.update({
          where: { id: job.id },
          data: { deletedAt: new Date() },
        }),
      ]);
    } catch (error) {
      await upsertAlert(prisma, {
        dedupeKey: `video-retention:${job.id}`,
        type: "VIDEO_RETENTION_FAILED",
        severity: "WARNING",
        title: "Expired video objects could not be removed",
        details: { jobId: job.id, message: getErrorMessage(error) },
      });
    }
  }
}

/** Creates a job and its immutable seconds reservation under a user lock. */
async function createVideoJob(input: {
  userId: string;
  runId: string;
  artifactId?: string;
  parentJobId?: string;
  snapshotJson: string;
  durationSeconds: 3 | 5 | 10;
  resolution: "HD_720" | "FULL_HD_1080";
  idempotencyKey: string;
}) {
  const config = getAgentRuntimeConfig();
  const id = randomUUID();
  const encrypted = encryptText(
    input.snapshotJson,
    config.encryptionKey,
    config.encryptionKeyVersion,
    `video-job:${id}:artifact`,
  );
  return prisma.$transaction(
    async (tx) => {
      await lockUser(tx, input.userId);
      const existing = await tx.animationVideoJob.findUnique({
        where: {
          userId_idempotencyKey: {
            userId: input.userId,
            idempotencyKey: input.idempotencyKey,
          },
        },
        include: { assets: true },
      });
      if (existing) return existing;
      const active = await tx.animationVideoJob.findFirst({
        where: {
          userId: input.userId,
          status: { in: [...ACTIVE_VIDEO_STATUSES] },
        },
        select: { id: true },
      });
      if (active)
        throw new HttpError(409, "Another video export is already active");
      const committed = await getDailyVideoSeconds(
        tx,
        input.userId,
        new Date(),
      );
      if (committed + input.durationSeconds > config.videoDailySeconds) {
        throw new HttpError(
          402,
          "Daily video seconds quota has been exhausted",
        );
      }
      const job = await tx.animationVideoJob.create({
        data: {
          id,
          userId: input.userId,
          runId: input.runId,
          artifactId: input.artifactId,
          parentJobId: input.parentJobId,
          durationSeconds: input.durationSeconds,
          resolution: input.resolution,
          idempotencyKey: input.idempotencyKey,
          expiresAt: new Date(
            Date.now() + config.videoRetentionDays * 24 * 60 * 60 * 1_000,
          ),
          artifactSnapshotCiphertext: encrypted.ciphertext,
          artifactSnapshotIv: encrypted.iv,
          artifactSnapshotAuthTag: encrypted.authTag,
          artifactSnapshotKeyVersion: encrypted.keyVersion,
          artifactSnapshotHash: hashText(input.snapshotJson),
        },
        include: { assets: true },
      });
      await tx.videoUsageLedger.create({
        data: {
          userId: input.userId,
          jobId: job.id,
          type: "RESERVE",
          amountSeconds: input.durationSeconds,
          budgetDate: getUtcBudgetDate(new Date()),
          description: "Reserve requested video duration",
        },
      });
      return job;
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
  );
}

/** Atomically claims one global PostgreSQL-coordinated renderer lease. */
async function claimVideoCapacity(
  jobId: string,
  leaseToken: string,
): Promise<boolean> {
  const config = getAgentRuntimeConfig();
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`
      WITH capacity_lock AS MATERIALIZED (
        SELECT pg_advisory_xact_lock(2147483001)
      )
      SELECT 1::int AS acquired FROM capacity_lock
    `;
    const job = await tx.animationVideoJob.findUnique({ where: { id: jobId } });
    if (!job || job.status !== "QUEUED" || job.cancelRequestedAt) return false;
    const activeLeases = await tx.animationVideoJob.count({
      where: {
        status: { in: ["CAPTURING", "TRANSCODING", "UPLOADING"] },
        leaseExpiresAt: { gt: new Date() },
      },
    });
    if (activeLeases >= config.videoGlobalConcurrency) {
      await tx.animationVideoJob.update({
        where: { id: job.id },
        data: {
          pgBossJobId: null,
          lastDispatchError: "Waiting for renderer capacity",
        },
      });
      return false;
    }
    const claimed = await tx.animationVideoJob.updateMany({
      where: { id: job.id, status: "QUEUED", cancelRequestedAt: null },
      data: {
        status: "CAPTURING",
        startedAt: job.startedAt ?? new Date(),
        heartbeatAt: new Date(),
        leaseToken,
        leaseExpiresAt: new Date(Date.now() + LEASE_DURATION_MS),
        attemptCount: { increment: 1 },
        errorCategory: null,
        errorMessage: null,
      },
    });
    return claimed.count === 1;
  });
}

/** Persists monotonic phase progress only for the current worker lease. */
async function updateVideoProgress(
  jobId: string,
  leaseToken: string,
  phase: VideoRenderPhase | "UPLOADING",
  progress: number,
): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const job = await tx.animationVideoJob.findFirst({
      where: { id: jobId, leaseToken },
    });
    if (!job)
      throw new VideoRuntimeError(
        "Video worker lease was lost",
        "INFRASTRUCTURE",
      );
    if (job.cancelRequestedAt)
      throw new VideoRuntimeError("Video cancelled", "CANCELLED");
    await tx.animationVideoJob.update({
      where: { id: job.id },
      data: {
        status: phase,
        progress: Math.max(job.progress, Math.min(100, progress)),
        heartbeatAt: new Date(),
        leaseExpiresAt: new Date(Date.now() + LEASE_DURATION_MS),
      },
    });
  });
}

/** Extends the worker lease every second during slow browser and ffmpeg calls. */
function startVideoHeartbeat(
  jobId: string,
  leaseToken: string,
): NodeJS.Timeout {
  const timer = setInterval(() => {
    void prisma.animationVideoJob.updateMany({
      where: { id: jobId, leaseToken },
      data: {
        heartbeatAt: new Date(),
        leaseExpiresAt: new Date(Date.now() + LEASE_DURATION_MS),
      },
    });
  }, 1_000);
  timer.unref();
  return timer;
}

/** Requeues one infrastructure failure once, otherwise enters a terminal state. */
async function handleVideoFailure(
  jobId: string,
  error: VideoRuntimeError,
): Promise<void> {
  const job = await prisma.animationVideoJob.findUniqueOrThrow({
    where: { id: jobId },
  });
  if (
    error.category === "INFRASTRUCTURE" &&
    job.attemptCount < 2 &&
    !job.cancelRequestedAt
  ) {
    await prisma.animationVideoJob.update({
      where: { id: job.id },
      data: {
        status: "QUEUED",
        pgBossJobId: null,
        leaseToken: null,
        leaseExpiresAt: null,
        errorCategory: error.category,
        errorMessage: error.message.slice(0, 2_000),
      },
    });
    await upsertAlert(prisma, {
      dedupeKey: `video-auto-retry:${job.id}`,
      type: "VIDEO_AUTOMATIC_RETRY",
      severity: "WARNING",
      title: "Video job was requeued after an infrastructure failure",
      details: {
        jobId: job.id,
        attemptCount: job.attemptCount,
        message: error.message,
      },
    });
    return;
  }
  const status =
    error.category === "CANCELLED" || job.cancelRequestedAt
      ? "CANCELLED"
      : "FAILED";
  await prisma.$transaction(async (tx) => {
    const failed = await tx.animationVideoJob.update({
      where: { id: job.id },
      data: {
        status,
        finishedAt: new Date(),
        leaseToken: null,
        leaseExpiresAt: null,
        errorCategory: error.category,
        errorMessage: error.message.slice(0, 2_000),
      },
    });
    await settleVideoBudget(tx, failed, 0, new Date());
  });
  if (status === "FAILED") {
    await upsertAlert(prisma, {
      dedupeKey: `video-failed:${job.id}`,
      type: "VIDEO_JOB_FAILED",
      severity: "WARNING",
      title: "Video export failed",
      details: {
        jobId: job.id,
        category: error.category,
        message: error.message,
      },
    });
  }
}

/** Settles actual seconds and releases the original reservation once. */
async function settleVideoBudget(
  tx: Prisma.TransactionClient,
  job: { id: string; userId: string; durationSeconds: number },
  actualSeconds: number,
  now: Date,
): Promise<void> {
  const existing = await tx.videoUsageLedger.findUnique({
    where: { jobId_type: { jobId: job.id, type: "SETTLE" } },
    select: { id: true },
  });
  if (existing) return;
  await tx.videoUsageLedger.createMany({
    data: [
      {
        userId: job.userId,
        jobId: job.id,
        type: "SETTLE",
        amountSeconds: actualSeconds,
        budgetDate: getUtcBudgetDate(now),
        description: "Settle actual video duration",
      },
      {
        userId: job.userId,
        jobId: job.id,
        type: "RELEASE",
        amountSeconds: -job.durationSeconds,
        budgetDate: getUtcBudgetDate(now),
        description: "Release requested video duration",
      },
    ],
  });
}

/** Settles a queued cancellation outside the worker transaction. */
async function settleVideoJob(
  jobId: string,
  actualSeconds: number,
): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const job = await tx.animationVideoJob.findUniqueOrThrow({
      where: { id: jobId },
    });
    await settleVideoBudget(tx, job, actualSeconds, new Date());
  });
}

/** Returns signed daily video usage including outstanding reservations. */
async function getDailyVideoSeconds(
  tx: Prisma.TransactionClient,
  userId: string,
  now: Date,
): Promise<number> {
  const budgetDate = getUtcBudgetDate(now);
  const next = new Date(budgetDate.getTime() + 24 * 60 * 60 * 1_000);
  const aggregate = await tx.videoUsageLedger.aggregate({
    where: { userId, budgetDate: { gte: budgetDate, lt: next } },
    _sum: { amountSeconds: true },
  });
  return aggregate._sum.amountSeconds ?? 0;
}

/** Decrypts and verifies the immutable artifact snapshot for a video job. */
function decryptVideoSnapshot(job: {
  id: string;
  artifactSnapshotCiphertext: string | null;
  artifactSnapshotIv: string | null;
  artifactSnapshotAuthTag: string | null;
  artifactSnapshotKeyVersion: number | null;
  artifactSnapshotHash: string | null;
}): string {
  if (
    !job.artifactSnapshotCiphertext ||
    !job.artifactSnapshotIv ||
    !job.artifactSnapshotAuthTag ||
    !job.artifactSnapshotKeyVersion ||
    !job.artifactSnapshotHash
  ) {
    throw new VideoRuntimeError(
      "Video artifact snapshot is unavailable",
      "INFRASTRUCTURE",
    );
  }
  const value = decryptText(
    {
      ciphertext: job.artifactSnapshotCiphertext,
      iv: job.artifactSnapshotIv,
      authTag: job.artifactSnapshotAuthTag,
      keyVersion: job.artifactSnapshotKeyVersion,
    },
    getAgentRuntimeConfig().encryptionKey,
    `video-job:${job.id}:artifact`,
  );
  if (hashText(value) !== job.artifactSnapshotHash) {
    throw new VideoRuntimeError(
      "Video artifact snapshot hash does not match",
      "INFRASTRUCTURE",
    );
  }
  return value;
}

/** Verifies persisted and in-process cancellation before irreversible work. */
async function assertVideoNotCancelled(
  jobId: string,
  signal: AbortSignal,
): Promise<void> {
  const job = await prisma.animationVideoJob.findUnique({
    where: { id: jobId },
    select: { cancelRequestedAt: true },
  });
  if (signal.aborted || job?.cancelRequestedAt) {
    throw new VideoRuntimeError("Video cancelled", "CANCELLED");
  }
}

/** Computes SHA-256 without loading a potentially large video into memory. */
async function hashFile(path: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash("sha256");
    const stream = createReadStream(path);
    stream.on("error", reject);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("end", () => resolve(hash.digest("hex")));
  });
}

/** Serializes per-user quota and active-job checks. */
async function lockUser(
  tx: Prisma.TransactionClient,
  userId: string,
): Promise<void> {
  await tx.$queryRaw`
    WITH user_lock AS MATERIALIZED (
      SELECT pg_advisory_xact_lock(hashtext(${userId}))
    )
    SELECT 1::int AS acquired FROM user_lock
  `;
}

/** Maps internal storage details to an owner-safe API view. */
function toAnimationVideoJobView(job: {
  id: string;
  parentJobId: string | null;
  status: AnimationVideoJobView["status"];
  progress: number;
  durationSeconds: number;
  actualDurationSeconds: number;
  resolution: AnimationVideoJobView["resolution"];
  fps: number;
  errorCategory: string | null;
  errorMessage: string | null;
  createdAt: Date;
  startedAt: Date | null;
  finishedAt: Date | null;
  expiresAt: Date;
  deletedAt: Date | null;
  assets: Array<{
    id: string;
    format: "MP4" | "WEBM";
    mimeType: string;
    sizeBytes: number;
    contentHash: string;
  }>;
}): AnimationVideoJobView {
  return {
    id: job.id,
    parentJobId: job.parentJobId,
    status: job.status,
    progress: job.progress,
    durationSeconds: job.durationSeconds,
    actualDurationSeconds: job.actualDurationSeconds,
    resolution: job.resolution,
    fps: job.fps,
    errorCategory: job.errorCategory,
    errorMessage: job.errorMessage,
    createdAt: job.createdAt,
    startedAt: job.startedAt,
    finishedAt: job.finishedAt,
    expiresAt: job.expiresAt,
    deletedAt: job.deletedAt,
    assets: job.assets.map((asset) => ({
      id: asset.id,
      format: asset.format,
      mimeType: asset.mimeType,
      sizeBytes: asset.sizeBytes,
      contentHash: asset.contentHash,
    })),
  };
}

/** Classifies video failures for retry and alert policy. */
class VideoRuntimeError extends Error {
  constructor(
    message: string,
    readonly category: "INFRASTRUCTURE" | "CANCELLED" | "OUTPUT",
  ) {
    super(message);
    this.name = "VideoRuntimeError";
  }
}

/** Normalizes browser, ffmpeg, storage, and cancellation failures. */
function normalizeVideoError(error: unknown): VideoRuntimeError {
  if (error instanceof VideoRuntimeError) return error;
  if (error instanceof DOMException && error.name === "AbortError") {
    return new VideoRuntimeError("Video cancelled", "CANCELLED");
  }
  return new VideoRuntimeError(getErrorMessage(error), "INFRASTRUCTURE");
}

/** Requires an authenticated operation context. */
function requireUser<
  T extends { id: string; isAdmin: boolean } | null | undefined,
>(user: T): NonNullable<T> {
  if (!user) throw new HttpError(401, "Authentication is required");
  return user as NonNullable<T>;
}

/** Converts unknown failures into stable operator-facing text. */
function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Unknown video failure";
}
