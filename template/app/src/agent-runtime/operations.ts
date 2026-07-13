import { Prisma } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { HttpError, prisma } from "wasp/server";
import type {
  AcknowledgeAgentAlert,
  CancelAgentRun,
  DeleteAnimationArtifact,
  GetAdminAgentRun,
  GetAdminAgentRuns,
  GetAgentAlerts,
  GetAgentMetrics,
  GetAgentRun,
  GetAgentRunThread,
  GetMyAgentRuns,
  RetryAgentRun,
  RevealAgentRunSensitiveContent,
  ReviseAgentRun,
  SubmitAnimationAgentRun,
} from "wasp/server/operations";
import * as z from "zod";
import { upsertAlert } from "./alerts";
import { createLedgerEntry, getDailyCommittedCostMicros } from "./budget";
import { requestLocalRunCancellation } from "./cancellation";
import { getAgentRuntimeConfig } from "./config";
import type {
  AdminAgentRunDetail,
  AdminAgentWorkloads,
  AgentAlertView,
  AgentMetrics,
  AgentRunDetail,
  AgentRunSummary,
  AgentRunThread,
} from "./contracts";
import { decryptText, encryptText, hashText } from "./crypto";
import {
  calculateP95DurationMs,
  calculateRunSuccessRatePercent,
} from "./metrics";
import { PgBossAgentJobQueue } from "./queue";
import { animationDraftSchema, type AnimationDraft } from "./types";
import { toAgentRunDetail, toAgentRunSummary } from "./views";

const ACTIVE_RUN_STATUSES = [
  "QUEUED",
  "RUNNING",
  "VALIDATING",
  "REPAIRING",
] as const;

const submitRunSchema = z.object({
  prompt: z.string().trim().min(1).max(8_000),
  optimizePrompt: z.boolean().default(true),
  idempotencyKey: z.string().uuid(),
});
const reviseRunSchema = z.object({
  runId: z.string().uuid(),
  instruction: z.string().trim().min(1).max(4_000),
  optimizePrompt: z.boolean().default(true),
  idempotencyKey: z.string().uuid(),
});
const threadQuerySchema = z.object({
  runId: z.string().uuid(),
  cursor: z.string().uuid().optional(),
  take: z.number().int().min(1).max(100).default(50),
});

const runIdSchema = z.object({ runId: z.string().uuid() });
const cancelRunSchema = runIdSchema.extend({
  reason: z.string().trim().min(3).max(500).optional(),
});
const retryRunSchema = cancelRunSchema.extend({
  idempotencyKey: z.string().uuid(),
});
const adminRunListSchema = z.object({
  status: z
    .enum([
      "QUEUED",
      "RUNNING",
      "VALIDATING",
      "REPAIRING",
      "SUCCEEDED",
      "FAILED",
      "CANCELLED",
    ])
    .optional(),
  userId: z.string().uuid().optional(),
  mode: z.enum(["GENERATE", "REVISE"]).optional(),
  threadId: z.string().uuid().optional(),
  take: z.number().int().min(1).max(100).default(50),
});
const acknowledgeAlertSchema = z.object({ alertId: z.string().uuid() });
const revealSensitiveSchema = runIdSchema.extend({
  reason: z.string().trim().min(10).max(1_000),
  requestId: z.string().uuid(),
});
const revealPromptDraftSchema = z.object({
  draftId: z.string().uuid(),
  reason: z.string().trim().min(10).max(1_000),
  requestId: z.string().uuid(),
});

type SubmitRunInput = z.infer<typeof submitRunSchema>;

/** Captures all inputs required to create an immutable run version. */
type CreateRunInput = SubmitRunInput & {
  userId: string;
  mode?: "GENERATE" | "REVISE";
  threadId?: string;
  parentRunId?: string;
  revisionSourceRunId?: string;
  revisionBase?: AnimationDraft;
  approvedPrompt?: string;
  promptDraftId?: string;
  approvedPromptVersionId?: string;
  approveDraftId?: string;
};

/** Creates a durable run, reserves budget, and dispatches it after commit. */
export const submitAnimationAgentRun: SubmitAnimationAgentRun<
  SubmitRunInput,
  AgentRunSummary
> = async (rawArgs, context) => {
  const user = requireUser(context.user);
  const input = submitRunSchema.parse(rawArgs);
  const run = await createAgentRun({
    ...input,
    userId: user.id,
    mode: "GENERATE",
  });
  await dispatchAgentRun(run.id);
  return toAgentRunSummary(run);
};

/** Creates an immutable revision from an owned successful artifact. */
export const reviseAgentRun: ReviseAgentRun<
  z.infer<typeof reviseRunSchema>,
  AgentRunSummary
> = async (rawArgs, context) => {
  const user = requireUser(context.user);
  const input = reviseRunSchema.parse(rawArgs);
  const run = await createAgentRun({
    prompt: input.instruction,
    optimizePrompt: input.optimizePrompt,
    idempotencyKey: input.idempotencyKey,
    userId: user.id,
    mode: "REVISE",
    revisionSourceRunId: input.runId,
  });
  await dispatchAgentRun(run.id);
  return toAgentRunSummary(run);
};

/** Lists the authenticated user's runs without returning encrypted content. */
export const getMyAgentRuns: GetMyAgentRuns<void, AgentRunSummary[]> = async (
  _args,
  context,
) => {
  const user = requireUser(context.user);
  const runs = await context.entities.AgentRun.findMany({
    where: { userId: user.id },
    include: { artifact: true },
    orderBy: { createdAt: "desc" },
    take: 50,
  });
  return runs.map(toAgentRunSummary);
};

/** Returns one owned run with decrypted prompts and validated artifact code. */
export const getAgentRun: GetAgentRun<
  z.infer<typeof runIdSchema>,
  AgentRunDetail
> = async (rawArgs, context) => {
  const user = requireUser(context.user);
  const { runId } = runIdSchema.parse(rawArgs);
  const run = await context.entities.AgentRun.findFirst({
    where: { id: runId, userId: user.id },
    include: {
      steps: { orderBy: { sequence: "asc" } },
      invocations: { orderBy: { createdAt: "asc" } },
      artifact: true,
    },
  });
  if (!run) throw new HttpError(404, "Agent Run not found");
  return toAgentRunDetail(run, getAgentRuntimeConfig().encryptionKey, true);
};

/** Lists the owned versions and parent links for one animation thread. */
export const getAgentRunThread: GetAgentRunThread<
  z.infer<typeof threadQuerySchema>,
  AgentRunThread
> = async (rawArgs, context) => {
  const user = requireUser(context.user);
  const input = threadQuerySchema.parse(rawArgs);
  const source = await context.entities.AgentRun.findFirst({
    where: { id: input.runId, userId: user.id },
    select: { threadId: true },
  });
  if (!source) throw new HttpError(404, "Agent Run not found");
  const runs = await context.entities.AgentRun.findMany({
    where: { userId: user.id, threadId: source.threadId },
    include: { artifact: true },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: input.take + 1,
    ...(input.cursor ? { cursor: { id: input.cursor }, skip: 1 } : {}),
  });
  const hasNextPage = runs.length > input.take;
  const items = runs.slice(0, input.take);
  return {
    items: items.map(toAgentRunSummary),
    nextCursor: hasNextPage ? (items.at(-1)?.id ?? null) : null,
  };
};

/** Requests cooperative cancellation after enforcing owner or admin access. */
export const cancelAgentRun: CancelAgentRun<
  z.infer<typeof cancelRunSchema>,
  AgentRunSummary
> = async (rawArgs, context) => {
  const user = requireUser(context.user);
  const input = cancelRunSchema.parse(rawArgs);
  const run = await requireAccessibleRun(input.runId, user.id, user.isAdmin);
  if (user.isAdmin && run.userId !== user.id) {
    requireAdminReason(input.reason);
    await writeAdminAudit(user.id, "CANCEL_AGENT_RUN", run.id, input.reason!);
  }
  const updated = await prisma.agentRun.update({
    where: { id: run.id },
    data: {
      cancelRequestedAt: new Date(),
      ...(run.status === "QUEUED"
        ? { status: "CANCELLED", finishedAt: new Date() }
        : {}),
    },
    include: { artifact: true },
  });
  requestLocalRunCancellation(run.id);
  if (run.pgBossJobId) {
    await new PgBossAgentJobQueue().cancel(run.pgBossJobId);
  }
  if (run.status === "QUEUED") await settleCancelledRun(run.id);
  return toAgentRunSummary(updated);
};

/** Creates an immutable child run from a terminal run's retained prompt. */
export const retryAgentRun: RetryAgentRun<
  z.infer<typeof retryRunSchema>,
  AgentRunSummary
> = async (rawArgs, context) => {
  const user = requireUser(context.user);
  const input = retryRunSchema.parse(rawArgs);
  const source = await requireAccessibleRun(input.runId, user.id, user.isAdmin);
  if (!source.finishedAt)
    throw new HttpError(409, "Only terminal runs can be retried");
  if (user.isAdmin && source.userId !== user.id) {
    requireAdminReason(input.reason);
    await writeAdminAudit(user.id, "RETRY_AGENT_RUN", source.id, input.reason!);
  }
  const prompt = decryptStoredPrompt(source);
  const approvedPrompt = decryptStoredApprovedPrompt(source);
  const run = await createAgentRun({
    prompt,
    approvedPrompt,
    optimizePrompt: approvedPrompt ? false : source.optimizePrompt,
    idempotencyKey: input.idempotencyKey,
    userId: source.userId,
    parentRunId: source.id,
    mode: source.mode,
    threadId: source.threadId,
    revisionBase:
      source.mode === "REVISE" ? decryptRevisionBase(source) : undefined,
    promptDraftId: source.promptDraftId ?? undefined,
    approvedPromptVersionId: source.approvedPromptVersionId ?? undefined,
  });
  await dispatchAgentRun(run.id);
  return toAgentRunSummary(run);
};

/** Deletes only the owned validated artifact while preserving operational history. */
export const deleteAnimationArtifact: DeleteAnimationArtifact<
  z.infer<typeof runIdSchema>,
  void
> = async (rawArgs, context) => {
  const user = requireUser(context.user);
  const { runId } = runIdSchema.parse(rawArgs);
  const run = await prisma.agentRun.findFirst({
    where: { id: runId, userId: user.id },
  });
  if (!run) throw new HttpError(404, "Agent Run not found");
  await prisma.animationArtifact.deleteMany({ where: { runId } });
};

/** Lists runs for the admin monitor with optional status and user filters. */
export const getAdminAgentRuns: GetAdminAgentRuns<
  z.infer<typeof adminRunListSchema>,
  AgentRunSummary[]
> = async (rawArgs, context) => {
  requireAdmin(context.user);
  const input = adminRunListSchema.parse(rawArgs);
  const runs = await context.entities.AgentRun.findMany({
    where: {
      status: input.status,
      userId: input.userId,
      mode: input.mode,
      threadId: input.threadId,
    },
    include: { artifact: true },
    orderBy: { createdAt: "desc" },
    take: input.take,
  });
  return runs.map(toAgentRunSummary);
};

/** Returns an admin run detail while keeping encrypted content hidden. */
export const getAdminAgentRun: GetAdminAgentRun<
  z.infer<typeof runIdSchema>,
  AdminAgentRunDetail
> = async (rawArgs, context) => {
  requireAdmin(context.user);
  const { runId } = runIdSchema.parse(rawArgs);
  const run = await context.entities.AgentRun.findUnique({
    where: { id: runId },
    include: {
      steps: { orderBy: { sequence: "asc" } },
      invocations: { orderBy: { createdAt: "asc" } },
      artifact: true,
    },
  });
  if (!run) throw new HttpError(404, "Agent Run not found");
  const threadVersions = await context.entities.AgentRun.findMany({
    where: { threadId: run.threadId },
    include: { artifact: true },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  return {
    ...toAgentRunDetail(run, getAgentRuntimeConfig().encryptionKey, false),
    threadVersions: threadVersions.map(toAgentRunSummary),
  };
};

/** Aggregates recent runtime health for the admin dashboard. */
export const getAgentMetrics: GetAgentMetrics<void, AgentMetrics> = async (
  _args,
  context,
) => {
  requireAdmin(context.user);
  const since = new Date(Date.now() - 24 * 60 * 60 * 1_000);
  const [runs, invocations, queuedRuns, openAlerts] = await Promise.all([
    prisma.agentRun.findMany({
      where: { createdAt: { gte: since } },
      select: { status: true, createdAt: true, finishedAt: true },
    }),
    prisma.aiInvocation.findMany({
      where: { createdAt: { gte: since } },
      select: {
        durationMs: true,
        inputTokens: true,
        outputTokens: true,
        costMicros: true,
        attempt: true,
      },
    }),
    prisma.agentRun.count({ where: { status: "QUEUED" } }),
    prisma.alert.count({ where: { acknowledgedAt: null } }),
  ]);
  const succeededRuns = runs.filter((run) => run.status === "SUCCEEDED").length;
  const failedRuns = runs.filter((run) => run.status === "FAILED").length;
  const retriedInvocations = invocations.filter(
    (item) => item.attempt > 1,
  ).length;
  return {
    totalRuns: runs.length,
    succeededRuns,
    failedRuns,
    successRatePercent: calculateRunSuccessRatePercent(
      runs.map((run) => run.status),
    ),
    p95DurationMs: calculateP95DurationMs(
      invocations.map((item) => item.durationMs),
    ),
    totalInputTokens: invocations.reduce(
      (sum, item) => sum + (item.inputTokens ?? 0),
      0,
    ),
    totalOutputTokens: invocations.reduce(
      (sum, item) => sum + (item.outputTokens ?? 0),
      0,
    ),
    totalCostMicros: invocations.reduce(
      (sum, item) => sum + item.costMicros,
      0,
    ),
    retryRatePercent: invocations.length
      ? Math.round((retriedInvocations / invocations.length) * 100)
      : 0,
    queuedRuns,
    openAlerts,
  };
};

/** Lists deduplicated runtime alerts for administrators. */
export const getAgentAlerts: GetAgentAlerts<void, AgentAlertView[]> = async (
  _args,
  context,
) => {
  requireAdmin(context.user);
  const alerts = await context.entities.Alert.findMany({
    orderBy: { lastSeenAt: "desc" },
    take: 100,
  });
  return alerts.map((alert) => ({
    id: alert.id,
    type: alert.type,
    severity: alert.severity,
    title: alert.title,
    details: alert.details as import("./contracts").SerializableJson | null,
    occurrenceCount: alert.occurrenceCount,
    runId: alert.runId,
    invocationId: alert.invocationId,
    lastSeenAt: alert.lastSeenAt,
    acknowledgedAt: alert.acknowledgedAt,
  }));
};

/** Returns administrator-only Prompt and video workload metadata. */
export async function getAdminAgentWorkloads(
  _args: unknown,
  context: { user?: { id: string; isAdmin: boolean } | null },
): Promise<AdminAgentWorkloads> {
  requireAdmin(context.user);
  const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1_000);
  const [promptJobs, videoJobs] = await Promise.all([
    prisma.promptOptimizationJob.findMany({
      where: { createdAt: { gte: cutoff } },
      include: { draft: { select: { mode: true } } },
      orderBy: { createdAt: "desc" },
      take: 100,
    }),
    prisma.animationVideoJob.findMany({
      where: { createdAt: { gte: cutoff } },
      include: { assets: { select: { sizeBytes: true } } },
      orderBy: { createdAt: "desc" },
      take: 100,
    }),
  ]);
  const successfulVideos = videoJobs.filter(
    (job) => job.status === "SUCCEEDED",
  );
  const terminalVideos = videoJobs.filter((job) =>
    ["SUCCEEDED", "FAILED", "CANCELLED"].includes(job.status),
  );
  const videoDurations = successfulVideos
    .map((job) =>
      job.startedAt && job.finishedAt
        ? job.finishedAt.getTime() - job.startedAt.getTime()
        : null,
    )
    .filter((value): value is number => value !== null);
  return {
    promptJobs: promptJobs.map((job) => ({
      id: job.id,
      draftId: job.draftId,
      userId: job.userId,
      mode: job.draft.mode,
      status: job.status,
      attemptCount: job.attemptCount,
      actualCostMicros: job.actualCostMicros,
      errorCategory: job.errorCategory,
      createdAt: job.createdAt,
      finishedAt: job.finishedAt,
    })),
    videoJobs: videoJobs.map((job) => ({
      id: job.id,
      runId: job.runId,
      userId: job.userId,
      status: job.status,
      progress: job.progress,
      durationSeconds: job.durationSeconds,
      resolution: job.resolution,
      attemptCount: job.attemptCount,
      storageBytes: job.assets.reduce((sum, asset) => sum + asset.sizeBytes, 0),
      errorCategory: job.errorCategory,
      createdAt: job.createdAt,
      finishedAt: job.finishedAt,
    })),
    promptQueued: promptJobs.filter((job) => job.status === "QUEUED").length,
    promptActive: promptJobs.filter((job) => job.status === "RUNNING").length,
    videoQueued: videoJobs.filter((job) => job.status === "QUEUED").length,
    videoActive: videoJobs.filter((job) =>
      ["CAPTURING", "TRANSCODING", "UPLOADING"].includes(job.status),
    ).length,
    videoSuccessRatePercent: terminalVideos.length
      ? Math.round((successfulVideos.length / terminalVideos.length) * 100)
      : 0,
    videoP95DurationMs: calculateP95DurationMs(videoDurations),
    videoStorageBytes: videoJobs.reduce(
      (total, job) =>
        total + job.assets.reduce((sum, asset) => sum + asset.sizeBytes, 0),
      0,
    ),
  };
}

/** Decrypts one Prompt Draft only after writing an administrator audit record. */
export async function revealPromptDraftSensitiveContent(
  rawArgs: unknown,
  context: { user?: { id: string; isAdmin: boolean } | null },
): Promise<{
  draftId: string;
  versions: Array<{ id: string; source: string; content: string | null }>;
}> {
  const admin = requireAdmin(context.user);
  const input = revealPromptDraftSchema.parse(rawArgs);
  const draft = await prisma.promptDraft.findUnique({
    where: { id: input.draftId },
    include: { versions: { orderBy: { sequence: "asc" } } },
  });
  if (!draft) throw new HttpError(404, "Prompt Draft not found");
  await writeAdminAudit(
    admin.id,
    "REVEAL_PROMPT_DRAFT_CONTENT",
    draft.id,
    input.reason,
    input.requestId,
    "PromptDraft",
  );
  const encryptionKey = getAgentRuntimeConfig().encryptionKey;
  return {
    draftId: draft.id,
    versions: draft.versions.map((version) => ({
      id: version.id,
      source: version.source,
      content:
        version.contentCiphertext &&
        version.contentIv &&
        version.contentAuthTag &&
        version.contentKeyVersion
          ? decryptText(
              {
                ciphertext: version.contentCiphertext,
                iv: version.contentIv,
                authTag: version.contentAuthTag,
                keyVersion: version.contentKeyVersion,
              },
              encryptionKey,
              `prompt-draft:${draft.id}:version:${version.id}`,
            )
          : null,
    })),
  };
}

/** Acknowledges one alert and records the responsible administrator. */
export const acknowledgeAgentAlert: AcknowledgeAgentAlert<
  z.infer<typeof acknowledgeAlertSchema>,
  void
> = async (rawArgs, context) => {
  const admin = requireAdmin(context.user);
  const { alertId } = acknowledgeAlertSchema.parse(rawArgs);
  await prisma.alert.update({
    where: { id: alertId },
    data: { acknowledgedAt: new Date(), acknowledgedById: admin.id },
  });
  await writeAdminAudit(
    admin.id,
    "ACKNOWLEDGE_AGENT_ALERT",
    alertId,
    "Alert acknowledged",
  );
};

/** Decrypts a run's retained sensitive content after writing an admin audit event. */
export const revealAgentRunSensitiveContent: RevealAgentRunSensitiveContent<
  z.infer<typeof revealSensitiveSchema>,
  {
    originalPrompt: string | null;
    optimizedPrompt: string | null;
    responses: Array<{ invocationId: string; response: string }>;
  }
> = async (rawArgs, context) => {
  const admin = requireAdmin(context.user);
  const input = revealSensitiveSchema.parse(rawArgs);
  const run = await prisma.agentRun.findUnique({
    where: { id: input.runId },
    include: { invocations: { orderBy: { createdAt: "asc" } } },
  });
  if (!run) throw new HttpError(404, "Agent Run not found");
  await writeAdminAudit(
    admin.id,
    "REVEAL_AGENT_CONTENT",
    run.id,
    input.reason,
    input.requestId,
  );
  const config = getAgentRuntimeConfig();
  return {
    originalPrompt: decryptOptionalRunField(
      run,
      "prompt",
      config.encryptionKey,
    ),
    optimizedPrompt: decryptOptionalRunField(
      run,
      "optimized-prompt",
      config.encryptionKey,
    ),
    responses: run.invocations.flatMap((invocation) => {
      if (
        !invocation.responseCiphertext ||
        !invocation.responseIv ||
        !invocation.responseAuthTag ||
        !invocation.responseKeyVersion
      )
        return [];
      return [
        {
          invocationId: invocation.id,
          response: decryptText(
            {
              ciphertext: invocation.responseCiphertext,
              iv: invocation.responseIv,
              authTag: invocation.responseAuthTag,
              keyVersion: invocation.responseKeyVersion,
            },
            config.encryptionKey,
            `invocation:${invocation.id}:response`,
          ),
        },
      ];
    }),
  };
};

/** Creates one run under a per-user advisory lock and serializable transaction. */
export async function createAgentRun(
  input: CreateRunInput,
): Promise<Prisma.AgentRunGetPayload<{ include: { artifact: true } }>> {
  const config = getAgentRuntimeConfig();
  const now = new Date();
  const runId = randomUUID();
  const promptHash = hashText(input.prompt);
  const encryptedPrompt = encryptText(
    input.prompt,
    config.encryptionKey,
    config.encryptionKeyVersion,
    `run:${runId}:prompt`,
  );
  const encryptedApprovedPrompt = input.approvedPrompt
    ? encryptText(
        input.approvedPrompt,
        config.encryptionKey,
        config.encryptionKeyVersion,
        `run:${runId}:approved-prompt`,
      )
    : null;
  return prisma.$transaction(
    async (tx) => {
      await tx.$queryRaw<Array<{ acquired: number }>>`
        WITH user_lock AS MATERIALIZED (
          SELECT pg_advisory_xact_lock(hashtext(${input.userId}))
        )
        SELECT 1::int AS acquired FROM user_lock
      `;
      const existing = await tx.agentRun.findUnique({
        where: {
          userId_idempotencyKey: {
            userId: input.userId,
            idempotencyKey: input.idempotencyKey,
          },
        },
        include: { artifact: true },
      });
      if (existing) {
        const expectedMode = input.mode ?? "GENERATE";
        const expectedParentRunId =
          input.parentRunId ?? input.revisionSourceRunId ?? null;
        if (
          existing.promptHash !== promptHash ||
          existing.mode !== expectedMode ||
          existing.parentRunId !== expectedParentRunId
        )
          throw new HttpError(
            409,
            "Idempotency key was already used for another run request",
          );
        return existing;
      }

      let revisionBase = input.revisionBase;
      let parentRunId = input.parentRunId;
      let threadId = input.threadId;
      if (input.revisionSourceRunId) {
        const source = await tx.agentRun.findFirst({
          where: { id: input.revisionSourceRunId, userId: input.userId },
          include: { artifact: true },
        });
        if (!source) throw new HttpError(404, "Agent Run not found");
        if (source.status !== "SUCCEEDED") {
          throw new HttpError(409, "Only successful runs can be revised");
        }
        if (!source.artifact) {
          throw new HttpError(
            409,
            "The source artifact is no longer available",
          );
        }
        revisionBase = toRevisionBase(source.artifact);
        const revisionBaseJson = JSON.stringify(revisionBase);
        if (hashText(revisionBaseJson) !== source.artifact.contentHash) {
          throw new HttpError(409, "The source artifact hash does not match");
        }
        parentRunId = source.id;
        threadId = source.threadId;
      }
      if ((input.mode ?? "GENERATE") === "REVISE" && !revisionBase) {
        throw new HttpError(409, "The revision base is no longer available");
      }

      const activeRun = await tx.agentRun.findFirst({
        where: {
          userId: input.userId,
          status: { in: [...ACTIVE_RUN_STATUSES] },
        },
        select: { id: true },
      });
      if (activeRun)
        throw new HttpError(
          409,
          "Only one active Agent Run is allowed per user",
        );
      const activeOptimization = await tx.promptOptimizationJob.findFirst({
        where: {
          userId: input.userId,
          status: { in: ["QUEUED", "RUNNING"] },
        },
        select: { id: true },
      });
      if (activeOptimization) {
        throw new HttpError(
          409,
          "Another AI operation is already active for this user",
        );
      }
      const committedCost = await getDailyCommittedCostMicros(
        tx,
        input.userId,
        now,
      );
      if (committedCost + config.maxRunCostMicros > config.dailyBudgetMicros) {
        throw new HttpError(402, "Daily AI budget has been exhausted");
      }
      const revisionBaseJson = revisionBase
        ? JSON.stringify(revisionBase)
        : null;
      const encryptedRevisionBase = revisionBaseJson
        ? encryptText(
            revisionBaseJson,
            config.encryptionKey,
            config.encryptionKeyVersion,
            `run:${runId}:revision-base`,
          )
        : null;
      const run = await tx.agentRun.create({
        data: {
          id: runId,
          userId: input.userId,
          parentRunId,
          mode: input.mode ?? "GENERATE",
          threadId: threadId ?? runId,
          idempotencyKey: input.idempotencyKey,
          deadlineAt: new Date(now.getTime() + config.runTimeoutMs),
          optimizePrompt: input.approvedPrompt ? false : input.optimizePrompt,
          reservedCostMicros: config.maxRunCostMicros,
          promptCiphertext: encryptedPrompt.ciphertext,
          promptIv: encryptedPrompt.iv,
          promptAuthTag: encryptedPrompt.authTag,
          promptKeyVersion: encryptedPrompt.keyVersion,
          promptHash,
          approvedPromptCiphertext: encryptedApprovedPrompt?.ciphertext,
          approvedPromptIv: encryptedApprovedPrompt?.iv,
          approvedPromptAuthTag: encryptedApprovedPrompt?.authTag,
          approvedPromptKeyVersion: encryptedApprovedPrompt?.keyVersion,
          approvedPromptHash: input.approvedPrompt
            ? hashText(input.approvedPrompt)
            : null,
          promptDraftId: input.promptDraftId,
          approvedPromptVersionId: input.approvedPromptVersionId,
          revisionBaseCiphertext: encryptedRevisionBase?.ciphertext,
          revisionBaseIv: encryptedRevisionBase?.iv,
          revisionBaseAuthTag: encryptedRevisionBase?.authTag,
          revisionBaseKeyVersion: encryptedRevisionBase?.keyVersion,
          revisionBaseHash: revisionBaseJson
            ? hashText(revisionBaseJson)
            : null,
          steps: {
            create: [
              {
                kind: "OPTIMIZE",
                sequence: 1,
                status:
                  input.approvedPrompt || !input.optimizePrompt
                    ? "SKIPPED"
                    : "PENDING",
              },
              { kind: "GENERATE", sequence: 2 },
              { kind: "VALIDATE", sequence: 3 },
              { kind: "REPAIR", sequence: 4 },
              { kind: "FINALIZE", sequence: 5 },
            ],
          },
        },
        include: { artifact: true },
      });
      await createLedgerEntry(tx, {
        userId: input.userId,
        runId,
        type: "RESERVE",
        amountMicros: config.maxRunCostMicros,
        now,
        description: "Reserve the maximum configured Agent Run cost",
      });
      if (input.approveDraftId) {
        await tx.promptDraft.update({
          where: { id: input.approveDraftId },
          data: {
            status: "APPROVED",
            approvedAt: now,
            approvedVersionId: input.approvedPromptVersionId,
          },
        });
      }
      return run;
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
  );
}

/** Converts a persisted safe artifact into the revision snapshot schema. */
function toRevisionBase(artifact: {
  title: string;
  html: string;
  css: string;
  javascript: string;
  explanation: string;
  warnings: Prisma.JsonValue;
}): AnimationDraft {
  return animationDraftSchema.parse({
    title: artifact.title,
    html: artifact.html,
    css: artifact.css,
    javascript: artifact.javascript,
    explanation: artifact.explanation,
    warnings: artifact.warnings,
  });
}

/** Dispatches a committed run and leaves it recoverable when submission fails. */
export async function dispatchAgentRun(runId: string): Promise<void> {
  try {
    const queue = new PgBossAgentJobQueue();
    const job = await queue.enqueue(runId, runId);
    await prisma.agentRun.updateMany({
      where: { id: runId, pgBossJobId: null },
      data: {
        pgBossJobId: job.jobId,
        dispatchAttempts: { increment: 1 },
        lastDispatchError: null,
      },
    });
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message.slice(0, 1_000)
        : "Unknown queue submission failure";
    await prisma.agentRun.update({
      where: { id: runId },
      data: { dispatchAttempts: { increment: 1 }, lastDispatchError: message },
    });
    await upsertAlert(prisma, {
      dedupeKey: `dispatch:${runId}`,
      type: "QUEUE_DISPATCH_FAILED",
      severity: "WARNING",
      title: "Agent Run could not be dispatched",
      details: { message },
      runId,
    });
  }
}

/** Loads a run after applying owner or administrator authorization. */
async function requireAccessibleRun(
  runId: string,
  userId: string,
  isAdmin: boolean,
) {
  const run = await prisma.agentRun.findFirst({
    where: { id: runId, ...(isAdmin ? {} : { userId }) },
  });
  if (!run) throw new HttpError(404, "Agent Run not found");
  return run;
}

/** Decrypts a retained original prompt for a manual retry. */
function decryptStoredPrompt(
  run: Awaited<ReturnType<typeof requireAccessibleRun>>,
): string {
  if (
    !run.promptCiphertext ||
    !run.promptIv ||
    !run.promptAuthTag ||
    !run.promptKeyVersion
  ) {
    throw new HttpError(
      410,
      "The original prompt has passed its retention period",
    );
  }
  return decryptText(
    {
      ciphertext: run.promptCiphertext,
      iv: run.promptIv,
      authTag: run.promptAuthTag,
      keyVersion: run.promptKeyVersion,
    },
    getAgentRuntimeConfig().encryptionKey,
    `run:${run.id}:prompt`,
  );
}

/** Decrypts a retained approved prompt for a preflight run retry. */
function decryptStoredApprovedPrompt(
  run: Awaited<ReturnType<typeof requireAccessibleRun>>,
): string | undefined {
  if (!run.approvedPromptCiphertext) return undefined;
  if (
    !run.approvedPromptIv ||
    !run.approvedPromptAuthTag ||
    !run.approvedPromptKeyVersion
  ) {
    throw new HttpError(409, "The approved prompt is no longer available");
  }
  return decryptText(
    {
      ciphertext: run.approvedPromptCiphertext,
      iv: run.approvedPromptIv,
      authTag: run.approvedPromptAuthTag,
      keyVersion: run.approvedPromptKeyVersion,
    },
    getAgentRuntimeConfig().encryptionKey,
    `run:${run.id}:approved-prompt`,
  );
}

/** Decrypts and verifies the immutable revision base for a manual retry. */
function decryptRevisionBase(
  run: Awaited<ReturnType<typeof requireAccessibleRun>>,
): AnimationDraft {
  if (
    !run.revisionBaseCiphertext ||
    !run.revisionBaseIv ||
    !run.revisionBaseAuthTag ||
    !run.revisionBaseKeyVersion ||
    !run.revisionBaseHash
  ) {
    throw new HttpError(409, "The revision base is no longer available");
  }
  try {
    const json = decryptText(
      {
        ciphertext: run.revisionBaseCiphertext,
        iv: run.revisionBaseIv,
        authTag: run.revisionBaseAuthTag,
        keyVersion: run.revisionBaseKeyVersion,
      },
      getAgentRuntimeConfig().encryptionKey,
      `run:${run.id}:revision-base`,
    );
    if (hashText(json) !== run.revisionBaseHash)
      throw new Error("hash mismatch");
    return animationDraftSchema.parse(JSON.parse(json));
  } catch {
    throw new HttpError(409, "The revision base cannot be restored");
  }
}

/** Decrypts one nullable run field for the audited admin reveal action. */
function decryptOptionalRunField(
  run: Prisma.AgentRunGetPayload<Record<string, never>>,
  field: "prompt" | "optimized-prompt",
  encryptionKey: string,
): string | null {
  const optimized = field === "optimized-prompt";
  const ciphertext = optimized
    ? run.optimizedPromptCiphertext
    : run.promptCiphertext;
  const iv = optimized ? run.optimizedPromptIv : run.promptIv;
  const authTag = optimized ? run.optimizedPromptAuthTag : run.promptAuthTag;
  const keyVersion = optimized
    ? run.optimizedPromptKeyVersion
    : run.promptKeyVersion;
  if (!ciphertext || !iv || !authTag || !keyVersion) return null;
  return decryptText(
    { ciphertext, iv, authTag, keyVersion },
    encryptionKey,
    `run:${run.id}:${field}`,
  );
}

/** Settles a queued cancellation without waiting for a worker. */
async function settleCancelledRun(runId: string): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const run = await tx.agentRun.findUniqueOrThrow({ where: { id: runId } });
    const { settleRunBudget } = await import("./budget");
    await settleRunBudget(tx, run, new Date());
  });
}

/** Requires an authenticated operation context. */
function requireUser<
  T extends { id: string; isAdmin: boolean } | null | undefined,
>(user: T): NonNullable<T> {
  if (!user) throw new HttpError(401, "Authentication is required");
  return user as NonNullable<T>;
}

/** Requires an authenticated administrator context. */
function requireAdmin<
  T extends { id: string; isAdmin: boolean } | null | undefined,
>(user: T): NonNullable<T> {
  const authenticatedUser = requireUser(user);
  if (!authenticatedUser.isAdmin)
    throw new HttpError(403, "Administrator access is required");
  return authenticatedUser;
}

/** Requires a reason before an administrator changes another user's run. */
function requireAdminReason(
  reason: string | undefined,
): asserts reason is string {
  if (!reason || reason.trim().length < 3)
    throw new HttpError(400, "An administrator reason is required");
}

/** Appends one privileged operation to the immutable audit log. */
async function writeAdminAudit(
  actorId: string,
  action: string,
  targetId: string,
  reason: string,
  requestId: string = randomUUID(),
  targetType: string = "AgentRun",
): Promise<void> {
  await prisma.adminAuditLog.create({
    data: {
      actorId,
      action,
      targetType,
      targetId,
      reason,
      requestId,
    },
  });
}
