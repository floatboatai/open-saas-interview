import { Prisma } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { HttpError, prisma } from "wasp/server";
import * as z from "zod";
import { upsertAlert } from "./alerts";
import {
  createLedgerEntry,
  getDailyCommittedCostMicros,
  settlePromptOptimizationBudget,
} from "./budget";
import {
  registerRunController,
  requestLocalRunCancellation,
  unregisterRunController,
} from "./cancellation";
import { getAgentRuntimeConfig } from "./config";
import type { PromptDraftView, PromptVersionView } from "./contracts";
import { calculateInvocationCostMicros } from "./cost";
import { decryptText, encryptText, hashText } from "./crypto";
import { createAgentRun, dispatchAgentRun } from "./operations";
import { PgBossPromptOptimizationQueue } from "./prompt-queue";
import {
  OPTIMIZER_SYSTEM_PROMPT,
  REVISION_OPTIMIZER_SYSTEM_PROMPT,
} from "./prompts";
import { createConfiguredAiProvider } from "./provider-factory";
import { withRetry } from "./retry";
import {
  AgentRuntimeError,
  animationDraftSchema,
  promptOptimizationSchema,
  type AnimationDraft,
} from "./types";

const ACTIVE_RUN_STATUSES = [
  "QUEUED",
  "RUNNING",
  "VALIDATING",
  "REPAIRING",
] as const;
const ACTIVE_PROMPT_STATUSES = ["QUEUED", "RUNNING"] as const;

type AuthContext = { user?: { id: string; isAdmin: boolean } | null };

const createDraftSchema = z.object({
  prompt: z.string().trim().min(1).max(8_000),
  sourceRunId: z.string().uuid().optional(),
  idempotencyKey: z.string().uuid(),
});
const draftIdSchema = z.object({ draftId: z.string().uuid() });
const optimizeDraftSchema = draftIdSchema.extend({
  candidatePrompt: z.string().trim().min(1).max(8_000),
  idempotencyKey: z.string().uuid(),
});
const approveDraftSchema = optimizeDraftSchema;
const cancelOptimizationSchema = z.object({ jobId: z.string().uuid() });

/** Creates an owned prompt review session and immutable original version. */
export async function createAnimationPromptDraft(
  rawArgs: unknown,
  context: AuthContext,
): Promise<PromptDraftView> {
  const user = requireUser(context.user);
  const input = createDraftSchema.parse(rawArgs);
  if (input.sourceRunId && input.prompt.length > 4_000) {
    throw new HttpError(
      400,
      "Revision instructions are limited to 4000 characters",
    );
  }
  const config = getAgentRuntimeConfig();
  const draftId = randomUUID();
  const versionId = randomUUID();
  const encryptedVersion = encryptText(
    input.prompt,
    config.encryptionKey,
    config.encryptionKeyVersion,
    `prompt-draft:${draftId}:version:${versionId}`,
  );
  const draft = await prisma.$transaction(
    async (tx) => {
      await lockUser(tx, user.id);
      const existing = await tx.promptDraft.findUnique({
        where: {
          userId_idempotencyKey: {
            userId: user.id,
            idempotencyKey: input.idempotencyKey,
          },
        },
        include: promptDraftInclude,
      });
      if (existing) return existing;

      let revisionBase: AnimationDraft | undefined;
      let sourceRunId: string | undefined;
      if (input.sourceRunId) {
        const source = await tx.agentRun.findFirst({
          where: { id: input.sourceRunId, userId: user.id },
          include: { artifact: true },
        });
        if (!source) throw new HttpError(404, "Agent Run not found");
        if (source.status !== "SUCCEEDED" || !source.artifact) {
          throw new HttpError(
            409,
            "A successful retained artifact is required",
          );
        }
        revisionBase = animationDraftSchema.parse({
          title: source.artifact.title,
          html: source.artifact.html,
          css: source.artifact.css,
          javascript: source.artifact.javascript,
          explanation: source.artifact.explanation,
          warnings: source.artifact.warnings,
        });
        if (
          hashText(JSON.stringify(revisionBase)) !== source.artifact.contentHash
        ) {
          throw new HttpError(409, "The source artifact hash does not match");
        }
        sourceRunId = source.id;
      }
      const baseJson = revisionBase ? JSON.stringify(revisionBase) : null;
      const encryptedBase = baseJson
        ? encryptText(
            baseJson,
            config.encryptionKey,
            config.encryptionKeyVersion,
            `prompt-draft:${draftId}:revision-base`,
          )
        : null;
      return tx.promptDraft.create({
        data: {
          id: draftId,
          userId: user.id,
          mode: sourceRunId ? "REVISE" : "GENERATE",
          sourceRunId,
          idempotencyKey: input.idempotencyKey,
          currentVersionId: versionId,
          expiresAt: new Date(
            Date.now() + config.promptDraftTtlHours * 60 * 60 * 1_000,
          ),
          revisionBaseCiphertext: encryptedBase?.ciphertext,
          revisionBaseIv: encryptedBase?.iv,
          revisionBaseAuthTag: encryptedBase?.authTag,
          revisionBaseKeyVersion: encryptedBase?.keyVersion,
          revisionBaseHash: baseJson ? hashText(baseJson) : null,
          versions: {
            create: {
              id: versionId,
              sequence: 1,
              source: "ORIGINAL",
              contentCiphertext: encryptedVersion.ciphertext,
              contentIv: encryptedVersion.iv,
              contentAuthTag: encryptedVersion.authTag,
              contentKeyVersion: encryptedVersion.keyVersion,
              contentHash: hashText(input.prompt),
            },
          },
        },
        include: promptDraftInclude,
      });
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
  );
  return toPromptDraftView(draft);
}

/** Returns one owned prompt draft with decrypted version history. */
export async function getAnimationPromptDraft(
  rawArgs: unknown,
  context: AuthContext,
): Promise<PromptDraftView> {
  const user = requireUser(context.user);
  const { draftId } = draftIdSchema.parse(rawArgs);
  const draft = await prisma.promptDraft.findFirst({
    where: { id: draftId, userId: user.id },
    include: promptDraftInclude,
  });
  if (!draft) throw new HttpError(404, "Prompt Draft not found");
  return toPromptDraftView(draft);
}

/** Queues optimization of the exact candidate currently visible to the user. */
export async function optimizeAnimationPromptDraft(
  rawArgs: unknown,
  context: AuthContext,
): Promise<PromptDraftView> {
  const user = requireUser(context.user);
  const input = optimizeDraftSchema.parse(rawArgs);
  const config = getAgentRuntimeConfig();
  const job = await prisma.$transaction(
    async (tx) => {
      await lockUser(tx, user.id);
      const draft = await requireOpenDraft(tx, input.draftId, user.id);
      validateCandidateLength(draft.mode, input.candidatePrompt);
      const existing = await tx.promptOptimizationJob.findUnique({
        where: {
          userId_idempotencyKey: {
            userId: user.id,
            idempotencyKey: input.idempotencyKey,
          },
        },
      });
      if (existing) return existing;
      await assertNoActiveAiOperation(tx, user.id);
      const inputVersion = await persistCandidateVersion(
        tx,
        draft,
        input.candidatePrompt,
      );
      const committed = await getDailyCommittedCostMicros(
        tx,
        user.id,
        new Date(),
      );
      if (
        committed + config.maxOptimizationCostMicros >
        config.dailyBudgetMicros
      ) {
        throw new HttpError(402, "Daily AI budget has been exhausted");
      }
      const created = await tx.promptOptimizationJob.create({
        data: {
          userId: user.id,
          draftId: draft.id,
          inputVersionId: inputVersion.id,
          idempotencyKey: input.idempotencyKey,
          deadlineAt: new Date(Date.now() + 60_000),
          reservedCostMicros: config.maxOptimizationCostMicros,
        },
      });
      await createLedgerEntry(tx, {
        userId: user.id,
        promptOptimizationJobId: created.id,
        type: "RESERVE",
        amountMicros: config.maxOptimizationCostMicros,
        now: new Date(),
        description: "Reserve prompt optimization cost",
      });
      return created;
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
  );
  await dispatchPromptOptimization(job.id);
  return getAnimationPromptDraft({ draftId: input.draftId }, context);
}

/** Approves the visible candidate and atomically creates the formal Agent Run. */
export async function approveAnimationPromptDraft(
  rawArgs: unknown,
  context: AuthContext,
) {
  const user = requireUser(context.user);
  const input = approveDraftSchema.parse(rawArgs);
  const draft = await prisma.promptDraft.findFirst({
    where: { id: input.draftId, userId: user.id },
    include: { versions: { orderBy: { sequence: "asc" } }, sourceRun: true },
  });
  if (!draft) throw new HttpError(404, "Prompt Draft not found");
  if (draft.status !== "OPEN" || draft.expiresAt <= new Date()) {
    throw new HttpError(409, "Prompt Draft is not open for approval");
  }
  const activeOptimization = await prisma.promptOptimizationJob.findFirst({
    where: { draftId: draft.id, status: { in: [...ACTIVE_PROMPT_STATUSES] } },
  });
  if (activeOptimization) {
    throw new HttpError(409, "Prompt optimization is still running");
  }
  validateCandidateLength(draft.mode, input.candidatePrompt);
  const approvedVersion = await prisma.$transaction(async (tx) =>
    persistCandidateVersion(tx, draft, input.candidatePrompt),
  );
  const original = draft.versions[0];
  if (!original) throw new HttpError(409, "Original prompt is unavailable");
  const originalPrompt = decryptPromptVersion(original);
  const revisionBase =
    draft.mode === "REVISE" ? decryptDraftRevisionBase(draft) : undefined;
  const run = await createAgentRun({
    prompt: originalPrompt,
    approvedPrompt: input.candidatePrompt,
    optimizePrompt: false,
    idempotencyKey: input.idempotencyKey,
    userId: user.id,
    mode: draft.mode,
    parentRunId: draft.sourceRunId ?? undefined,
    threadId: draft.sourceRun?.threadId,
    revisionBase,
    promptDraftId: draft.id,
    approvedPromptVersionId: approvedVersion.id,
    approveDraftId: draft.id,
  });
  await dispatchAgentRun(run.id);
  return run;
}

/** Cancels one queued or running prompt optimization owned by the user. */
export async function cancelPromptOptimization(
  rawArgs: unknown,
  context: AuthContext,
): Promise<void> {
  const user = requireUser(context.user);
  const { jobId } = cancelOptimizationSchema.parse(rawArgs);
  const job = await prisma.promptOptimizationJob.findFirst({
    where: { id: jobId, userId: user.id },
  });
  if (!job) throw new HttpError(404, "Prompt optimization not found");
  if (["SUCCEEDED", "FAILED", "CANCELLED"].includes(job.status)) return;
  await prisma.promptOptimizationJob.update({
    where: { id: job.id },
    data: {
      cancelRequestedAt: new Date(),
      ...(job.status === "QUEUED"
        ? { status: "CANCELLED", finishedAt: new Date() }
        : {}),
    },
  });
  requestLocalRunCancellation(`prompt:${job.id}`);
  if (job.pgBossJobId) {
    await new PgBossPromptOptimizationQueue().cancel(job.pgBossJobId);
  }
  if (job.status === "QUEUED") await settlePromptJob(job.id);
}

/** Dispatches a prompt job while preserving its row as an outbox. */
export async function dispatchPromptOptimization(jobId: string): Promise<void> {
  try {
    const submitted = await new PgBossPromptOptimizationQueue().enqueue(
      jobId,
      jobId,
    );
    await prisma.promptOptimizationJob.updateMany({
      where: { id: jobId, pgBossJobId: null },
      data: {
        pgBossJobId: submitted.jobId,
        dispatchAttempts: { increment: 1 },
        lastDispatchError: null,
      },
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Queue dispatch failed";
    await prisma.promptOptimizationJob.update({
      where: { id: jobId },
      data: { dispatchAttempts: { increment: 1 }, lastDispatchError: message },
    });
    await upsertAlert(prisma, {
      dedupeKey: `prompt-dispatch:${jobId}`,
      type: "PROMPT_OPTIMIZATION_DISPATCH_FAILED",
      severity: "WARNING",
      title: "Prompt optimization could not be dispatched",
      details: { jobId, message },
    });
  }
}

/** Executes one durable prompt optimizer job and creates an AI version. */
export async function executePromptOptimization(jobId: string): Promise<void> {
  const config = getAgentRuntimeConfig();
  const controller = new AbortController();
  const controllerKey = `prompt:${jobId}`;
  let heartbeat: NodeJS.Timeout | null = null;
  registerRunController(controllerKey, controller);
  try {
    const claimed = await prisma.promptOptimizationJob.updateMany({
      where: { id: jobId, status: "QUEUED", cancelRequestedAt: null },
      data: {
        status: "RUNNING",
        startedAt: new Date(),
        heartbeatAt: new Date(),
      },
    });
    if (claimed.count !== 1) return;
    heartbeat = startPromptHeartbeat(jobId);
    const job = await prisma.promptOptimizationJob.findUniqueOrThrow({
      where: { id: jobId },
      include: { draft: true, inputVersion: true },
    });
    const prompt = decryptPromptVersion(job.inputVersion);
    const provider = createConfiguredAiProvider();
    const result = await withRetry(
      async (attempt) => {
        if (controller.signal.aborted || (await isPromptJobCancelled(job.id))) {
          throw new AgentRuntimeError(
            "Prompt optimization cancelled",
            "CANCELLED",
            false,
          );
        }
        const invocationId = randomUUID();
        const startedAt = Date.now();
        await prisma.aiInvocation.create({
          data: {
            id: invocationId,
            promptOptimizationJobId: job.id,
            provider: "openai",
            model: config.optimizerModel,
            attempt,
          },
        });
        try {
          const response = await provider.invokeStructured({
            model: config.optimizerModel,
            schemaName: "prompt_optimization",
            schema: promptOptimizationSchema,
            systemPrompt:
              job.draft.mode === "REVISE"
                ? REVISION_OPTIMIZER_SYSTEM_PROMPT
                : OPTIMIZER_SYSTEM_PROMPT,
            userPrompt: prompt,
            timeoutMs: Math.min(
              config.providerTimeoutMs,
              Math.max(1, job.deadlineAt.getTime() - Date.now()),
            ),
            signal: controller.signal,
          });
          const costMicros = calculateInvocationCostMicros(response.usage, {
            inputMicrosPerMillionTokens: config.inputMicrosPerMillionTokens,
            outputMicrosPerMillionTokens: config.outputMicrosPerMillionTokens,
          });
          const encrypted = encryptText(
            response.rawResponse,
            config.encryptionKey,
            config.encryptionKeyVersion,
            `invocation:${invocationId}:response`,
          );
          await prisma.$transaction([
            prisma.aiInvocation.update({
              where: { id: invocationId },
              data: {
                finishedAt: new Date(),
                providerRequestId: response.providerRequestId,
                durationMs: Date.now() - startedAt,
                inputTokens: response.usage.inputTokens,
                outputTokens: response.usage.outputTokens,
                costMicros,
                schemaValid: true,
                responseCiphertext: encrypted.ciphertext,
                responseIv: encrypted.iv,
                responseAuthTag: encrypted.authTag,
                responseKeyVersion: encrypted.keyVersion,
                responseHash: hashText(response.rawResponse),
              },
            }),
            prisma.promptOptimizationJob.update({
              where: { id: job.id },
              data: {
                attemptCount: { increment: 1 },
                actualCostMicros: { increment: costMicros },
                heartbeatAt: new Date(),
              },
            }),
          ]);
          return response.data;
        } catch (error) {
          const runtimeError = normalizePromptError(error);
          await prisma.$transaction([
            prisma.aiInvocation.update({
              where: { id: invocationId },
              data: {
                finishedAt: new Date(),
                durationMs: Date.now() - startedAt,
                schemaValid:
                  runtimeError.category === "STRUCTURE" ? false : null,
                errorCategory: runtimeError.category,
                errorCode: runtimeError.code,
              },
            }),
            prisma.promptOptimizationJob.update({
              where: { id: job.id },
              data: { attemptCount: { increment: 1 }, heartbeatAt: new Date() },
            }),
          ]);
          throw runtimeError;
        }
      },
      { maxRetries: config.retryLimit, baseDelayMs: 500, maxDelayMs: 5_000 },
    );
    const outputVersionId = randomUUID();
    const encryptedOutput = encryptText(
      result.rewrittenPrompt,
      config.encryptionKey,
      config.encryptionKeyVersion,
      `prompt-draft:${job.draftId}:version:${outputVersionId}`,
    );
    await prisma.$transaction(async (tx) => {
      const aggregate = await tx.promptVersion.aggregate({
        where: { draftId: job.draftId },
        _max: { sequence: true },
      });
      await tx.promptVersion.create({
        data: {
          id: outputVersionId,
          draftId: job.draftId,
          parentVersionId: job.inputVersionId,
          sequence: (aggregate._max.sequence ?? 0) + 1,
          source: "AI_OPTIMIZED",
          contentCiphertext: encryptedOutput.ciphertext,
          contentIv: encryptedOutput.iv,
          contentAuthTag: encryptedOutput.authTag,
          contentKeyVersion: encryptedOutput.keyVersion,
          contentHash: hashText(result.rewrittenPrompt),
          score: result.score,
          metadata: {
            missingConstraints: result.missingConstraints,
            rationale: result.rationale,
          },
        },
      });
      const updated = await tx.promptOptimizationJob.update({
        where: { id: job.id },
        data: {
          status: "SUCCEEDED",
          outputVersionId,
          finishedAt: new Date(),
          errorCategory: null,
          errorMessage: null,
        },
      });
      await tx.promptDraft.update({
        where: { id: job.draftId },
        data: { currentVersionId: outputVersionId },
      });
      await settlePromptOptimizationBudget(tx, updated, new Date());
    });
  } catch (error) {
    const runtimeError = normalizePromptError(error);
    const status =
      runtimeError.category === "CANCELLED" ? "CANCELLED" : "FAILED";
    await prisma.$transaction(async (tx) => {
      const job = await tx.promptOptimizationJob.update({
        where: { id: jobId },
        data: {
          status,
          finishedAt: new Date(),
          errorCategory: runtimeError.category,
          errorMessage: runtimeError.message.slice(0, 2_000),
        },
      });
      await settlePromptOptimizationBudget(tx, job, new Date());
    });
    if (status === "FAILED") {
      await upsertAlert(prisma, {
        dedupeKey: `prompt-failed:${jobId}`,
        type: "PROMPT_OPTIMIZATION_FAILED",
        severity: "WARNING",
        title: "Prompt optimization failed",
        details: {
          jobId,
          category: runtimeError.category,
          code: runtimeError.code,
        },
      });
    }
  } finally {
    if (heartbeat) clearInterval(heartbeat);
    unregisterRunController(controllerKey);
  }
}

/** Persists optimizer liveness once per second during a provider call. */
function startPromptHeartbeat(jobId: string): NodeJS.Timeout {
  const timer = setInterval(() => {
    void prisma.promptOptimizationJob.updateMany({
      where: { id: jobId, status: "RUNNING" },
      data: { heartbeatAt: new Date() },
    });
  }, 1_000);
  timer.unref();
  return timer;
}

const promptDraftInclude = {
  versions: { orderBy: { sequence: "asc" as const } },
  optimizationJobs: { orderBy: { createdAt: "asc" as const } },
} satisfies Prisma.PromptDraftInclude;

type PromptDraftPayload = Prisma.PromptDraftGetPayload<{
  include: typeof promptDraftInclude;
}>;

/** Maps an owned draft and decrypts only retained version content. */
function toPromptDraftView(draft: PromptDraftPayload): PromptDraftView {
  return {
    id: draft.id,
    mode: draft.mode,
    sourceRunId: draft.sourceRunId,
    status: draft.status,
    currentVersionId: draft.currentVersionId,
    approvedVersionId: draft.approvedVersionId,
    expiresAt: draft.expiresAt,
    versions: draft.versions.map(toPromptVersionView),
    optimizationJobs: draft.optimizationJobs.map((job) => ({
      id: job.id,
      status: job.status,
      inputVersionId: job.inputVersionId,
      outputVersionId: job.outputVersionId,
      actualCostMicros: job.actualCostMicros,
      errorCategory: job.errorCategory,
      errorMessage: job.errorMessage,
      createdAt: job.createdAt,
      startedAt: job.startedAt,
      finishedAt: job.finishedAt,
    })),
  };
}

/** Maps one prompt version while honoring retention cleanup. */
function toPromptVersionView(
  version: PromptDraftPayload["versions"][number],
): PromptVersionView {
  return {
    id: version.id,
    parentVersionId: version.parentVersionId,
    sequence: version.sequence,
    source: version.source,
    content: version.contentCiphertext ? decryptPromptVersion(version) : null,
    score: version.score,
    metadata: version.metadata as import("./contracts").SerializableJson | null,
    createdAt: version.createdAt,
  };
}

/** Persists a USER_EDIT version only when candidate content actually changed. */
async function persistCandidateVersion(
  tx: Prisma.TransactionClient,
  draft: { id: string; currentVersionId: string | null },
  candidate: string,
) {
  const current = draft.currentVersionId
    ? await tx.promptVersion.findUnique({
        where: { id: draft.currentVersionId },
      })
    : null;
  if (current?.contentHash === hashText(candidate)) return current;
  const aggregate = await tx.promptVersion.aggregate({
    where: { draftId: draft.id },
    _max: { sequence: true },
  });
  const versionId = randomUUID();
  const config = getAgentRuntimeConfig();
  const encrypted = encryptText(
    candidate,
    config.encryptionKey,
    config.encryptionKeyVersion,
    `prompt-draft:${draft.id}:version:${versionId}`,
  );
  const version = await tx.promptVersion.create({
    data: {
      id: versionId,
      draftId: draft.id,
      parentVersionId: current?.id,
      sequence: (aggregate._max.sequence ?? 0) + 1,
      source: "USER_EDIT",
      contentCiphertext: encrypted.ciphertext,
      contentIv: encrypted.iv,
      contentAuthTag: encrypted.authTag,
      contentKeyVersion: encrypted.keyVersion,
      contentHash: hashText(candidate),
    },
  });
  await tx.promptDraft.update({
    where: { id: draft.id },
    data: { currentVersionId: version.id },
  });
  return version;
}

/** Decrypts and verifies one retained prompt version. */
function decryptPromptVersion(version: {
  id: string;
  draftId: string;
  contentCiphertext: string | null;
  contentIv: string | null;
  contentAuthTag: string | null;
  contentKeyVersion: number | null;
  contentHash: string;
}): string {
  if (
    !version.contentCiphertext ||
    !version.contentIv ||
    !version.contentAuthTag ||
    !version.contentKeyVersion
  ) {
    throw new HttpError(410, "Prompt version content has expired");
  }
  const value = decryptText(
    {
      ciphertext: version.contentCiphertext,
      iv: version.contentIv,
      authTag: version.contentAuthTag,
      keyVersion: version.contentKeyVersion,
    },
    getAgentRuntimeConfig().encryptionKey,
    `prompt-draft:${version.draftId}:version:${version.id}`,
  );
  if (hashText(value) !== version.contentHash) {
    throw new HttpError(409, "Prompt version hash does not match");
  }
  return value;
}

/** Decrypts the immutable artifact base captured when a Revision Draft started. */
function decryptDraftRevisionBase(draft: {
  id: string;
  revisionBaseCiphertext: string | null;
  revisionBaseIv: string | null;
  revisionBaseAuthTag: string | null;
  revisionBaseKeyVersion: number | null;
  revisionBaseHash: string | null;
}): AnimationDraft {
  if (
    !draft.revisionBaseCiphertext ||
    !draft.revisionBaseIv ||
    !draft.revisionBaseAuthTag ||
    !draft.revisionBaseKeyVersion ||
    !draft.revisionBaseHash
  ) {
    throw new HttpError(409, "Revision base is unavailable");
  }
  const json = decryptText(
    {
      ciphertext: draft.revisionBaseCiphertext,
      iv: draft.revisionBaseIv,
      authTag: draft.revisionBaseAuthTag,
      keyVersion: draft.revisionBaseKeyVersion,
    },
    getAgentRuntimeConfig().encryptionKey,
    `prompt-draft:${draft.id}:revision-base`,
  );
  if (hashText(json) !== draft.revisionBaseHash) {
    throw new HttpError(409, "Revision base hash does not match");
  }
  return animationDraftSchema.parse(JSON.parse(json));
}

/** Loads an owned non-expired draft inside the caller transaction. */
async function requireOpenDraft(
  tx: Prisma.TransactionClient,
  draftId: string,
  userId: string,
) {
  const draft = await tx.promptDraft.findFirst({
    where: { id: draftId, userId },
  });
  if (!draft) throw new HttpError(404, "Prompt Draft not found");
  if (draft.status !== "OPEN" || draft.expiresAt <= new Date()) {
    throw new HttpError(409, "Prompt Draft is not open");
  }
  return draft;
}

/** Enforces one active AI operation across prompt and generation workers. */
async function assertNoActiveAiOperation(
  tx: Prisma.TransactionClient,
  userId: string,
): Promise<void> {
  const [run, optimization] = await Promise.all([
    tx.agentRun.findFirst({
      where: { userId, status: { in: [...ACTIVE_RUN_STATUSES] } },
      select: { id: true },
    }),
    tx.promptOptimizationJob.findFirst({
      where: { userId, status: { in: [...ACTIVE_PROMPT_STATUSES] } },
      select: { id: true },
    }),
  ]);
  if (run || optimization) {
    throw new HttpError(409, "Another AI operation is already active");
  }
}

/** Serializes user budget and concurrency decisions. */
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

/** Applies the smaller Revision prompt limit. */
function validateCandidateLength(
  mode: "GENERATE" | "REVISE",
  value: string,
): void {
  if (mode === "REVISE" && value.length > 4_000) {
    throw new HttpError(
      400,
      "Revision instructions are limited to 4000 characters",
    );
  }
}

/** Checks persisted cancellation between retry attempts. */
async function isPromptJobCancelled(jobId: string): Promise<boolean> {
  const job = await prisma.promptOptimizationJob.findUnique({
    where: { id: jobId },
    select: { cancelRequestedAt: true },
  });
  return Boolean(job?.cancelRequestedAt);
}

/** Settles a queued prompt cancellation outside the worker. */
async function settlePromptJob(jobId: string): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const job = await tx.promptOptimizationJob.findUniqueOrThrow({
      where: { id: jobId },
    });
    await settlePromptOptimizationBudget(tx, job, new Date());
  });
}

/** Normalizes provider and persistence failures for durable prompt state. */
function normalizePromptError(error: unknown): AgentRuntimeError {
  if (error instanceof AgentRuntimeError) return error;
  if (error instanceof z.ZodError || error instanceof SyntaxError) {
    return new AgentRuntimeError(error.message, "STRUCTURE", false);
  }
  return new AgentRuntimeError(
    error instanceof Error
      ? error.message
      : "Unknown prompt optimization failure",
    "UNKNOWN",
    false,
  );
}

/** Requires an authenticated operation context. */
function requireUser<
  T extends { id: string; isAdmin: boolean } | null | undefined,
>(user: T): NonNullable<T> {
  if (!user) throw new HttpError(401, "Authentication is required");
  return user as NonNullable<T>;
}
