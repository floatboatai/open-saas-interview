import { prisma } from "wasp/server";
import type {
  DetectAgentRuntimeAlerts,
  ProcessAnimationAgentRun,
  ProcessAnimationVideo,
  ProcessPromptOptimization,
  PurgeAgentRuntimeSensitiveData,
  ReconcileAgentRuns,
} from "wasp/server/jobs";
import { upsertAlert } from "./alerts";
import { getAgentRuntimeConfig } from "./config";
import { dispatchAgentRun } from "./operations";
import {
  dispatchPromptOptimization,
  executePromptOptimization,
} from "./prompt-runtime";
import {
  dispatchAnimationVideo,
  executeAnimationVideo,
  purgeExpiredAnimationVideos,
} from "./video-runtime";
import { executeAnimationAgentRun } from "./workflow";

/** Processes one PgBoss delivery through the resumable workflow. */
export const processAnimationAgentRun: ProcessAnimationAgentRun<
  { runId: string },
  void
> = async ({ runId }) => {
  await executeAnimationAgentRun(runId);
};

/** Processes one durable Prompt optimization delivery. */
export const processPromptOptimization: ProcessPromptOptimization<
  { jobId: string },
  void
> = async ({ jobId }) => {
  await executePromptOptimization(jobId);
};

/** Processes one durable video export delivery. */
export const processAnimationVideo: ProcessAnimationVideo<
  { jobId: string },
  void
> = async ({ jobId }) => {
  await executeAnimationVideo(jobId);
};

/** Re-dispatches committed queued runs whose immediate enqueue attempt failed. */
export const reconcileAgentRuns: ReconcileAgentRuns<
  Record<string, never>,
  void
> = async () => {
  const runs = await prisma.agentRun.findMany({
    where: { status: "QUEUED", pgBossJobId: null, cancelRequestedAt: null },
    select: { id: true },
    take: 100,
    orderBy: { createdAt: "asc" },
  });
  const promptJobs = await prisma.promptOptimizationJob.findMany({
    where: { status: "QUEUED", pgBossJobId: null, cancelRequestedAt: null },
    select: { id: true },
    take: 100,
    orderBy: { createdAt: "asc" },
  });
  const videoJobs = await prisma.animationVideoJob.findMany({
    where: { status: "QUEUED", pgBossJobId: null, cancelRequestedAt: null },
    select: { id: true },
    take: 100,
    orderBy: { createdAt: "asc" },
  });
  for (const run of runs) await dispatchAgentRun(run.id);
  for (const promptJob of promptJobs) {
    await dispatchPromptOptimization(promptJob.id);
  }
  for (const videoJob of videoJobs) await dispatchAnimationVideo(videoJob.id);
};

/** Detects queue, heartbeat, orphan invocation, and budget consistency failures. */
export const detectAgentRuntimeAlerts: DetectAgentRuntimeAlerts<
  Record<string, never>,
  void
> = async () => {
  const config = getAgentRuntimeConfig();
  const now = Date.now();
  const queueCutoff = new Date(now - config.queueAlertSeconds * 1_000);
  const heartbeatCutoff = new Date(now - config.heartbeatAlertSeconds * 1_000);
  const invocationCutoff = new Date(now - config.providerTimeoutMs * 2);
  const failureWindow = new Date(now - 15 * 60 * 1_000);
  const [queued, stale, orphanedInvocations, recentRuns, overBudgetRuns] =
    await Promise.all([
      prisma.agentRun.findMany({
        where: { status: "QUEUED", createdAt: { lt: queueCutoff } },
        select: { id: true, createdAt: true },
        take: 100,
      }),
      prisma.agentRun.findMany({
        where: {
          status: { in: ["RUNNING", "VALIDATING", "REPAIRING"] },
          OR: [{ heartbeatAt: null }, { heartbeatAt: { lt: heartbeatCutoff } }],
        },
        select: { id: true, heartbeatAt: true },
        take: 100,
      }),
      prisma.aiInvocation.findMany({
        where: { finishedAt: null, createdAt: { lt: invocationCutoff } },
        select: { id: true, runId: true },
        take: 100,
      }),
      prisma.agentRun.findMany({
        where: {
          createdAt: { gte: failureWindow },
          status: { in: ["SUCCEEDED", "FAILED"] },
        },
        select: { id: true, status: true },
        take: 1_000,
      }),
      prisma.agentRun.findMany({
        where: {
          actualCostMicros: { gt: prisma.agentRun.fields.reservedCostMicros },
        },
        select: { id: true, actualCostMicros: true, reservedCostMicros: true },
        take: 100,
      }),
    ]);
  for (const run of queued) {
    await upsertAlert(prisma, {
      dedupeKey: `queue-wait:${run.id}`,
      type: "QUEUE_WAIT_EXCEEDED",
      severity: "WARNING",
      title: "Agent Run exceeded the queue wait threshold",
      details: { createdAt: run.createdAt.toISOString() },
      runId: run.id,
    });
  }
  for (const run of stale) {
    await upsertAlert(prisma, {
      dedupeKey: `heartbeat:${run.id}`,
      type: "WORKER_HEARTBEAT_STALE",
      severity: "CRITICAL",
      title: "Agent Run worker heartbeat is stale",
      details: { heartbeatAt: run.heartbeatAt?.toISOString() ?? null },
      runId: run.id,
    });
  }
  for (const invocation of orphanedInvocations) {
    await upsertAlert(prisma, {
      dedupeKey: `orphan-invocation:${invocation.id}`,
      type: "ORPHAN_MODEL_INVOCATION",
      severity: "CRITICAL",
      title: "A model invocation has no recorded completion",
      runId: invocation.runId ?? undefined,
      invocationId: invocation.id,
    });
  }
  const failedRuns = recentRuns.filter((run) => run.status === "FAILED");
  const failureRate = recentRuns.length
    ? (failedRuns.length / recentRuns.length) * 100
    : 0;
  if (
    recentRuns.length >= config.failureRateMinRuns &&
    failureRate >= config.failureRatePercent
  ) {
    await upsertAlert(prisma, {
      dedupeKey: "aggregate:failure-rate:15m",
      type: "FAILURE_RATE_EXCEEDED",
      severity: "CRITICAL",
      title: "Agent Run failure rate exceeded the configured threshold",
      details: {
        windowMinutes: 15,
        runCount: recentRuns.length,
        failedRunCount: failedRuns.length,
        failureRatePercent: Math.round(failureRate),
      },
    });
  }
  for (const run of overBudgetRuns) {
    await upsertAlert(prisma, {
      dedupeKey: `cost-over-reservation:${run.id}`,
      type: "RUN_COST_EXCEEDED_RESERVATION",
      severity: "CRITICAL",
      title: "Agent Run cost exceeded its reserved budget",
      details: {
        actualCostMicros: run.actualCostMicros,
        reservedCostMicros: run.reservedCostMicros,
      },
      runId: run.id,
    });
  }
  await detectPromptAndVideoFailures(queueCutoff, heartbeatCutoff);
  await detectLedgerMismatches();
  await detectVideoLedgerMismatches();
};

/** Detects stalled Prompt optimizers, stale video leases, and missing outputs. */
async function detectPromptAndVideoFailures(
  queueCutoff: Date,
  heartbeatCutoff: Date,
): Promise<void> {
  const [
    queuedPrompts,
    stalePrompts,
    queuedVideos,
    staleVideos,
    missingOutputs,
  ] = await Promise.all([
    prisma.promptOptimizationJob.findMany({
      where: { status: "QUEUED", createdAt: { lt: queueCutoff } },
      select: { id: true, createdAt: true },
      take: 100,
    }),
    prisma.promptOptimizationJob.findMany({
      where: {
        status: "RUNNING",
        OR: [{ heartbeatAt: null }, { heartbeatAt: { lt: heartbeatCutoff } }],
      },
      select: { id: true, heartbeatAt: true },
      take: 100,
    }),
    prisma.animationVideoJob.findMany({
      where: { status: "QUEUED", createdAt: { lt: queueCutoff } },
      select: { id: true, runId: true, createdAt: true },
      take: 100,
    }),
    prisma.animationVideoJob.findMany({
      where: {
        status: { in: ["CAPTURING", "TRANSCODING", "UPLOADING"] },
        OR: [
          { heartbeatAt: null },
          { heartbeatAt: { lt: heartbeatCutoff } },
          { leaseExpiresAt: { lt: new Date() } },
        ],
      },
      select: {
        id: true,
        runId: true,
        status: true,
        progress: true,
        heartbeatAt: true,
      },
      take: 100,
    }),
    prisma.animationVideoJob.findMany({
      where: { status: "SUCCEEDED" },
      select: { id: true, runId: true, assets: { select: { format: true } } },
      take: 100,
    }),
  ]);
  for (const job of queuedPrompts) {
    await upsertAlert(prisma, {
      dedupeKey: `prompt-queue-wait:${job.id}`,
      type: "PROMPT_OPTIMIZATION_QUEUE_WAIT",
      severity: "WARNING",
      title: "Prompt optimization exceeded the queue wait threshold",
      details: { jobId: job.id, createdAt: job.createdAt.toISOString() },
    });
  }
  for (const job of stalePrompts) {
    await upsertAlert(prisma, {
      dedupeKey: `prompt-heartbeat:${job.id}`,
      type: "PROMPT_OPTIMIZATION_STALLED",
      severity: "CRITICAL",
      title: "Prompt optimization heartbeat is stale",
      details: {
        jobId: job.id,
        heartbeatAt: job.heartbeatAt?.toISOString() ?? null,
      },
    });
  }
  for (const job of queuedVideos) {
    await upsertAlert(prisma, {
      dedupeKey: `video-queue-wait:${job.id}`,
      type: "VIDEO_QUEUE_WAIT_EXCEEDED",
      severity: "WARNING",
      title: "Video export exceeded the queue wait threshold",
      runId: job.runId,
      details: { jobId: job.id, createdAt: job.createdAt.toISOString() },
    });
  }
  for (const job of staleVideos) {
    await upsertAlert(prisma, {
      dedupeKey: `video-heartbeat:${job.id}`,
      type: "VIDEO_PROGRESS_STALLED",
      severity: "CRITICAL",
      title: "Video export lease or progress heartbeat is stale",
      runId: job.runId,
      details: {
        jobId: job.id,
        status: job.status,
        progress: job.progress,
        heartbeatAt: job.heartbeatAt?.toISOString() ?? null,
      },
    });
  }
  for (const job of missingOutputs.filter((candidate) => {
    const formats = new Set(candidate.assets.map((asset) => asset.format));
    return (
      candidate.assets.length !== 2 ||
      !formats.has("MP4") ||
      !formats.has("WEBM")
    );
  })) {
    await upsertAlert(prisma, {
      dedupeKey: `video-output-missing:${job.id}`,
      type: "VIDEO_OUTPUT_MISSING",
      severity: "CRITICAL",
      title: "Successful video export has no published assets",
      runId: job.runId,
      details: { jobId: job.id },
    });
  }
}

/** Compares terminal run costs with signed immutable ledger totals. */
async function detectLedgerMismatches(): Promise<void> {
  const runs = await prisma.agentRun.findMany({
    where: {
      status: { in: ["SUCCEEDED", "FAILED", "CANCELLED"] },
      finishedAt: { gte: new Date(Date.now() - 24 * 60 * 60 * 1_000) },
    },
    select: { id: true, actualCostMicros: true },
    take: 1_000,
  });
  if (!runs.length) return;
  const totals = await prisma.usageLedger.groupBy({
    by: ["runId"],
    where: { runId: { in: runs.map((run) => run.id) } },
    _sum: { amountMicros: true },
  });
  const totalsByRun = new Map(
    totals.map((total) => [total.runId, total._sum.amountMicros ?? 0]),
  );
  for (const run of runs) {
    const ledgerTotal = totalsByRun.get(run.id) ?? 0;
    if (ledgerTotal === run.actualCostMicros) continue;
    await upsertAlert(prisma, {
      dedupeKey: `ledger-mismatch:${run.id}`,
      type: "USAGE_LEDGER_MISMATCH",
      severity: "CRITICAL",
      title: "Agent Run cost does not match its usage ledger",
      details: { actualCostMicros: run.actualCostMicros, ledgerTotal },
      runId: run.id,
    });
  }
}

/** Compares terminal video duration with its immutable seconds ledger. */
async function detectVideoLedgerMismatches(): Promise<void> {
  const jobs = await prisma.animationVideoJob.findMany({
    where: {
      status: { in: ["SUCCEEDED", "FAILED", "CANCELLED"] },
      finishedAt: { gte: new Date(Date.now() - 24 * 60 * 60 * 1_000) },
    },
    select: { id: true, runId: true, actualDurationSeconds: true },
    take: 1_000,
  });
  if (!jobs.length) return;
  const totals = await prisma.videoUsageLedger.groupBy({
    by: ["jobId"],
    where: { jobId: { in: jobs.map((job) => job.id) } },
    _sum: { amountSeconds: true },
  });
  const totalsByJob = new Map(
    totals.map((total) => [total.jobId, total._sum.amountSeconds ?? 0]),
  );
  for (const job of jobs) {
    const ledgerTotal = totalsByJob.get(job.id) ?? 0;
    if (ledgerTotal === job.actualDurationSeconds) continue;
    await upsertAlert(prisma, {
      dedupeKey: `video-ledger-mismatch:${job.id}`,
      type: "VIDEO_USAGE_LEDGER_MISMATCH",
      severity: "CRITICAL",
      title: "Video duration does not match its seconds ledger",
      runId: job.runId,
      details: {
        jobId: job.id,
        actualDurationSeconds: job.actualDurationSeconds,
        ledgerTotal,
      },
    });
  }
}

/** Purges expired encrypted content while preserving validated artifacts and metrics. */
export const purgeAgentRuntimeSensitiveData: PurgeAgentRuntimeSensitiveData<
  Record<string, never>,
  void
> = async () => {
  const config = getAgentRuntimeConfig();
  const cutoff = new Date(
    Date.now() - config.retentionDays * 24 * 60 * 60 * 1_000,
  );
  const purgedAt = new Date();
  await prisma.$transaction([
    prisma.agentRun.updateMany({
      where: { createdAt: { lt: cutoff }, sensitiveContentPurgedAt: null },
      data: {
        promptCiphertext: null,
        promptIv: null,
        promptAuthTag: null,
        promptKeyVersion: null,
        optimizedPromptCiphertext: null,
        optimizedPromptIv: null,
        optimizedPromptAuthTag: null,
        optimizedPromptKeyVersion: null,
        approvedPromptCiphertext: null,
        approvedPromptIv: null,
        approvedPromptAuthTag: null,
        approvedPromptKeyVersion: null,
        revisionBaseCiphertext: null,
        revisionBaseIv: null,
        revisionBaseAuthTag: null,
        revisionBaseKeyVersion: null,
        sensitiveContentPurgedAt: purgedAt,
      },
    }),
    prisma.agentStep.updateMany({
      where: { run: { createdAt: { lt: cutoff } } },
      data: {
        checkpointCiphertext: null,
        checkpointIv: null,
        checkpointAuthTag: null,
        checkpointKeyVersion: null,
      },
    }),
    prisma.aiInvocation.updateMany({
      where: { createdAt: { lt: cutoff }, sensitiveContentPurgedAt: null },
      data: {
        responseCiphertext: null,
        responseIv: null,
        responseAuthTag: null,
        responseKeyVersion: null,
        sensitiveContentPurgedAt: purgedAt,
      },
    }),
    prisma.promptVersion.updateMany({
      where: { createdAt: { lt: cutoff }, sensitiveContentPurgedAt: null },
      data: {
        contentCiphertext: null,
        contentIv: null,
        contentAuthTag: null,
        contentKeyVersion: null,
        sensitiveContentPurgedAt: purgedAt,
      },
    }),
    prisma.promptDraft.updateMany({
      where: { createdAt: { lt: cutoff }, sensitiveContentPurgedAt: null },
      data: {
        revisionBaseCiphertext: null,
        revisionBaseIv: null,
        revisionBaseAuthTag: null,
        revisionBaseKeyVersion: null,
        sensitiveContentPurgedAt: purgedAt,
      },
    }),
  ]);
  await prisma.promptDraft.updateMany({
    where: { status: "OPEN", expiresAt: { lt: purgedAt } },
    data: { status: "EXPIRED" },
  });
  await purgeExpiredAnimationVideos();
};
